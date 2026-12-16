import { it, expect } from 'vitest'
import { LiveTrail } from '../liveTrail'
const ball = (x: number, y: number, chroma = 0.82) => ({ x, y, chroma, area: 37, score: 0.78 })
it('locks on a moving ball and follows a shallow curve past a brighter stationary object', () => {
  const live = new LiveTrail()
  const result = Array.from({ length: 9 }, (_, i) =>
    live.push(
      {
        time: i * 0.05,
        balls: [],
        motion: 0,
        colors: [ball(0.87, 0.19, 0.95), ball(0.25 + i * 0.029, 0.52 - 0.01 * i + i * i * 0.0007)],
      },
      1.5,
    ),
  )
  expect(result[0]).toEqual([])
  expect(result[6].length).toBeGreaterThan(4)
  expect(result[8].slice(-1)[0].x).toBeCloseTo(0.25 + 0.029 * 8)
  expect(live.push({ time: 0.85, balls: [], motion: 0, colors: [ball(0.4, 0.4)] }, 1.5)).toEqual([])
})
it('suppresses background motion during a pan and single-frame colour flashes', () => {
  const live = new LiveTrail()
  for (let i = 0; i < 18; i++) {
    const trail = live.push(
      {
        time: i * 0.06,
        balls: [],
        motion: 0,
        pan: { x: -0.018, y: 0.003 },
        colors: [ball(0.7 - i * 0.018, 0.23 + i * 0.003), ...(i === 2 || i === 12 ? [ball(0.4, 0.3)] : [])],
      },
      0.75,
    )
    expect(trail).toEqual([])
  }
})

it('does not draw a path on a running player’s head', () => {
  const live = new LiveTrail()
  for (let i = 0; i < 15; i++) {
    const point = ball(0.9 - 0.02 * i, 0.33 + 0.003 * i)
    const landmarks = Array.from({ length: 33 }, () => ({ ...point, visibility: 0.95 }))
    expect(live.push({ time: i / 20, motion: 0, balls: [], colors: [point], landmarks }, 0.7)).toHaveLength(0)
  }
})
