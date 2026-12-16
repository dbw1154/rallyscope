import type {
  AnalysisSession,
  BallPoint,
  CourtCalibration,
  PhaseTimestamps,
  Point2D,
  PoseFrame,
  PoseLandmark,
  ShotRecord,
  SwingPhase,
} from '../types/analysis'
import { computeSessionSummary, generateShotCoaching } from './coachingEngine'
import { traceFor } from './trace'
import { ballOnlyFlight, flightFor, foot, safeGround } from './flight'
import { estimateShotMetrics, fitVerticalMotion } from './physics'
import { extractPlayerBox } from './poseAnalyzer'
import type { Scan, ScanFrame } from './scan'

export function phaseAt(t: number, p: PhaseTimestamps): SwingPhase {
  if (t < p.backswing - 0.03) return 'ready'
  if (t < p.forward - 0.025) return 'backswing'
  if (t < p.contact - 0.04) return 'forward'
  if (t < p.followThrough - 0.015) return 'contact'
  if (t < p.finish - 0.025) return 'followThrough'
  return t < p.finish + 0.33 ? 'finish' : 'recovery'
}
export function indexAt<T extends { time: number }>(frames: T[], t: number) {
  let lo = 0,
    hi = frames.length
  while (lo < hi) {
    const m = (lo + hi) >>> 1
    if (frames[m].time < t) lo = m + 1
    else hi = m
  }
  return lo
}

export function poseAt(timeline: PoseFrame[], time: number): PoseFrame | undefined {
  const i = indexAt(timeline, time)
  const a = timeline[i - 1],
    b = timeline[i]
  const near = !b || (a && time - a.time < b.time - time) ? a : b
  if (!near || Math.abs(near.time - time) > 0.14) return
  if (
    !a ||
    !b ||
    a === b ||
    b.time - a.time > 0.22 ||
    !a.landmarks.length ||
    !b.landmarks.length ||
    Math.abs(near.time - time) < 0.001
  )
    return near
  const u = (time - a.time) / (b.time - a.time)
  const landmarks = a.landmarks.map((p, i) => {
    const q = b.landmarks[i]
    if (!q || Math.hypot(q.x - p.x, q.y - p.y) > 0.26) return near.landmarks[i]
    return {
      x: p.x + (q.x - p.x) * u,
      y: p.y + (q.y - p.y) * u,
      visibility: Math.min(p.visibility ?? 1, q.visibility ?? 1),
    }
  })
  return { ...near, landmarks, time, playerBox: extractPlayerBox(landmarks) }
}

function arm(l: PoseLandmark[], idx: number, aspect: number) {
  if (!l[idx] || !l[24]) return
  const x = (l[23].x + l[24].x) / 2,
    y = (l[23].y + l[24].y) / 2
  const size = Math.max(
    0.038,
    Math.hypot((x - (l[11].x + l[12].x) / 2) * aspect, y - (l[11].y + l[12].y) / 2),
  )
  return { x: (l[idx].x - x) * aspect, y: l[idx].y - y, size }
}

// Select actual motion samples on either side of impact. Positions are
// relative to the hips, so recentering the camera does not advance a phase.
export function phaseSamples(
  frames: PoseFrame[],
  t: number,
  start: number,
  end: number,
  idx: number,
  ratio: number,
): PhaseTimestamps {
  let prev: { x: number; y: number; time: number } | undefined
  const rows = frames.flatMap((f) => {
    const l = f.landmarks,
      w = arm(l, idx, ratio)
    if (!w || (l[idx].visibility ?? 1) < 0.2) return []
    const x = w.x / w.size,
      y = w.y / w.size
    const dt = prev ? f.time - prev.time : 0
    const speed = prev && dt > 0.02 && dt < 0.19 ? Math.min(17, Math.hypot(x - prev.x, y - prev.y) / dt) : 0
    prev = { x, y, time: f.time }
    return [{ t: f.time - t, x, y, speed, width: (Math.abs(l[11].x - l[12].x) * ratio) / w.size }]
  })
  function choose(a: number, b: number, center: number, score: (r: (typeof rows)[number]) => number) {
    let best = center,
      value = -Infinity
    for (const r of rows) {
      if (r.t < a || r.t > b) continue
      const s = score(r) - 2.5 * Math.abs(r.t - center)
      if (s > value) {
        best = r.t
        value = s
      }
    }
    return Math.min(end, Math.max(start, t + best))
  }
  return {
    backswing: choose(-0.75, -0.31, -0.48, (r) => Math.abs(r.x) - 0.5 * r.width - 0.17 * r.y),
    forward: choose(-0.25, -0.065, -0.15, (r) => r.y + 0.035 * r.speed),
    contact: t,
    followThrough: choose(0.08, 0.27, 0.145, (r) => 0.068 * r.speed - 0.43 * r.y),
    finish: choose(0.35, 0.72, 0.48, (r) => -r.y - 0.07 * r.speed),
  }
}

export interface Contact {
  time: number
  source: 'sound' | 'motion' | 'manual'
  strength: number
  manual?: { image: Point2D; time: number }
  guides?: BallPoint[]
  type?: ShotRecord['type']
}

export function findContacts(scan: Scan, cal: CourtCalibration) {
  const events: Contact[] = []
  const poses = scan.frames.filter((f) => f.landmarks?.length)
  const idx = cal.handedness === 'left' ? 15 : 16,
    ratio = scan.width / scan.height
  const motion = poses.map((p, i) => {
    const last = poses[i - 1]
    const a = last && arm(last.landmarks!, idx, ratio),
      b = arm(p.landmarks!, idx, ratio)
    const dt = last ? p.time - last.time : 0
    const speed =
      a && b && dt > 0.001 && dt < 0.24
        ? Math.min(17, ((Math.hypot(a.x - b.x, a.y - b.y) / dt) * 2) / (a.size + b.size))
        : 0
    const elbow = arm(p.landmarks!, idx - 2, ratio)
    return {
      time: p.time,
      speed,
      x: b ? b.x / b.size : 0,
      y: b ? b.y / b.size : 0,
      ex: elbow ? elbow.x / elbow.size : 0,
      ey: elbow ? elbow.y / elbow.size : 0,
    }
  })
  function energy(t: number) {
    const i = indexAt(motion, t - 0.23)
    const segment = motion.slice(i, i + 13).filter((f) => f.time < t + 0.24)
    const fast = segment.map((f) => f.speed).sort((a, b) => b - a)
    const speed = ((fast[0] ?? 0) + (fast[1] ?? 0) + (fast[2] ?? 0)) / 3
    const span = (axis: 'x' | 'y' | 'ex' | 'ey') =>
      Math.max(...segment.map((f) => f[axis])) - Math.min(...segment.map((f) => f[axis]))
    return {
      speed,
      range: segment.length ? Math.hypot(span('x'), span('y')) : 0,
      elbow: segment.length ? Math.hypot(span('ex'), span('ey')) : 0,
    }
  }
  for (const hit of scan.sounds) {
    if (!poses.length && (scan.model === 'basic' || scan.model === 'fallback')) {
      if (hit.strength < 1.6) continue
      const nearby = scan.frames.slice(
        indexAt(scan.frames, hit.time - 0.45),
        indexAt(scan.frames, hit.time + 0.56),
      )
      if (!nearby.some((f) => Math.abs(f.time - hit.time) < 0.14 && f.motion > 0.002)) continue
      const { trajectory, approach } = ballOnlyFlight(nearby, hit.time, ratio, cal)
      const first = trajectory[0]
      if (trajectory.length < 3 || first.time > hit.time + 0.14) continue
      const linked = approach.length >= 3
      if (!linked && (hit.strength < 4 || trajectory.length < 5)) continue
      const lift = first.y - Math.min(...trajectory.map((p) => p.y))
      const travel = Math.max(...trajectory.map((p) => Math.hypot((first.x - p.x) * ratio, first.y - p.y)))
      if (cal.mode === 'free') {
        // A bright racquet can go out and back in the same short window.
        // Without an arrival, require the apparent launch to move away.
        const end = trajectory[trajectory.length - 1]
        if (!linked && Math.hypot((first.x - end.x) * ratio, first.y - end.y) < travel * 0.6) continue
        if (travel < 0.065 || (hit.strength < 3 && lift < 0.05) || (trajectory.length === 3 && lift < 0.025))
          continue
      } else if (lift < 0.055) continue
      events.push({
        time: hit.time,
        source: 'sound',
        strength: hit.strength + (approach.length >= 3 ? 2 : 0),
      })
      continue
    }
    const { speed, range, elbow } = energy(hit.time)
    if (elbow < 0.32 && range < 1) continue
    const detected =
      (speed >= 5.4 && range > 0.53 && hit.strength >= 1.26) ||
      (speed >= 3.65 && range > 0.65 && hit.strength >= 2.5)
    if (detected)
      events.push({ time: hit.time, source: 'sound', strength: speed + Math.min(8, hit.strength) + range })
  }
  for (let i = 1; i < motion.length - 1; i++) {
    const m = motion[i]
    if (m.speed < motion[i - 1].speed || m.speed <= motion[i + 1].speed || m.speed < 6.2) continue
    const { speed, range, elbow } = energy(m.time)
    if (elbow > 0.33 && speed >= (scan.sounds.length ? 8.5 : 6) && range > 1)
      events.push({ time: m.time, source: 'motion', strength: speed * 0.55 })
  }
  // External live samplers may provide a dedicated, already-normalized
  // impact impulse. Raw camera motion fractions never trigger this branch.
  for (const f of scan.frames)
    if (f.motion >= 3) events.push({ time: f.time, source: 'motion', strength: f.motion })
  const chosen: Contact[] = []
  for (const c of events.sort((a, b) => b.strength - a.strength)) {
    if (chosen.every((p) => Math.abs(p.time - c.time) > 1.15)) chosen.push(c)
  }
  return chosen.sort((a, b) => a.time - b.time)
}

export function estimate(
  shot: Pick<
    ShotRecord,
    'landingTime' | 'contactTime' | 'landingCourt' | 'type' | 'trajectory' | 'landingSource' | 'landingImage'
  >,
  pose: PoseLandmark[],
  cal: CourtCalibration,
  ratio = 16 / 9,
) {
  const feet = foot(pose),
    ground = safeGround(feet, cal)
  const flight = (shot.landingTime ?? NaN) - shot.contactTime
  const missing = {
    exitSpeedKmh: NaN,
    spinMinRpm: NaN,
    spinMaxRpm: NaN,
    netClearanceCm: NaN,
    apexHeightM: NaN,
    distanceFromBaselineM: Math.abs(shot.landingCourt.y),
  }
  if (
    cal.mode === 'free' ||
    !Number.isFinite(flight) ||
    !(ground.y > 12 && ground.y < 32) ||
    !(flight >= 0.28 && flight <= 2.4) ||
    !Number.isFinite(shot.landingCourt.y)
  )
    return missing
  const launch = {
    x: ground.x + (shot.type === 'forehand' ? 1 : -1) * (cal.handedness === 'left' ? -1 : 1) * 0.7,
    y: ground.y - 0.45,
  }
  const vertical = fitVerticalMotion(
    shot.trajectory,
    shot.contactTime,
    flight,
    launch,
    shot.landingCourt,
    cal,
    ratio,
  )
  const m = estimateShotMetrics({
    contactCourt: launch,
    landingCourt: shot.landingCourt,
    flightDurationSec: flight,
    vertical,
    shotType: shot.type,
  })
  if (m.exitSpeedKmh > 230 || m.exitSpeedKmh < 12) return missing
  // These frames do not resolve a rotating ball seam. Never present a
  // heuristic RPM value from launch speed as an observed spin rate.
  m.spinMaxRpm = m.spinMinRpm = NaN
  if (!vertical) m.apexHeightM = m.netClearanceCm = NaN
  return m
}
function buildTimeline(frames: ScanFrame[], idx: number) {
  let trail: Point2D[] = []
  const poses: PoseFrame[] = []
  let last = -1
  for (const f of frames) {
    const l = f.landmarks
    if (!l) continue
    const wrist = l[idx]
    if (f.time - last > 0.21) trail = []
    if (wrist && (wrist.visibility ?? 1) > 0.23) {
      last = f.time
      trail.push({ x: wrist.x, y: wrist.y })
      if (trail.length > 14) trail.shift()
    }
    poses.push({
      time: f.time,
      landmarks: l,
      wristTrail: trail.slice(),
      phase: 'ready',
      playerBox: l.length ? extractPlayerBox(l) : undefined,
    })
  }
  return poses
}

// Use the typical shoulder and hip orientation, not one frame during a turn.
// A true side profile may not carry enough horizontal information to label.
function viewDirection(timeline: PoseFrame[], ratio: number) {
  const angles: number[] = []
  for (const { landmarks: l } of timeline) {
    if (![11, 12, 23, 24].every((i) => l[i] && (l[i].visibility ?? 1) > 0.48)) continue
    const size = Math.abs(l[23].y + l[24].y - l[11].y - l[12].y)
    if (size < 0.08) continue
    angles.push(((l[12].x - l[11].x + l[24].x - l[23].x) * ratio) / size)
  }
  if (angles.length < 4) return 0
  const mid = angles.sort((a, b) => a - b)[Math.floor(angles.length / 2)]
  return Math.abs(mid) < 0.105 ? 0 : Math.sign(mid)
}

export function makeSession(
  scan: Scan,
  cal: CourtCalibration,
  sourceType: 'upload' | 'live',
  videoUrl?: string,
  contacts = findContacts(scan, cal),
): AnalysisSession {
  const { duration, frames, width, height } = scan
  const left = cal.handedness === 'left'
  const idx = left ? 15 : 16,
    ratio = width / height
  const timeline = buildTimeline(frames, idx)
  const facing = cal.mode === 'free' ? viewDirection(timeline, ratio) : 1
  const shots: ShotRecord[] = contacts.map((event, i) => {
    const t = event.time
    const start = Math.max(0, t - 0.98, i ? (contacts[i - 1].time + t) / 2 : 0)
    const end = Math.min(duration, t + 1.9, contacts[i + 1] ? (contacts[i + 1].time + t) / 2 : duration)
    const poseFrames = timeline.slice(indexAt(timeline, start), indexAt(timeline, end + 0.00001))
    const phaseTimes = phaseSamples(poseFrames, t, start, end, idx, ratio)
    poseFrames.forEach((f, j) => {
      f.phase = phaseAt(f.time, phaseTimes)
      f.wristTrail = f.wristTrail.slice(-j - 1)
    })
    const around = poseFrames.filter((f) => f.landmarks[idx] && Math.abs(f.time - t) < 0.21)
    const pose =
      around.slice().sort((a, b) => Math.abs(a.time - t) - Math.abs(b.time - t))[0]?.landmarks ?? []
    // The wrist often crosses the torso immediately after contact. Use
    // pre-impact positions and a second visible wrist for two-handed drives.
    const reach = around
      .filter((f) => f.time < t + 0.036)
      .map((f) => {
        const w = arm(f.landmarks, idx, ratio)!
        const other = arm(f.landmarks, idx === 16 ? 15 : 16, ratio)
        const side = (left ? -1 : 1) * (facing || 1)
        const x = (w.x / w.size) * side
        if (
          other &&
          (f.landmarks[idx].visibility ?? 1) < 0.38 &&
          Math.abs(w.y - other.y) < 0.5 * w.size &&
          Math.abs(w.x - other.x) < 0.95 * w.size
        )
          return (x + (other.x / other.size) * side) / 2
        return x
      })
      .sort((a, b) => a - b)
    const lateral = reach[Math.floor(reach.length / 2)] ?? 0
    const type = event.type ?? (lateral < 0 ? 'backhand' : 'forehand')
    const typeUncertain = !event.type && (!facing || !pose.length || Math.abs(lateral) < 0.175)
    const label =
      String(i + 1).padStart(2, '0') + ' ' + (typeUncertain ? '挥拍' : type === 'forehand' ? '正手' : '反手')
    const area = frames.slice(indexAt(frames, start), indexAt(frames, Math.min(end, t + 1.95) + 0.001))
    const flight =
      !pose.length && (scan.model === 'basic' || scan.model === 'fallback')
        ? ballOnlyFlight(area, t, ratio, cal)
        : flightFor(area, t, pose, cal, ratio)
    if (event.manual) {
      const m = event.manual
      flight.landingCourt = safeGround(m.image, cal)
      flight.landingImage = m.image
      flight.landingSource = 'manual'
      flight.landingTime = m.time
      flight.trajectory = flight.trajectory.filter((p) => p.visible && p.time < m.time)
      flight.trajectory.push({ ...m.image, time: m.time, visible: true })
    }
    const torso = arm(pose, idx, ratio)
    let wristSpeed = 0
    for (let j = 1; j < around.length; j++) {
      const a = arm(around[j - 1].landmarks, idx, ratio),
        b = arm(around[j].landmarks, idx, ratio)
      if (!a || !b || (around[j].landmarks[idx].visibility ?? 1) < 0.3) continue
      const speed = Math.hypot(a.x - b.x, a.y - b.y) / (around[j].time - around[j - 1].time) / b.size
      if (speed < 26) wristSpeed = Math.max(wristSpeed, speed)
    }
    const guides = event.guides?.filter((p) => p.time >= start && p.time <= end)
    const basic = {
      id: i + 1,
      type,
      typeUncertain,
      label,
      contactTime: t,
      startTime: start,
      endTime: end,
      phaseTimes,
      poseFrames,
      ...flight,
      guides: guides?.length ? guides : undefined,
      trace: traceFor(flight, area, t, pose[idx], ratio, cal.mode === 'free', guides),
      contactSource: event.source,
      confidence: event.source === 'motion' || !pose.length ? ('check' as const) : ('strong' as const),
      wristSpeed: wristSpeed || undefined,
      impactHeight: torso && (pose[idx].visibility ?? 1) > 0.2 ? -torso.y / torso.size : undefined,
    }
    const metrics = estimate(basic, pose, cal, ratio)
    const coaching = generateShotCoaching(type, metrics, poseFrames, {
      idx,
      ratio,
      contact: t,
      phaseTimes,
      free: cal.mode === 'free',
    })
    return { ...basic, metrics, coaching }
  })
  const stats = {
    frames: frames.length,
    poseAttempts: timeline.length,
    poseFrames: timeline.filter((p) => p.landmarks.length).length,
    elapsedMs: scan.elapsedMs,
    decoder: scan.decoder,
    model: scan.model,
    audio: !!scan.sounds.length,
  }
  const summary = computeSessionSummary(shots)
  if (!stats.poseFrames && (scan.model === 'basic' || scan.model === 'fallback')) {
    summary.improvements = []
  }
  return {
    id: 'rallyscope-' + sourceType + '-' + Date.now(),
    sourceType,
    videoUrl,
    duration,
    fps: scan.sourceFps || Math.round(frames.length / duration) || 30,
    title: sourceType === 'live' ? '镜头训练' : '视频训练',
    width,
    height,
    timeline,
    courtCalibration: cal,
    shots,
    diagnostics: stats,
    summary,
  }
}

export function revise(session: AnalysisSession, events: Contact[], scan: Scan) {
  const sorted = events.slice().sort((a, b) => a.time - b.time)
  const next = makeSession(
    scan,
    session.courtCalibration,
    session.sourceType === 'live' ? 'live' : 'upload',
    session.videoUrl,
    sorted,
  )
  return { ...next, id: session.id }
}

export function pathToTime(points: BallPoint[], time: number) {
  return points.slice(0, indexAt(points, time + 0.0001))
}
