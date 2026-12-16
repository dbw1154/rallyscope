import type { BallPoint, Point2D } from '../types/analysis'
import type { ScanFrame } from './scan'

// Low-contrast streaks compete with player silhouettes. Exclude persistent
// clusters before using the weak evidence to try a second camera-space fit.
export function sparseFlightFrames(frames: ScanFrame[], ratio: number) {
  const rows = frames.map((f) => [...(f.dim ?? []), ...f.balls, ...(f.colors ?? [])])
  return frames.map((f, i) => ({
    ...f,
    balls: rows[i].filter((p) => {
      if (p.area > 148) return false
      let busy = 0
      for (let k = Math.max(i - 6, 0); k <= Math.min(i + 6, rows.length - 1); k++) {
        if (k === i) continue
        let neighbours = 0
        for (const q of rows[k]) {
          if (Math.abs(q.x - p.x) * ratio > 0.038 || Math.abs(q.y - p.y) > 0.045) continue
          if (++neighbours >= 3) break
        }
        if (neighbours >= 2 && ++busy >= 4) return false
      }
      return true
    }),
  }))
}

// The first bounce may be on the player's own side. Require descent and
// multiple observations of the ball rising through a narrow x corridor.
export function shortBounce(track: BallPoint[], frames: ScanFrame[], contact: number, ratio: number) {
  if (track.length < 7) return
  for (let i = track.length - 1; i >= 5; i--) {
    const p = track[i]
    if (p.time < contact + 0.3 || !p.visible) continue
    const a = track
      .slice(0, i)
      .reverse()
      .find((a) => a.visible && p.time - a.time >= 0.085)
    if (!a || p.time - a.time > 0.24 || p.y - a.y < 0.004) continue
    const vx = (p.x - a.x) / (p.time - a.time)
    let hits = 0,
      up = 0
    for (const f of frames) {
      const dt = f.time - p.time
      if (dt < 0.02 || dt > 0.25) continue
      const seen = f.balls.find(
        (q) =>
          q.score > 0.12 &&
          q.area > 1 &&
          q.area < 50 &&
          Math.abs(q.x - p.x - 0.65 * vx * dt) * ratio < 0.012 &&
          p.y - q.y > 0.055 * dt &&
          p.y - q.y < 0.65 * dt + 0.005 &&
          p.y - q.y > up,
      )
      if (seen) {
        up = p.y - seen.y
        if (++hits >= 3 && up > 0.018) return p
      }
    }
  }
}

// A small ball can disappear in the net tape and briefly resolve to one
// pixel on landing. Only use such a point if a coherent rising track also
// exists beyond it. Keep this inference distinct from a measured bounce.
export function hiddenBounce(
  track: (Point2D & { t: number })[],
  frames: ScanFrame[],
  contact: number,
  ratio: number,
  far: number,
  net: number,
) {
  const last = track[track.length - 1],
    prev = track[track.length - 2]
  if (track.length < 5 || last.t < 0.5 || last.y - prev.y < 0.004 || last.t - prev.t > 0.32) return
  const vx = (last.x - prev.x) / (last.t - prev.t)
  let rank = 0,
    best: { t: number; point: Point2D; tracked: boolean } | undefined
  for (const frame of frames) {
    const t = frame.time - contact,
      dt = t - last.t
    if (dt < 0.025 || dt > 0.26) continue
    for (const p of frame.balls) {
      if (
        p.y < far - 0.012 ||
        p.y > net ||
        p.y - last.y < 0.004 ||
        p.y - last.y > 0.32 * dt + 0.005 ||
        p.area > 28
      )
        continue
      const dx = ratio * Math.abs(p.x - last.x - 0.77 * vx * dt)
      if (dx > 0.011) continue
      let count = 0,
        time = 0,
        lift = 0,
        quality = 0
      for (const f of frames) {
        const gap = f.time - frame.time
        if (gap < 0.031 || gap > 0.34) continue
        const q = f.balls.find((q) => {
          const height = p.y - q.y
          return (
            q.area >= 2 &&
            q.area < 35 &&
            q.score > 0.12 &&
            height >= lift &&
            height > 0.056 * gap &&
            height < 0.47 * gap &&
            Math.abs(q.x - p.x - 0.46 * vx * gap) * ratio < 0.012 &&
            (!count || Math.abs(height / gap - lift / time) < 0.125)
          )
        })
        if (!q) continue
        lift = p.y - q.y
        time = gap
        count++
        quality += q.score
      }
      const score = quality + p.score + count * 0.22 - 16 * dx
      if (count >= 3 && lift > 0.017 && score > rank) {
        best = { t, point: { x: p.x, y: p.y }, tracked: false }
        rank = score
      }
    }
  }
  return best
}

// A ball lying on the ground may be picked up after the moving one leaves
// the frame. Compare the tail in camera-compensated coordinates to the last
// moving interval. A short pause at the apex needs an actual direction change.
export function trimStationary(points: BallPoint[], frames: ScanFrame[], ratio: number) {
  if (points.length < 7) return points
  let x = 0,
    y = 0,
    j = 0
  const p = points.map((q) => {
    while (j < frames.length && frames[j].time < q.time + 0.0005) {
      const pan = frames[j++].pan
      if (pan) {
        x += pan.x
        y += pan.y
      }
    }
    return { x: q.x - x, y: q.y - y, time: q.time }
  })
  for (let i = 3; i + 3 < p.length; i++) {
    const a = p[i - 2],
      b = p[i - 1],
      c = p[i],
      e = p[i + 3]
    if (c.time - p[0].time < 0.22 || e.time - c.time > 0.21) continue
    const spread = (from: number, to: number) => {
      const group = p.slice(from, to + 1)
      const x = group.map((o) => o.x),
        y = group.map((o) => o.y)
      return Math.hypot((Math.max(...x) - Math.min(...x)) * ratio, Math.max(...y) - Math.min(...y))
    }
    const prior = (b.y - a.y) / (b.time - a.time)
    const down = (c.y - b.y) / (c.time - b.time)
    if (prior < 0.074 || down < 0.05) continue
    const gap = c.time - b.time > 0.078
    if (gap && spread(i, i + 3) < 0.011 && c.y - b.y > 0.012) return points.slice(0, i)
    if (i + 5 < p.length && spread(i, i + 5) < 0.011 && prior > 0.105 && spread(i + 1, i + 4) < 0.007)
      return points.slice(0, i + 1)
  }
  return points
}

// Follow the yellow return further back, including the abrupt slowing at
// the near bounce. The original velocity-based tracker deliberately stops
// at such changes; strong colour plus proximity can bridge them.
export function extendArrival(track: BallPoint[], frames: ScanFrame[], contact: number, ratio: number) {
  if (track.length < 3) return track
  const points = track.slice()
  for (const dir of [-1, 1]) {
    const rows = dir < 0 ? frames.slice().reverse() : frames
    let misses = 0
    for (const row of rows) {
      const i = dir < 0 ? 0 : points.length - 1
      const p = points[i],
        prev = points[i - dir]
      const dt = dir * (row.time - p.time)
      if (dt < 0.001 || row.time >= contact - 0.015) continue
      if (dt > 0.115 || misses >= 3) break
      const k = Math.min(2.7, dt / Math.abs(p.time - prev.time))
      const xp = p.x + (p.x - prev.x) * k,
        yp = p.y + (p.y - prev.y) * k
      let rank = -Infinity,
        hit: BallPoint | undefined
      for (const q of row.colors ?? []) {
        if ((q.chroma ?? 0) < 0.33 || q.area > 265) continue
        const dx = Math.abs(xp - q.x) * ratio,
          dy = Math.abs(yp - q.y)
        if (dx > 0.019 + 0.32 * dt || dy > 0.031 + 0.91 * dt || dir * (q.y - p.y) < -0.018 - dt * 0.38)
          continue
        if (Math.abs(q.x - p.x) * ratio > 0.014 + 1.35 * dt || Math.abs(q.y - p.y) > 0.015 + 2.34 * dt)
          continue
        const value = q.score + (q.chroma ?? 0) - dx * 13 - dy * 4
        if (value > rank && value > 0.32) {
          rank = value
          hit = { time: row.time, x: q.x, y: q.y, visible: true }
        }
      }
      if (!hit) {
        misses++
        continue
      }
      if (dir < 0) points.unshift(hit)
      else points.push(hit)
      misses = 0
    }
  }
  return points
}

// Within the first part of a fixed-camera trajectory use additional colour
// observations near the fitted corridor. Keep the measured landing untouched.
export function completeLaunch(track: BallPoint[], frames: ScanFrame[], contact: number, ratio: number) {
  if (track.length < 5 || track[0].time < contact - 0.001 || track[0].time > contact + 0.067) return track
  const result = track.slice()
  for (const f of frames) {
    const t = f.time - contact
    if (t < -0.015 || t > 0.32 || !f.colors?.length) continue
    const i = result.findIndex((p) => p.time >= f.time - 0.001)
    if (i < 0 || i + 1 >= result.length) continue
    const p = result[i],
      next = result[i + 1]
    if (p.visible || next.time - p.time > 0.09) continue
    const v = (f.time - p.time) / (next.time - p.time)
    const x = p.x + (next.x - p.x) * v,
      y = p.y + (next.y - p.y) * v
    let best = 0,
      hit: BallPoint | undefined
    for (const q of f.colors) {
      const dx = Math.abs(x - q.x) * ratio,
        dy = Math.abs(y - q.y)
      if ((q.chroma ?? 0) < 0.29 || q.area > 350 || q.y < next.y - 0.005 || dx > 0.024 || dy > 0.05) continue
      const score = (q.chroma ?? 0) + q.score - dx * 13 - dy * 7
      if (score > Math.max(0.32, best)) {
        hit = { x: q.x, y: q.y, time: f.time, visible: true }
        best = score
      }
    }
    if (!hit) continue
    if (f.time < p.time - 0.001) result.splice(i, 0, hit)
    else result[i] = hit
  }
  return result
}
