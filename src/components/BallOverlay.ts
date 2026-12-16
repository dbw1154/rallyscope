import type { BallPoint, ShotRecord, ShotTrace } from '../types/analysis'
import { cameraAt, tracePoint } from '../engine/trace'
import { interpolate } from '../engine/pathFit'

type Line = { part: ShotTrace['segments'][number]['part']; points: BallPoint[]; estimated: boolean }

// Draw one continuous stroke per section. A short missed frame between two
// detections shouldn't produce a row of alternating white and coloured dashes.
export function linesFor(trace: ShotTrace) {
  const lines: Line[] = []
  for (const { part, points } of trace.segments) {
    let run: Line | undefined
    let seen = -1,
      next = 0
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i],
        b = points[i + 1]
      if (a.visible !== false) seen = i
      next = Math.max(next, i + 1)
      while (next < points.length && points[next].visible === false) next++
      const span = next < points.length && seen >= 0 ? points[next].time - points[seen].time : Infinity
      const estimated = span > 0.148
      if (!run || run.estimated !== estimated) {
        run = { part, estimated, points: [a] }
        lines.push(run)
      }
      const n = Math.max(1, Math.ceil((b.time - a.time) * 90))
      for (let k = 1; k < n; k++)
        run.points.push(interpolate(points, i, a.time + ((b.time - a.time) * k) / n))
      run.points.push(b)
    }
  }
  return lines
}

export function paintPath(
  ctx: CanvasRenderingContext2D,
  shot: ShotRecord,
  trace: ShotTrace,
  lines: Line[],
  color: string,
  time: number,
  full: boolean,
  playing: boolean,
) {
  const { width: w, height: h } = ctx.canvas
  const unit = Math.max(w, h) / 644
  const pan = cameraAt(trace, time)
  const xy = (p: BallPoint) => [(p.x + pan.x) * w, (p.y + pan.y) * h] as const
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const head = tracePoint(trace, time)
  const elapsed = time - shot.contactTime
  for (const { part, points, estimated } of lines) {
    const begin = points[0]
    if (!full && begin.time > time) continue
    const arrival = part === 'incoming',
      faint = part === 'rebound'
    const end = points[points.length - 1]
    const lineColor = arrival ? '#d4f4ff' : color
    const [x, y] = xy(begin)
    const width = unit * (arrival ? 2.06 : faint ? 2.14 : 2.96)
    const alpha = arrival ? (elapsed > 0 ? 0.62 : 0.94) : faint ? 0.8 : 1
    ctx.beginPath()
    ctx.moveTo(x, y)
    for (let j = 1; j < points.length; j++) {
      const p = points[j]
      if (!full && p.time > time) {
        if (head) ctx.lineTo(head.x * w, head.y * h)
        break
      }
      ctx.lineTo(...xy(p))
    }
    ctx.globalAlpha = alpha * (estimated ? 0.6 : 0.87)
    ctx.strokeStyle = '#00151f96'
    ctx.lineWidth = width + 1.92 * unit
    ctx.stroke()
    if (estimated) {
      ctx.lineWidth = width * 0.42
      ctx.strokeStyle = lineColor + '97'
      ctx.stroke()
      ctx.setLineDash([6 * unit, 5 * unit])
    }
    ctx.globalAlpha = alpha
    // A newly growing gradient path can stall the first impact on a cold GPU.
    // Keep the measured and estimated segments identical in both modes.
    if (playing) {
      ctx.strokeStyle = lineColor
    } else {
      const [ex, ey] = xy(end)
      const gradient = ctx.createLinearGradient(x, y, ex, ey)
      gradient.addColorStop(0, lineColor + (arrival ? '42' : 'c9'))
      gradient.addColorStop(0.72, lineColor)
      gradient.addColorStop(1, lineColor + (faint ? '81' : 'ff'))
      ctx.strokeStyle = gradient
    }
    ctx.lineWidth = estimated ? width * 0.76 : width
    ctx.stroke()
    ctx.setLineDash([])
  }
  ctx.globalAlpha = 1
  if (shot.landingImage && shot.landingTime !== undefined && (full || time >= shot.landingTime)) {
    const x = shot.landingImage.x * w,
      y = shot.landingImage.y * h
    const predicted = shot.landingSource === 'projected'
    ctx.beginPath()
    ctx.ellipse(x, y, 10 * unit, 5.4 * unit, 0, 0, Math.PI * 2)
    ctx.fillStyle = '#08122180'
    ctx.fill()
    if (predicted) ctx.setLineDash([4 * unit, 3 * unit])
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 1.8 * unit
    ctx.stroke()
    ctx.setLineDash([])
    ctx.beginPath()
    ctx.ellipse(x, y, 4.2 * unit, 2.6 * unit, 0, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
  }
  if (head) {
    const x = head.x * w,
      y = head.y * h
    ctx.beginPath()
    ctx.arc(x, y, 6.5 * unit, 0, 2 * Math.PI)
    ctx.lineWidth = 4 * unit
    ctx.strokeStyle = '#092433a3'
    ctx.stroke()
    ctx.lineWidth = 1.7 * unit
    ctx.strokeStyle = '#fff'
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x, y, 3.65 * unit, 0, 2 * Math.PI)
    ctx.fillStyle = head.visible === false ? color + '80' : color
    ctx.fill()
  }
  ctx.restore()
}
