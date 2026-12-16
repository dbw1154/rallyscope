import { expect, it } from 'vitest'
import { DEFAULT_COURT_CALIBRATION } from '../homography'
import { makeSession } from '../timeline'
import type { Scan } from '../scan'

const cal = { ...DEFAULT_COURT_CALIBRATION, mode: 'free' as const }

function sample(): Scan {
  return {
    width: 720,
    height: 1080,
    duration: 2,
    model: 'basic',
    decoder: 'test',
    elapsedMs: 200,
    sounds: [{ time: 1, strength: 5 }],
    frames: Array.from({ length: 48 }, (_, i) => {
      const t = i / 24 - 1
      const ball = {
        x: 0.35 + (t >= 0 ? 1.1 : -0.7) * t,
        y: 0.63 - Math.abs(t) * 0.54,
        area: 18,
        score: 0.88,
        chroma: 0.71,
      }
      const dots = Math.abs(t) < 0.42 ? [ball] : []
      return { time: 1 + t, motion: 0.017, balls: dots, colors: dots }
    }),
  }
}

it('keeps a reviewable low-confidence contact with real sound and ball evidence when the model is unavailable', () => {
  const session = makeSession(sample(), cal, 'upload')
  expect(session.shots).toHaveLength(1)
  const shot = session.shots[0]
  expect(shot.contactTime).toBe(1)
  expect(shot.typeUncertain).toBe(true)
  expect(shot.confidence).toBe('check')
  expect(shot.trace?.segments.some((s) => s.part === 'outgoing' && s.points.length > 4)).toBe(true)
  expect(shot.poseFrames).toHaveLength(0)
  expect(shot.metrics.exitSpeedKmh).toBeNaN()
})

it('does not invent contacts from audio alone, stationary balls, or an unrelated pose miss', () => {
  const clip = sample()
  expect(makeSession({ ...clip, model: 'ready' }, cal, 'upload').shots).toHaveLength(0)
  expect(makeSession({ ...clip, sounds: [] }, cal, 'upload').shots).toHaveLength(0)
  for (const f of clip.frames) {
    f.balls = [{ x: 0.5, y: 0.6, score: 0.88, area: 18, chroma: 0.7 }]
    f.colors = f.balls
  }
  expect(makeSession(clip, cal, 'upload').shots).toHaveLength(0)
  for (const f of clip.frames) f.balls = f.colors = []
  expect(makeSession(clip, cal, 'upload').shots).toHaveLength(0)
})

it('does not mark a one-way pass through the frame on a weak sound', () => {
  const clip = sample()
  clip.sounds = [{ time: 1, strength: 3.3 }]
  for (const f of clip.frames) if (f.time < 1) f.balls = f.colors = []
  expect(makeSession(clip, cal, 'upload').shots).toHaveLength(0)
})

it('rejects a swinging bright patch that returns to its origin without any incoming ball', () => {
  const clip = sample()
  clip.frames = Array.from({ length: 60 }, (_, i) => {
    const t = i / 30 - 1
    const dot = { x: 0.58 - 2 * t * (0.45 - t), y: 0.6 - 0.04 * t, score: 0.82, area: 20, chroma: 0.72 }
    const dots = t >= 0 && t <= 0.45 ? [dot] : []
    return { time: t + 1, motion: 0.011, colors: dots, balls: dots }
  })
  expect(makeSession(clip, cal, 'upload').shots).toHaveLength(0)
})
