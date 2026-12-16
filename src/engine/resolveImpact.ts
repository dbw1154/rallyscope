import type { BallPoint, Point2D } from '../types/analysis'
import { nearFace } from './ballTracker'
import type { ScanFrame } from './scan'
import { distance } from './pathFit'

type Sample = BallPoint & { strength: number; quality: number; face: boolean }
type Step = { time: number; points: Sample[] }
const last = <T>(items: T[]) => items[items.length - 1]
const sample = ({ x, y, time }: BallPoint): BallPoint => ({ x, y, time, visible: true })
const predict = (a: BallPoint, b: BallPoint, time: number) => {
  const u = (time - a.time) / (b.time - a.time)
  return { x: a.x + u * (b.x - a.x), y: a.y + u * (b.y - a.y) }
}

// If the ball is hidden by the player near impact, starting at the wrist and
// tracking backwards can fail. Follow an early colour track forwards instead.
// A weak motion point is admissible only on a well established path, and a
// bounce requires a subsequent coloured point still moving along the same axis.
function recoverArrival(rows: Step[], end: BallPoint, contact: number, ratio: number): BallPoint[] {
  let best: Sample[] = [],
    value = 0
  const strong = (p: Sample) => p.strength >= 0.42 && p.quality >= 0.29
  const seeds = rows.map((r) => r.points.filter(strong).slice(0, 12))
  for (const [i, row] of rows.entries()) {
    if (row.time > contact - 0.19) break
    for (const a of seeds[i]) {
      if (distance(a, end, ratio) < 0.115) continue
      for (let j = i + 1; j <= i + 2 && j < rows.length; j++)
        for (const b of seeds[j]) {
          const start = b.time - a.time
          if (start < 0.012 || start > 0.092) continue
          let vx = (b.x - a.x) / start,
            vy = (b.y - a.y) / start
          const speed = Math.hypot(vx * ratio, vy)
          if (speed < 0.24 || speed > 2.55 || distance(b, end, ratio) >= distance(a, end, ratio)) continue
          const path = [a, b]
          let bounced = false,
            support = 2
          for (let k = j + 1; k < rows.length && rows[k].time < contact - 0.014; k++) {
            const p = last(path),
              dt = rows[k].time - p.time
            if (dt > 0.144) break
            if (dt < 0.009) continue
            const limit = 0.005 + 0.24 * dt + 0.45 * dt * dt
            let hit: Sample | undefined,
              score = 0,
              turn = false
            for (const q of rows[k].points) {
              const hx = ((q.x - p.x) * ratio) / dt,
                hy = (q.y - p.y) / dt
              const dx = Math.abs(hx - vx * ratio) * dt,
                dy = Math.abs(hy - vy) * dt
              if (dx > limit || Math.hypot(hx, hy) < 0.135) continue
              const rebound: boolean =
                !bounced &&
                support >= 4 &&
                vy > 0.29 &&
                hy < -0.1 &&
                hy > -1.55 * vy &&
                Math.abs(hx) > 0.13 &&
                hx * vx > 0 &&
                strong(q) &&
                dy > limit
              if (!rebound && Math.hypot(dx, dy) > limit) continue
              if (!strong(q) && (support < 4 || dt > 0.075 || q.quality < 0.23 || p.strength < 0.2)) continue
              const rank =
                q.strength + q.quality * 0.45 + 0.52 - ((dx + (rebound ? 0.2 * limit : dy)) * 0.42) / limit
              if (rank > score) {
                hit = q
                score = rank
                turn = rebound
              }
            }
            if (!hit) continue
            vx = 0.23 * vx + (0.77 * (hit.x - p.x)) / dt
            vy = turn ? (hit.y - p.y) / dt : 0.23 * vy + (0.77 * (hit.y - p.y)) / dt
            if (turn) bounced = true
            if (strong(hit)) support++
            path.push(hit)
          }
          if (!strong(last(path))) path.pop()
          if (path.filter((p) => p.face).length >= Math.max(3, path.length * 0.34)) continue
          const tail = last(path)
          if (
            support < 5 ||
            tail.time < contact - 0.175 ||
            tail.time - a.time < 0.12 ||
            distance(a, tail, ratio) < 0.095
          )
            continue
          const dist = distance(tail, end, ratio)
          if (dist > 0.245 || dist > distance(a, end, ratio) * 0.75) continue
          const confidence = support + path.length * 0.25 - 4 * dist
          if (confidence > value) {
            best = path
            value = confidence
          }
        }
    }
  }
  return best.map(sample)
}

// Work in a common camera coordinate system. The racket, wrist and ball
// often overlap in the two frames either side of a strike. Only take a
// point from a gap when the approach AND the departure support it.
export function resolveImpact(
  before: BallPoint[],
  after: BallPoint[],
  frames: ScanFrame[],
  contact: number,
  ratio: number,
  panAt: (time: number) => Point2D,
) {
  if (after.length < 3 || after[0].time > contact + 0.19) return
  const recover = before.length === 0
  if (!recover && (before.length < 3 || last(before).time < contact - 0.16)) return
  const begin = recover ? contact - 0.74 : last(before).time - 0.002
  const rows: Step[] = frames
    .filter((f) => f.time >= begin && f.time <= contact + 0.24)
    .map((f) => {
      const pan = panAt(f.time)
      return {
        time: f.time,
        points: [...(f.colors ?? []), ...f.balls]
          .filter((q) => q.area >= 6 && q.area <= 285 && q.score >= 0.17)
          .map((q) => ({
            time: f.time,
            x: q.x - pan.x,
            y: q.y - pan.y,
            strength: q.chroma ?? 0,
            face: recover && nearFace(q, f.landmarks, ratio),
            quality: q.score,
          })),
      }
    })
  if (!rows.length) return
  if (recover) before.push(...recoverArrival(rows, after[0], contact, ratio))
  if (before.length < 3) return
  const find = (p: BallPoint) =>
    rows.find((r) => Math.abs(p.time - r.time) < 0.001)?.points.find((q) => distance(q, p, ratio) < 0.002)
  // A low ball can bounce just before a two-handed return. A weak
  // motion-only dot is allowed at the vertex if a coloured point follows
  // with the same horizontal velocity, reversing the vertical velocity.
  const a = last(before),
    b = before[before.length - 2],
    end = after[0]
  const gap = end.time - a.time
  if (gap > 0.145 && gap < 0.31 && a.time - b.time < 0.096 && a.y - b.y > 0.016) {
    const speed = ((a.x - b.x) * ratio) / (a.time - b.time)
    const options = rows.filter((f) => f.time > a.time + 0.01 && f.time < contact - 0.009)
    let win = 0,
      pair: BallPoint[] = []
    for (const f of options) {
      const expected = predict(b, a, f.time)
      for (const p of f.points) {
        const error = distance(expected, p, ratio)
        if (p.y - a.y < 0.012 || error > 0.015 || p.time - a.time > 0.065) continue
        for (const next of options) {
          const dt = next.time - p.time
          if (dt < 0.012 || dt > 0.058) continue
          for (const q of next.points) {
            const dv = Math.abs(speed - ((q.x - p.x) * ratio) / dt)
            if (q.strength < 0.264 || dv > 0.32 || p.y - q.y < 0.006 || p.y - q.y > dt * 1.7) continue
            if ((q.x - p.x) * (end.x - q.x) >= 0 || end.y >= q.y || distance(q, end, ratio) > 0.26) continue
            const score = p.quality + q.quality + q.strength - error * 12 - dv * 0.6
            if (score > win) {
              pair = [sample(p), sample(q)]
              win = score
            }
          }
        }
      }
    }
    before.push(...pair)
  }
  const origin = last(before)
  if (after[0].time - origin.time > 0.205) return
  // Very low-chroma edge on a shirt in the first frame, followed by a gap.
  // Drop it only if a stronger alternative on the true corridor exists.
  const offLine = (p: BallPoint, a: BallPoint, b: BallPoint) => {
    const x = (b.x - a.x) * ratio,
      y = b.y - a.y
    return Math.abs(x * (p.y - a.y) - y * (p.x - a.x) * ratio) / Math.max(0.001, Math.hypot(x, y))
  }
  const from = after[0],
    to = after[1]
  if (
    to.time - from.time > 0.055 &&
    from.time - contact < 0.05 &&
    Math.abs(to.time - origin.time) < 0.19 &&
    (find(from)?.strength ?? 1) < 0.18 &&
    offLine(from, origin, to) > 0.016
  ) {
    if (
      rows.some(
        (f) =>
          f.time > from.time &&
          f.time < to.time &&
          f.points.some(
            (p) =>
              p.strength > 0.38 &&
              offLine(p, origin, to) < 0.012 &&
              distance(p, predict(origin, to, p.time), ratio) < 0.036,
          ),
      )
    )
      after.shift()
  }
  // Look for isolated points on the moving arm that make a V in an
  // otherwise smooth upward launch. Leave true extrema and tail points.
  for (let i = 1; i + 1 < after.length && after[i].time < contact + 0.185; i++) {
    const p = after[i],
      l = after[i - 1],
      r = after[i + 1]
    if (r.time - l.time > 0.183 || r.y >= p.y || p.y >= l.y || offLine(p, l, r) < 0.014) continue
    if ((find(p)?.strength ?? 1) < 0.5 && l.y - r.y > 0.023) {
      after.splice(i--, 1)
    }
  }
  for (const row of rows) {
    if (row.time < contact - 0.015) continue
    const i = after.findIndex((p) => p.time > row.time - 0.001)
    if (i < 0 || row.time >= after[i].time - 0.001) continue
    const l = i === 0 ? origin : after[i - 1],
      r = after[i]
    const dt = r.time - l.time
    if (dt < 0.026 || dt > 0.205 || row.time - l.time < 0.004 || distance(l, r, ratio) < 0.013) continue
    // Perspective makes the horizontal departure faster near the player.
    const u = (row.time - l.time) / dt
    const expected = predict(l, r, l.time + dt * u * (1 + 0.24 * (1 - u)))
    let best = 0.21,
      hit: BallPoint | undefined
    for (const p of row.points) {
      if (p.strength < 0.37 || offLine(p, l, r) > 0.011 + 0.032 * dt) continue
      const err = distance(p, expected, ratio)
      if (err > 0.009 + 0.115 * dt || p.y > Math.max(l.y, r.y) + 0.005) continue
      const score = p.strength + 0.3 * p.quality - err * 12
      if (score > best) {
        hit = sample(p)
        best = score
      }
    }
    if (hit) after.splice(i, 0, hit)
  }
  // A motion edge on the torso can precede the first saturated return by
  // one frame. Require the recovered approach and the next observation to
  // bracket it tightly, with a change in horizontal direction at the racket.
  if (recover && after.length >= 3) {
    const p = after[0],
      q = after[1],
      prev = before[before.length - 2]
    if (
      q.time - origin.time < 0.18 &&
      q.time - p.time < 0.06 &&
      (find(origin)?.strength ?? 0) > 0.38 &&
      (find(p)?.strength ?? 1) < 0.16 &&
      (find(q)?.strength ?? 0) > 0.3 &&
      (origin.x - prev.x) * (q.x - origin.x) < 0 &&
      distance(p, predict(origin, q, p.time), ratio) > 0.022
    )
      after.shift()
  }
}
