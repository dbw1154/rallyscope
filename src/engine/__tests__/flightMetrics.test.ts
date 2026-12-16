import { expect, it } from 'vitest'
import { fitVerticalMotion, estimateShotMetrics } from '../physics'
import { projectCourtToImage, DEFAULT_COURT_CALIBRATION as cal } from '../homography'
import { speedAt, flightAt } from '../trace'

const launch = { x: 3.6, y: 23 }
const landing = { x: 5.4, y: 2 }
const ratio = 1.6
const t = 1.02
const point = (u: number, g: number, noise = 0) => {
  const f = u * (1.2 - 0.2 * u)
  const y = launch.y + (landing.y - launch.y) * f
  const xy = projectCourtToImage({ x: launch.x + f * (landing.x - launch.x), y }, cal)
  const scale =
    ((projectCourtToImage({ x: 8.23, y }, cal).x - projectCourtToImage({ x: 0, y }, cal).x) * ratio) / 8.23
  const h = (1 - u) * (1.1 + 0.5 * t * t * u * g)
  return { ...xy, y: xy.y - h * scale + noise, visible: true, time: t * u }
}
const drive = (g: number, projected = false, bad = false) => {
  const track = Array.from({ length: 22 }, (_, i) =>
    point((i + 1) / 24, g, bad ? (i % 2 ? -1 : 1) * 0.02 : 0),
  )
  const vertical = fitVerticalMotion(track, 0, t, launch, landing, cal, ratio)
  return estimateShotMetrics({
    contactCourt: launch,
    landingCourt: landing,
    flightDurationSec: t,
    vertical,
    shotType: 'forehand',
    projected,
  })
}

it('uses visible curvature and drag for a bounded topspin range, never launch speed alone', () => {
  const low = drive(10.8),
    high = drive(12.8),
    rough = drive(12.8, true)
  expect(high.spinMinRpm).toBeGreaterThan(low.spinMinRpm)
  expect(high.spinMaxRpm).toBeGreaterThan(high.spinMinRpm)
  expect(rough.spinMaxRpm - rough.spinMinRpm).toBeGreaterThan(high.spinMaxRpm - high.spinMinRpm)
  expect(high.spinMaxRpm % 100).toBe(0)
  expect(drive(8.25).spinMaxRpm).toBeNaN()
  expect(drive(12.8, false, true).spinMaxRpm).toBeNaN()
  const flat = estimateShotMetrics({
    contactCourt: launch,
    landingCourt: landing,
    flightDurationSec: t,
    shotType: 'forehand',
  })
  expect(flat.spinMinRpm).toBeNaN()
  expect(flat.apexHeightM).toBeNaN()
})
it('requires real observations on both sides of the arc and a stable viewpoint', () => {
  const track = Array.from({ length: 22 }, (_, i) => ({ ...point((i + 1) / 24, 12.8), visible: i < 9 }))
  const vertical = fitVerticalMotion(track, 0, t, launch, landing, cal, ratio)
  const result = estimateShotMetrics({
    contactCourt: launch,
    landingCourt: landing,
    flightDurationSec: t,
    shotType: 'forehand',
    vertical,
  })
  expect(result.spinMaxRpm).toBeNaN()
  expect(fitVerticalMotion(track, 0, t, launch, landing, { ...cal, mode: 'free' }, ratio)).toBeUndefined()
})
it('keeps the HUD, clearance and landing synchronized to a single flight', () => {
  const m = drive(12.8),
    f = m.flight!
  expect(speedAt(f, 0)).toBe(m.exitSpeedKmh)
  expect(speedAt(f, t)).toBeLessThan(m.exitSpeedKmh)
  expect(flightAt(f, t).y).toBeCloseTo(0, 6)
  expect(flightAt(f, f.initialVy / f.acceleration).y).toBeCloseTo(m.apexHeightM, 1)
  expect(f.netSec).toBeGreaterThan(0)
  expect(f.netSec).toBeLessThan(t)
  expect(speedAt(f, t + 0.01)).toBeUndefined()
  expect(m.netClearanceCm).toBeCloseTo((flightAt(f, f.netSec!).y - f.netHeightM! - 0.033) * 100, 0)
})
