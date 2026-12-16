import type { CourtCalibration } from '../types/analysis'
import { projectCourtToImage } from './homography'

// Detect a fixed, near-symmetric baseline view. Reject partial courts instead
// of assigning a generic quadrilateral to an arbitrary portrait or side view.
export function autoCourt({ width: w, height: h, data }: ImageData): CourtCalibration | null {
  if (w < h || w < 240) return null
  const mask = new Uint8Array(w * h)
  for (let p = 0; p < w * h; p++) {
    const k = p * 4,
      g = data[k + 1]
    const red = data[k],
      blue = data[k + 2]
    if (g > 146 && red > g - 32 && blue > g - 46 && Math.abs(red - blue) < 66) {
      mask[p] = 1
      continue
    }
    // In a compressed camera recording the far baseline can be a single
    // blue-tinted pixel. Look for a pale ridge with darker court on BOTH
    // sides. Solid pale surfaces and one-sided transitions fail this test.
    if (g < 104 || red < g - 35 || blue < g - 35 || Math.abs(red - blue) > 65) continue
    const u = p % w
    if (u < 3 || u >= w - 3 || p < w * 3 || p >= (h - 3) * w) continue
    const brighter = (i: number) => g - data[i + 1] >= 9 && red - data[i] + (g - data[i + 1]) >= 23
    if ((brighter(k - 12) && brighter(k + 12)) || (brighter(k - 12 * w) && brighter(k + 12 * w))) mask[p] = 1
  }
  function hLine(low: number, high: number, span: number) {
    let best = 0,
      y0 = 0,
      slope = 0
    for (let y = Math.round(h * low); y < h * high; y++)
      for (let j = -4; j <= 4; j++) {
        let score = 0
        const m = j * 0.006
        for (let x = Math.round(w * (0.5 - span)); x < w * (0.5 + span); x += 2) {
          const p = Math.round(y + (x - w / 2) * m) * w + x
          if (mask[p] && (!mask[p - w * 4] || !mask[p + w * 4])) score++
        }
        if (score > best) {
          best = score
          y0 = y
          slope = m
        }
      }
    return { at: (x: number) => y0 + slope * (x - w / 2), y: y0, score: best / (span * w) }
  }
  const near = hLine(0.57, 0.96, 0.34)
  if (near.score < 0.5) return null
  // A singles sideline is the inner long diagonal. Fit x(y) from line support.
  function side(sign: number) {
    let score = 0,
      a = 0,
      b = 0
    const rows = Math.floor(h * 0.24)
    for (let x = 0; x < w; x += 2) {
      const offset = (x / w - 0.5) * sign
      if (offset < 0.155 || offset > 0.495) continue
      for (let m = 0.08; m < 1.85; m += 0.012) {
        let votes = 0
        for (let dy = 8; dy < rows; dy += 2) {
          const col = Math.round(x - sign * dy * m)
          if (col < 1 || col >= w - 1) continue
          const p = (near.y - dy) * w + col
          if (mask[p] || mask[p - 1] || mask[p + 1]) votes++
        }
        const inner = votes * (1 - 0.5 * offset)
        if (inner > score) {
          score = inner
          a = x
          b = m * sign
        }
      }
    }
    let quality = 0,
      origin = a,
      gradient = b
    for (let x = a - 5; x <= a + 5; x++)
      for (let m = b - 0.09; m < b + 0.09; m += 0.003) {
        let votes = 0
        for (let dy = 8; dy < h * 0.41; dy += 2) {
          const p = (near.y - dy) * w + Math.round(x - m * dy)
          votes += mask[p] + 0.25 * (mask[p - 1] + mask[p + 1])
        }
        if (votes > quality) {
          origin = x
          gradient = m
          quality = votes
        }
      }
    return { at: (y: number) => origin + (y - near.y) * gradient, score: (score * 2) / rows }
  }
  const left = side(-1),
    right = side(1)
  if (Math.min(left.score, right.score) < 0.46) return null

  function corner(row: typeof near, col: typeof left) {
    const y = row.at(col.at(row.y))
    return { x: col.at(y) / w, y: y / h }
  }
  function support(a: { x: number; y: number }, b: { x: number; y: number }, radius: number) {
    let hits = 0
    for (let i = 1; i < 40; i++) {
      const x = Math.round(w * (a.x + ((b.x - a.x) * i) / 40)),
        y = Math.round(h * (a.y + ((b.y - a.y) * i) / 40))
      for (let j = -radius; j <= radius; j++)
        if (mask[(y + j) * w + x]) {
          hits++
          break
        }
    }
    return hits / 39
  }
  // The net tape can be brighter than the far baseline. Compare independent
  // service-line support for every far-baseline hypothesis.
  let best = 1.46,
    chosen: CourtCalibration | null = null
  for (let y = Math.round(h * 0.1); y < h * 0.5 && y < near.y - h * 0.22; y++) {
    const ratio = (right.at(y) - left.at(y)) / (right.at(near.y) - left.at(near.y))
    if (ratio < 0.14 || ratio > 0.77) continue
    for (let j = -3; j <= 3; j++) {
      const far = { at: (x: number) => y + (x - w / 2) * j * 0.009, y, score: 0 }
      const corners: CourtCalibration['corners'] = [
        corner(far, left),
        corner(far, right),
        corner(near, right),
        corner(near, left),
      ]
      if (corners.some((p) => p.x < 0 || p.x > 1)) continue
      const exact = support(corners[0], corners[1], 0)
      // Require direct support plus agreement in a single pixel band when
      // video resampling splits a very thin baseline across two scan lines.
      if (exact < 0.15) continue
      const stripe = exact >= 0.4 ? exact : exact * 0.45 + support(corners[0], corners[1], 1) * 0.55
      const cal: CourtCalibration = { mode: 'baseline', auto: true, corners }
      const line = (y: number, r: number) =>
        support(projectCourtToImage({ x: 0, y }, cal), projectCourtToImage({ x: 8.23, y }, cal), r)
      const service = line(18.285, Math.round(h * 0.014))
      if (service < 0.4) continue
      const opposite = line(5.485, Math.round(h * 0.008)),
        close = line(18.285, 2)
      if (stripe < 0.4 && (service < 0.8 || close < 0.7 || opposite < 0.48)) continue
      const score = stripe + service + 0.36 * opposite + 0.5 * close
      if (score > best) {
        best = score
        chosen = cal
      }
    }
  }
  return chosen
}
