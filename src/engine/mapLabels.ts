import type { Point2D } from '../types/analysis'

// Keep consecutive hits visible even in the compact view. Only the labels
// move. Each displaced label has a leader to the actual court coordinate.
export function placeNumbers(points: Point2D[], height: number) {
  // Leave room for the selected marker's outline on small court previews.
  const spacing = points.length <= 8 ? 30 : 20
  const labels: Point2D[] = []
  const limit = (value: number, extent: number) => Math.max(11, Math.min(extent - 11, value))
  const used = new Map<number, Point2D[]>()
  const cell = (p: Point2D) => Math.floor(p.y / spacing) * 16 + Math.floor(p.x / spacing)
  function available(p: Point2D) {
    const i = cell(p)
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++) {
        const neighbours = used.get(i + 16 * a + b)
        if (neighbours?.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < spacing * spacing)) return false
      }
    return true
  }
  for (const p of points) {
    let pos = { x: limit(p.x, 240), y: limit(p.y, height) }
    if (!available(pos)) {
      // Prefer the same side of the baseline, singles lines and net. A hit
      // just inside a line must not look long merely to avoid another dot.
      const zone = (v: number, a: number, b: number) => (v < a ? -1 : v > b ? 1 : 0)
      let cost = Infinity
      for (let r = 11; r <= 100 && r < cost; r += 5) {
        const n = Math.ceil((2 * Math.PI * r) / 7)
        for (let i = 0; i < n; i++) {
          const angle = (i * 2 * Math.PI) / n
          const q = { x: limit(p.x + r * Math.cos(angle), 240), y: limit(p.y + r * Math.sin(angle), height) }
          if (!available(q)) continue
          const crossesLine =
            zone(q.x, 45, 195) !== zone(p.x, 45, 195) || zone(q.y, 36, 230) !== zone(p.y, 36, 230)
          const changesHalf = p.x < 120 !== q.x < 120 || p.y < 126 !== q.y < 126
          const score = r + (crossesLine ? 100 : 0) + (changesHalf ? 12 : 0)
          if (score < cost) {
            pos = q
            cost = score
          }
        }
      }
    }
    const bucket = cell(pos)
    const row = used.get(bucket) ?? []
    row.push(pos)
    used.set(bucket, row)
    labels.push(pos)
  }
  return labels
}
