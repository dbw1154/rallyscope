import type { BallPoint, CourtCalibration, Point2D, ShotMetrics, ShotType } from '../types/analysis'
import { applyHomography, computeHomography, distanceFromBaselineM, HALF_COURT_M } from './homography'

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

// Approximate apparent vertical scale with the projected singles width at
// each depth. Fit the heights that end at ground level, keeping a weak prior
// for sparse detections. A moving-camera clip cannot use this reconstruction.
export function fitVerticalMotion(
  track: BallPoint[],
  contact: number,
  duration: number,
  launch: Point2D,
  landing: Point2D,
  cal: CourtCalibration,
  ratio: number,
) {
  const H = computeHomography(
    [
      { x: 0, y: 0 },
      { x: 8.23, y: 0 },
      { x: 8.23, y: 23.77 },
      { x: 0, y: 23.77 },
    ],
    cal.corners,
  )
  const project = (x: number, y: number) => applyHomography(H, { x, y })
  let aa = 0.35,
    ab = 0,
    bb = 0.014,
    ac = 0.35,
    bc = 0.014 * 11.5,
    used = 0
  for (const p of track) {
    if (!p.visible) continue
    const u = (p.time - contact) / duration
    if (u < 0.015 || u > 0.92) continue
    const f = u * (1.2 - 0.2 * u)
    const x = launch.x + f * (landing.x - launch.x),
      y = launch.y + f * (landing.y - launch.y)
    const left = project(0, y),
      right = project(8.23, y)
    const scale = Math.hypot((right.x - left.x) * ratio, right.y - left.y) / 8.23
    if (scale < 0.005) continue
    const z = (project(x, y).y - p.y) / scale
    if (!(z > -0.1 && z < 7)) continue
    const a = 1 - u,
      b = 0.5 * duration * duration * u * a
    aa += a * a
    ab += a * b
    bb += b * b
    ac += a * z
    bc += b * z
    used++
  }
  const det = aa * bb - ab * ab
  if (used < 4 || det < 1e-8) return
  return {
    height: clamp((ac * bb - bc * ab) / det, 0.25, 2.4),
    acceleration: clamp((bc * aa - ac * ab) / det, 8, 19),
  }
}

export function estimateShotMetrics(params: {
  contactCourt: Point2D
  landingCourt: Point2D
  flightDurationSec: number
  /** Screen drop from apex to bounce, as a fraction of frame height. */
  normalizedApexDrop?: number
  vertical?: { height: number; acceleration: number }
  shotType: ShotType
}): ShotMetrics {
  const { contactCourt: a, landingCourt: b, flightDurationSec, normalizedApexDrop, shotType } = params
  const distance = Math.hypot(b.x - a.x, b.y - a.y)
  const t = clamp(Number.isFinite(flightDurationSec) ? flightDurationSec : 0.9, 0.28, 2.4)
  const h = params.vertical?.height ?? (shotType === 'forehand' ? 1.02 : 0.95)
  const g = 9.81
  // Approximate far-court scale. Invert ascent + descent times for effective
  // gravity, blending the noisy single-view observation with a weak spin prior.
  const drop = normalizedApexDrop ?? 0
  const apex = clamp(drop / 0.065, h, 5)
  const inferred = 2 * ((Math.sqrt(apex - h) + Math.sqrt(apex)) / t) ** 2
  const magnus = drop > 0 ? clamp(0.65 * (inferred - g) + 0.7, 0, 13) : 2
  const acceleration = params.vertical?.acceleration ?? g + magnus
  const vy = (acceleration * t) / 2 - h / t
  const height = (s: number) => h + vy * s - (acceleration * s * s) / 2
  // Horizontal drag: travel fraction = 1.2u - 0.2u² for elapsed fraction u.
  const fraction = a.y === b.y ? 0.5 : clamp((a.y - HALF_COURT_M) / (a.y - b.y), 0, 1)
  const netTime = (t * 2 * fraction) / (1.2 + Math.sqrt(1.44 - 0.8 * fraction))
  const speed = Math.hypot((1.2 * distance) / t, vy) * 3.6
  const rpm = clamp(8 * speed + 210 * magnus, 400, 4400)
  const hundreds = (n: number) => Math.round(n / 100) * 100
  return {
    flight: params.vertical
      ? {
          durationSec: t,
          distanceM: distance,
          launchHeightM: h,
          initialVy: vy,
          acceleration,
          netSec: a.y >= HALF_COURT_M && b.y <= HALF_COURT_M ? netTime : undefined,
        }
      : undefined,
    exitSpeedKmh: Math.round(speed),
    apexHeightM: Math.round(height(clamp(vy / acceleration, 0, t)) * 10) / 10,
    netClearanceCm:
      b.y <= HALF_COURT_M && a.y >= HALF_COURT_M ? Math.round((height(netTime) - 0.914) * 100) : NaN,
    distanceFromBaselineM: distanceFromBaselineM(b),
    spinMinRpm: hundreds(Math.max(0, rpm - 600)),
    spinMaxRpm: hundreds(rpm + 600),
  }
}
