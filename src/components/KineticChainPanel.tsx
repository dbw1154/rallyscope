import { Button, Toolbar } from 'glisse'
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Bone, Maximize, Play, Pause, SkipBack, SkipForward } from 'lucide-react'
import type { CorePhase, Point2D, PoseFrame, ShotRecord, SwingPhase } from '../types/analysis'
import { frameCrop } from '../engine/framing'
import type { PlaybackClock } from './playback'
import { phaseAt, poseAt } from '../engine/timeline'
import { accent, phases } from './TopBar'
import { Sheet } from './CoachingCard'
import { drawDemo } from './demoCourt'

const steps: CorePhase[] = ['backswing', 'forward', 'contact', 'followThrough', 'finish']
const stageItems = steps.map((value) => ({ label: phases[value], value }))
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
  wrist = 16,
  diagram = false,
) {
  const visible = (i: number) => l[i] && (l[i].visibility ?? 1) > 0.23
  const arm = (i: number) => i === wrist || i === wrist - 2
  const core = '#4be5ff',
    leg = '#cef767',
    grip = '#ff8749'
  const tone = (i: number) =>
    arm(i) ? grip : i > 24 ? leg : i === 15 || i === 16 || i === 13 || i === 14 ? color : core
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const stroke = (tint: string, size: number) => {
    ctx.lineWidth = (size + 3) * s
    ctx.strokeStyle = '#07141cdc'
    ctx.stroke()
    ctx.strokeStyle = tint
    ctx.lineWidth = size * s
    ctx.stroke()
  }
  if ([11, 12, 24, 23].every(visible)) {
    ctx.beginPath()
    for (const i of [11, 12, 24, 23]) ctx.lineTo(l[i].x * w, l[i].y * h)
    ctx.closePath()
    ctx.fillStyle = diagram ? '#5ad7fc2e' : '#58daf517'
    ctx.fill()
  }
  for (const [a, b] of bones) {
    if (!visible(a) || !visible(b)) continue
    ctx.beginPath()
    ctx.moveTo(l[a].x * w, l[a].y * h)
    ctx.lineTo(l[b].x * w, l[b].y * h)
    stroke(tone(b), diagram ? 4.6 : 3.6)
  }
  if (visible(0) && visible(11) && visible(12)) {
    const head = l[0],
      x = (l[11].x + l[12].x) * 0.5 * w,
      y = (l[11].y + l[12].y) * 0.5 * h
    const r = Math.min(22 * s, Math.max(12 * s, Math.hypot(head.x * w - x, head.y * h - y) * 0.56))
    ctx.beginPath()
    ctx.moveTo(head.x * w, head.y * h)
    ctx.lineTo(x, y)
    stroke(core, 3.8)
    ctx.beginPath()
    ctx.arc(head.x * w, head.y * h, r, 0, 2 * Math.PI)
    ctx.fillStyle = diagram ? '#203d4e' : '#0d172238'
    ctx.fill()
    stroke(core, 2.8)
  }
  for (const i of [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
    if (!visible(i)) continue
    ctx.beginPath()
    ctx.arc(l[i].x * w, l[i].y * h, (i === wrist ? 6.5 : 4.7) * s, 0, Math.PI * 2)
    ctx.fillStyle = '#0e1d26'
    ctx.fill()
    ctx.lineWidth = 2.5 * s
    ctx.strokeStyle = tone(i)
    ctx.stroke()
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
  timeline,
  playhead,
  videoRef,
  time,
  show,
  onToggle,
  onSeek,
  onReplay,
  lefty,
  looping,
  onPause,
  onPlay,
  playing,
  fps,
}: {
  shot: ShotRecord
  timeline?: PoseFrame[]
  playhead: PlaybackClock
  videoRef: RefObject<HTMLVideoElement | null>
  time: number
  show: boolean
  lefty: boolean
  looping: boolean
  onPause: () => void
  onPlay: () => void
  playing: boolean
  fps: number
  onToggle: () => void
  onSeek: (t: number) => void
  onReplay: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const size = expanded ? 2 : 1
  const actionBar = useRef<HTMLInputElement>(null)
  const status = useRef<HTMLElement>(null)
  const visible = useRef(true)
  const left = useRef<HTMLCanvasElement>(null),
    right = useRef<HTMLCanvasElement>(null)
  const color = accent(shot),
    phase = phaseAt(time, shot.phaseTimes)
  const wrist = lefty ? 15 : 16
  const view = useMemo(() => {
    const boxes = shot.poseFrames
      .filter((f) => Math.abs(shot.contactTime - f.time) < 0.82)
      .flatMap((f) => (f.playerBox?.h ? [f.playerBox] : []))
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
      if (!visible.current && playing) return
      if (video && (video.seeking || video.readyState < 2)) return
      const time = playhead.current
      const frame = poseAt(timeline ?? shot.poseFrames, time)
      if (actionBar.current) actionBar.current.value = String(time)
      if (status.current) {
        const text = !frame?.landmarks.length
          ? '此刻未跟到人体'
          : frame.wristTrail.length < 2
            ? '手腕点不足'
            : ''
        if (status.current.textContent !== text) status.current.textContent = text
      }
      const w = video?.videoWidth || 960,
        h = video?.videoHeight || 600
      const b = (time >= shot.startTime && time <= shot.endTime ? view : frame?.playerBox) ?? {
        x: 0,
        y: 0,
        w: 1,
        h: 1,
      }
      const { z, left: dx, top: dy } = frameCrop(b, frame?.playerBox, w, h)
      const face = frame?.landmarks[0]
      // Move both labels together. Hysteresis avoids flicker near centre.
      const pair = left.current?.parentElement?.parentElement
      if (pair && face) {
        const x = face.x * w * z + dx
        if (x < 216 && !pair.hasAttribute('data-label-right')) pair.setAttribute('data-label-right', '')
        else if (x > 264 && pair.hasAttribute('data-label-right')) pair.removeAttribute('data-label-right')
      }
      for (const el of [left.current, right.current]) {
        const ctx = el?.getContext('2d')
        if (!ctx) continue
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.clearRect(0, 0, 480 * size, 360 * size)
        ctx.setTransform(z * size, 0, 0, z * size, dx * size, dy * size)
        if (el === left.current) {
          if (video) ctx.drawImage(video, 0, 0, w, h)
          else drawDemo(ctx, frame, color)
          if (!show) continue
        }
        if (!frame?.landmarks.length) continue
        drawSkeleton(ctx, frame.landmarks, w, h, 1 / z, color, wrist, el === right.current)
        const trail = frame.wristTrail.slice()
        const tip = frame.landmarks[wrist]
        if (tip && (tip.visibility ?? 1) > 0.23) trail.push(tip)
        drawTrace(ctx, trail, w, h, 1 / z, '#ff843d')
      }
    }
    const unsubscribe = playhead.subscribe(redraw)
    const target = left.current
    const observer =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(
            ([entry]) => {
              visible.current = entry.isIntersecting
              if (visible.current) redraw()
            },
            { rootMargin: '100px' },
          )
        : undefined
    if (target) observer?.observe(target)
    video?.addEventListener('seeked', redraw)
    video?.addEventListener('loadeddata', redraw)
    return () => {
      unsubscribe()
      observer?.disconnect()
      video?.removeEventListener('seeked', redraw)
      video?.removeEventListener('loadeddata', redraw)
    }
  }, [timeline, show, color, videoRef, playhead, view, shot, wrist, size, playing])
  const move = (t: number) => onSeek(Math.min(shot.endTime - 0.001, Math.max(shot.startTime, t)))
  const tools = useMemo(
    () => (
      <Toolbar
        aria-label="动作工具"
        items={[
          <Button
            className="skeleton-switch"
            aria-label="骨架叠加"
            title="骨架叠加"
            size="md"
            icon={<Bone />}
            aria-pressed={show}
            tint={show ? 'var(--action)' : 'var(--secondary)'}
            onClick={onToggle}
          >
            <span className="bone-word">骨架</span>
          </Button>,
          [
            { label: looping ? '结束循环' : '0.25× 重播', onSelect: onReplay, pressed: looping },
            ...(!expanded
              ? [
                  {
                    label: '放大动力链',
                    icon: <Maximize />,
                    onSelect: () => {
                      onPause()
                      setExpanded(true)
                    },
                  },
                ]
              : []),
          ],
        ]}
      />
    ),
    [show, onToggle, looping, onReplay, expanded, onPause],
  )
  const content = (
    <section className={expanded ? 'chain chain-zoom' : 'panel chain'}>
      <div className="row">
        <h2>
          动力链 <small>{phases[phase]}</small>
        </h2>
        {tools}
      </div>
      <div className="twin">
        <div>
          <canvas width={480 * size} height={360 * size} ref={left} aria-label="同步动作特写" />
          <span>同步特写</span>
        </div>
        <div className="trace">
          <canvas width={480 * size} height={360 * size} ref={right} aria-label="手腕动作轨迹" />
          <span>手腕轨迹</span>
          <em ref={status} />
        </div>
      </div>
      {expanded && (
        <div className="chain-time">
          <Button
            variant="filled"
            icon={playing ? <Pause /> : <Play />}
            aria-label={playing ? '暂停' : '播放'}
            onClick={onPlay}
          />
          <Button icon={<SkipBack />} aria-label="前一帧" onClick={() => move(playhead.current - 1 / fps)} />
          <input
            type="range"
            ref={actionBar}
            aria-label="动作进度"
            min={shot.startTime}
            max={shot.endTime}
            step={0.001}
            defaultValue={Math.max(shot.startTime, Math.min(shot.endTime, time))}
            onInput={(e) => move(e.currentTarget.valueAsNumber)}
          />
          <Button
            icon={<SkipForward />}
            aria-label="后一帧"
            onClick={() => move(playhead.current + 1 / fps)}
          />
        </div>
      )}
      <div className="stages" role="radiogroup" aria-label="动作阶段">
        {stageItems.map(({ label, value }, i) => (
          <button
            key={value}
            role="radio"
            aria-checked={phase === value}
            tabIndex={
              phase === value || (i === 0 && phase === 'ready') || (i === 4 && phase === 'recovery') ? 0 : -1
            }
            onClick={() => onSeek(shot.phaseTimes[value])}
            onKeyDown={(e) => {
              if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.key)) return
              e.preventDefault()
              const next = (i + (['ArrowLeft', 'ArrowUp'].includes(e.key) ? 4 : 1)) % 5
              const target = e.currentTarget.parentElement!.querySelectorAll('button')[next]
              target.focus()
              target.click()
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="phase-cue">{phaseCue(shot, phase)}</p>
    </section>
  )
  return expanded ? (
    <Sheet
      wide
      title={shot.label + ' · 动作放大'}
      onClose={() => {
        onPause()
        setExpanded(false)
      }}
    >
      {content}
    </Sheet>
  ) : (
    content
  )
}
