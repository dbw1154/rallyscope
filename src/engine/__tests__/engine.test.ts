import { describe, expect, it, vi } from 'vitest';
import { createDemoSession } from '../../data/demoSession';
import {
  analyzeUploadedVideo, classifyShotType, computeHomography, computeSessionSummary,
  DEFAULT_COURT_CALIBRATION as calibration, detectBallInFrame, estimateShotMetrics,
  generateShotCoaching, LiveSessionRecorder, projectCourtToImage, projectImageToCourt,
  RealtimePoseEngine, smoothBallTrajectory,
} from '../index';

describe('court geometry', () => {
  it('projects both baselines and round-trips interior points', () => {
    expect(projectImageToCourt(calibration.corners[2],calibration).y).toBeCloseTo(23.77,9);
    expect(projectImageToCourt(calibration.corners[1],calibration).x).toBeCloseTo(8.23,9);
    for (const p of [...calibration.corners,{ x: .43, y: .51 }]) {
      const q = projectCourtToImage(projectImageToCourt(p,calibration),calibration);
      expect(q.x).toBeCloseTo(p.x,10);
      expect(q.y).toBeCloseTo(p.y,10);
    }
  });
  it('rejects duplicated corners', () => {
    const [a,b,c] = calibration.corners;
    expect(() => computeHomography([a,b,c,c],calibration.corners)).toThrow(RangeError);
  });
});

const shot = {
  contactCourt: { x: 6, y: 23 }, landingCourt: { x: 2, y: 2 },
  flightDurationSec: .9, normalizedApexDrop: .13, shotType: 'forehand' as const,
};

it('models a baseline drive and increases inferred spin with a steeper descent', () => {
  const m = estimateShotMetrics(shot);
  expect(m.exitSpeedKmh).toBeGreaterThan(95);
  expect(m.exitSpeedKmh).toBeLessThan(115);
  expect(m.apexHeightM).toBeGreaterThan(1.5);
  expect(m.apexHeightM).toBeLessThan(2.5);
  expect(m.netClearanceCm).toBeGreaterThan(40);
  expect(m.netClearanceCm).toBeLessThan(150);
  expect(m.distanceFromBaselineM).toBe(2);
  expect(m.spinMinRpm).toBeGreaterThanOrEqual(0);
  expect(m.spinMaxRpm).toBeGreaterThan(m.spinMinRpm);
  expect(m.spinMaxRpm).toBeLessThanOrEqual(5000);
  expect(m.spinMaxRpm % 100).toBe(0);
  expect(estimateShotMetrics({ ...shot, flightDurationSec: .7 }).spinMaxRpm).toBeGreaterThan(m.spinMaxRpm);
});

function image(cx: number): ImageData {
  const width = 320, height = 180, data = new Uint8ClampedArray(width*height*4);
  for (let i = 0; i < width*height; i++) {
    const x = i%width, y = Math.floor(i/width);
    const hit = Math.hypot(x-cx,y-90) <= 3 || Math.hypot(x-260,y-50) <= 4;
    data.set(hit ? [214,249,38,255] : [17,48,65,255],i*4);
  }
  return { width,height,data,colorSpace: 'srgb' } as ImageData;
}

it('prefers a moving yellow ball over a fixed yellow mark', () => {
  const hit = detectBallInFrame(image(160),image(141),{ x: .44,y: .5 });
  expect(hit?.point.x).toBeCloseTo(.5,2);
  expect(hit?.point.y).toBeCloseTo(.5,2);
  expect(hit?.confidence).toBeGreaterThan(.55);
});

it('rejects a spike, preserves a parabola and interpolates speed anchors', () => {
  const points = Array.from({ length: 9 },(_,i) => ({
    x: i === 4 ? .98 : .2+i*.04, y: .2+.01*(i-4)**2, time: i/10,
    speedKmh: i === 0 ? 110 : i === 8 ? 70 : undefined,
  }));
  const clean = smoothBallTrajectory(points);
  expect(clean).toHaveLength(8);
  expect(clean[3].y).toBeCloseTo(.21,8);
  expect(clean[6].speedKmh).toBe(75);
});

it('uses depth, clearance and body cues for Chinese coaching', () => {
  const m = { ...estimateShotMetrics(shot), netClearanceCm: 18, distanceFromBaselineM: 7 };
  const advice = generateShotCoaching('backhand',m,[]);
  expect(advice.headline).toContain('反手');
  expect(advice.detailPoints.join('')).toMatch(/18.*偏浅/);
  expect(advice.drillSuggestion).toContain('10 球');
  expect(advice.score).toBeGreaterThanOrEqual(60);
  expect(advice.score).toBeLessThan(98);
  const frames = createDemoSession().shots[0].poseFrames;
  const fixed = Array.from({ length: 4 },() => frames.find(f => f.phase === 'contact')!);
  expect(generateShotCoaching('forehand',m,fixed).detailPoints.join('')).toContain('转动');
});

it('computes exact session means and handles empty sessions', () => {
  const { shots, summary } = createDemoSession();
  expect(computeSessionSummary(shots)).toMatchObject({
    avgExitSpeedKmh: summary.avgExitSpeedKmh, maxExitSpeedKmh: 120,
    forehandCount: 6, backhandCount: 4, overallScore: summary.overallScore,
    avgNetClearanceCm: summary.avgNetClearanceCm, avgDepthFromBaselineM: summary.avgDepthFromBaselineM,
  });
  expect(computeSessionSummary([]).avgExitSpeedKmh).toBe(0);
});

it('records separated motion peaks, wrist trails and ordered phases', () => {
  const recorder = new LiveSessionRecorder();
  const l = createDemoSession().shots[2].poseFrames.find(f => f.phase === 'contact')!.landmarks;
  expect(classifyShotType(l,0)).toBe('backhand');
  for (let i = 0; i < 60; i++) recorder.addFrame(i/12,l,null,[12,16,36].includes(i) ? 15 : 0);
  const result = recorder.stop();
  expect(result.shots.map(s => s.contactTime)).toEqual([1,3]);
  for (const s of result.shots) {
    const times = Object.values(s.phaseTimes);
    expect(times).toEqual([...times].sort((a,b) => a-b));
    expect(s.poseFrames[2].wristTrail).toHaveLength(3);
    expect(s.trajectory.every(p => !p.visible)).toBe(true);
  }
});

it('projects the first observed bounce rather than the last visible ball', () => {
  const recorder = new LiveSessionRecorder();
  const target = projectCourtToImage({ x: 3, y: 3 },calibration);
  for (let i = 0; i < 36; i++) {
    const t = (i-12)/12;
    const ball = t >= 0 && t <= 1 ? {
      x: target.x+.1*(1-t), y: target.y+.75*(t-1)*(t-.35),
    } : t > 1 ? { x: target.x, y: target.y-.25*(t-1) } : null;
    recorder.addFrame(i/12,[],ball,i === 12 ? 15 : 0);
  }
  const result = recorder.stop().shots[0];
  expect(result.landingCourt.x).toBeCloseTo(3,1);
  expect(result.landingCourt.y).toBeCloseTo(3,6);
  expect(result.trajectory.at(-1)?.visible).toBe(true);
});

it('retries GPU initialization on CPU and releases the detector', async () => {
  const close = vi.fn();
  const create = vi.fn().mockRejectedValueOnce(new Error('WebGL unavailable'))
    .mockResolvedValueOnce({ close, detectForVideo: () => ({ landmarks: [[{ x: .4, y: .5 }]] }) });
  vi.doMock('@mediapipe/tasks-vision', () => ({
    FilesetResolver: { forVisionTasks: async () => ({}) },
    PoseLandmarker: { createFromOptions: create },
  }));
  const engine = new RealtimePoseEngine();
  try {
    await Promise.all([engine.init(),engine.init()]);
    expect(engine.status).toBe('ready');
    expect(create.mock.calls.map(call => call[1].baseOptions.delegate)).toEqual(['GPU','CPU']);
    expect(engine.detectForVideo({ readyState: 2 } as HTMLVideoElement,1)).toHaveLength(1);
  } finally {
    engine.dispose();
    vi.doUnmock('@mediapipe/tasks-vision');
  }
  expect(close).toHaveBeenCalledOnce();
});

it('returns a labeled fallback review offline and restores upload playback position', async () => {
  vi.doMock('@mediapipe/tasks-vision', () => ({
    FilesetResolver: { forVisionTasks: async () => { throw new Error('offline'); } },
  }));
  vi.stubGlobal('document',{ createElement: () => ({ getContext: () => null }) });
  const video = Object.assign(new EventTarget(), {
    duration: 1, readyState: 2, paused: true, pause: vi.fn(), position: .5,
    get currentTime() { return this.position; },
  });
  Object.defineProperty(video,'currentTime',{
    get: () => video.position,
    set: (t: number) => { video.position = t; video.dispatchEvent(new Event('seeked')); },
  });
  const progress = vi.fn();
  try {
    const result = await analyzeUploadedVideo(video as unknown as HTMLVideoElement,calibration,progress);
    expect(result.shots).toHaveLength(1);
    expect(result.shots[0].coaching.detailPoints[0]).toContain('估算');
    expect(progress).toHaveBeenLastCalledWith(1,'分析完成');
    expect(video.currentTime).toBe(.5);
  } finally {
    vi.doUnmock('@mediapipe/tasks-vision');
    vi.unstubAllGlobals();
  }
});
