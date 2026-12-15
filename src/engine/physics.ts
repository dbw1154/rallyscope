import type { Point2D, ShotMetrics, ShotType } from '../types/analysis';
import { distanceFromBaselineM, HALF_COURT_M } from './homography';

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function estimateShotMetrics(params: {
  contactCourt: Point2D;
  landingCourt: Point2D;
  flightDurationSec: number;
  /** Screen drop from apex to bounce, as a fraction of frame height. */
  normalizedApexDrop?: number;
  shotType: ShotType;
}): ShotMetrics {
  const { contactCourt: a, landingCourt: b, flightDurationSec, normalizedApexDrop, shotType } = params;
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  const t = clamp(Number.isFinite(flightDurationSec) ? flightDurationSec : .9, .3, 1.9);
  const h = shotType === 'forehand' ? 1.02 : .95;
  const g = 9.81;
  // Approximate far-court scale. Invert ascent + descent times for effective
  // gravity, blending the noisy single-view observation with a weak spin prior.
  const drop = normalizedApexDrop ?? 0;
  const apex = clamp(drop / .065, h, 5);
  const inferred = 2 * ((Math.sqrt(apex - h) + Math.sqrt(apex)) / t) ** 2;
  const magnus = drop > 0 ? clamp(.65 * (inferred - g) + .7, 0, 13) : 2;
  const acceleration = g + magnus;
  const vy = acceleration * t / 2 - h / t;
  const height = (s: number) => h + vy*s - acceleration*s*s/2;
  // Horizontal drag: travel fraction = 1.2u - 0.2u² for elapsed fraction u.
  const fraction = a.y === b.y ? .5 : clamp((a.y - HALF_COURT_M) / (a.y - b.y), 0, 1);
  const netTime = t * 2 * fraction / (1.2 + Math.sqrt(1.44 - .8*fraction));
  const speed = clamp(Math.hypot(1.2 * distance / t, vy) * 3.6, 45, 190);
  const rpm = clamp(8 * speed + 210 * magnus, 400, 4400);
  const hundreds = (n: number) => Math.round(n / 100) * 100;
  return {
    exitSpeedKmh: Math.round(speed),
    apexHeightM: Math.round(height(clamp(vy / acceleration, 0, t)) * 10) / 10,
    netClearanceCm: Math.max(5, Math.round((height(netTime) - .914) * 100)),
    distanceFromBaselineM: clamp(distanceFromBaselineM(b), .2, 11.5),
    spinMinRpm: hundreds(Math.max(0, rpm - 600)),
    spinMaxRpm: hundreds(rpm + 600),
  };
}
