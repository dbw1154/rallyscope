import type { BallPoint, FlightProfile, Point2D, ShotRecord, ShotTrace } from '../types/analysis'
import { resolveImpact } from './resolveImpact'
import type { ScanFrame } from './scan'
import { distance, interpolate, smoothArc } from './pathFit'

type Part = ShotTrace['segments'][number]['part']
type Flight = Pick<ShotRecord, 'trajectory' | 'approach' | 'landingTime' | 'landingImage' | 'landingSource'>
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const last = (list: BallPoint[]) => list[list.length - 1]
const mix = (a: number, b: number, u: number) => a + (b - a) * u
const shift = (p: BallPoint, q: Point2D, sign: number): BallPoint => ({
  ...p,
  x: p.x + sign * q.x,
  y: p.y + sign * q.y,
})
const origin = { x: 0, y: 0 }

export function cameraAt(trace: ShotTrace, t: number): Point2D {
  const a = trace.camera
  if (!a.length) return origin
  if (t <= a[0].time) return a[0]
  if (t >= last(a).time) return last(a)
  let lo = 0,
    hi = a.length - 1
  while (lo + 1 < hi) {
    const m = (lo + hi) >> 1
    if (a[m].time < t) lo = m
    else hi = m
  }
  const u = (t - a[lo].time) / (a[hi].time - a[lo].time)
  return { x: mix(a[lo].x, a[hi].x, u), y: mix(a[lo].y, a[hi].y, u) }
}

// Intersect the tracks adjacent to impact. Audio delay and motion blur can
// put contact between two exposed frames. Don't pull the ball to the wrist,
// or connect opposite sides of a long occlusion.
function joinAtImpact(
  before: BallPoint[],
  after: BallPoint[],
  time: number,
  wrist: Point2D | undefined,
  ratio: number,
) {
  if (after.length < 2) return
  const a = last(before),
    b = after[0],
    end = after[1]
  if (b.time - time > 0.155) return
  const velocity = (p: BallPoint, q: BallPoint) => {
    const dt = Math.max(0.005, q.time - p.time)
    return { x: (q.x - p.x) / dt, y: (q.y - p.y) / dt }
  }
  const from = (p: BallPoint, v: Point2D, dt: number) => ({ x: p.x + dt * v.x, y: p.y + dt * v.y })
  const out = velocity(b, end)
  if (!a || before.length < 2) {
    if (!wrist || b.time - time < 0.01 || b.time - time > 0.09) return
    const start = from(b, out, time - b.time)
    if (distance(start, wrist, ratio) < 0.24 && distance(start, b, ratio) < 0.15 && inFrame(start))
      after.unshift({ ...start, time, visible: false })
    return
  }
  const gap = b.time - a.time
  if (gap <= 0 || gap > 0.195 || time - a.time > 0.165 || distance(a, b, ratio) > 0.28) return
  const incoming = velocity(before[before.length - 2], a)
  const diff = from(b, out, -gap)
  const vx = (incoming.x - out.x) * ratio,
    vy = incoming.y - out.y
  const u = ((diff.x - a.x) * ratio * vx + (diff.y - a.y) * vy) / (vx * vx + vy * vy + 0.0001)
  const dt = clamp(u, 0, gap)
  const p = from(a, incoming, dt),
    q = from(b, out, dt - gap)
  const err = distance(p, q, ratio)
  if (err > 0.095 || (wrist && distance(p, wrist, ratio) > 0.335)) return
  if (dt < 0.007) {
    after.unshift(a)
    return
  }
  if (gap - dt < 0.007) {
    before.push(b)
    return
  }
  const hit = { x: mix(p.x, q.x, dt / gap), y: mix(p.y, q.y, dt / gap), time: a.time + dt, visible: false }
  if (!inFrame(hit)) return
  before.push(hit)
  after.unshift(hit)
}
function inFrame(p: Point2D) {
  return p.x >= 0 && p.y >= 0 && p.x <= 1 && p.y <= 1
}

// After the first bounce, only draw a return when actual rising observations
// support it. This never creates a landing, changes the shot metrics, or
// extends the shot to a guessed position on the far baseline.
function followRebound(path: BallPoint[], frames: ScanFrame[], ratio: number) {
  const p = last(path)
  let a: BallPoint | undefined
  for (const q of path) if (q.time < p.time - 0.084 && q.time >= p.time - 0.35) a = q
  if (!a || p.y - a.y < 0.002) return []
  const vx = (0.68 * (p.x - a.x)) / (p.time - a.time)
  const hits: BallPoint[] = []
  let top = p.y
  for (const f of frames) {
    const u = f.time - p.time
    if (u < 0.023 || u > 0.42) continue
    if (u > (hits.length ? last(hits).time - p.time + 0.132 : 0.14)) break
    const targetX = p.x + vx * u
    const prev = last(hits) ?? p
    let best = 0.13,
      chosen: BallPoint | undefined
    for (const q of f.balls) {
      const dx = Math.abs(q.x - targetX) * ratio,
        lift = p.y - q.y
      if (
        q.area < 2 ||
        q.area > 52 ||
        q.score < 0.12 ||
        dx > 0.008 + 0.04 * u ||
        lift < 0.004 ||
        lift > 0.56 * u + 0.006
      )
        continue
      if (q.y > top + 0.002 || lift / u < 0.04 || (prev.y - q.y) / (f.time - prev.time) > 0.68) continue
      const rank = q.score + 0.14 - dx * 12
      if (rank > best) {
        best = rank
        chosen = { x: q.x, y: q.y, time: f.time, visible: true }
      }
    }
    if (chosen) {
      hits.push(chosen)
      top = Math.min(top, chosen.y)
    }
  }
  if (hits.length < 2 || p.y - top < 0.012 || last(hits).time - hits[0].time < 0.028) return []
  return [p, ...hits]
}

// A new flight begins after a sustained change of vertical direction, not
// after a single jittering pixel. The vertex is shared by the two pieces.
function groundTurn(p: BallPoint[], i: number) {
  if (i < 1 || i + 1 >= p.length || p[i].y < p[i - 1].y || p[i].y < p[i + 1].y) return false
  const b = p[i]
  let a = p[i - 1],
    c = p[i + 1]
  // Select the shoulders by elapsed time. Missing detections can place
  // the third neighbour several tenths of a second before the bounce.
  for (let n = 2; n <= 3; n++) {
    if (p[i - n] && b.time - p[i - n].time < 0.19) a = p[i - n]
    if (p[i + n] && p[i + n].time - b.time < 0.19) c = p[i + n]
  }
  return (
    b.time - a.time < 0.19 &&
    c.time - b.time < 0.19 &&
    b.y - a.y > 0.008 &&
    b.y - c.y > 0.008 &&
    p[i - 1].y >= a.y &&
    p[i + 1].y >= c.y
  )
}

// A ball bouncing towards the camera can continue down the screen, but
// its vertical speed suddenly drops. Select one break in a short window.
function changeOfPace(points: BallPoint[]) {
  let best = -1,
    score = 0.38
  for (let i = 2; i + 2 < points.length; i++) {
    const a = points[i - 2],
      b = points[i],
      c = points[i + 2]
    const dt = b.time - a.time,
      dt2 = c.time - b.time
    if (dt > 0.15 || dt2 > 0.15 || b.y - a.y < 0.032 || b.y < points[i - 1].y || c.y < b.y - 0.007) continue
    const v0 = (b.y - a.y) / dt,
      v1 = (c.y - b.y) / dt2
    if (v1 > v0 * 0.36 || points[i + 1].y < b.y - 0.006 || b.y - points[i - 1].y < 0.006) continue
    const confidence = v0 - v1
    if (confidence > score) {
      score = confidence
      best = i
    }
  }
  return best
}

export function traceFor(
  flight: Flight,
  frames: ScanFrame[],
  contact: number,
  wrist: Point2D | undefined,
  ratio: number,
  free: boolean,
  guides: BallPoint[] = [],
): ShotTrace {
  const trace: ShotTrace = { camera: [], segments: [] }
  if (!flight.trajectory.length && !flight.approach?.length && !guides.length) return trace
  if (free) {
    let x = 0,
      y = 0
    for (const f of frames) {
      if (f.pan && trace.camera.length) {
        x += f.pan.x
        y += f.pan.y
      }
      trace.camera.push({ time: f.time, x, y })
    }
    const centre = { ...cameraAt(trace, contact) }
    for (const c of trace.camera) {
      c.x -= centre.x
      c.y -= centre.y
    }
  }
  const stabilize = (track: BallPoint[]) =>
    track
      .filter(
        (p, i) => [p.x, p.y, p.time].every(Number.isFinite) && (!i || p.time > track[i - 1].time + 0.0001),
      )
      .map((p) => shift(p, cameraAt(trace, p.time), -1))
  const incomingOnly = flight.trajectory.length && last(flight.trajectory).time < contact
  const before = stabilize(incomingOnly ? flight.trajectory : (flight.approach ?? []))
  const after = stabilize(incomingOnly ? [] : flight.trajectory.filter((p) => p.time >= contact - 0.015))
  const bounce = !free && flight.landingTime && after.length > 2 ? followRebound(after, frames, ratio) : []
  if (free) resolveImpact(before, after, frames, contact, ratio, (t) => cameraAt(trace, t))
  joinAtImpact(before, after, contact, wrist, ratio)
  const add = (points: BallPoint[], part: Part) => {
    const put = (p: BallPoint[]) => {
      if (p.length) trace.segments.push({ part, points: smoothArc(p, ratio, free) })
    }
    const brake = part === 'incoming' && !free ? changeOfPace(points) : -1
    let start = 0
    for (let i = 1; i < points.length; i++) {
      if (points[i].time - points[i - 1].time > 0.205) {
        put(points.slice(start, i))
        start = i
      } else if (
        i >= start + 1 &&
        (part === 'incoming' || (free && part === 'outgoing' && points[i].time > contact + 0.22)) &&
        (brake === i || groundTurn(points, i))
      ) {
        put(points.slice(start, i + 1))
        start = i
        if (part === 'outgoing') part = 'rebound'
      }
    }
    put(points.slice(start))
  }
  add(before, 'incoming')
  add(after, 'outgoing')
  add(bounce, 'rebound')
  if (guides.length) guideTrace(trace, guides, contact, flight.landingTime)
  return trace
}

// A manual correction belongs to the image on a specific video frame.
// Apply its offset locally in camera space, tapering it over the surrounding
// frames. This edits the overlay only, never a speed or a court coordinate.
function guideTrace(trace: ShotTrace, guides: BallPoint[], contact: number, landing?: number) {
  const pins = guides
    .filter((p) => inFrame(p) && Number.isFinite(p.time))
    .map((g) => {
      const seen = tracePoint(trace, g.time)
      const p = shift({ ...g, marked: true, visible: true }, cameraAt(trace, g.time), -1)
      return { p, delta: seen ? { x: g.x - seen.x, y: g.y - seen.y } : undefined }
    })
    .sort((a, b) => a.p.time - b.p.time)
  for (const { points } of trace.segments) {
    for (const point of points) {
      let dx = 0,
        dy = 0,
        sum = 0
      for (const { p, delta } of pins) {
        const u = Math.abs(point.time - p.time) / 0.165
        if (!delta || u >= 1 || (landing && Math.abs(point.time - landing) < 0.001)) continue
        const w = (1 - u) * (1 - u) * (1 + 2 * u)
        sum += w
        dx += delta.x * w
        dy += delta.y * w
      }
      point.x += dx / Math.max(1, sum)
      point.y += dy / Math.max(1, sum)
    }
  }
  for (const { p } of pins) {
    const near = trace.segments.filter(
      (s) => p.time >= s.points[0].time - 0.002 && p.time <= last(s.points).time + 0.002,
    )
    if (!near.length) {
      const part = p.time < contact ? 'incoming' : landing && p.time > landing ? 'rebound' : 'outgoing'
      trace.segments.push({ part, points: [p] })
    }
    for (const section of near) {
      const i = section.points.findIndex((a) => Math.abs(a.time - p.time) < 0.002)
      if (i >= 0) section.points[i] = p
      else
        section.points.splice(
          section.points.findIndex((a) => a.time > p.time),
          0,
          p,
        )
    }
  }
  const ordered = trace.segments.sort((a, b) => a.points[0].time - b.points[0].time)
  trace.segments = []
  for (const section of ordered) {
    const prev = trace.segments[trace.segments.length - 1]
    const end = prev && last(prev.points),
      start = section.points[0]
    if (
      prev?.part === section.part &&
      (end.marked || start.marked) &&
      start.time - end.time > 0.002 &&
      start.time - end.time <= 0.205
    )
      prev.points.push(...section.points)
    else trace.segments.push(section)
  }
}

export function tracePoint(trace: ShotTrace, time: number, viewTime = time): BallPoint | undefined {
  for (const { points } of trace.segments) {
    if (!points.length || time < points[0].time || time > last(points).time) continue
    let i = 0
    while (i + 1 < points.length && points[i + 1].time < time) i++
    return shift(interpolate(points, i, time), cameraAt(trace, viewTime), 1)
  }
}

export function flightAt(f: FlightProfile, elapsed: number) {
  const u = clamp(elapsed / f.durationSec, 0, 1),
    t = u * f.durationSec
  return {
    x: u * (1.2 - 0.2 * u),
    y: Math.max(0, f.launchHeightM + t * (f.initialVy - 0.5 * f.acceleration * t)),
  }
}
export function speedAt(f: FlightProfile | undefined, elapsed: number) {
  if (!f || !(elapsed >= 0 && elapsed <= f.durationSec && f.durationSec > 0)) return
  const horizontal = ((1.2 - (0.4 * elapsed) / f.durationSec) * f.distanceM) / f.durationSec
  const speed = Math.hypot(horizontal, f.initialVy - f.acceleration * elapsed) * 3.6
  return Number.isFinite(speed) ? Math.round(speed) : undefined
}
