import { describe, it, expect } from 'vitest'
import { createDemoSession } from '../../data/demoSession'
import type { CourtCalibration, PoseFrame } from '../../types/analysis'
import { flightFor } from '../flight'
import { projectCourtToImage } from '../homography'
import { findContacts, makeSession, poseAt, revise } from '../timeline'
import type { Scan, ScanFrame } from '../scan'

const cal: CourtCalibration = {
  mode: 'baseline',
  corners: [
    { x: 0.38, y: 0.27 },
    { x: 0.62, y: 0.27 },
    { x: 0.95, y: 0.82 },
    { x: 0.05, y: 0.82 },
  ],
}
const pose = createDemoSession().shots[0].poseFrames[3].landmarks.map((p) => ({ ...p, visibility: 1 }))
const base: Scan = {
  duration: 3,
  width: 1080,
  height: 720,
  frames: [],
  sounds: [],
  decoder: 'test',
  model: 'ready',
  elapsedMs: 0,
}
const empty = (time: number): ScanFrame => ({ time, motion: 0, balls: [] })
const dot = (x: number, y: number) => ({ x, y, score: 0.86, area: 12, chroma: 0.55 })

describe('trajectory evidence', () => {
  it('recovers a first bounce from foreshortened observations with gaps and clutter', () => {
    const target = projectCourtToImage({ x: 3.3, y: 4.5 }, cal)
    const z0 = 0.85,
      ratio = 1.5,
      span = (y: number) => 0.24 + (0.66 * (y - 0.27)) / 0.55
    const gain = span(z0) / span(target.y),
      scale = (span(z0) * ratio) / 8.23
    const body = pose.map((p) => ({ ...p }))
    body[16] = { x: 0.61, y: z0 - scale, visibility: 1 }
    for (let i = 27; i <= 32; i++) body[i] = { x: 0.56, y: z0 + 0.038, visibility: 1 }
    const frames = Array.from({ length: 49 }, (_, i) => {
      const t = i / 30,
        u = t / 1.2,
        s = u * (1.2 - 0.2 * u),
        w = (gain * s) / (1 + (gain - 1) * s)
      const gy = z0 + (target.y - z0) * w
      const x = u <= 1 ? 0.61 + (target.x - 0.61) * w : target.x - (t - 1.2) * 0.025
      const y =
        u <= 1
          ? gy - (scale * (1 - u) * (1 + 6 * 1.2 * t)) / (1 + (gain - 1) * s)
          : target.y - (t - 1.2) * 0.25
      return { ...empty(t), balls: [dot(0.31, 0.29), ...(i % 7 === 3 ? [] : [dot(x, y)])] }
    })
    const shot = flightFor(frames, 0, body, cal, ratio)
    expect(shot.landingSource).toBe('tracked')
    expect(shot.landingTime).toBeCloseTo(1.2, 1)
    expect(shot.landingCourt.y).toBeCloseTo(4.5, 1)
    expect(shot.trajectory.some((p) => !p.visible)).toBe(true)
    expect(shot.trajectory.at(-1)?.time).toBe(shot.landingTime)
    // Removing the actual impact frame must downgrade the result to a projection.
    for (let i = 34; i <= 38; i++) frames[i].balls = []
    const inferred = flightFor(frames, 0, body, cal, ratio)
    expect(inferred.landingSource).toBe('projected')
    expect(inferred.landingTime).toBeCloseTo(1.2, 1)
  })
  it('does not assign a bounce to a few high points or a stationary cluster', () => {
    const frames = Array.from({ length: 55 }, (_, i) => ({
      ...empty(i / 30),
      balls: [dot(0.45, 0.26), dot(0.455, 0.265), ...(i < 4 ? [dot(0.53, 0.72 - i * 0.055)] : [])],
    }))
    expect(flightFor(frames, 0, pose, cal, 1.5).landingSource).toBe('none')
  })
  it('compensates a pan and leaves distances uncalibrated', () => {
    const frames = Array.from({ length: 22 }, (_, i) => ({
      ...empty(i / 30),
      pan: { x: -0.027, y: 0 },
      balls: [dot(0.85 - 0.027 * i, 0.38)],
    }))
    const free: CourtCalibration = { ...cal, mode: 'free' }
    expect(flightFor(frames, 0, [], free, 0.7).trajectory).toHaveLength(0)
    for (const [i, f] of frames.entries())
      f.balls.push(dot(0.31 + 0.009 * i, 0.55 - i * 0.017 + i * i * 0.00065))
    const flight = flightFor(frames, 0, [], free, 0.7)
    expect(flight.trajectory.length).toBeGreaterThan(15)
    expect(flight.trajectory[0].x).toBeCloseTo(0.31, 3)
    expect(flight.landingSource).toBe('none')
    expect(flight.landingCourt.x).toBeNaN()
  })
})
describe('timing and edits', () => {
  it('requires a swing before accepting an isolated sound', () => {
    const frames = Array.from({ length: 39 }, (_, i) => ({ ...empty(i / 15), landmarks: pose }))
    expect(findContacts({ ...base, frames, sounds: [{ time: 1, strength: 8 }] }, cal)).toHaveLength(0)
  })
  it('interpolates only across short pose gaps and never freezes on the last pose', () => {
    const a: PoseFrame = { time: 1, landmarks: pose, wristTrail: [], phase: 'forward' }
    const b: PoseFrame = { ...a, time: 1.1, landmarks: pose.map((p) => ({ ...p, x: p.x + 0.05 })) }
    expect(poseAt([a, b], 1.05)?.landmarks[16].x).toBeCloseTo(pose[16].x + 0.025)
    expect(poseAt([a, b], 1.51)).toBeUndefined()
    expect(poseAt([a, { ...b, time: 2 }], 1.5)).toBeUndefined()
  })
  it('rebuilds corrections without retaining invented stats after the last deletion', () => {
    const scan = {
      ...base,
      frames: Array.from({ length: 45 }, (_, i) => ({ ...empty(i / 15), landmarks: pose })),
    }
    const session = makeSession(scan, cal, 'upload', 'blob:sample')
    const image = projectCourtToImage({ x: 2, y: 5 }, cal)
    const corrected = revise(
      session,
      [{ time: 1, source: 'manual', strength: 1, type: 'backhand', manual: { image, time: 2 } }],
      scan,
    )
    expect(corrected.summary.backhandCount).toBe(1)
    expect(corrected.shots[0].landingSource).toBe('manual')
    expect(corrected.shots[0].landingCourt.y).toBeCloseTo(5)
    expect(corrected.shots[0].metrics.spinMaxRpm).toBeNaN()
    const deleted = revise(corrected, [], scan)
    expect(deleted.shots).toHaveLength(0)
    expect(deleted.summary.maxExitSpeedKmh).toBe(0)
    expect(deleted.videoUrl).toBe('blob:sample')
  })
})

describe('motion cues for different camera views', () => {
  const shot = (
    o: { front?: boolean; occluded?: boolean; left?: boolean; low?: boolean; side?: boolean } = {},
  ) => {
    const frames = Array.from({ length: 42 }, (_, i) => {
      const l = pose.map((p) => ({ ...p })),
        wr = o.left ? 15 : 16
      l[11] = { x: o.side ? 0.5 : 0.45, y: 0.38, visibility: 1 }
      l[12] = { x: o.side ? 0.51 : 0.55, y: 0.38, visibility: 1 }
      l[23] = { x: o.side ? 0.5 : 0.47, y: 0.58, visibility: 1 }
      l[24] = { x: o.side ? 0.503 : 0.53, y: 0.58, visibility: 1 }
      l[wr] = {
        x: o.left ? 0.39 : 0.61,
        y: o.low ? 0.68 : i / 15 > 1.13 ? 0.32 : 0.52,
        visibility: o.occluded ? 0.1 : 1,
      }
      l[wr === 15 ? 16 : 15] = { x: 0.5, y: 0.55, visibility: 1 }
      if (o.front) for (const p of l) p.x = 1 - p.x
      return { ...empty(i / 15), landmarks: l }
    })
    return makeSession(
      { ...base, frames },
      { ...cal, mode: 'free', handedness: o.left ? 'left' : 'right' },
      'upload',
      undefined,
      [{ time: 1, source: 'sound', strength: 1 }],
    ).shots[0]
  }
  it('keeps the hitting side consistent across a camera reversal and either hand', () => {
    expect(shot().type).toBe('forehand')
    expect(shot({ front: true }).type).toBe('forehand')
    expect(shot({ front: true, left: true }).type).toBe('forehand')
    expect(shot({ side: true }).typeUncertain).toBe(true)
  })
  it('adapts phase feedback to measured wrist heights', () => {
    const normal = shot().coaching,
      low = shot({ low: true }).coaching
    expect(normal.phaseNotes?.followThrough).toContain('抬高')
    expect(low.phaseNotes?.contact).toContain('髋')
    expect(normal.phaseNotes?.contact).not.toBe(low.phaseNotes?.contact)
    expect(low.headline).toContain('低球')
  })
  it('does not prescribe a two-handed grip or claim a wrist height through occlusion', () => {
    const occluded = shot({ occluded: true, front: true }).coaching
    expect(occluded.headline).not.toContain('双手')
    expect(occluded.phaseNotes?.contact).toContain('核对')
  })
})
