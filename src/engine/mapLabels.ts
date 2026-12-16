import type { Point2D } from '../types/analysis'

// The small map always shows the actual coordinates. On the expanded
// map only the labels move, with thin leaders back to the original points.
export function placeNumbers(points: Point2D[], height: number) {
  const labels: Point2D[] = []
  const limit = (value: number, extent: number) => Math.max(11, Math.min(extent - 11, value))
  const used = new Map<number, Point2D[]>()
  const cell = (p: Point2D) => Math.floor(p.y / 20) * 16 + Math.floor(p.x / 20)
  function available(p: Point2D) {
    const i = cell(p)
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++) {
        const neighbours = used.get(i + 16 * a + b)
        if (neighbours?.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < 20 * 20)) return false
      }
    return true
  }
  for (const p of points) {
    let pos = { x: limit(p.x, 240), y: limit(p.y, height) }
    if (!available(pos)) {
      search: for (let r = 11; r <= 100; r += 5) {
        const n = Math.ceil((2 * Math.PI * r) / 7)
        for (let i = 0; i < n; i++) {
          const angle = (i * 2 * Math.PI) / n
          const q = { x: limit(p.x + r * Math.cos(angle), 240), y: limit(p.y + r * Math.sin(angle), height) }
          if (available(q)) {
            pos = q
            break search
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
