import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { Bone, RotateCcw } from 'lucide-react'
import type { CorePhase, Point2D, PoseFrame, ShotRecord, SwingPhase } from '../types/analysis'
import { phaseAt } from '../engine/timeline'
import { accent, phases } from './TopBar'
import { drawDemo } from './demoCourt'

const steps: CorePhase[] = ['backswing', 'forward', 'contact', 'followThrough', 'finish']
const bones = [
  [11, 12],
  [11, 23],
  [12, 24],
  [23, 24],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [23, 25],
  [25, 27],
  [27, 31],
  [24, 26],
  [26, 28],
  [28, 32],
]
export function drawSkeleton(
  ctx: CanvasRenderingContext2D,
  l: PoseFrame['landmarks'],
  w: number,
  h: number,
  s: number,
  color: string,
) {
  const visible = (i: number) => l[i] && (l[i].visibility ?? 1) > 0.23
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.shadowColor = '#06162892'
  ctx.shadowBlur = 3
  for (const [a, b] of bones) {
    if (!visible(a) || !visible(b)) continue
    ctx.beginPath()
    ctx.moveTo(l[a].x * w, l[a].y * h)
    ctx.lineTo(l[b].x * w, l[b].y * h)
    ctx.lineWidth = 3 * s
    ctx.strokeStyle = '#e1ecf6'
    ctx.stroke()
  }
  if (visible(0) && visible(11) && visible(12)) {
    const { x, y } = l[0]
    ctx.beginPath()
    ctx.moveTo(x * w, y * h)
    ctx.lineTo(((l[11].x + l[12].x) * w) / 2, ((l[11].y + l[12].y) * h) / 2)
    ctx.lineWidth = 3 * s
    ctx.strokeStyle = '#e1ecf6'
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x * w, y * h, 10 * s, 0, Math.PI * 2)
    ctx.fillStyle = '#e1ecf6'
    ctx.fill()
  }
  for (const i of [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
    if (!visible(i)) continue
    ctx.beginPath()
    ctx.arc(l[i].x * w, l[i].y * h, 4.5 * s, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
  }
  ctx.restore()
}
export function drawTrace(
  ctx: CanvasRenderingContext2D,
  points: Point2D[],
  w: number,
  h: number,
  s: number,
  color: string,
) {
  ctx.save()
  ctx.lineCap = 'round'
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    if (Math.hypot(a.x - b.x, a.y - b.y) > 0.26) continue
    ctx.globalAlpha = 0.2 + (0.8 * i) / points.length
    ctx.beginPath()
    ctx.moveTo(a.x * w, a.y * h)
    ctx.lineTo(b.x * w, b.y * h)
    ctx.strokeStyle = color
    ctx.lineWidth = 5 * s
    ctx.stroke()
  }
  const p = points[points.length - 1]
  if (p) {
    ctx.beginPath()
    ctx.arc(p.x * w, p.y * h, 6 * s, 0, Math.PI * 2)
    ctx.fillStyle = '#fff'
    ctx.fill()
  }
  ctx.restore()
}

export function phaseCue(shot: ShotRecord, phase: SwingPhase) {
  const t = shot.phaseTimes
  if (phase === 'ready') return '看准备站位，留意分腿垫步和第一次移动。'
  if (phase === 'recovery') return '回位时把球拍带回身前，准备下一球。'
  const offset = t[phase] - t.contact
  const when =
    phase === 'contact'
      ? shot.contactSource === 'sound'
        ? '动作与声音定位'
        : shot.contactSource === 'motion'
          ? '动作定位，待复核'
          : shot.contactSource === 'manual'
            ? '手动标记'
            : '触球附近'
      : (offset < 0 ? '触球前 ' : '触球后 ') + Math.abs(offset).toFixed(2) + ' 秒'
  if (shot.coaching.phaseNotes) return when + ' · ' + shot.coaching.phaseNotes[phase]
  const h = shot.impactHeight
  const tips = {
    backswing: '观察转肩和引拍是否同时开始。',
    forward: '看髋部是否开始转动，再看手臂怎样跟上。',
    contact:
      h === undefined
        ? '慢放核对球拍与球的位置。'
        : h < -0.12
          ? '这时持拍手低于髋部。'
          : h > 0.94
            ? '这时持拍手接近或高于肩线。'
            : '这时持拍手在髋部到肩线之间。',
    followThrough: '沿着腕部轨迹，检查送拍有没有中断。',
    finish: '看收拍后能否顺势向场地中间回位。',
  }
  return when + ' · ' + tips[phase]
}

export function KineticChainPanel({
  shot,
  frame,
  videoRef,
  time,
  show,
  onToggle,
  onSeek,
  onReplay,
  lefty,
  looping,
}: {
  shot: ShotRecord
  frame?: PoseFrame
  videoRef: RefObject<HTMLVideoElement | null>
  time: number
  show: boolean
  lefty: boolean
  looping: boolean
  onToggle: () => void
  onSeek: (t: number) => void
  onReplay: () => void
}) {
  const left = useRef<HTMLCanvasElement>(null),
    right = useRef<HTMLCanvasElement>(null)
  const color = accent(shot),
    phase = phaseAt(time, shot.phaseTimes)
  const wrist = lefty ? 15 : 16
  const view = useMemo(() => {
    const boxes = shot.poseFrames.flatMap((f) => (f.playerBox?.h ? [f.playerBox] : []))
    if (!boxes.length) return
    const x = Math.min(...boxes.map((b) => b.x)),
      y = Math.min(...boxes.map((b) => b.y))
    return {
      x,
      y,
      w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
      h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
    }
  }, [shot])
  useLayoutEffect(() => {
    const video = videoRef.current
    const redraw = () => {
      if (video && (video.seeking || video.readyState < 2)) return
      const w = video?.videoWidth || 960,
        h = video?.videoHeight || 600
      const b = (time >= shot.startTime && time <= shot.endTime ? view : frame?.playerBox) ?? {
        x: 0,
        y: 0,
        w: 1,
        h: 1,
      }
      const z = Math.min(440 / (b.w * w || 1), 302 / (b.h * h || 1))
      for (const el of [left.current, right.current]) {
        const ctx = el?.getContext('2d')
        if (!ctx) continue
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.clearRect(0, 0, 480, 360)
        ctx.setTransform(z, 0, 0, z, 240 - (b.x + b.w / 2) * w * z, 194 - (b.y + b.h / 2) * h * z)
        if (el === left.current) {
          if (video) ctx.drawImage(video, 0, 0, w, h)
          else drawDemo(ctx, frame, color)
          if (!show) continue
        }
        if (!frame?.landmarks.length) continue
        drawSkeleton(ctx, frame.landmarks, w, h, 1 / z, color)
        const trail = frame.wristTrail.slice()
        const tip = frame.landmarks[wrist]
        if (tip && (tip.visibility ?? 1) > 0.23) trail.push(tip)
        drawTrace(ctx, trail, w, h, 1 / z, '#ffd061')
      }
    }
    redraw()
    video?.addEventListener('seeked', redraw)
    video?.addEventListener('loadeddata', redraw)
    return () => {
      video?.removeEventListener('seeked', redraw)
      video?.removeEventListener('loadeddata', redraw)
    }
  }, [frame, show, color, videoRef, time, view, shot, wrist])
  return (
    <section className="panel chain">
      <div className="row">
        <h2>
          动力链 <small>{phases[phase]}</small>
        </h2>
        <div className="inline">
          <button className="link" onClick={onToggle} aria-pressed={show}>
            <Bone />
            骨架
          </button>
          <button className="link" onClick={onReplay} aria-pressed={looping}>
            <RotateCcw />
            {looping ? '结束循环' : '0.25× 重播'}
          </button>
        </div>
      </div>
      <div className="twin">
        <div>
          <canvas width="480" height="360" ref={left} aria-label="同步动作特写" />
          <span>同步特写</span>
        </div>
        <div className="trace">
          <canvas width="480" height="360" ref={right} aria-label="手腕动作轨迹" />
          <span>手腕轨迹</span>
          {!frame?.landmarks.length ? (
            <p>此刻未跟到人体</p>
          ) : (
            frame.wristTrail.length < 2 && <em>手腕点不足</em>
          )}
        </div>
      </div>
      <div className="steps">
        {steps.map((s) => (
          <button key={s} aria-pressed={phase === s} onClick={() => onSeek(shot.phaseTimes[s])}>
            {phases[s]}
          </button>
        ))}
      </div>
      <p className="phase-cue">{phaseCue(shot, phase)}</p>
    </section>
  )
}
