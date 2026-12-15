import type { Point2D, PoseFrame } from '../types/analysis'

type Context = CanvasRenderingContext2D
export function line(ctx: Context, points: Point2D[], color: string | CanvasGradient, width: number) {
  ctx.beginPath()
  for (const p of points) ctx.lineTo(p.x * 960, p.y * 600)
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke()
}
export function dot(ctx: Context, p: Point2D, color: string, r: number) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(p.x * 960, p.y * 600, r, 0, Math.PI * 2)
  ctx.fill()
}

// Project the demo's far and near singles baselines into the same space as its ball samples.
export function drawDemo(ctx: Context, frame: PoseFrame | undefined, color: string) {
  ctx.save()
  const light = ctx.createRadialGradient(480, 210, 10, 480, 300, 580)
  light.addColorStop(0, '#4089ab')
  light.addColorStop(0.63, '#205b86')
  light.addColorStop(1, '#113457')
  ctx.fillStyle = light
  ctx.fillRect(0, 0, 960, 600)
  const wall = ctx.createLinearGradient(0, 0, 0, 140)
  wall.addColorStop(0, '#050b12')
  wall.addColorStop(0.7, '#293c53')
  wall.addColorStop(1, '#10283c')
  ctx.fillStyle = wall
  ctx.fillRect(0, 0, 960, 140)
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = '#05131988'
    ctx.fillRect(i * 80, 0, 4, 140)
    ctx.shadowColor = '#baf9ff'
    ctx.shadowBlur = 22
    ctx.fillStyle = '#d4ffff'
    ctx.fillRect(i * 80 + 14, 61, 54, 3)
    ctx.shadowBlur = 0
  }
  ctx.font = '600 20px sans-serif'
  ctx.fillStyle = '#e5fff8aa'
  ctx.textAlign = 'center'
  ctx.fillText('Rallyscope', 480, 117)
  const court = (x: number, d: number) => {
    const p = (d * 0.36) / (0.88 - 0.52 * d)
    return { x: 0.5 + (x - 0.5) * (0.36 + 0.52 * p), y: 0.27 + 0.66 * p }
  }
  const white = '#edfff3c9'
  for (const x of [-1 / 6, 0, 1, 7 / 6]) line(ctx, [court(x, 0), court(x, 1)], white, 3)
  for (const d of [0, 1]) line(ctx, [court(-1 / 6, d), court(7 / 6, d)], white, 3)
  for (const d of [0.231, 0.769]) line(ctx, [court(0, d), court(1, d)], white, 2)
  line(ctx, [court(0.5, 0.231), court(0.5, 0.769)], white, 2)
  const net = court(-0.21, 0.5)
  const top = (x: number) => net.y - 0.102 + 0.014 * Math.sin(Math.PI * x)
  ctx.fillStyle = '#04191c77'
  ctx.fillRect(net.x * 960, top(0.5) * 600, (1 - 2 * net.x) * 960, 53)
  for (let i = 0; i <= 120; i++) {
    const x = net.x + ((1 - 2 * net.x) * i) / 120
    line(
      ctx,
      [
        { x, y: top(i / 120) },
        { x, y: net.y },
      ],
      '#06171c99',
      i % 120 === 0 ? 6 : 1,
    )
  }
  for (let i = 0; i < 10; i++)
    line(
      ctx,
      Array.from({ length: 31 }, (_, k) => ({
        x: net.x + ((1 - 2 * net.x) * k) / 30,
        y: top(k / 30) + i * 0.009,
      })),
      i ? '#06171c77' : white,
      i ? 1 : 5,
    )
  const a = frame?.landmarks
  if (a && a.length >= 33) {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const skin = '#ce8e63'
    const shorts = '#111c30'
    ctx.fillStyle = '#00151777'
    ctx.beginPath()
    ctx.ellipse((a[27].x + a[28].x) * 480, 515, 122, 13, 0, 0, Math.PI * 2)
    ctx.fill()
    for (const s of [0, 1]) {
      const hip = a[23 + s],
        knee = a[25 + s],
        foot = a[27 + s]
      line(ctx, [hip, knee, foot], skin, 23)
      line(ctx, [hip, knee], shorts, 36)
      line(ctx, [foot, a[31 + s]], '#edf7ff', 17)
      line(ctx, [a[29 + s], a[31 + s]], color, 5)
    }
    line(ctx, [a[0], { x: (a[11].x + a[12].x) / 2, y: a[11].y }], skin, 28)
    const jersey = ctx.createLinearGradient(a[11].x * 960, 0, a[12].x * 960, 0)
    jersey.addColorStop(0, '#72869d')
    jersey.addColorStop(0.55, '#f3f9ff')
    jersey.addColorStop(1, '#a3bbd1')
    ctx.fillStyle = jersey
    ctx.beginPath()
    for (const i of [11, 12, 24, 23]) ctx.lineTo(a[i].x * 960, a[i].y * 600)
    ctx.fill()
    line(ctx, [a[11], a[12]], '#e1eef4', 29)
    line(ctx, [a[11], a[12]], shorts, 6)
    const center = (a[11].x + a[12].x) * 480
    ctx.font = 'italic 900 28px sans-serif'
    ctx.fillStyle = shorts
    ctx.fillText('R', center, a[11].y * 600 + 47)
    line(ctx, [a[23], a[24]], shorts, 21)
    dot(ctx, a[0], skin, 30)
    dot(ctx, { x: a[0].x, y: a[0].y - 0.014 }, shorts, 29)
    line(ctx, [a[7], a[8]], color, 6)
    for (const s of [0, 1]) {
      line(ctx, [a[11 + s], a[13 + s], a[15 + s]], skin, 18)
      dot(ctx, a[11 + s], '#dae9ef', 16)
      dot(ctx, a[15 + s], '#fcffff', 10)
    }
    if (frame.racketTip) {
      const t = frame.racketTip,
        w = a[16]
      ctx.translate(w.x * 960, w.y * 600)
      const dx = (t.x - w.x) * 960,
        dy = (t.y - w.y) * 600
      ctx.rotate(Math.atan2(dy, dx))
      const length = Math.hypot(dx, dy)
      ctx.fillStyle = shorts
      ctx.fillRect(0, -3, length * 0.65, 6)
      ctx.beginPath()
      ctx.ellipse(length * 0.74, 0, length * 0.26, 16, 0, 0, Math.PI * 2)
      ctx.fillStyle = '#e4ffff44'
      ctx.fill()
      ctx.strokeStyle = color
      ctx.lineWidth = 4
      ctx.stroke()
      ctx.clip()
      ctx.fillStyle = '#e4ffffaa'
      for (let i = 0; i < length; i += 5) ctx.fillRect(i, -16, 1, 32)
      for (let i = -15; i < 16; i += 5) ctx.fillRect(0, i, length, 1)
    }
  }
  ctx.restore()
}
