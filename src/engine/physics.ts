import type { BallPoint, CourtCalibration, Point2D, ShotMetrics, ShotType } from '../types/analysis'
import { applyHomography, computeHomography, distanceFromBaselineM, HALF_COURT_M } from './homography'

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

// Approximate apparent vertical scale with the projected singles width at
// each depth. The fitted height ends at ground level. Reject sparse or
// inconsistent detections and moving-camera clips.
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
  if (cal.mode === 'free' || !(duration > 0) || !(ratio > 0)) return
  const samples: { u: number; a: number; b: number; z: number }[] = []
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
    samples.push({ u, a, b, z })
  }
  if (samples.length < 4) return
  let height = 0,
    acceleration = 0,
    sensitivity = 0
  // First fit a straight least-squares model of height. Then downweight
  // isolated ball detections further than 12 cm from the reconstructed arc.
  for (let pass = 0; pass < 2; pass++) {
    let aa = 0,
      ab = 0,
      bb = 0,
      ac = 0,
      bc = 0
    for (const { a, b, z } of samples) {
      const error = Math.abs(a * height + b * acceleration - z)
      const weight = pass === 0 || error <= 0.12 ? 1 : 0.12 / error
      aa += weight * a * a
      ab += weight * a * b
      bb += weight * b * b
      ac += weight * a * z
      bc += weight * b * z
    }
    const det = aa * bb - ab * ab
    if (det < 1e-8) return
    height = (ac * bb - bc * ab) / det
    acceleration = (bc * aa - ac * ab) / det
    sensitivity = Math.sqrt(aa / det)
  }
  const rms = Math.sqrt(
    samples.reduce((sum, p) => sum + (p.z - p.a * height - p.b * acceleration) ** 2, 0) / samples.length,
  )
  const positions = samples.map((p) => p.u)
  const span = Math.max(...positions) - Math.min(...positions)
  if (height < 0.1 || height > 2.85 || acceleration < 5 || acceleration > 23 || rms > 0.32 || span < 0.24)
    return
  return {
    height,
    acceleration,
    sampleCount: samples.length,
    span,
    rms,
    uncertainty: Math.max(0.04, rms) * sensitivity,
    coversArc: Math.min(...positions) < 0.36 && Math.max(...positions) > 0.62,
  }
}

type Vertical = { height: number; acceleration: number } & Partial<
  NonNullable<ReturnType<typeof fitVerticalMotion>>
>
const radius = 0.033
const gravity = 9.81
// Cross & Lindsey (2014), free-flight data, Fig. 8. Use a linear local
// approximation CL ≈ 0.55 S, S = radius * omega / velocity. The effective
// downward acceleration is inferred from visible points, not a guessed spin
// prior. This wide interval describes equivalent topspin, not total spin or
// a statistical confidence interval. Side spin, wind and ball wear are unknown.
function spinRange(fit: Vertical, duration: number, distance: number, projected: boolean) {
  const none = { spinMinRpm: NaN, spinMaxRpm: NaN }
  const speed = distance / duration
  if (
    !fit.coversArc ||
    (fit.sampleCount ?? 0) < 7 ||
    (fit.span ?? 0) < 0.46 ||
    (fit.rms ?? 1) > 0.16 ||
    (fit.uncertainty ?? Infinity) > 1.35 ||
    speed < 12 ||
    speed > 34 ||
    fit.height < 0.25 ||
    fit.height > 2.35
  )
    return none
  const scale = (1.21 * Math.PI * radius ** 2) / (2 * 0.057)
  const verticalDrag = (-scale * 0.507 * speed * fit.height) / duration
  const lift = fit.acceleration - gravity - verticalDrag
  const perRpm = scale * 0.55 * radius * speed * ((2 * Math.PI) / 60)
  const rpm = lift / perRpm
  const spinParameter = (rpm * 2 * Math.PI * radius) / (60 * speed)
  if (!(lift > 0.28 && spinParameter <= 0.55)) return none
  // Propagate position error and the scatter of lift coefficients. Widen the
  // interval when the bounce was inferred from flight rather than observed.
  const uncertainty = Math.hypot(fit.uncertainty!, 0.04 * scale * speed ** 2, projected ? 0.95 : 0.55)
  const width = Math.max(500, uncertainty / perRpm + 0.15 * rpm)
  if (width > 1850) return none
  return {
    spinMinRpm: Math.floor(Math.max(0, rpm - width) / 100) * 100,
    spinMaxRpm: Math.ceil((rpm + width) / 100) * 100,
  }
}

export function estimateShotMetrics(params: {
  contactCourt: Point2D
  landingCourt: Point2D
  flightDurationSec: number
  /** Screen drop from apex to bounce, as a fraction of frame height. */
  normalizedApexDrop?: number
  vertical?: Vertical
  projected?: boolean
  shotType: ShotType
}): ShotMetrics {
  const { contactCourt: a, landingCourt: b, flightDurationSec, normalizedApexDrop, shotType } = params
  const distance = Math.hypot(b.x - a.x, b.y - a.y)
  const t = clamp(Number.isFinite(flightDurationSec) ? flightDurationSec : 0.9, 0.28, 2.4)
  const h = params.vertical?.height ?? (shotType === 'forehand' ? 1.02 : 0.95)
  const g = gravity
  // An optional screen-drop estimate is only for callers providing a
  // standalone arc, never enough evidence for RPM.
  const drop = normalizedApexDrop ?? 0
  const apex = clamp(drop / 0.065, h, 5)
  const inferred = 2 * ((Math.sqrt(apex - h) + Math.sqrt(apex)) / t) ** 2
  const magnus = drop > 0 ? clamp(inferred - g, 0, 13) : 0
  const acceleration = params.vertical?.acceleration ?? g + magnus
  const vy = (acceleration * t) / 2 - h / t
  const height = (s: number) => h + vy * s - (acceleration * s * s) / 2
  // Horizontal drag: travel fraction = 1.2u - 0.2u² for elapsed fraction u.
  const fraction = a.y === b.y ? 0.5 : clamp((a.y - HALF_COURT_M) / (a.y - b.y), 0, 1)
  const netTime = (t * 2 * fraction) / (1.2 + Math.sqrt(1.44 - 0.8 * fraction))
  const speed = Math.hypot((1.2 * distance) / t, params.vertical || drop > 0 ? vy : 0) * 3.6
  const atNet = a.x + fraction * (b.x - a.x)
  const crosses = a.y >= HALF_COURT_M && b.y <= HALF_COURT_M
  // Smooth sag from the centre strap to the singles sticks. Report clearance
  // underneath the ball, not to its centre.
  const netHeight = 0.914 + 0.156 * clamp(((atNet - 4.115) / 5.029) ** 2, 0, 1)
  const hasArc = !!params.vertical || drop > 0
  const spin =
    params.vertical && crosses
      ? spinRange(params.vertical, t, distance, !!params.projected)
      : { spinMinRpm: NaN, spinMaxRpm: NaN }
  return {
    flight: params.vertical
      ? {
          durationSec: t,
          distanceM: distance,
          launchHeightM: h,
          initialVy: vy,
          acceleration,
          netSec: crosses ? netTime : undefined,
          netHeightM: crosses ? netHeight : undefined,
        }
      : undefined,
    exitSpeedKmh: Math.round(speed),
    apexHeightM: hasArc ? Math.round(height(clamp(vy / acceleration, 0, t)) * 10) / 10 : NaN,
    netClearanceCm: hasArc && crosses ? Math.round((height(netTime) - netHeight - radius) * 100) : NaN,
    distanceFromBaselineM: distanceFromBaselineM(b),
    ...spin,
  }
}
