import type { BallPoint, CourtCalibration, Point2D, PoseLandmark, ShotRecord } from '../types/analysis'
import { projectImageToCourt, projectCourtToImage, SINGLES_WIDTH_M } from './homography'
import { nearFace } from './ballTracker'
import type { ScanFrame } from './scan'
import {
  sparseFlightFrames,
  shortBounce,
  hiddenBounce,
  trimStationary,
  extendArrival,
  completeLaunch,
} from './evidence'

type Flight = Pick<
  ShotRecord,
  'trajectory' | 'landingCourt' | 'landingTime' | 'landingSource' | 'landingImage'
> & { approach?: BallPoint[] }
const missing = { x: NaN, y: NaN }
const none = (trajectory: BallPoint[] = []): Flight => ({
  trajectory,
  landingSource: 'none',
  landingCourt: missing,
})
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n))

export function safeGround(p: Point2D, c: CourtCalibration) {
  try {
    return projectImageToCourt(p, c)
  } catch {
    return missing
  }
}
export function foot(l: PoseLandmark[]) {
  const feet = [l[27], l[28], l[29], l[30], l[31], l[32]].filter((p) => p && (p.visibility ?? 1) > 0.35)
  if (!feet.length) return missing
  return { x: feet.reduce((s, p) => s + p.x, 0) / feet.length, y: Math.max(...feet.map((p) => p.y)) }
}
function directBounce(track: BallPoint[], t: number, cal: CourtCalibration): Flight {
  if (cal.mode !== 'free')
    for (let i = 2; i + 1 < track.length; i++) {
      const a = track[i - 2],
        b = track[i - 1],
        p = track[i],
        c = track[i + 1]
      if (
        p.time - t < 0.35 ||
        p.time - a.time > 0.27 ||
        c.time - p.time > 0.14 ||
        p.y - a.y < 0.006 ||
        p.y < b.y ||
        p.y - c.y < 0.003
      )
        continue
      const q = safeGround(p, cal)
      if (q.x >= -1.6 && q.x <= 9.85 && q.y >= -1.8 && q.y <= 12) {
        return {
          trajectory: track.slice(0, i + 1),
          landingTime: p.time,
          landingImage: { x: p.x, y: p.y },
          landingCourt: q,
          landingSource: 'tracked',
        }
      }
    }
  return none(track)
}

// Work in a camera-stabilized coordinate system for matching. Only retain
// original coordinates for drawing on top of the corresponding video frame.
function follow(
  frames: ScanFrame[],
  contact: number,
  wrist: Point2D | undefined,
  ratio: number,
  incoming = false,
  withColor = false,
  arrival?: BallPoint,
) {
  const ordered = frames.filter((f) =>
    incoming
      ? f.time < contact - 0.015 && f.time > contact - 0.7
      : f.time >= contact - 0.015 && f.time < contact + 1.35,
  )
  if (incoming) ordered.reverse()
  let sx = 0,
    sy = 0
  let body: PoseLandmark[] | undefined
  const samples = ordered.map((f, i) => {
    if (f.landmarks?.length) body = f.landmarks
    const l = body
    const nearTorso = (p: Point2D) => {
      if (!l?.[24] || !l[11]) return false
      const trunk = [l[11], l[12], l[23], l[24]]
      const top = (l[11].y + l[12].y) / 2
      const height = Math.max(0.035, (l[23].y + l[24].y) / 2 - top)
      const x = trunk.map((q) => q.x)
      return (
        p.y >= top - 0.35 * height &&
        p.y < top + height * 1.17 &&
        p.x > Math.min(...x) - (height * 0.22) / ratio &&
        p.x < Math.max(...x) + (height * 0.22) / ratio
      )
    }
    const shift = incoming ? ordered[i - 1]?.pan : f.pan
    if (i && shift) {
      sx += (incoming ? -1 : 1) * shift.x
      sy += (incoming ? -1 : 1) * shift.y
    }
    const bright = withColor ? (f.colors ?? []).filter((p) => (p.chroma ?? 0) > 0.27 && p.area >= 8) : []
    const options = bright.length
      ? [
          ...bright,
          ...f.balls.filter((p) => !bright.some((q) => Math.hypot((p.x - q.x) * ratio, p.y - q.y) < 0.009)),
        ]
      : f.balls
    return options
      .filter((p) => p.score > 0.132 && p.area >= 3)
      .slice(0, 12)
      .map((p) => ({
        x: p.x - sx,
        y: p.y - sy,
        original: p,
        face: nearFace(p, l, ratio),
        covered: withColor && !incoming && f.time > contact + 0.155 && nearTorso(p),
        t: (f.time - contact) * (incoming ? -1 : 1),
        time: f.time,
        area: p.area,
        hue: p.chroma ?? 0,
        score: p.score,
      }))
  })
  const distance = (a: Point2D, b: Point2D) => Math.hypot((a.x - b.x) * ratio, a.y - b.y)
  let winner: BallPoint[] = [],
    quality = 0
  for (const [i, row] of samples.entries())
    for (const a of row) {
      if (a.t > 0.27 || (wrist && distance(a, wrist) > 0.385)) continue
      for (let j = i + 1; j < Math.min(samples.length, i + 4); j++)
        for (const b of samples[j]) {
          const dt = b.t - a.t
          if (dt <= 0 || dt > 0.139 || distance(a, b) / dt < 0.155 || distance(a, b) / dt > 3.9) continue
          if (withColor && (a.area > b.area * 6 + 16 || b.area > a.area * 6 + 16)) continue
          const path = [a, b]
          let p = b,
            vx = (b.x - a.x) / dt,
            vy = (b.y - a.y) / dt
          const speed = Math.hypot(vx * ratio, vy)
          if (withColor && incoming && (a.t > 0.168 || speed > 2.5)) continue
          if (withColor && !incoming && vy > 0.56 && a.t < 0.09 && arrival) continue
          const anchored = arrival && contact - arrival.time < 0.12
          const h = clamp(a.t, 0, 0.115)
          const mismatch = anchored ? distance(arrival, { x: a.x - h * vx, y: a.y - h * vy }) : 0
          if (mismatch > 0.167) continue
          let err = 0
          for (let k = j + 1; k < samples.length; k++) {
            const gap = ordered[k] && Math.abs(ordered[k].time - p.time)
            if (gap > 0.145) break
            let next: typeof b | undefined,
              rank = 0,
              error = 0
            for (const q of samples[k]) {
              const lead = withColor && !incoming && speed > 0.6 && p.t < 0.27 ? gap / (1 + gap * 3.65) : gap
              const diff = distance(q, { x: p.x + vx * lead, y: p.y + vy * lead })
              const tol = 0.0048 + gap * 0.132 + 0.22 * gap * Math.hypot(vx * ratio, vy)
              if (diff > tol || q.area > p.area * 4 + 9 || q.area * 4 + 9 < p.area) continue
              if (p.hue > 0.35 && q.hue < 0.08 && gap > 0.067) continue
              const v =
                (1 - diff / tol) *
                (0.45 + q.score + q.hue) *
                (withColor ? Math.min(1, 1.8 * Math.sqrt(q.area / p.area)) : 1)
              if (v > rank) {
                rank = v
                next = q
                error = diff / tol
              }
            }
            if (!next) continue
            vx = 0.35 * vx + (0.65 * (next.x - p.x)) / gap
            vy = 0.35 * vy + (0.65 * (next.y - p.y)) / gap
            err += error
            p = next
            path.push(p)
          }
          const n = path.length,
            travel = Math.max(...path.map((q) => distance(a, q)))
          if (n < 3 || travel < (withColor && incoming ? 0.027 : 0.037)) continue
          if (path.filter((p) => p.face).length >= Math.max(3, n * 0.54)) continue
          const lime = path.filter((q) => q.hue > 0.285).length
          const hue = path.reduce((s, q) => s + q.hue, 0) / n
          const mean = path.reduce((s, q) => s + q.score, 0) / n
          const noise = err / (n - 2)
          if (withColor && (lime < 3 || hue < 0.22 || (n < 6 && a.t > 0.16))) continue
          if (withColor && !incoming && path.filter((p) => p.covered).length >= Math.max(3, n * 0.48))
            continue
          if (lime < 3 && (n < 6 || hue < 0.071 || travel < 0.075 || noise > 0.45 || mean < 0.33)) continue
          if (lime >= 3 && n < 5 && (hue < 0.325 || speed < (withColor && hue > 0.52 ? 0.16 : 0.36))) continue
          if (noise > 0.57 || (speed < 0.24 && hue < 0.34)) continue
          if (withColor && incoming && ratio < 1 && n <= 4 && hue < 0.6) continue
          const core = path.slice(0, 5)
          const colour = core.reduce((s, q) => s + q.hue * q.hue, 0) / core.length
          const exiting =
            !incoming &&
            withColor &&
            p.t < 0.29 &&
            ((p.original.x > 0.945 && vx > 0) || (p.original.x < 0.055 && vx < 0))
          const support = incoming ? 1 : Math.min(1, speed / 0.58) * Math.min(1, travel / 0.1)
          if (withColor && incoming && colour < 0.23 && ratio < 1 && hue < 0.58) continue
          if (withColor && !incoming && a.t < 0.105 && speed < 0.275 && hue < 0.53) continue
          const weight = withColor
            ? (exiting ? 2.2 : 1) *
              (0.13 + colour * colour * 7) *
              support *
              (incoming ? 1 / (1 + 20 * Math.max(0, a.t - 0.045)) : 1)
            : 1
          const value =
            (weight *
              ((Math.min(13, n) * 0.2 + lime * 1.3) *
                (mean + 0.22 + hue * 2.1) *
                (withColor && incoming ? Math.min(1.12, 0.75 + travel * 4) : Math.min(1.6, travel / 0.125)) *
                Math.min(1, speed / 0.48) *
                (1 - 0.83 * noise))) /
            ((1 + a.t * (withColor ? 6 : 2)) * (1 + mismatch * 15))
          if (value > quality) {
            winner = path.map(({ original: { x, y }, time }) => ({ x, y, time, visible: true }))
            quality = value
          }
        }
    }
  return incoming ? winner.reverse() : winner
}

type Dot = Point2D & { t: number; u: number; score: number; area: number }
type Row = { t: number; dots: Dot[] }
type Curve = { k: number; x: number; vx: number; y: number; vy: number; ay: number }

// An overhead baseline camera foreshortens flight. The common denominator
// represents distance from the camera. Horizontal drag and vertical
// acceleration are fitted in time, rather than fitting a parabola in pixels.
const travel = (t: number) => t * (1 - 0.15 * t)
function predict(m: Curve, t: number) {
  const u = travel(t),
    d = 1 + m.k * u
  return { x: m.x + (m.vx * u) / d, y: (m.y + t * (m.vy + t * m.ay)) / d }
}
function scoreCurve(rows: Row[], m: Curve, ratio: number, keep?: Dot[]) {
  let score = 0,
    n = 0,
    first = 2,
    last = 0,
    hi = -1,
    lo = 2
  for (const row of rows) {
    const t = row.t
    if (!row.dots.length) continue
    const p = predict(m, t)
    const tol = 0.0055 + 0.012 / (1 + m.k * t)
    let best = 0,
      chosen: Dot | undefined
    for (const q of row.dots) {
      const d = ((p.x - q.x) * ratio) ** 2 + (p.y - q.y) ** 2
      if (d >= tol * tol) continue
      const value = (0.1 + 1.3 * q.score) * (1 - (0.75 * d) / (tol * tol))
      if (value > best) {
        best = value
        chosen = q
      }
    }
    if (chosen) {
      if (n && ((t - last > 0.35 && n >= 3) || t - last > 0.44)) break
      n++
      first = Math.min(first, t)
      last = t
      hi = Math.max(hi, p.y)
      lo = Math.min(lo, p.y)
      score += best
      keep?.push(chosen)
    }
  }
  return n < 5 || first > 0.42
    ? 0
    : score * Math.min(1, (last - first) / 0.37) * Math.min(1, 0.47 + (hi - lo) / 0.11)
}

function findCurve(
  rows: Row[],
  wrist: Point2D,
  groundY: number,
  ratio: number,
  horizon: number,
  startScale: number,
) {
  const all = rows.flatMap((r) => r.dots)
  const seeds = all
    .filter(
      (p) => p.t > 0.03 && p.t < 0.405 && p.y < wrist.y + 0.012 && Math.abs(p.x - wrist.x) * ratio < 0.55,
    )
    .sort((a, b) => b.score - a.score)
  const middle = all.filter((p) => p.t > 0.18 && p.t < 1.06)
  const late = all.filter((p) => p.t > 0.395)
  let best: Curve | undefined,
    top = 0,
    steps = 0
  // Generate deterministic three-point hypotheses. Outliers on shoes, net
  // and opponent must also explain the direction and speed at the racket.
  outer: for (const a of seeds)
    for (const b of middle) {
      if (b.t - a.t < 0.095 || a.y - b.y < 0.008 || Math.abs(a.x - b.x) * ratio > 0.54) continue
      for (let k = 0.75; k < 7.2; k += 0.48) {
        const da = 1 + k * a.u,
          db = 1 + k * b.u
        const vx = ((b.x - a.x) * da * db) / (b.u - a.u),
          x = a.x - (vx * a.u) / da
        if (Math.abs(x - wrist.x) * ratio > 0.207 || Math.abs(vx) * ratio > 5) continue
        const ya = a.y * da,
          yb = b.y * db,
          slope = (yb - ya) / (b.t - a.t)
        for (const c of late) {
          if (c.t - b.t < 0.12 || c.t - a.t < 0.295) continue
          const dc = 1 + k * c.u
          if (Math.abs(x + (vx * c.u) / dc - c.x) * ratio > 0.019) continue
          const ay = ((c.y * dc - yb) / (c.t - b.t) - slope) / (c.t - a.t)
          const vy = slope - ay * (a.t + b.t),
            y = ya - a.t * (vy + ay * a.t)
          const g = (2 * (ay + 0.15 * k * horizon)) / startScale
          if (g < 3.8 || g > 28 || Math.abs(y - wrist.y) > 0.18 || y > groundY - 0.006 || vy - k * y > -0.15)
            continue
          const m = { x, vx, y, vy, ay, k }
          if (predict(m, 0.42).y < -0.05 || predict(m, Math.min(1.7, c.t)).y < horizon - 0.2) continue
          const value =
            scoreCurve(rows, m, ratio) / (1 + 0.0035 * (g - 12) ** 2 + 0.8 * Math.abs(y - wrist.y))
          if (value > top) {
            top = value
            best = m
          }
          if (++steps > 3800) break outer
        }
      }
    }
  if (!best || top < 1.55) return
  const dots: Dot[] = []
  scoreCurve(rows, best, ratio, dots)
  return dots.length >= 5 ? { model: best, dots } : undefined
}

// Extrapolate only far enough to look for a local reversal. A true rebound
// must remain in the same narrow horizontal corridor after changing direction.
function rebound(
  rows: Row[],
  dots: Dot[],
  model: Curve,
  ratio: number,
  groundY: number,
  horizon: number,
  far: number,
  net: number,
) {
  const last = dots[dots.length - 1]
  const prev = dots.filter((p) => p.t >= last.t - 0.19 && p.t <= last.t - 0.05)
  if (!prev.length || last.y - prev[0].y < 0.004 || last.t < 0.38) return
  const { k } = model
  const v = (predict(model, last.t + 0.035).y - predict(model, last.t - 0.035).y) / 0.07
  const measured = (last.y - prev[0].y) / (last.t - prev[0].t)
  if (v < 0.008 || measured < 0.018) return
  const speed = clamp(0.72 * v + 0.28 * measured, 0.034, 0.55)
  const xSpeed = (predict(model, last.t + 0.035).x - predict(model, last.t - 0.035).x) / 0.07
  let best = 0
  let result: { t: number; point: Point2D; tracked: boolean } | undefined
  for (let i = 0; i <= 22; i++) {
    const gap = i / 60,
      t = last.t + gap
    const scale = ((groundY - horizon) * k * (1 - 0.3 * t)) / (1 + k * travel(t)) ** 2
    const y = last.y + speed * gap + 0.1 * gap * gap
    const x = last.x + xSpeed * gap * 0.89
    if (y < far - 0.011 || y > net + 0.006) continue
    const vy = 0.73 * (speed + 0.2 * gap) + 1.4 * scale
    let first = 0,
      score = 0,
      hits = 0,
      before = 0
    let peak: Dot | undefined, highest: Dot | undefined
    for (const r of rows) {
      const dt = r.t - t
      if (r.t < last.t - 0.001 || dt > 0.26) continue
      const px = x + xSpeed * dt * (dt > 0 ? 0.67 : 0.94)
      const py = dt > 0 ? y - vy * dt + 0.23 * dt * dt : y + speed * dt - 0.1 * dt * dt
      const tolerance = 0.009 + Math.abs(dt) * 0.029
      let max = 0,
        match: Dot | undefined
      for (const p of r.dots) {
        if (p.area > 48 || p.area < 2) continue
        const error = ((p.x - px) * ratio) ** 2 + (p.y - py) ** 2
        if (error >= tolerance * tolerance) continue
        const vote = (0.45 + p.score * 0.55) * (1 - error / (tolerance * tolerance))
        if (vote > max) {
          max = vote
          match = p
        }
      }
      if (!match || max < 0.15) continue
      if (Math.abs(dt) < 0.047 && (!peak || peak.y < match.y)) peak = match
      if (dt < 0.024) {
        before += max
        continue
      }
      if (match.y > y - 0.004) continue
      if (!first) first = match.t
      if (!highest || match.y < highest.y) highest = match
      hits++
      score += max
    }
    if (!highest || highest.y > y - 0.01) continue
    const tracked =
      !!peak &&
      peak.y >= far - 0.01 &&
      peak.y <= net + 0.005 &&
      peak.y - prev[0].y > 0.008 &&
      peak.y - highest.y > 0.008 &&
      highest.t > peak.t &&
      first - peak.t < 0.145 &&
      Math.abs(peak.y - y) < 0.007
    if (!tracked && (hits < 2 || highest.t - first < 0.027)) continue
    score += Math.min(1.4, before * 0.45) + (tracked ? 0.78 : 0) - gap * 1.7
    if (score > best && score > 1.16) {
      best = score
      if (tracked && peak) result = { t: peak.t, point: { x: peak.x, y: peak.y }, tracked: true }
      else result = { t, point: { x, y }, tracked: false }
    }
  }
  // A partially hidden descent (often behind the net) can resume with two
  // clean observations. Use a measured down/up pair to constrain the model
  // rather than snapping the unobserved depth to its search boundary.
  if (!result) {
    let quality = 0
    for (const row of rows) {
      const dt = row.t - last.t
      if (dt < 0.02 || dt > 0.4) continue
      const targetX = predict(model, row.t).x
      for (const p of row.dots) {
        if (
          p.y < far - 0.005 ||
          p.y > net + 0.003 ||
          p.y - last.y < 0.009 ||
          p.area < 2 ||
          p.area > 40 ||
          p.score < 0.14
        )
          continue
        const dx = ratio * Math.abs(p.x - targetX)
        if (dx > 0.013 + dt * 0.014) continue
        const dy = (p.y - last.y) / dt
        if (dy < speed * 0.53 || dy > speed * 2.15 + 0.04) continue
        let support = 0,
          count = 0
        for (const r of rows) {
          const after = r.t - row.t
          if (after < 0.027 || after > 0.25) continue
          const x = p.x + 0.64 * xSpeed * after
          const up = r.dots.find(
            (q) =>
              q.y < p.y - 0.006 &&
              q.y > p.y - 0.048 &&
              Math.abs(q.x - x) * ratio < 0.012 &&
              q.area >= 2 &&
              q.area < 40 &&
              q.score > 0.15 &&
              (p.y - q.y) / after > 0.045 &&
              (p.y - q.y) / after < 0.46,
          )
          if (up) {
            support += up.score + 0.38
            count++
          }
        }
        const rank = support + p.score - 13 * dx
        if (count && rank > quality && (count > 1 || rank > 0.78)) {
          quality = rank
          result = { t: p.t, point: { x: p.x, y: p.y }, tracked: dt < 0.155 && count >= 2 }
        }
      }
    }
  }
  return result
}

type Fit = {
  d: number
  origin: Point2D
  end: Point2D
  gravity: number
  h: number
  error: number
  model: Curve
}
function fitFlight(
  dots: Dot[],
  wrist: Point2D,
  scale: number,
  groundY: number,
  horizon: number,
  ratio: number,
  far: number,
  net: number,
) {
  const last = dots[dots.length - 1].t
  const near = dots[0].t
  if (last - near < 0.3 || last < 0.43 || near > 0.38 || dots.length < 6) return
  let best: Fit | undefined
  const dt = 0.02
  // At the first bounce the ball lies in the calibrated court plane.
  // For each possible travel time and depth, solve start position, vertical
  // acceleration and lateral end point jointly from all inliers.
  for (let d = Math.max(0.46, last - 0.018); d <= Math.min(1.96, last + 0.36); d += dt) {
    const drag = 0.2 / d
    for (let y = far - 0.014; y <= net + 0.004; y += 0.0025) {
      const gain = (groundY - horizon) / (y - horizon)
      if (gain < 1.1 || gain > 8) continue
      let xx = 0,
        xy = 0,
        yy = 0,
        xv = 0,
        yv = 0,
        aa = 0,
        ab = 0,
        bb = 0,
        av = 0,
        bv = 0
      for (const p of dots) {
        const u = p.t / d,
          s = u * (1.2 - 0.2 * u)
        const z = 1 + (gain - 1) * s,
          b = (s * gain) / z,
          a = 1 - b
        const h = (scale * (1 - u)) / z,
          g = h * 0.5 * d * p.t
        const v = a * groundY + b * y - p.y
        xx += a * a
        xy += a * b
        yy += b * b
        xv += a * p.x
        yv += b * p.x
        aa += h * h
        ab += h * g
        bb += g * g
        av += h * v
        bv += g * v
      }
      const det = xx * yy - xy * xy,
        detZ = aa * bb - ab * ab
      if (det < 1e-6 || detZ < 1e-10) continue
      const x = (xv * yy - yv * xy) / det,
        end = (yv * xx - xv * xy) / det
      const h = (av * bb - bv * ab) / detZ,
        g = (bv * aa - av * ab) / detZ
      if (
        h < 0.12 ||
        h > 2.65 ||
        g < 6.6 ||
        g > 22 ||
        Math.abs(x - wrist.x) * ratio > 0.235 ||
        Math.abs(groundY - h * scale - wrist.y) > 0.2
      )
        continue
      const k = ((gain - 1) * 1.2) / d
      const m = {
        x,
        vx: ((end - x) * gain * 1.2) / d,
        k,
        y: groundY - h * scale,
        vy: horizon * k + scale * (h / d - 0.5 * g * d),
        ay: scale * g * 0.5 - (horizon * k * 0.2) / (1.2 * d),
      }
      let err = 0
      for (const p of dots) {
        const u = p.t * (1 - (drag * p.t) / 1.2),
          z = 1 + k * u
        const dx = ratio * (m.x + (m.vx * u) / z - p.x)
        const dy = (m.y + p.t * (m.vy + p.t * m.ay)) / z - p.y
        err += dx * dx + dy * dy
      }
      // Weak regularizers discriminate otherwise indistinguishable depths.
      err =
        err / dots.length +
        1e-6 * ((g - 12) ** 2 / 9 + ((m.y - wrist.y) / 0.11) ** 2 + (((x - wrist.x) * ratio) / 0.15) ** 2)
      if (!best || err < best.error)
        best = { d, origin: { x, y: groundY }, end: { x: end, y }, gravity: g, h, error: err, model: m }
    }
  }
  if (best && best.error < 0.00006) return best
}

function baseFlight(
  frames: ScanFrame[],
  contact: number,
  pose: PoseLandmark[],
  cal: CourtCalibration,
  ratio: number,
  support = frames,
): Flight {
  const anchor = frames.flatMap((f) =>
    f.ball && f.time >= contact ? [{ ...f.ball, time: f.time, visible: true }] : [],
  )
  if (anchor.length) return directBounce(anchor, contact, cal)
  const wrist = pose[cal.handedness === 'left' ? 15 : 16]
  const feet = foot(pose)
  const plain = () => directBounce(follow(frames, contact, wrist, ratio), contact, cal)
  if (cal.mode === 'free') {
    const outgoing = follow(frames, contact, wrist, ratio)
    if (outgoing.length) return none(outgoing)
    return none(follow(frames, contact, wrist, ratio, true))
  }
  if (!wrist || !Number.isFinite(feet.y)) return plain()
  const [tl, tr, br, bl] = cal.corners
  const far = (tl.y + tr.y) / 2,
    near = (bl.y + br.y) / 2
  const gain = (br.x - bl.x) / (tr.x - tl.x)
  if (near - far < 0.16 || gain < 1.24) return plain()
  const horizon = far - (near - far) / (gain - 1)
  const groundY = clamp(feet.y - 0.038, far + 0.12, 1.05)
  const startScale = (((groundY - horizon) / (far - horizon)) * (tr.x - tl.x) * ratio) / SINGLES_WIDTH_M
  const net = projectCourtToImage({ x: 4.115, y: 11.885 }, cal).y
  const window = frames.filter((f) => f.time >= contact - 0.001 && f.time <= contact + 2)
  const center = (tl.x + tr.x) / 2
  const lane = (tr.x - tl.x) * 1.38
  const rows = window.map((f) => {
    const t = f.time - contact
    const options = f.balls.filter(
      (p) =>
        p.area >= 2 &&
        p.area < (t < 0.26 ? 150 : 65) &&
        p.score > 0.083 &&
        p.y > far - 0.31 &&
        Math.abs(p.x - center) < lane + Math.max(0, 0.46 - t) &&
        p.y < Math.min(groundY - 0.022, Math.max(net + 0.072, wrist.y + 0.085 - t * 1.48)),
    )
    const dots = options
      .map((p) => {
        let neighbors = 0
        for (const q of f.balls)
          if (p !== q && Math.abs(q.x - p.x) * ratio < 0.049 && Math.abs(p.y - q.y) < 0.054) neighbors++
        const score = p.score / (1 + 1.1 * neighbors)
        return { ...p, t, u: travel(t), score }
      })
      .filter((p) => p.score > 0.064)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
    return { t, dots }
  })
  let path = findCurve(rows, wrist, groundY, ratio, horizon, startScale)
  if (!path) {
    const p = follow(frames, contact, wrist, ratio)
    if (p.length >= 5 && p[0].y - Math.min(...p.map((q) => q.y)) > 0.075) return directBounce(p, contact, cal)
    const incoming = follow(frames, contact, wrist, ratio, true)
    return incoming.length >= 5 && incoming[incoming.length - 1].time > contact - 0.16
      ? none(incoming)
      : none()
  }
  let { dots } = path
  const partial = () => {
    const clean = dots.filter((p, i) => {
      const a = dots[Math.max(0, i - 5)]
      return i < 5 || Math.hypot((p.x - a.x) * ratio, p.y - a.y) > 0.01 || p.score > 0.25
    })
    return none(clean.map((p) => ({ x: p.x, y: p.y, time: p.t + contact, visible: true })))
  }
  let bounce = rebound(
    window.map((f) => {
      const t = f.time - contact
      return { t, dots: f.balls.map((p) => ({ ...p, t, u: travel(t) })) }
    }),
    dots,
    path.model,
    ratio,
    groundY,
    horizon,
    far,
    net,
  )
  let flight = fitFlight(dots, wrist, startScale, groundY, horizon, ratio, far, net)
  // A distant player moving across the back wall can be more conspicuous
  // than a low drive through the net tape. For an inconsistent fit, try a
  // second association confined to the court and require a coherent flight.
  if (!flight && !bounce && dots[dots.length - 1].y < far - 0.018) {
    const lowRows = window.map((f) => {
      const t = f.time - contact
      return {
        t,
        dots: f.balls
          .filter(
            (p) =>
              p.area >= 2 &&
              p.area < 100 &&
              p.score > 0.11 &&
              p.y > far - 0.008 &&
              p.y < Math.min(groundY, Math.max(net + 0.055, wrist.y + 0.08 - 1.4 * t)) &&
              Math.abs(p.x - center) < lane + Math.max(0, 0.41 - t),
          )
          .map((p) => ({ ...p, t, u: travel(t) }))
          .slice(0, 7),
      }
    })
    const low = findCurve(lowRows, wrist, groundY, ratio, horizon, startScale)
    if (low && low.dots.length >= 7) {
      const fit = fitFlight(low.dots, wrist, startScale, groundY, horizon, ratio, far, net)
      if (fit || low.dots[0].t < dots[0].t) {
        dots = low.dots
        path = low
        flight = fit
      }
    }
  }
  if (!flight && !bounce) bounce = hiddenBounce(dots, support, contact, ratio, far, net)
  if (!flight && !bounce) return partial()
  const end = bounce?.point ?? flight!.end,
    d = bounce?.t ?? flight!.d
  const q = safeGround(end, cal)
  const last = dots[dots.length - 1]
  if (
    !(q.x >= -1.75 && q.x <= 9.98 && q.y >= -2 && q.y <= 11.9) ||
    last.t < d * 0.64 ||
    window[window.length - 1].time < contact + d - 0.055
  )
    return partial()
  const tracked = !!bounce?.tracked
  const trajectory: BallPoint[] = []
  for (const row of rows) {
    if (row.t >= d - 0.001) break
    const p = dots.find((a) => a.t === row.t)
    let fallback = predict(path.model, row.t)
    if (flight && !bounce) {
      const m = flight.model
      const u = row.t * (1 - row.t / (6 * d)),
        z = 1 + m.k * u
      fallback = { x: m.x + (m.vx * u) / z, y: (m.y + row.t * (m.vy + row.t * m.ay)) / z }
    } else if (row.t > last.t) {
      const u = (row.t - last.t) / (d - last.t)
      fallback = { x: last.x + u * (end.x - last.x), y: last.y + u * (end.y - last.y) }
    }
    trajectory.push({ x: p?.x ?? fallback.x, y: p?.y ?? fallback.y, time: contact + row.t, visible: !!p })
  }
  trajectory.push({ ...end, time: contact + d, visible: tracked })
  return {
    trajectory,
    landingTime: contact + d,
    landingImage: end,
    landingCourt: q,
    landingSource: tracked ? 'tracked' : 'projected',
  }
}

// Without a tracked wrist, use only measured ball fragments. A sudden
// sound by itself cannot establish a launch position or a distance scale.
export function ballOnlyFlight(frames: ScanFrame[], contact: number, ratio: number, cal: CourtCalibration) {
  // At a fixed camera the selected player's contact should be in the
  // near half. A distant, brightly lit player must not anchor the track.
  if (cal.mode !== 'free') {
    const [a, b, c, d] = cal.corners
    const line = (a.y + b.y) * 0.33 + (c.y + d.y) * 0.17
    frames = frames.map((f) => {
      const floor = line - Math.max(0, Math.abs(f.time - contact) - 0.035) * 1.55
      if (floor < 0) return f
      const near = (p: Point2D) => p.y >= floor
      return { ...f, balls: f.balls.filter(near), colors: f.colors?.filter(near) }
    })
  }
  const track = (incoming: boolean) => {
    const bright = follow(frames, contact, undefined, ratio, incoming, true)
    return bright.length ? bright : follow(frames, contact, undefined, ratio, incoming)
  }
  const outgoing = track(false)
  const approach = track(true)
  const arrival = approach[approach.length - 1]
  const start = outgoing[0]
  const joined =
    arrival &&
    start &&
    start.time - arrival.time < 0.19 &&
    Math.hypot((start.x - arrival.x) * ratio, start.y - arrival.y) < 0.2
  return {
    ...none(outgoing),
    approach: joined || !start ? approach : [],
  }
}

// Keep arrival and departure separate. Blending samples from opposite sides of
// impact makes the trajectory turn before reaching the racquet.
export function flightFor(
  frames: ScanFrame[],
  contact: number,
  pose: PoseLandmark[],
  cal: CourtCalibration,
  ratio: number,
): Flight {
  let base = baseFlight(frames, contact, pose, cal, ratio)
  if (frames.some((f) => f.ball)) return base
  const wrist = pose[cal.handedness === 'left' ? 15 : 16]
  if (!wrist) return base
  if (
    cal.mode !== 'free' &&
    (!base.trajectory.length || base.trajectory[base.trajectory.length - 1].time < contact) &&
    frames.some((f) => f.dim?.length)
  ) {
    const extended = sparseFlightFrames(frames, ratio)
    const found = baseFlight(extended, contact, pose, cal, ratio, frames)
    if (found.trajectory.length >= 5 && found.trajectory[found.trajectory.length - 1].time > contact + 0.3)
      base = found
  }
  const hasColor = frames.some((f) => f.colors?.length)
  const tail = base.trajectory[base.trajectory.length - 1]
  const returned = tail?.time < contact
  let arrival = hasColor ? follow(frames, contact, wrist, ratio, true, true) : []
  if (!arrival.length) arrival = returned ? base.trajectory : follow(frames, contact, wrist, ratio, true)
  const last = arrival[arrival.length - 1]
  if (!last || last.time < contact - 0.17 || Math.hypot((last.x - wrist.x) * ratio, last.y - wrist.y) > 0.33)
    arrival = []
  const free = cal.mode === 'free'
  if (!free && hasColor) {
    arrival = extendArrival(arrival, frames, contact, ratio)
    if (!returned) base.trajectory = completeLaunch(base.trajectory, frames, contact, ratio)
  }
  if (hasColor && (free || !tail || returned)) {
    const out = follow(frames, contact, wrist, ratio, false, true, arrival[arrival.length - 1])
    if (
      out.length &&
      (!tail ||
        returned ||
        (out[0].time < base.trajectory[0].time + 0.045 && out.length >= base.trajectory.length * 0.7) ||
        out[0].time < base.trajectory[0].time - 0.055)
    ) {
      const start = out[0],
        end = out[out.length - 1]
      const lifted = start.y - Math.min(...out.map((p) => p.y))
      if (
        (free || lifted > 0.075) &&
        Math.hypot((start.x - wrist.x) * ratio, start.y - wrist.y) < 0.37 &&
        (out.length >= 6 || start.time < contact + 0.16) &&
        end.time > contact
      )
        return {
          ...directBounce(free ? trimStationary(out, frames, ratio) : out, contact, cal),
          approach: arrival,
        }
    }
  }
  if (!free && !base.landingImage) {
    const bounce = shortBounce(base.trajectory, frames, contact, ratio)
    if (bounce) {
      const q = safeGround(bounce, cal)
      if (q.x >= -1.6 && q.x <= 9.85 && q.y > 11.885 && q.y <= 21.82) {
        return {
          ...base,
          approach: arrival,
          trajectory: base.trajectory.filter((p) => p.time <= bounce.time),
          landingTime: bounce.time,
          landingCourt: q,
          landingImage: { x: bounce.x, y: bounce.y },
          landingSource: 'tracked',
        }
      }
    }
  }
  return {
    ...base,
    approach: arrival,
    trajectory: !base.trajectory.length
      ? arrival
      : free && !returned
        ? trimStationary(base.trajectory, frames, ratio)
        : base.trajectory,
  }
}
