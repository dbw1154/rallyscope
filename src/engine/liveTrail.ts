import type { Point2D } from '../types/analysis'
import { nearFace } from './ballTracker'
import type { ScanFrame } from './scan'
import { distance } from './pathFit'

type Spot = Point2D & { time: number; hue: number; area: number }
type Trail = { points: Spot[]; score: number }
const last = (row: Spot[]) => row[row.length - 1]

// A small set of competing motion tracks is enough for the live preview.
// Work in the current camera frame so background dots cannot "fly" when
// the phone pans. The slower calibrated fit runs only on recorded footage.
export class LiveTrail {
  private tracks: Trail[] = []
  clear() {
    this.tracks = []
  }
  push(f: ScanFrame, ratio: number): Point2D[] {
    const now = f.time
    const recent = this.tracks.filter((t) => now - last(t.points).time <= 0.145)
    const pan = f.pan
    if (pan)
      for (const t of recent) t.points = t.points.map((p) => ({ ...p, x: p.x + pan.x, y: p.y + pan.y }))
    const options = [...(f.colors ?? []), ...f.balls]
      .filter(
        (p) =>
          p.area >= 3 &&
          p.area < 190 &&
          !nearFace(p, f.landmarks, ratio) &&
          (((p.chroma ?? 0) > 0.295 && p.score > 0.25) || (p.score > 0.68 && p.area < 32)),
      )
      .slice(0, 12)
    const next: Trail[] = []
    for (const p of options) {
      if (next.some((t) => distance(last(t.points), p, ratio) < 0.006)) continue
      const spot = { x: p.x, y: p.y, hue: p.chroma ?? 0, area: p.area, time: now }
      const base = 0.25 + p.score * 0.55 + spot.hue
      let best: Trail = { score: base, points: [spot] }
      for (const t of recent) {
        const a = last(t.points),
          b = t.points[t.points.length - 2]
        const dt = now - a.time,
          jump = distance(a, spot, ratio)
        if (
          dt < 0.01 ||
          jump < 0.003 ||
          jump > Math.min(0.22, dt * 3.8) ||
          p.area > 6 * a.area + 10 ||
          a.area > 6 * p.area + 10
        )
          continue
        let fit = 0.62
        if (b) {
          const step = dt / (a.time - b.time)
          const error = distance({ x: a.x + (a.x - b.x) * step, y: a.y + (a.y - b.y) * step }, spot, ratio)
          const limit = 0.006 + dt * 0.18 + jump * 0.37
          if (error > limit) continue
          fit = 1 - error / limit
        }
        const score = t.score * 0.82 + base + fit - 0.9 * dt
        if (score > best.score) best = { points: [...t.points.slice(-8), spot], score }
      }
      next.push(best)
    }
    this.tracks = [...next, ...recent.filter((t) => last(t.points).time < now)]
      .sort((a, b) => b.score - a.score)
      .slice(0, 24)
    const choice = this.tracks.find(({ points: r }) => {
      const p = last(r)
      return (
        r.length >= 3 &&
        now - p.time < 0.089 &&
        distance(r[0], p, ratio) > 0.027 &&
        (r.filter((pt) => pt.hue > 0.28).length >= 2 || r.length >= 5)
      )
    })
    return choice?.points ?? []
  }
}
