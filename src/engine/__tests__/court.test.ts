import { it, expect } from 'vitest'
import { placeNumbers } from '../mapLabels'
import { autoCourt } from '../autoCourt'
import { projectCourtToImage } from '../homography'
import type { CourtCalibration } from '../../types/analysis'

function thinCourt(draw: boolean) {
  const width = 640,
    height = 424,
    data = new Uint8ClampedArray(width * height * 4)
  const cal: CourtCalibration = {
    mode: 'baseline',
    corners: [
      { x: 0.4, y: 0.29 },
      { x: 0.6, y: 0.29 },
      { x: 0.88, y: 0.76 },
      { x: 0.12, y: 0.76 },
    ],
  }
  for (let i = 0; i < data.length; i += 4) data.set([65, 101, 136, 255], i)
  const project = (x: number, y: number) => projectCourtToImage({ x, y }, cal)
  function dot(x: number, y: number) {
    const p = project(x, y)
    const i = 4 * (Math.round(p.y * height) * width + Math.round(p.x * width))
    data.set([131, 141, 151, 255], i)
  }
  if (draw) {
    for (const y of [0, 5.485, 18.285, 23.77]) for (let i = 0; i <= 900; i++) dot((8.23 * i) / 900, y)
    for (const x of [0, 8.23]) for (let i = 0; i <= 1400; i++) dot(x, (23.77 * i) / 1400)
  }
  return { width, height, data } as ImageData
}
it('finds locally contrasting thin court lines in a dim downsampled frame', () => {
  const cal = autoCourt(thinCourt(true))
  expect(cal?.mode).toBe('baseline')
  expect(cal!.corners[0].y).toBeCloseTo(0.29, 1)
  expect(cal!.corners[3].x).toBeCloseTo(0.12, 1)
})
it('keeps a blank frame or a single bright horizontal band uncalibrated', () => {
  const f = thinCourt(false)
  expect(autoCourt(f)).toBeNull()
  f.data.fill(236, 4 * 300 * f.width, 4 * 303 * f.width)
  expect(autoCourt(f)).toBeNull()
})
it('separates number labels on repeated landings without changing the measured coordinates', () => {
  const points = Array.from({ length: 26 }, (_, i) => ({ x: 120 + (i % 2), y: 39 + (i % 3) }))
  const copy = points.map((p) => ({ ...p }))
  const labels = placeNumbers(points, 248)
  expect(labels).toHaveLength(26)
  expect(points).toEqual(copy)
  for (let i = 0; i < labels.length; i++) {
    const a = labels[i]
    expect(a.x >= 10 && a.y >= 10 && a.x <= 230 && a.y <= 238).toBe(true)
    for (const b of labels.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(18)
  }
})
