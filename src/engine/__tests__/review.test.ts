import { describe, expect, it } from 'vitest'
import { detectBallInFrame, LiveSessionRecorder, DEFAULT_COURT_CALIBRATION } from '../index'
import { createDemoSession } from '../../data/demoSession'

function pixels(cx: number) {
  const width = 640,
    height = 400,
    data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const x = i % width,
      y = Math.floor(i / width)
    const hit = Math.abs(x - cx) < 2 && Math.abs(y - 124) < 2
    data.set(hit ? [205, 214, 182, 255] : [90, 102, 125, 255], i * 4)
  }
  return { data, width, height } as ImageData
}

describe('practice footage regression', () => {
  it('finds tiny desaturated moving balls and ignores identical frames', () => {
    expect(detectBallInFrame(pixels(251), pixels(263), null)?.point.x).toBeCloseTo(0.393, 2)
    expect(detectBallInFrame(pixels(251), pixels(251), null)).toBeNull()
  })
  it('does not score a still wall, or manufacture speed and a landing', () => {
    const r = new LiveSessionRecorder()
    for (let i = 0; i < 150; i++) r.addFrame(i / 10, [])
    const result = r.stop()
    expect(result.shots).toHaveLength(0)
    expect(result.summary.maxExitSpeedKmh).toBe(0)
  })
  it('keeps poses during the entire rally, with no invented flight for a dry swing', () => {
    const r = new LiveSessionRecorder(DEFAULT_COURT_CALIBRATION)
    const pose = createDemoSession().shots[0].poseFrames[4].landmarks
    for (let i = 0; i < 130; i++) r.addFrame(i / 10, pose, null, i === 34 || i === 102 ? 14 : 0)
    const session = r.stop()
    expect(session.shots.length).toBe(2)
    expect(session.timeline?.some((f) => f.time === 7)).toBe(true)
    expect(session.shots[0].trajectory.length).toBe(0)
    expect(session.shots[0].landingSource).toBe('none')
    expect(session.shots[0].metrics.exitSpeedKmh).toBeNaN()
    expect(session.summary.maxExitSpeedKmh).toBe(0)
  })
  it('keeps the start of long recordings', () => {
    const r = new LiveSessionRecorder()
    for (let i = 0; i < 4800; i++) r.addFrame(i / 16, [], null, i === 32 || i === 4780 ? 15 : 0)
    expect(r.stop().shots.map((s) => s.contactTime)).toEqual([2, 4780 / 16])
  })
})
