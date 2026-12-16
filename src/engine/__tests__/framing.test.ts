import { it, expect } from 'vitest'
import { frameCrop } from '../framing'

it('shifts a close-up back inside the frame at the baseline and both sidelines', () => {
  for (const x of [0, 0.87]) {
    const target = { x, y: 0.73, w: 0.13, h: 0.27 }
    const { z, left, top } = frameCrop(target, target, 1280, 720)
    expect(top).toBeLessThanOrEqual(0)
    expect(720 * z + top).toBeGreaterThanOrEqual(359.999)
    expect(left).toBeLessThanOrEqual(0)
    expect(1280 * z + left).toBeGreaterThanOrEqual(479.999)
    expect(1280 * z * x + left).toBeGreaterThanOrEqual(-0.001)
    expect((x + 0.13) * 1280 * z + left).toBeLessThanOrEqual(480.001)
  }
})
it('fills a landscape panel on a phone pan where the subject still fits', () => {
  const view = { x: 0.05, y: 0.14, w: 0.94, h: 0.65 },
    target = { x: 0.6, y: 0.29, w: 0.39, h: 0.43 }
  const { z, left, top } = frameCrop(view, target, 720, 1120)
  expect(z * 720).toBeGreaterThanOrEqual(479.999)
  expect(left).toBeLessThanOrEqual(0)
  expect(top + target.y * 1120 * z).toBeGreaterThanOrEqual(0)
  expect(top + (target.y + target.h) * 1120 * z).toBeLessThanOrEqual(360)
})
it('keeps the whole player visible when a portrait video cannot fill the panel', () => {
  const target = { x: 0.15, y: 0.05, w: 0.82, h: 0.91 }
  const { z, left, top } = frameCrop(target, target, 720, 1280)
  expect(top + 0.05 * 1280 * z).toBeGreaterThanOrEqual(0)
  expect(top + 0.96 * 1280 * z).toBeLessThanOrEqual(360)
  expect(left * 2 + 720 * z).toBeCloseTo(480)
})
it('keeps a stable camera over a stroke while players stay inside the safe area', () => {
  const view = { x: 0.43, y: 0.35, w: 0.16, h: 0.27 }
  const a = frameCrop(view, { ...view, x: 0.44, w: 0.1 }, 1280, 720)
  const b = frameCrop(view, { ...view, x: 0.48, w: 0.1 }, 1280, 720)
  expect(a).toEqual(b)
})
