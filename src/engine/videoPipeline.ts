import type {
  AnalysisSession, BallPoint, CourtCalibration, PhaseTimestamps, Point2D,
  PoseFrame, PoseLandmark, ShotRecord, SwingPhase,
} from '../types/analysis';
import { detectBallInFrame, smoothBallTrajectory } from './ballTracker';
import { computeSessionSummary, generateShotCoaching } from './coachingEngine';
import {
  COURT_LENGTH_M, DEFAULT_COURT_CALIBRATION, HALF_COURT_M, SINGLES_WIDTH_M,
  projectCourtToImage, projectImageToCourt,
} from './homography';
import { estimateShotMetrics } from './physics';
import { classifyShotType, estimateRacketTip, extractPlayerBox, RealtimePoseEngine } from './poseAnalyzer';

const FPS = 12;
const MAX_FRAMES = 1440;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min,n));

interface Sample {
  time: number;
  landmarks: PoseLandmark[];
  ball: Point2D | null;
  motion: number;
  speed: number;
  vx: number;
}

function wrist(l: PoseLandmark[]) {
  return (l[16]?.visibility ?? 1) >= .45 ? l[16] : undefined;
}

function sample(prev: Sample | undefined, time: number, landmarks: PoseLandmark[], ball: Point2D | null, motion: number): Sample {
  const dt = prev ? time-prev.time : 0;
  const a = prev && wrist(prev.landmarks), b = wrist(landmarks);
  let vx = 0, speed = 0;
  if (a && b && dt > 0 && dt < .3) {
    vx = (b.x-a.x)/dt;
    speed = Math.hypot(vx,(b.y-a.y)/dt);
    if (speed > 5) speed = 0; // tracking discontinuity
  }
  return { time, landmarks, ball, motion, speed, vx };
}

class Sampler {
  private previous: ImageData | null = null;
  private lastBall: Point2D | null = null;
  private ctx;
  readonly pose = new RealtimePoseEngine();

  constructor() {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
  }

  read(video: HTMLVideoElement, time: number, prev?: Sample): Sample {
    const l = this.pose.detectForVideo(video,time*1000) ?? [];
    if (!this.ctx) return sample(prev,time,l,null,0);
    this.ctx.drawImage(video,0,0,320,180);
    const image = this.ctx.getImageData(0,0,320,180);
    const old = prev && time-prev.time < .3 ? this.previous : null;
    const hit = detectBallInFrame(image,old,old ? this.lastBall : null);
    let delta = 0;
    if (old) {
      for (let k = 1; k < image.data.length; k += 16) {
        delta += Math.abs(image.data[k]-old.data[k]);
      }
    }
    this.previous = image;
    this.lastBall = hit && hit.confidence >= .32 ? hit.point : null;
    return sample(prev,time,l,this.lastBall,delta/(320*180/4));
  }
}

function selectPeaks(frames: Sample[], duration: number) {
  const strength = frames.map(f => Math.max(f.speed, Math.min(1,f.motion/18)));
  const candidates = frames.filter((f,i) =>
    f.time >= .35 && f.time <= duration-.45 &&
    strength[i] > .18 && strength[i] > (strength[i-1] ?? 0) &&
    strength[i] >= (strength[i+1] ?? 0));
  const rank = (f: Sample) => f.speed + Math.min(1,f.motion/18);
  const peaks: Sample[] = [];
  for (const f of candidates.sort((a,b) => rank(b)-rank(a))) {
    if (peaks.every(p => Math.abs(p.time-f.time) >= 1.4)) peaks.push(f);
  }
  const fallback = peaks.length === 0;
  if (fallback) {
    const count = Math.min(3,Math.max(1,Math.floor(duration/3)));
    for (let i = 0; i < count; i++) {
      const target = duration*(i+.45)/count;
      const score = (f: Sample) => rank(f)-.25*Math.abs(f.time-target);
      const pool = frames.filter(f => f.time > 0 && f.time < duration &&
        peaks.every(p => Math.abs(p.time-f.time) >= 1.4));
      if (pool.length) peaks.push(pool.reduce((best,f) => score(f) > score(best) ? f : best));
    }
    if (!peaks.length) peaks.push(sample(undefined,duration*.45,[],null,0));
  }
  return { peaks: peaks.sort((a,b) => a.time-b.time), fallback };
}

function phaseAt(time: number, t: PhaseTimestamps): SwingPhase {
  if (time < t.backswing) return 'ready';
  if (time < t.forward) return 'backswing';
  if (time < t.contact) return 'forward';
  if (time < t.followThrough) return 'contact';
  if (time < t.finish) return 'followThrough';
  return time < t.finish+.3 ? 'finish' : 'recovery';
}

function findBounce(track: BallPoint[], contact: number, calibration: CourtCalibration) {
  for (let i = 2; i < track.length; i++) {
    const p = track[i], next = track[i+1];
    if (p.time-contact < .4 || p.y <= track[i-1].y || track[i-1].y < track[i-2].y) continue;
    if (next && next.y > p.y) continue;
    if (!next && p.time-contact < .65) continue;
    const court = projectImageToCourt(p,calibration);
    if (court.x >= 0 && court.x <= SINGLES_WIDTH_M && court.y >= 0 && court.y < HALF_COURT_M) {
      return { court, index: i };
    }
  }
}

function buildShot(frames: Sample[], peak: Sample, id: number, start: number, end: number,
  calibration: CourtCalibration, fallback: boolean): ShotRecord {
  const contact = peak.time;
  const before = contact-start, after = end-contact;
  const phaseTimes: PhaseTimestamps = {
    backswing: contact-Math.min(.68,before*.85),
    forward: contact-Math.min(.19,before*.28),
    contact, followThrough: contact+Math.min(.08,after*.18),
    finish: contact+Math.min(.56,after*.75),
  };
  const nearby = frames.filter(f => wrist(f.landmarks) && Math.abs(f.time-contact) < .23);
  const pose = nearby.sort((a,b) => Math.abs(a.time-contact)-Math.abs(b.time-contact))[0]?.landmarks ?? [];
  const type = classifyShotType(pose,peak.vx);
  const trail: Point2D[] = [];
  const poseFrames: PoseFrame[] = frames.map(({ time, landmarks }) => {
    const grip = wrist(landmarks);
    if (grip) trail.push({ x: grip.x, y: grip.y });
    if (trail.length > 16) trail.shift();
    return {
      time, landmarks, wristTrail: [...trail], phase: phaseAt(time,phaseTimes),
      racketTip: estimateRacketTip(landmarks,type),
      playerBox: landmarks.length ? extractPlayerBox(landmarks) : undefined,
    };
  });
  const box = extractPlayerBox(pose);
  // Project the footpoint, never the airborne racket, onto the ground plane.
  const feet = box.h ? projectImageToCourt({ x: box.x+box.w/2, y: box.y+box.h },calibration)
    : { x: SINGLES_WIDTH_M/2, y: COURT_LENGTH_M };
  const contactCourt = {
    x: clamp(feet.x+(type === 'forehand' ? .7 : -.7),0,SINGLES_WIDTH_M),
    y: clamp(feet.y,HALF_COURT_M+1,COURT_LENGTH_M+2),
  };
  const track = smoothBallTrajectory(frames.flatMap(f =>
    f.ball && f.time >= contact && f.time <= contact+1.6 ? [{ ...f.ball, time: f.time, visible: true }] : []));
  const bounce = findBounce(track,contact,calibration);
  const flight = bounce ? track.slice(0,bounce.index+1) : track;
  const landingCourt = bounce?.court ?? {
    x: clamp(SINGLES_WIDTH_M-contactCourt.x,1,SINGLES_WIDTH_M-1),
    y: clamp(4.7-peak.speed,2,4.7),
  };
  const last = flight[flight.length-1];
  const flightDurationSec = bounce ? last.time-contact : clamp(1.04-.12*peak.speed,.68,1.04);
  const metrics = estimateShotMetrics({
    contactCourt, landingCourt, flightDurationSec, shotType: type,
    normalizedApexDrop: bounce ? last.y-Math.min(...flight.map(p => p.y)) : undefined,
  });
  const launch = estimateRacketTip(pose,type) ?? wrist(pose) ?? { x: .5, y: .6 };
  const landing = projectCourtToImage(landingCourt,calibration);
  const steps = Math.max(1,Math.ceil(Math.min(after,flightDurationSec)*FPS));
  const trajectory: BallPoint[] = Array.from({ length: steps+1 },(_,i) => {
    const elapsed = Math.min(after,flightDurationSec)*i/steps;
    const time = Math.min(end,contact+elapsed);
    const u = elapsed/flightDurationSec, travel = u*(1.2-.2*u);
    const observed = flight.find(p => Math.abs(p.time-time) < .04);
    const arc = 4*Math.max(.2,metrics.apexHeightM-.55)*u*(1-u);
    return {
      time, visible: !!observed,
      x: observed?.x ?? launch.x+(landing.x-launch.x)*travel,
      y: observed?.y ?? clamp(launch.y+(landing.y-launch.y)*travel-.075*arc,0,1),
      speedKmh: Math.round(metrics.exitSpeedKmh*Math.exp(-.43*u)),
    };
  });
  const coaching = generateShotCoaching(type,metrics,poseFrames);
  const notes = [
    fallback && '击球时刻按片段估算',
    !pose.length && '未识别持拍手，暂按正手分析',
    !bounce && '未确认落点，球路与数据为推算值',
  ].filter(Boolean);
  if (notes.length) coaching.detailPoints.unshift(notes.join('，')+'。');
  return {
    id, type, label: String(id).padStart(2,'0')+(type === 'forehand' ? ' 正手' : ' 反手'),
    startTime: start, contactTime: contact, endTime: end,
    phaseTimes, metrics, landingCourt, trajectory, poseFrames, coaching,
  };
}

function session(frames: Sample[], duration: number, courtCalibration: CourtCalibration,
  sourceType: 'live' | 'upload', videoUrl?: string): AnalysisSession {
  const { peaks, fallback } = selectPeaks(frames,duration);
  const shots = peaks.map((peak,i) => {
    const start = Math.max(0,peak.time-1,i ? (peaks[i-1].time+peak.time)/2 : 0);
    const end = Math.min(duration,peak.time+1.6,peaks[i+1] ? (peak.time+peaks[i+1].time)/2 : duration);
    return buildShot(frames.filter(f => f.time >= start && f.time <= end),peak,i+1,start,end,courtCalibration,fallback);
  });
  return {
    id: 'rallyscope-'+sourceType+'-'+Date.now(),
    title: sourceType === 'live' ? '实时训练复盘' : '视频训练复盘',
    sourceType, duration, fps: FPS, videoUrl, courtCalibration, shots,
    summary: computeSessionSummary(shots),
  };
}

function waitFor(video: HTMLVideoElement, event: 'loadeddata' | 'seeked', time?: number) {
  return new Promise<void>((resolve,reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener(event,success);
      video.removeEventListener('error',fail);
    };
    function success() { cleanup(); resolve(); }
    function fail() { cleanup(); reject(new Error('视频解码失败或超时')); }
    const timer = setTimeout(fail,10000);
    video.addEventListener(event,success);
    video.addEventListener('error',fail);
    if (time !== undefined) {
      try { video.currentTime = time; } catch { fail(); }
    }
  });
}

export async function analyzeUploadedVideo(video: HTMLVideoElement, calibration: CourtCalibration,
  onProgress?: (progress: number, stageLabel: string) => void): Promise<AnalysisSession> {
  onProgress?.(0,'读取视频');
  if (video.readyState < 2) await waitFor(video,'loadeddata');
  const { duration, currentTime, paused } = video;
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('无法读取视频时长');
  const sampler = new Sampler();
  video.pause();
  try {
    onProgress?.(.02,'加载姿态模型');
    await sampler.pose.init();
    // For long recordings distribute contiguous six-second windows across the
    // entire video. Uniformly thinning frames would erase fast wrist peaks.
    const count = Math.min(MAX_FRAMES,Math.ceil(duration*FPS));
    const block = 6*FPS;
    const gap = Math.max(0,duration-MAX_FRAMES/FPS)/(MAX_FRAMES/block-1);
    const frames: Sample[] = [];
    const stage = sampler.pose.status === 'ready' ? '分析挥拍和球路' : '使用画面运动分析挥拍';
    for (let i = 0; i < count; i++) {
      const time = i/FPS+Math.floor(i/block)*gap;
      if (video.seeking || Math.abs(video.currentTime-time) > .0001) await waitFor(video,'seeked',time);
      frames.push(sampler.read(video,time,frames[frames.length-1]));
      onProgress?.(.05+.9*(i+1)/count,stage);
    }
    onProgress?.(.97,'生成训练建议');
    const result = session(frames,duration,calibration,'upload',video.currentSrc || video.src);
    onProgress?.(1,'分析完成');
    return result;
  } finally {
    sampler.pose.dispose();
    if (video.currentTime !== currentTime) video.currentTime = currentTime;
    if (!paused) void video.play().catch(() => undefined);
  }
}

/** Call init then captureFrame(video, performance.now()) from the camera loop.
 * Alternatively feed precomputed addFrame samples in elapsed seconds.
 * stop returns analysis only. Pass a MediaRecorder object URL for replay.
 */
export class LiveSessionRecorder {
  private sampler?: Sampler;
  private origin?: number;
  private frames: Sample[] = [];

  constructor(private readonly calibration: CourtCalibration = DEFAULT_COURT_CALIBRATION) {}

  async init() {
    this.sampler ??= new Sampler();
    await this.sampler.pose.init();
  }

  captureFrame(video: HTMLVideoElement, timestampMs = performance.now()) {
    if (video.readyState < 2) return;
    this.origin ??= timestampMs;
    const time = (timestampMs-this.origin)/1000;
    const prev = this.frames[this.frames.length-1];
    if (prev && time-prev.time < 1/FPS-.001) return;
    this.sampler ??= new Sampler();
    this.append(this.sampler.read(video,time,prev));
  }

  addFrame(time: number, landmarks: PoseLandmark[], ball: Point2D | null = null, motion = 0) {
    const prev = this.frames[this.frames.length-1];
    if (!Number.isFinite(time) || time < 0 || (prev && time <= prev.time)) return;
    this.append(sample(prev,time,landmarks,ball,motion));
  }

  private append(frame: Sample) {
    this.frames.push(frame);
    // Retain time coverage and peak samples while bounding live memory.
    if (this.frames.length > MAX_FRAMES) {
      const compact: Sample[] = [];
      for (let i = 0; i < MAX_FRAMES; i += 2) {
        const a = this.frames[i], b = this.frames[i+1];
        compact.push(a.speed+a.motion/18 > b.speed+b.motion/18 ? a : b);
      }
      this.frames = [...compact,frame];
    }
  }

  stop(videoUrl?: string): AnalysisSession {
    const duration = (this.frames[this.frames.length-1]?.time ?? 0)+1/FPS;
    try {
      return session(this.frames,duration,this.calibration,'live',videoUrl);
    } finally {
      this.dispose();
    }
  }

  dispose() {
    this.sampler?.pose.dispose();
    this.sampler = undefined;
    this.origin = undefined;
    this.frames = [];
  }
}
