import { expect, it } from 'vitest'
import { createDemoSession } from '../../data/demoSession'
import { addTrainingContext } from '../coachingEngine'
import { makeSession, revise } from '../timeline'
import type { Scan } from '../scan'

it('prioritizes an actionable intervention linked to that shot and its measurements', () => {
  const shots = createDemoSession().shots
  const s = shots[0]
  s.metrics.netClearanceCm = 18
  s.landingSource = 'projected'
  s.landingCourt = { x: 3, y: 3 }
  const original = s.coaching.headline
  addTrainingContext(shots)
  expect(s.coaching.headline).not.toEqual(original)
  expect(s.coaching.headline).toContain('网')
  expect(s.coaching.subtext).toContain('18')
  expect(s.coaching.detailPoints.join('')).toContain('中位')
  expect(s.coaching.focus).toBe('followThrough')
  expect(s.coaching.drillSuggestion).toContain('5')
})

it('never invents speed or depth from hand-entered regions and keeps user edits after recalibration', () => {
  const demo = createDemoSession(),
    shot = demo.shots[0]
  const scan: Scan = {
    duration: demo.duration,
    width: 960,
    height: 600,
    model: 'ready',
    decoder: 'test',
    elapsedMs: 0,
    sounds: [],
    frames: shot.poseFrames.map((f) => ({ time: f.time, landmarks: f.landmarks, motion: 0, balls: [] })),
  }
  const event = {
    time: shot.contactTime,
    source: 'manual' as const,
    strength: 1,
    placed: { x: 4, y: 3 },
    type: 'forehand' as const,
  }
  const session = makeSession(scan, { ...demo.courtCalibration, mode: 'free' }, 'upload', 'blob:local', [
    event,
  ])
  expect(session.shots[0].landingSource).toBe('placed')
  expect(session.shots[0].metrics.exitSpeedKmh).toBeNaN()
  expect(session.shots[0].metrics.distanceFromBaselineM).toBeNaN()
  expect(JSON.stringify(session.shots[0].coaching)).not.toContain('NaN')
  const update = revise(
    { ...session, courtCalibration: { ...demo.courtCalibration, mode: 'baseline' } },
    [event],
    scan,
  )
  expect(update.id).toBe(session.id)
  expect(update.videoUrl).toBe('blob:local')
  expect(update.shots[0].contactTime).toBe(shot.contactTime)
  expect(update.shots[0].landingSource).not.toBe('placed')
})
