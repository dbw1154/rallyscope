import { describe, expect, it } from 'vitest'
import { ballColors } from '../ballTracker'
import type { ScanFrame } from '../scan'
import { flightFor } from '../flight'
import { DEFAULT_COURT_CALIBRATION } from '../homography'
import { trimStationary } from '../evidence'
import { estimateShotMetrics } from '../physics'
import { traceFor, tracePoint, speedAt, flightAt } from '../trace'
import type { BallPoint, PoseLandmark } from '../../types/analysis'
const cal = { ...DEFAULT_COURT_CALIBRATION, mode: 'free' as const }
const body: PoseLandmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.51, visibility: 1 }))
const dot = (x: number, y: number) => ({ x, y, area: 57, score: 0.84, chroma: 0.83 })
const frame = (i: number): ScanFrame => ({ time: i / 30, balls: [], motion: 0 })
describe('ball overlay in video time', () => {
  it('finds a coloured ball touching the screen edge without treating the frame border as its centre', () => {
    const width = 480,
      height = 360,
      data = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const ball = Math.hypot(x - 477, y - 191) < 7
        data.set(ball ? [187, 205, 35, 255] : [65, 118, 147, 255], (y * width + x) * 4)
      }
    const dots = ballColors({ data, width, height } as ImageData)
    expect(dots).toHaveLength(1)
    expect(dots[0].x).toBeGreaterThan(0.98)
    expect(dots[0].y * height).toBeCloseTo(191, -1)
  })
  it('keeps short, fast departures at the edge when a coherent approach reaches the same contact', () => {
    const frames = Array.from({ length: 18 }, (_, i) => {
      const u = i - 12
      const f = frame(i)
      f.colors = [dot(0.43, 0.59)]
      if (u >= -10 && u <= 2)
        f.colors.push(dot(u < 0 ? 0.72 - 0.016 * u : 0.72 + 0.123 * u, 0.5 - 0.028 * u + u * u * 0.0009))
      return f
    })
    const hit = flightFor(frames, 0.4, body, cal, 0.72)
    expect(hit.trajectory.some((p) => p.time > 0.45 && p.x > 0.94)).toBe(true)
    expect(hit.landingSource).toBe('none')
    const trace = traceFor(hit, frames, 0.4, body[16], 0.72, true)
    expect(trace.segments.some((s) => s.part === 'incoming')).toBe(true)
    expect(trace.segments.some((s) => s.part === 'outgoing')).toBe(true)
  })
  it('reprojects the whole trace with a moving camera and interpolates at the precise media time', () => {
    const frames = Array.from({ length: 13 }, (_, i) => ({ ...frame(i), pan: { x: -0.019, y: 0.004 } }))
    const trajectory = frames.map((f, i) => ({
      time: f.time,
      x: 0.37 + i * 0.013,
      y: 0.65 - i * 0.02 + i * i * 0.00053,
      visible: true,
    }))
    const trace = traceFor({ trajectory }, frames, 0, body[16], 0.7, true)
    const now = tracePoint(trace, 0.15)
    expect(now?.x).toBeCloseTo(0.37 + 0.013 * 4.5, 2)
    expect(now?.y).toBeCloseTo(0.65 - 0.02 * 4.5 + 4.5 * 4.5 * 0.00053, 2)
    const shifted = tracePoint(trace, 0.15, 0.25)
    expect(shifted!.x - now!.x).toBeCloseTo(-0.019 * 3, 3)
    expect(tracePoint(trace, 0.6)).toBeUndefined()
  })
  it('smooths single-frame noise and missing points without drawing across a long unobserved gap', () => {
    const trajectory: BallPoint[] = Array.from({ length: 32 }, (_, i) => ({
      time: i / 30,
      x: 0.32 + 0.01 * i + (i === 6 ? 0.02 : 0),
      y: 0.57 - 0.021 * i + i * i * 0.00077,
      visible: i !== 4,
    })).filter((_, i) => i < 11 || i > 22)
    const trace = traceFor({ trajectory }, [], 0, undefined, 1.55, false)
    expect(tracePoint(trace, 6 / 30)!.x).toBeCloseTo(0.38, 2)
    expect(tracePoint(trace, 4 / 30)!.y).toBeCloseTo(0.498, 2)
    expect(tracePoint(trace, 0.55)).toBeUndefined()
  })
  it('does not fill a missing flight with a speed or a path', () => {
    expect(traceFor({ trajectory: [] }, [frame(0)], 0, undefined, 1, false).segments).toEqual([])
    expect(speedAt(undefined, 0)).toBeUndefined()
  })
})

describe('motion continuity', () => {
  const point = (t: number, x: number, y: number) => ({ x, y, time: t / 30, visible: true })
  it('keeps the vertex of a low bounce even when the return continues downward on screen', () => {
    const approach = [0.26, 0.285, 0.322, 0.369, 0.431, 0.519, 0.532, 0.535, 0.541, 0.548].map((y, i) =>
      point(i, 0.55 + 0.006 * i, y),
    )
    const trace = traceFor({ trajectory: [], approach }, [], 10 / 30, undefined, 1.4, false)
    expect(trace.segments).toHaveLength(2)
    expect(tracePoint(trace, 5 / 30)?.y).toBeCloseTo(0.519, 3)
    expect(trace.segments[0].points.slice(-1)[0]).toEqual(trace.segments[1].points[0])
  })
  it('does not round off a turn or chase a spare ball after a long gap', () => {
    const motion = [0.5, 0.48, 0.464, 0.46, 0.467, 0.48, 0.497, 0.522].map((y, i) =>
      point(i, 0.75 + 0.007 * i, y),
    )
    const still = [0, 1, 2, 3, 4, 5].map((i) => point(11 + i, 0.82, 0.577 + 0.0002 * (i % 2)))
    expect(trimStationary([...motion, ...still], [], 0.7)).toEqual(motion)
    expect(trimStationary(motion, [], 0.7)).toEqual(motion)
  })
  it('uses a coloured return near the racket to reject an unrelated moving edge', () => {
    const approach = [0, 1, 2].map((i) => point(i, 0.61 - 0.05 * i, 0.5 + 0.02 * i))
    const trajectory = [
      point(3, 0.56, 0.45),
      point(6, 0.68, 0.44),
      point(7, 0.715, 0.422),
      point(8, 0.746, 0.412),
    ]
    const frames = Array.from({ length: 9 }, (_, i) => ({
      ...frame(i),
      balls: i === 3 ? [{ x: 0.56, y: 0.45, area: 25, score: 0.5 }] : [],
      colors:
        i === 5
          ? [dot(0.638, 0.462)]
          : [...approach, ...trajectory.slice(1)].filter((p) => p.time === i / 30).map((p) => dot(p.x, p.y)),
    }))
    const trace = traceFor({ trajectory, approach }, frames, 0.1, undefined, 0.75, true)
    expect(tracePoint(trace, 0.1)?.y).toBeGreaterThan(0.503)
    expect(tracePoint(trace, 5 / 30)?.y).toBeCloseTo(0.462, 2)
  })
  it('resolves a momentary occlusion with observed descent and rebound on both sides of impact', () => {
    const approach = [0, 1, 2].map((i) => point(i, 0.67 - 0.05 * i, 0.5 + 0.04 * i))
    const trajectory = [
      point(9, 0.67, 0.471),
      point(11, 0.741, 0.446),
      point(12, 0.774, 0.439),
      point(13, 0.806, 0.435),
    ]
    const frames = Array.from({ length: 14 }, (_, i) => ({
      ...frame(i),
      balls: i === 3 ? [{ x: 0.516, y: 0.619, score: 0.41, area: 96 }] : [],
      colors: i === 4 ? [dot(0.465, 0.588)] : i === 5 ? [dot(0.511, 0.56)] : [],
    }))
    const trace = traceFor({ trajectory, approach }, frames, 5 / 30, undefined, 0.68, true)
    expect(tracePoint(trace, 3 / 30)?.y).toBeCloseTo(0.619, 2)
    expect(tracePoint(trace, 5 / 30)?.x).toBeCloseTo(0.511, 2)
    const empty = traceFor({ trajectory, approach }, [], 5 / 30, undefined, 0.68, true)
    expect(tracePoint(empty, 5 / 30)).toBeUndefined()
  })
  it('estimates speed only during flight and never shows net clearance for a short bounce', () => {
    const metrics = estimateShotMetrics({
      contactCourt: { x: 6, y: 23.2 },
      landingCourt: { x: 2, y: 13.2 },
      flightDurationSec: 0.72,
      vertical: { height: 1.1, acceleration: 12 },
      shotType: 'forehand',
    })
    const f = metrics.flight!
    expect(speedAt(f, 0)).toBe(metrics.exitSpeedKmh)
    expect(flightAt(f, f.durationSec).y).toBeCloseTo(0, 4)
    expect(speedAt(f, -0.1)).toBeUndefined()
    expect(speedAt(f, 0.73)).toBeUndefined()
    expect(f.netSec).toBeUndefined()
    expect(metrics.netClearanceCm).toBeNaN()
  })
})
describe('local path corrections', () => {
  it('follows the marked pixel exactly on a moving camera and leaves unrelated times alone', () => {
    const frames = Array.from({ length: 33 }, (_, i) => ({ ...frame(i), pan: { x: 0.012, y: -0.002 } }))
    const trajectory = frames.map((f, i) => ({
      x: 0.23 + 0.019 * i,
      y: 0.44 + 0.0002 * i * i,
      time: f.time,
      visible: true,
    }))
    const mark = { x: 0.4, y: 0.51, time: 0.4 }
    const raw = traceFor({ trajectory }, frames, 0, undefined, 0.8, true)
    const adjusted = traceFor({ trajectory }, frames, 0, undefined, 0.8, true, [mark])
    expect(tracePoint(adjusted, 0.4)).toMatchObject(mark)
    expect(tracePoint(adjusted, 0.96)).toEqual(tracePoint(raw, 0.96))
    expect(tracePoint(adjusted, 0.4, 0.5)?.x).toBeCloseTo(0.436)
    expect(trajectory[12].y).toBeCloseTo(0.4688)
  })
  it('preserves separate unobserved gaps, with no fictitious bounce from a user pin', () => {
    const marks = [
      { x: 0.2, y: 0.6, time: 1 },
      { x: 0.27, y: 0.57, time: 1.08 },
      { x: 0.62, y: 0.5, time: 1.75 },
    ]
    const trace = traceFor({ trajectory: [] }, [], 1, undefined, 0.72, true, marks)
    expect(tracePoint(trace, 1.04)?.x).toBeCloseTo(0.235)
    expect(tracePoint(trace, 1.34)).toBeUndefined()
    expect(tracePoint(trace, 1.75)?.x).toBe(0.62)
    expect(trace.segments.every((p) => p.part === 'outgoing')).toBe(true)
  })
})

describe('free-camera occlusion', () => {
  const ratio = 0.68
  const frames = Array.from({ length: 24 }, (_, i) => ({
    ...frame(i),
    pan: { x: 0.002, y: 0 },
    colors: [dot(0.12 + i * 0.002, 0.16)],
    balls: [] as ReturnType<typeof dot>[],
  }))
  const contact = 0.6
  const trajectory = frames
    .slice(19)
    .map((f, i) => ({ time: f.time, x: 0.53 + 0.052 * i, y: 0.5 - 0.04 * i, visible: true }))
  it('keeps an early approach across an occlusion and splits a low bounce before the return', () => {
    const flight = frames.map((f, i) => {
      const a = i - 2
      const strong = [0, 1, 2, 3, 4, 6, 10, 14].includes(a)
      const x = 0.963 - 0.03 * a - 0.00055 * a * a + 0.002 * i
      const y = a < 11 ? 0.4 + 0.01 * a + 0.001 * a * a : a === 11 ? 0.617 : 0.564
      const point = dot(x, y)
      const faint = a === 5 || a === 11
      return {
        ...f,
        colors: strong ? [...f.colors, point] : f.colors,
        balls: faint ? [{ ...point, chroma: 0.04, score: 0.39 }] : [],
      }
    })
    const tr = traceFor({ trajectory }, flight, contact, body[16], ratio, true)
    const inbound = tr.segments.filter((x) => x.part === 'incoming')
    expect(inbound.length).toBe(2)
    expect(tracePoint(tr, 4 / 30)?.x).toBeCloseTo(0.909, 1)
    expect(tracePoint(tr, 13 / 30)?.y).toBeCloseTo(0.617, 2)
    expect(tracePoint(tr, 16 / 30)?.y).toBeLessThan(0.59)
  })
  it('ignores a panning lamp, a departing streak and a ball lost well before impact', () => {
    for (const cut of [3, 8, 14]) {
      const scene = frames.map((f, i) => ({
        ...f,
        colors: [
          ...f.colors,
          dot(0.5 + 0.025 * i, 0.32 - i * 0.005),
          ...(i < Math.min(8, cut) ? [dot(0.94 - 0.023 * i, 0.35 + i * 0.018)] : []),
        ],
      }))
      const trace = traceFor({ trajectory }, scene, contact, body[16], ratio, true)
      expect(trace.segments.some((s) => s.part === 'incoming')).toBe(false)
    }
  })

  it('rejects a strong yellow region travelling with the face of a running player', () => {
    const scene = frames.map((f, i) => {
      const patch = dot(0.91 - 0.023 * i, 0.31 + 0.011 * i)
      const landmarks = body.map((p, index) =>
        index <= 10 ? { x: patch.x, y: patch.y, visibility: 0.99 } : p,
      )
      return { ...f, colors: [patch], landmarks }
    })
    const tr = traceFor({ trajectory }, scene, contact, body[16], ratio, true)
    expect(tr.segments.some((s) => s.part === 'incoming')).toBe(false)
  })
})
