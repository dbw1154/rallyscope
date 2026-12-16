import type { PoseFrame } from '../types/analysis'
type Box = NonNullable<PoseFrame['playerBox']>
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(x, hi))

// The original and skeleton panels share this exact, unmirrored projection.
// Keep a stable shot-wide camera unless it would crop the current player.
// If filling the panel would cut off the body, centre the source with margins.
export function frameCrop(view: Box, target: Box | undefined, w: number, h: number) {
  const fit = Math.min(442 / (view.w * w || 1), 309 / (view.h * h || 1))
  const desired = Math.max(fit, 480 / w, 360 / h)
  const z = target?.h ? Math.min(desired, 460 / (target.w * w || 1), 336 / (target.h * h)) : desired
  const offset = (
    axis: 'x' | 'y',
    dimension: 'w' | 'h',
    source: number,
    viewport: number,
    center: number,
  ) => {
    const scaled = source * z
    if (scaled <= viewport) return (viewport - scaled) / 2
    let position = center - (view[axis] + view[dimension] / 2) * scaled
    if (target?.h) {
      const edge = target[axis] * scaled
      position = clamp(position, 10 - edge, viewport - 10 - edge - target[dimension] * scaled)
    }
    return clamp(position, viewport - scaled, 0)
  }
  return { z, left: offset('x', 'w', w, 480, 240), top: offset('y', 'h', h, 360, 192) }
}
