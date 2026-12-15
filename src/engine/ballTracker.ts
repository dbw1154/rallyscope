import type { BallPoint, Point2D } from '../types/analysis';

// Synchronous scratch space reused across frames. Never retain an ImageData.
let weights = new Float32Array(0);
let queue = new Int32Array(0);
const unit = (n: number) => Math.max(0, Math.min(1, n));

export function detectBallInFrame(current: ImageData, previous: ImageData | null, lastBall: Point2D | null):
  { point: Point2D; confidence: number } | null {
  const { data, width, height } = current;
  const old = previous?.width === width && previous.height === height ? previous.data : null;
  const size = width * height;
  if (weights.length < size) {
    weights = new Float32Array(size);
    queue = new Int32Array(size);
  }
  weights.fill(0, 0, size);
  for (let i = 0; i < size; i++) {
    const k = i * 4;
    const r = data[k], g = data[k+1], b = data[k+2];
    if (g < 135 || r < .53*g || r > 1.26*g || g-b < 65 || r-b < 35 || !data[k+3]) continue;
    const motion = old ? unit((Math.abs(r-old[k])+Math.abs(g-old[k+1])+Math.abs(b-old[k+2])) / 160) : 1;
    weights[i] = (.45 + .55 * (g-b)/255) * (.32 + .68*motion);
  }
  let best = .22;
  let point: Point2D | undefined;
  for (let i = 0; i < size; i++) {
    if (!weights[i]) continue;
    let count = 1, mass = 0, sx = 0, sy = 0;
    let minX = width, maxX = 0, minY = height, maxY = 0;
    queue[0] = i;
    // Negative weights mark queued pixels.
    weights[i] *= -1;
    for (let j = 0; j < count; j++) {
      const p = queue[j], w = -weights[p], x = p % width, y = Math.floor(p / width);
      weights[p] = 0;
      mass += w;
      sx += w*x;
      sy += w*y;
      minX = Math.min(x, minX);
      maxX = Math.max(x, maxX);
      minY = Math.min(y, minY);
      maxY = Math.max(y, maxY);
      for (let row = Math.max(0,y-1); row <= Math.min(height-1,y+1); row++) {
        for (let col = Math.max(0,x-1); col <= Math.min(width-1,x+1); col++) {
          const q = row*width + col;
          if (weights[q] > 0) {
            weights[q] *= -1;
            queue[count++] = q;
          }
        }
      }
    }
    const dx = maxX-minX+1, dy = maxY-minY+1;
    if (count > Math.max(120, size*.003) || Math.max(dx,dy) > 3*Math.min(dx,dy)) continue;
    const x = (sx/mass+.5)/width, y = (sy/mass+.5)/height;
    const continuity = lastBall ? .65 + .35*Math.exp(-8*Math.hypot(x-lastBall.x,y-lastBall.y)) : 1;
    const score = mass/count * continuity * Math.min(1, .5 + count*.125) * Math.sqrt(count/(dx*dy));
    if (score > best) {
      best = score;
      point = { x, y };
    }
  }
  return point ? { point, confidence: unit(best) } : null;
}

export function smoothBallTrajectory(points: BallPoint[]): BallPoint[] {
  const ordered = points.filter(p => [p.time,p.x,p.y].every(Number.isFinite)).sort((a,b) => a.time-b.time);
  const samples = ordered.filter((p,i) => !i || ordered[i-1].time < p.time);
  const clean = samples.filter((p,i) => {
    const a = samples[i-1], b = samples[i+1];
    if (!a || !b) return true;
    const u = (p.time-a.time)/(b.time-a.time);
    const error = Math.hypot(p.x-a.x-u*(b.x-a.x), p.y-a.y-u*(b.y-a.y));
    return error <= Math.max(.075, .85*Math.hypot(b.x-a.x,b.y-a.y));
  });
  // A bounce changes vertical velocity abruptly. Keep the measured point and
  // never fit a single parabola across the two sides of that discontinuity.
  const bounce = clean.map((p,i) => i >= 2 && i+1 < clean.length &&
    clean[i-2].y < clean[i-1].y && p.y-clean[i-1].y > .005 && p.y-clean[i+1].y > .005);
  // Local least squares in centered, scaled time, including irregular frame intervals.
  const result = clean.map((p,i) => {
    if (!i || i === clean.length-1 || clean.length < 4 || bounce[i]) return { ...p };
    const window = clean.slice(bounce[i-1] ? i-1 : Math.max(0,i-2), bounce[i+1] ? i+2 : i+3);
    const span = window[window.length-1].time-window[0].time;
    const t = window.map(q => (q.time-p.time)/span);
    const sum = (power: number) => t.reduce((s,n) => s+n**power,0);
    const a = sum(1), b = sum(2), c = sum(3), d = sum(4);
    const A = b*d-c*c, B = b*c-a*d, C = a*c-b*b;
    const det = t.length*A+a*B+b*C;
    if (Math.abs(det) < 1e-12) return { ...p };
    const fit = (key: 'x'|'y') => unit(window.reduce((s,q,j) =>
      s+q[key]*(A+B*t[j]+C*t[j]**2),0)/det);
    return { ...p, x: fit('x'), y: fit('y') };
  });
  // Interpolate supplied speed anchors. Without calibration use a rough screen
  // scale only; the video pipeline supplies court-based launch/landing anchors.
  let left = -1, right = 0;
  return result.map((p,i) => {
    while (right < result.length && !Number.isFinite(result[right].speedKmh)) right++;
    if (right === i) {
      left = i;
      right++;
      return p;
    }
    const a = result[left], b = result[right];
    if (a && b) return { ...p, speedKmh: Math.round(Number(a.speedKmh) +
      (Number(b.speedKmh)-Number(a.speedKmh))*(p.time-a.time)/(b.time-a.time)) };
    const prev = result[i-1] ?? p, next = result[i+1] ?? p;
    const speed = 3.6*Math.hypot(12*(next.x-prev.x),36*(next.y-prev.y))/Math.max(.001,next.time-prev.time);
    return { ...p, speedKmh: a?.speedKmh ?? b?.speedKmh ?? Math.min(190,Math.round(speed)) };
  });
}
