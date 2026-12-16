import type { BallPoint, Point2D, PoseLandmark } from '../types/analysis'

export interface Candidate extends Point2D {
  score: number
  area: number
  chroma?: number
}
// Yellow court light reflected by a moving player's face can trace a smooth
// line. Use a compact area around the nose and ears, in image-height units.
export function nearFace(p: Point2D, pose: PoseLandmark[] | undefined, ratio: number) {
  const head = pose?.[0]
  if (!head || (head.visibility ?? 1) < 0.42) return false
  const ears = pose?.[7] && pose?.[8] ? Math.hypot((pose[7].x - pose[8].x) * ratio, pose[7].y - pose[8].y) : 0
  const radius = Math.min(0.055, Math.max(0.016, ears * 0.8))
  return Math.hypot((p.x - head.x) * ratio, p.y - head.y) < radius
}
const seeds: number[] = []
let weights = new Uint8Array(0)
let queue = new Int32Array(0)
const unit = (n: number) => Math.min(1, Math.max(0, n))

// Colour gives an independent observation when the ball overlaps its previous
// position, touches a border, or crosses a bright line. Stationary blobs are
// deliberately still candidates here. Motion in court space is checked later.
let tint = new Uint8Array(0)
const tinted: number[] = []
export function ballColors(
  { width: w, height: h, data: d }: ImageData,
  previous?: ImageData,
  dim?: Candidate[],
) {
  const old = previous?.width === w && previous.height === h ? previous.data : null
  const width = Math.ceil(w / 2),
    stride = width + 2,
    height = Math.ceil(h / 2)
  const length = (height + 2) * stride
  if (tint.length < length) tint = new Uint8Array(length)
  if (queue.length < length) queue = new Int32Array(length)
  let count = 0
  for (let y = 0; y < height; y++) {
    let at = (y + 1) * stride + 1,
      k = 8 * w * y
    for (let x = 0; x < width; x++, at++, k += 8) {
      const g = d[k + 1]
      if (g < 60) continue
      const b = d[k + 2],
        r = d[k],
        sat = g - b
      if (g >= 99 && sat >= 32 && r - b >= 20 && r <= g + 16 && r * 2 >= g && sat >= 0.24 * g) {
        tint[at] = Math.min(255, sat + Math.min(50, r - b) - Math.max(0, r - g) * 3)
      } else if (old) {
        const delta = g - old[k + 1]
        if (delta < 9) continue
        const colorChange = sat - (old[k + 1] - old[k + 2])
        if (colorChange > 18 && sat > 2 && r < g + 10 && r * 2 > g && g > 69) {
          // Chroma subsampling dilutes the yellow in fast shutter streaks.
          tint[at] = Math.min(143, 43 + colorChange + Math.min(20, sat))
        } else if (dim && r - old[k] >= 4 && r <= g + 12 && g < 214 && colorChange >= -6) {
          // The low values identify weak luma-only evidence for a later fit.
          tint[at] = Math.min(34, delta + Math.max(0, colorChange))
        } else continue
      } else continue
      tinted[count++] = at
    }
  }
  const points: Candidate[] = []
  const maxArea = Math.max(36, 0.00145 * w * h)
  for (let i = 0; i < count; i++) {
    const first = tinted[i]
    if (!tint[first]) continue
    let size = 1,
      sx = 0,
      sy = 0,
      mass = 0,
      peak = 0,
      minX = w,
      maxX = 0,
      minY = h,
      maxY = 0
    // Use the high byte in the queue to retain the marked pixel's weight.
    queue[0] = first | (tint[first] << 24)
    tint[first] = 0
    for (let z = 0; z < size; z++) {
      const entry = queue[z],
        p = entry & 0xffffff,
        v = entry >>> 24
      const x = (p % stride) - 1,
        y = ((p / stride) | 0) - 1
      mass += v
      sx += v * x
      sy += v * y
      peak = Math.max(peak, v)
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
      for (let r = p - stride; r <= p + stride; r += stride)
        for (let j = r - 1; j <= r + 1; j++)
          if (tint[j]) {
            queue[size++] = j | (tint[j] << 24)
            tint[j] = 0
          }
    }
    const dx = maxX - minX + 1,
      dy = maxY - minY + 1,
      fill = size / (dx * dy)
    if (size < 2 || size * 4 > maxArea || fill < 0.27 || Math.max(dx, dy) > 5 * Math.min(dx, dy)) continue
    if (peak < 35) {
      if (dim && peak >= 14 && size < 50 && fill > 0.34) {
        const score = unit((0.1 + peak / 130 + mass / size / 120) * Math.sqrt(fill) * Math.min(1, size / 4))
        dim.push({
          x: ((2 * sx) / mass + 0.5) / w,
          y: ((2 * sy) / mass + 0.5) / h,
          area: size * 4,
          chroma: 0,
          score,
        })
      }
      continue
    }
    const chroma = unit(((mass / size) * 0.65 + peak * 0.35 - 37) / 118)
    const score = unit((0.22 + 0.78 * chroma) * Math.min(1, 0.5 + size / 10) * Math.sqrt(fill))
    if (score > 0.125)
      points.push({
        x: ((2 * sx) / mass + 0.5) / w,
        y: ((2 * sy) / mass + 0.5) / h,
        area: size * 4,
        chroma,
        score,
      })
  }
  if (dim && dim.length > 12) {
    dim.sort((a, b) => b.score - a.score)
    dim.length = 12
  }
  return points.sort((a, b) => b.score - a.score).slice(0, 12)
}

/** Find compact increases in luminance/chroma. A distant compressed ball can
 * be 2 pixels wide and nearly grey. Keep alternatives until temporal linking. */
export function candidates(current: ImageData, previous: ImageData | null) {
  const { data: d, width: w, height: h } = current
  const old = previous?.width === w && previous.height === h ? previous.data : null
  const size = w * h
  if (weights.length < size) {
    weights = new Uint8Array(size)
    queue = new Int32Array(size)
  }
  let n = 0
  seeds.length = 0
  for (let i = w + 1; i < size - w - 1; i++) {
    const k = i * 4,
      g = d[k + 1]
    if (g < 90) continue
    const delta = g - (old ? old[k + 1] : 0)
    if (old && delta === 0 && old[k + 2] === d[k + 2]) continue
    if (delta < 10 && (g - d[k + 2] < 48 || !old || delta + old[k + 2] - d[k + 2] < 25)) continue
    const r = d[k],
      b = d[k + 2]
    const shift = old ? delta + old[k + 2] - b : 0
    const yellow = g - b
    // Video chroma subsampling can leave the ball with the colour of the
    // surrounding court. A compact neutral increase in luma still survives.
    const luma = old && delta >= 20 && Math.abs(shift) < 25 && Math.abs(delta - r + old[k]) < 25
    if (!luma) {
      if (r < g * 0.52 || r > g + 40 || ((b > g + 20 || r < b - 25) && shift < 16)) continue
      if (!old && yellow < 50) continue
      if (delta < 28 && yellow < 15 && shift < 21) continue
      if (delta < 42 && old && shift < 8) continue
    }
    weights[i] = Math.min(255, Math.max(0, delta) + Math.max(0, yellow) * 1.4)
    seeds[n++] = i
  }
  const result: Candidate[] = []
  const limit = Math.max(50, size * 0.00045)
  for (const s of seeds) {
    if (!weights[s]) continue
    let count = 1,
      mass = 0,
      sx = 0,
      sy = 0,
      max = 0,
      chromaSum = 0
    let x1 = w,
      x2 = 0,
      y1 = h,
      y2 = 0
    queue[0] = s
    // Mark queued pixels by subtracting from the mask at enqueue.
    const start = weights[s]
    weights[s] = 0
    for (let i = 0; i < count; i++) {
      const p = queue[i],
        k = p * 4
      const val =
        i === 0
          ? start
          : Math.min(
              255,
              Math.max(0, d[k + 1] - (old ? old[k + 1] : 0)) + Math.max(0, d[k + 1] - d[k + 2]) * 1.4,
            )
      const x = p % w,
        y = (p / w) | 0
      const r = d[k],
        g = d[k + 1],
        b = d[k + 2]
      chromaSum += Math.max(0, Math.min(g - b, r - b + 9) - Math.max(0, r - g) * 2)
      max = Math.max(val, max)
      mass += val
      sx += val * x
      sy += val * y
      x1 = Math.min(x1, x)
      x2 = Math.max(x2, x)
      y1 = Math.min(y1, y)
      y2 = Math.max(y2, y)
      for (let row = p - w; row <= p + w; row += w)
        for (let j = row - 1; j <= row + 1; j++) {
          if (weights[j]) {
            queue[count++] = j
            weights[j] = 0
          }
        }
    }
    const dx = x2 - x1 + 1,
      dy = y2 - y1 + 1
    if (count > limit || max < 21 || Math.max(dx, dy) > 7 * Math.min(dx, dy) || count / (dx * dy) < 0.26)
      continue
    const x = sx / mass,
      y = sy / mass
    // Reject bright boundaries of large moving objects using a surrounding ring.
    const cx = Math.round(x),
      cy = Math.round(y)
    const rad = Math.min(16, Math.ceil(Math.max(dx, dy) * 0.6) + 2)
    if (cx < rad || cy < rad || cx >= w - rad || cy >= h - rad) continue
    const k = 4 * (cy * w + cx)
    let edge = 0
    for (let j = -1; j <= 1; j++) {
      edge += d[k + 1 + 4 * rad * (j * w - 1)] + d[k + 1 + 4 * rad * (j * w + 1)]
    }
    edge += d[k + 1 - 4 * w * rad] + d[k + 1 + 4 * w * rad]
    const contrast = d[k + 1] - edge / 8
    if (contrast < 5 && d[k + 1] - d[k + 2] < 45) continue
    const score =
      unit(
        (0.27 * max) / 152 +
          (0.23 * mass) / (count * 115) +
          (0.28 * contrast) / 90 +
          (0.22 * Math.max(0, d[k + 1] - d[k + 2])) / 95,
      ) *
      Math.min(1, 0.4 + count / 5) *
      Math.sqrt(count / (dx * dy))
    const chroma = unit(chromaSum / count / 102)
    if (score > 0.065) result.push({ x: (x + 0.5) / w, y: (y + 0.5) / h, score, area: count, chroma })
  }
  return result.sort((a, b) => b.score - a.score + 0.42 * ((b.chroma ?? 0) - (a.chroma ?? 0))).slice(0, 26)
}

export function detectBallInFrame(current: ImageData, previous: ImageData | null, lastBall: Point2D | null) {
  let best = 0.22
  let point: Point2D | undefined
  for (const c of candidates(current, previous)) {
    const score =
      c.score * (lastBall ? 0.48 + 0.52 * Math.exp(-6 * Math.hypot(c.x - lastBall.x, c.y - lastBall.y)) : 1)
    if (score > best) {
      point = { x: c.x, y: c.y }
      best = score
    }
  }
  return point ? { point, confidence: best } : null
}

export function smoothBallTrajectory(points: BallPoint[]): BallPoint[] {
  const ordered = points
    .filter((p) => [p.time, p.x, p.y].every(Number.isFinite))
    .sort((a, b) => a.time - b.time)
  const samples = ordered.filter((p, i) => !i || ordered[i - 1].time < p.time)
  const clean = samples.filter((p, i) => {
    const a = samples[i - 1],
      b = samples[i + 1]
    if (!a || !b) return true
    const u = (p.time - a.time) / (b.time - a.time)
    const error = Math.hypot(p.x - a.x - u * (b.x - a.x), p.y - a.y - u * (b.y - a.y))
    return error <= Math.max(0.075, 0.85 * Math.hypot(b.x - a.x, b.y - a.y))
  })
  // A bounce changes vertical velocity abruptly. Keep the measured point and
  // never fit a single parabola across the two sides of that discontinuity.
  const bounce = clean.map(
    (p, i) =>
      i >= 2 &&
      i + 1 < clean.length &&
      clean[i - 2].y < clean[i - 1].y &&
      p.y - clean[i - 1].y > 0.005 &&
      p.y - clean[i + 1].y > 0.005,
  )
  // Local least squares in centered, scaled time, including irregular frame intervals.
  const result = clean.map((p, i) => {
    if (!i || i === clean.length - 1 || clean.length < 4 || bounce[i]) return { ...p }
    const window = clean.slice(bounce[i - 1] ? i - 1 : Math.max(0, i - 2), bounce[i + 1] ? i + 2 : i + 3)
    const span = window[window.length - 1].time - window[0].time
    const t = window.map((q) => (q.time - p.time) / span)
    const sum = (power: number) => t.reduce((s, n) => s + n ** power, 0)
    const a = sum(1),
      b = sum(2),
      c = sum(3),
      d = sum(4)
    const A = b * d - c * c,
      B = b * c - a * d,
      C = a * c - b * b
    const det = t.length * A + a * B + b * C
    if (Math.abs(det) < 1e-12) return { ...p }
    const fit = (key: 'x' | 'y') =>
      unit(window.reduce((s, q, j) => s + q[key] * (A + B * t[j] + C * t[j] ** 2), 0) / det)
    return { ...p, x: fit('x'), y: fit('y') }
  })
  // Interpolate supplied speed anchors. Without calibration use a rough screen
  // scale only; the video pipeline supplies court-based launch/landing anchors.
  let left = -1,
    right = 0
  return result.map((p, i) => {
    while (right < result.length && !Number.isFinite(result[right].speedKmh)) right++
    if (right === i) {
      left = i
      right++
      return p
    }
    const a = result[left],
      b = result[right]
    if (a && b)
      return {
        ...p,
        speedKmh: Math.round(
          Number(a.speedKmh) +
            ((Number(b.speedKmh) - Number(a.speedKmh)) * (p.time - a.time)) / (b.time - a.time),
        ),
      }
    const prev = result[i - 1] ?? p,
      next = result[i + 1] ?? p
    const speed =
      (3.6 * Math.hypot(12 * (next.x - prev.x), 36 * (next.y - prev.y))) /
      Math.max(0.001, next.time - prev.time)
    return { ...p, speedKmh: a?.speedKmh ?? b?.speedKmh ?? Math.min(190, Math.round(speed)) }
  })
}

// Global translation from a sparse luma grid. This motion is subtracted only
// while associating candidates. The overlay stays in original frame space.
export function cameraShift(image: ImageData, old: ImageData): Point2D {
  const { width: w, height: h, data: a } = image,
    b = old.data
  const mx = Math.floor(w * 0.095),
    my = Math.floor(h * 0.043)
  if (mx < 5 || my < 4) return { x: 0, y: 0 }
  const idx: number[] = []
  for (let y = my; y < h - my; y += Math.ceil(h / 18)) {
    for (let x = mx; x < w - mx; x += Math.ceil(w / 23)) {
      const i = (y * w + x) * 4 + 1
      if (Math.abs(b[i] - b[i - 12]) + Math.abs(b[i] - b[i + 12 * w]) > 8) idx.push(i)
    }
  }
  if (idx.length < 12) return { x: 0, y: 0 }
  let cost = Infinity,
    dx = 0,
    dy = 0
  function check(x: number, y: number) {
    const d = 4 * (y * w + x)
    let error = (Math.abs(x) + Math.abs(y)) * 0.006 * idx.length
    for (let i = 0; i < idx.length; i++) {
      const k = idx[i]
      error += Math.min(48, Math.abs(a[k + d] - b[k]))
      if (error >= cost) return
    }
    cost = error
    dx = x
    dy = y
  }
  check(0, 0)
  if (cost > idx.length * 3) {
    for (let y = -my; y <= my; y += 4) for (let x = -mx; x <= mx; x += 4) check(x, y)
    const u = dx,
      v = dy
    for (let y = Math.max(v - 4, -my); y <= Math.min(v + 4, my); y++)
      for (let x = Math.max(u - 4, -mx); x <= Math.min(u + 4, mx); x++) check(x, y)
  }
  return { x: dx / w, y: dy / h }
}
