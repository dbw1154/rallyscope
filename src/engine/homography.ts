import type { CourtCalibration, Point2D } from '../types/analysis';

export const SINGLES_WIDTH_M = 8.23;
export const DOUBLES_WIDTH_M = 10.97;
export const COURT_LENGTH_M = 23.77;
export const HALF_COURT_M = COURT_LENGTH_M / 2;

export const DEFAULT_COURT_CALIBRATION: CourtCalibration = {
  corners: [{ x: .32, y: .27 }, { x: .68, y: .27 }, { x: .94, y: .93 }, { x: .06, y: .93 }],
};

type Quad = CourtCalibration['corners'];
const court: Quad = [
  { x: 0, y: 0 }, { x: SINGLES_WIDTH_M, y: 0 },
  { x: SINGLES_WIDTH_M, y: COURT_LENGTH_M }, { x: 0, y: COURT_LENGTH_M },
];

// Fix h33 to 1. Scale each equation before partial pivoting.
export function computeHomography(src: Quad, dst: Quad): number[] {
  const rows = src.flatMap(({ x, y }, i) => {
    const { x: u, y: v } = dst[i];
    return [
      [x, y, 1, 0, 0, 0, -u*x, -u*y, u],
      [0, 0, 0, x, y, 1, -v*x, -v*y, v],
    ];
  }).map(row => {
    const scale = Math.max(...row.map(Math.abs));
    return row.map(v => v / scale);
  });
  for (let i = 0; i < 8; i++) {
    let pivot = i;
    for (let j = i + 1; j < 8; j++) {
      if (Math.abs(rows[j][i]) > Math.abs(rows[pivot][i])) pivot = j;
    }
    [rows[i], rows[pivot]] = [rows[pivot], rows[i]];
    const divisor = rows[i][i];
    if (!(Math.abs(divisor) > 1e-12)) throw new RangeError('Degenerate court calibration');
    for (let k = i; k <= 8; k++) rows[i][k] /= divisor;
    for (let j = 0; j < 8; j++) {
      if (j === i) continue;
      const factor = rows[j][i];
      for (let k = i; k <= 8; k++) rows[j][k] -= factor * rows[i][k];
    }
  }
  return [...rows.map(row => row[8]), 1];
}

export function applyHomography(H: number[], { x, y }: Point2D): Point2D {
  const w = H[6]*x + H[7]*y + H[8];
  if (!Number.isFinite(w) || Math.abs(w) < 1e-12) throw new RangeError('Point on horizon');
  return { x: (H[0]*x + H[1]*y + H[2])/w, y: (H[3]*x + H[4]*y + H[5])/w };
}

// Preserve out-of-bounds projections so callers can reject implausible bounces.
export function projectImageToCourt(pt: Point2D, calibration: CourtCalibration): Point2D {
  return applyHomography(computeHomography(calibration.corners, court), pt);
}

export function projectCourtToImage(pt: Point2D, calibration: CourtCalibration): Point2D {
  return applyHomography(computeHomography(court, calibration.corners), pt);
}

export function distanceFromBaselineM(pt: Point2D): number {
  return Math.abs(pt.y);
}
