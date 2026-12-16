import type { BallPoint, Point2D } from '../types/analysis'

// Fit in time, not y(x). A ball travelling straight down the centre line
// can have nearly constant x. The perspective denominator describes depth.
// Coordinates with different visibility retain their evidence flags.
function fit(points: BallPoint[], u: number[], k: number, weights: number[]) {
  let a = 0,
    b = 0,
    c = 0,
    d = 0,
    e = 0,
    f = 0,
    g = 0,
    h = 0,
    j = 0,
    m = 0,
    n = 0,
    q = 0,
    r = 0
  for (let i = 0; i < points.length; i++) {
    const t = u[i],
      s = t * (1.2 - 0.2 * t),
      z = 1 / (1 + k * s),
      x = s * z
    const w = weights[i],
      l = w * z * z,
      y = points[i].y * w * z
    a += w
    b += w * x
    c += w * x * x
    d += w * points[i].x
    e += w * x * points[i].x
    f += l
    g += l * t
    h += l * t * t
    j += l * t * t * t
    m += l * t * t * t * t
    n += y
    q += y * t
    r += y * t * t
  }
  const xx = a * c - b * b,
    det = f * (h * m - j * j) - g * (g * m - h * j) + h * (g * j - h * h)
  if (xx <= 1e-12 || det <= 1e-14) return
  const x0 = (d * c - b * e) / xx,
    vx = (a * e - b * d) / xx
  const y0 = (n * (h * m - j * j) - g * (q * m - r * j) + h * (q * j - r * h)) / det
  const vy = (f * (q * m - r * j) - n * (g * m - h * j) + h * (g * r - q * h)) / det
  const ay = (f * (h * r - q * j) - g * (g * r - q * h) + n * (g * j - h * h)) / det
  return u.map((t) => {
    const s = t * (1.2 - 0.2 * t),
      z = 1 / (1 + k * s)
    return { x: x0 + vx * s * z, y: (y0 + t * (vy + ay * t)) * z }
  })
}

export const distance = (a: Point2D, b: Point2D, ratio: number) => Math.hypot((a.x - b.x) * ratio, a.y - b.y)

export function smoothArc(points: BallPoint[], ratio: number, free: boolean) {
  const last = points.length - 1
  if (last < 3) return points.slice()
  const start = points[0].time,
    duration = points[last].time - start
  if (duration < 0.025) return points.slice()
  const u = points.map((p) => (p.time - start) / duration)
  const weights = points.map((p, i) =>
    !i || i === last ? (p.visible === false ? 1.8 : 4) : p.visible === false ? 0.14 : 1,
  )
  let best: Point2D[] | undefined,
    error = Infinity
  const residual = (p: Point2D, i: number) => distance(points[i], p, ratio)
  // Each piece ends at impact/ground contact. One robust reweighting step
  // limits a single noisy centroid without averaging across a reversal.
  const knees = [
    -0.81, -0.66, -0.54, -0.44, -0.33, -0.24, -0.17, -0.11, -0.05, 0, 0.065, 0.14, 0.23, 0.34, 0.47, 0.62,
    0.8, 1, 1.25, 1.54, 1.9, 2.3, 2.8, 3.4, 4.1, 4.9, 5.8, 7, 8.5,
  ]
  for (const k of knees) {
    const first = fit(points, u, k, weights)
    if (!first) continue
    const w = first.map((p, i) => weights[i] * Math.min(1, 0.0045 / Math.max(1e-7, residual(p, i))))
    const curve = fit(points, u, k, w)
    if (!curve) continue
    let cost = 0
    for (let i = 0; i < points.length; i++) {
      const e = residual(curve[i], i)
      cost += weights[i] * e * Math.min(0.01, e)
    }
    cost += Math.abs(Math.log(1 + k)) * (duration < 0.25 ? 0.000012 : 0.000001)
    if (cost < error) {
      best = curve
      error = cost
    }
  }
  if (!best) return points.slice()
  const base = best
  // Accommodate lens distortion, sidespin and residual camera motion by
  // adding back only the slowly varying component of observed deviations.
  const bandwidth = free ? 0.073 : 0.103
  const adjust = base.map((p, i) => {
    let ax = 0,
      ay = 0,
      total = 0
    for (let j = 0; j < points.length; j++) {
      const dt = (points[i].time - points[j].time) / bandwidth
      if (Math.abs(dt) > 2.6) continue
      const weight =
        Math.exp(-0.5 * dt * dt) * weights[j] * Math.min(1, 0.006 / Math.max(0.0001, residual(base[j], j)))
      ax += weight * (points[j].x - base[j].x)
      ay += weight * (points[j].y - base[j].y)
      total += weight
    }
    const x = p.x + ax / total,
      y = p.y + ay / total
    const gap = distance(points[i], { x, y }, ratio)
    // Avoid moving a measured endpoint, or extrapolating outside the local
    // support when a very short track does not fit this perspective family.
    const isolated =
      i > 0 &&
      i < last &&
      gap > 0.012 &&
      residual(base[i - 1], i - 1) < 0.009 &&
      residual(base[i + 1], i + 1) < 0.009
    const keep =
      i === 0 || i === last
        ? 1
        : isolated
          ? 0
          : Math.max(0, 1 - (points[i].visible === false ? 0.029 : 0.017) / Math.max(gap, 1e-6))
    return { ...points[i], x: x + (points[i].x - x) * keep, y: y + (points[i].y - y) * keep }
  })
  // Exposure timing and duplicated frames shift the ball *along* its
  // direction of travel. Correct this separately from lateral noise. The
  // bound keeps consecutive samples in order and prevents a velocity flip.
  return adjust.map((p, i) => {
    if (!i || i === last || points[i].visible === false) return p
    const a = adjust[i - 1],
      b = adjust[i + 1]
    const dx = (b.x - a.x) * ratio,
      dy = b.y - a.y,
      len = Math.hypot(dx, dy)
    if (len < 0.018) return p
    const errX = (points[i].x - p.x) * ratio,
      errY = points[i].y - p.y
    if (Math.abs(errX * dy - errY * dx) / len > 0.009) return p
    const projection = ((points[i].x - p.x) * ratio * dx + (points[i].y - p.y) * dy) / len
    const limit = distance(projection > 0 ? b : a, p, ratio) * 0.55
    const amount = Math.min(limit, Math.max(-limit, projection * 0.85)) / len
    return { ...p, x: p.x + (b.x - a.x) * amount, y: p.y + dy * amount }
  })
}

// Shape-preserving Hermite interpolation. A horizontal or vertical extremum
// stays where it was observed, even when two samples are very close in time.
export function interpolate(points: BallPoint[], i: number, t: number): BallPoint {
  const a = points[i],
    b = points[i + 1]
  if (!b || t <= a.time) return a
  if (t >= b.time) return b
  const duration = b.time - a.time,
    u = (t - a.time) / duration
  const component = (axis: 'x' | 'y') => {
    const slope = (p: BallPoint, q: BallPoint) => (q[axis] - p[axis]) / (q.time - p.time)
    const v = slope(a, b)
    const tangent = (q: number) => (q * v <= 0 ? 0 : (2 * v * q) / (v + q))
    const left = i > 0 ? tangent(slope(points[i - 1], a)) : v
    const right = points[i + 2] ? tangent(slope(b, points[i + 2])) : v
    return (
      a[axis] +
      (b[axis] - a[axis]) * u * u * (3 - 2 * u) +
      duration * u * (1 - u) * ((1 - u) * left - u * right)
    )
  }
  return {
    x: component('x'),
    y: component('y'),
    time: t,
    visible: a.visible !== false && b.visible !== false,
  }
}
