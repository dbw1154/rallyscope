import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minimize,
  Pause,
  Play,
  Route,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  PencilLine,
} from 'lucide-react'
import type { AnalysisSession, BallPoint, PoseFrame, ShotRecord } from '../types/analysis'
import { accent, hand, numberOf, clock } from './TopBar'
import { drawDemo } from './demoCourt'

function paintPath(
  ctx: CanvasRenderingContext2D,
  path: BallPoint[],
  color: string,
  t: number,
  playing: boolean,
  landing: boolean,
) {
  const { width: w, height: h } = ctx.canvas
  const unit = Math.max(w, h) / 820
  const project = (p: BallPoint) => [p.x * w, p.y * h] as const
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  let distance = 0
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i]
    if (playing && a.time > t) break
    const estimate = a.visible === false || b.visible === false || b.time - a.time > 0.095
    if (b.time - a.time > 0.24) continue
    const u = playing ? Math.max(0, Math.min(1, (t - a.time) / Math.max(0.001, b.time - a.time))) : 1
    ctx.beginPath()
    ctx.moveTo(...project(a))
    ctx.lineTo((a.x + (b.x - a.x) * u) * w, (a.y + (b.y - a.y) * u) * h)
    ctx.globalAlpha = estimate ? 0.86 : 1
    ctx.setLineDash(estimate ? [7 * unit, 5 * unit] : [])
    ctx.lineDashOffset = -distance
    distance += Math.hypot((b.x - a.x) * w, (b.y - a.y) * h) * u
    ctx.strokeStyle = '#0520378c'
    ctx.lineWidth = 7.4 * unit
    ctx.stroke()
    ctx.strokeStyle = estimate ? '#ffffff' : color
    ctx.lineWidth = (estimate ? 3.1 : 4.7) * unit
    ctx.stroke()
  }
  ctx.setLineDash([])
  ctx.globalAlpha = 1
  const last = path[path.length - 1]
  if (last && (!playing || t >= last.time)) {
    ctx.beginPath()
    if (landing) ctx.ellipse(...project(last), 11 * unit, 6 * unit, 0, 0, Math.PI * 2)
    else ctx.arc(...project(last), 4 * unit, 0, Math.PI * 2)
    ctx.strokeStyle = '#142134'
    ctx.lineWidth = 5 * unit
    ctx.stroke()
    ctx.strokeStyle = landing ? '#ffed89' : '#fff'
    ctx.lineWidth = 2.6 * unit
    ctx.stroke()
  }
  let head: BallPoint | undefined
  for (const p of path) {
    if (p.time > t + 0.01) break
    head = p
  }
  if (head && t - head.time < 0.11) {
    ctx.beginPath()
    ctx.arc(...project(head), 6 * unit, 0, 2 * Math.PI)
    ctx.fillStyle = head.visible === false ? '#10233a' : '#eaff53'
    ctx.fill()
    ctx.strokeStyle = 'white'
    ctx.lineWidth = 2 * unit
    ctx.stroke()
  }
  ctx.restore()
}

const ShotRail = memo(function ShotRail({
  shots,
  id,
  onSelect,
}: {
  shots: ShotRecord[]
  id: number
  onSelect: (s: ShotRecord) => void
}) {
  const selected = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const btn = selected.current,
      row = btn?.parentElement
    if (btn && row) row.scrollLeft = btn.offsetLeft - (row.clientWidth - btn.clientWidth) / 2
  }, [id])
  return (
    <div className="rail" aria-label="逐拍选择">
      {shots.map((s) => (
        <button
          key={s.id}
          ref={s.id === id ? selected : undefined}
          aria-pressed={s.id === id}
          aria-label={'第 ' + s.id + ' 拍 ' + hand(s)}
          onClick={() => onSelect(s)}
        >
          {numberOf(s)}
          <span>{hand(s)}</span>
        </button>
      ))}
    </div>
  )
})

export function MainPlayer({
  session,
  shot,
  frame,
  videoRef,
  time,
  playing,
  rate,
  onToggle,
  onSelect,
  onSeek,
  onRate,
  onEdit,
  onFailure,
}: {
  session: AnalysisSession
  shot?: ShotRecord
  frame?: PoseFrame
  videoRef: RefObject<HTMLVideoElement | null>
  time: number
  playing: boolean
  rate: number
  onToggle: () => void
  onSelect: (s: ShotRecord) => void
  onSeek: (t: number) => void
  onRate: (v: number) => void
  onEdit: () => void
  onFailure: () => void
}) {
  const [show, setShow] = useState(true)
  const [mute, setMute] = useState(true)
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const root = useRef<HTMLElement>(null)
  const ratio = session.width && session.height ? session.width / session.height : 1.6
  const color = shot ? accent(shot) : '#65f6ca'
  const active = shot && time >= shot.startTime - 0.001 && time <= shot.endTime + 0.001
  const real = session.sourceType !== 'demo'
  const index = shot ? shot.id - 1 : -1
  const speed = shot?.metrics.exitSpeedKmh
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    if (!real) drawDemo(ctx, frame, color)
    if (show && active)
      paintPath(ctx, shot.trajectory, color, time, playing, Number.isFinite(shot.landingCourt.x))
  }, [active, shot, time, frame, real, color, show, playing])
  useEffect(() => {
    const sync = () => setExpanded(document.fullscreenElement === root.current)
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false)
    }
    document.addEventListener('fullscreenchange', sync)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      document.removeEventListener('keydown', escape)
    }
  }, [])
  async function full() {
    if (document.fullscreenElement) await document.exitFullscreen()
    else if (expanded) setExpanded(false)
    else
      try {
        await root.current!.requestFullscreen()
      } catch {
        setExpanded(true)
      }
  }
  return (
    <section className={'panel player' + (expanded ? ' expanded' : '')} ref={root}>
      <div className="screen">
        <div
          className="picture"
          style={{ aspectRatio: ratio, width: 'min(100%, ' + (expanded ? 70 : 54) * ratio + 'dvh)' }}
        >
          {session.videoUrl && (
            <video
              ref={videoRef}
              src={session.videoUrl}
              playsInline
              muted={mute}
              preload="auto"
              onLoadedMetadata={(e) => {
                if (time > 0) e.currentTarget.currentTime = time
              }}
              onError={() => {
                setError(true)
                onFailure()
              }}
            />
          )}
          <canvas
            ref={canvas}
            width={real ? Math.round(1080 * Math.min(1, ratio)) : 960}
            height={real ? Math.round(1080 * Math.min(1, 1 / ratio)) : 600}
            aria-label="主画面与球路"
            onClick={onToggle}
          />
        </div>
        <div className="hud">
          <span>
            {active ? (
              <>
                <i style={{ background: color }} />
                {numberOf(shot)} {hand(shot)}
                {Number.isFinite(speed) ? ' · 约 ' + speed + ' km/h' : ''}
              </>
            ) : shot ? (
              '拍间回放'
            ) : (
              '原片回放'
            )}
          </span>
          <button aria-pressed={show} onClick={() => setShow(!show)}>
            <Route />
            球路
          </button>
        </div>
        {error && (
          <div className="video-error" role="alert">
            无法播放画面，请重新导入并选择兼容模式。
          </div>
        )}
      </div>
      <div className="player-bar">
        <div className="scrub">
          <span>{clock(time)}</span>
          <div className="range">
            <input
              type="range"
              min={0}
              max={session.duration}
              value={time}
              step=".001"
              aria-label="播放进度"
              onChange={(e) => onSeek(e.currentTarget.valueAsNumber)}
              style={{
                background:
                  'linear-gradient(to right,var(--action) ' +
                  (time / session.duration) * 100 +
                  '%,var(--line) 0)',
              }}
            />
            {session.shots.map((s) => (
              <i key={s.id} style={{ left: (s.contactTime / session.duration) * 100 + '%' }} />
            ))}
          </div>
          <span>{clock(session.duration)}</span>
        </div>
        <div className="controls">
          <button
            className="icon"
            aria-label="上一拍"
            disabled={index <= 0}
            onClick={() => onSelect(session.shots[index - 1])}
          >
            <SkipBack />
          </button>
          <button className="icon" aria-label="上一帧" onClick={() => onSeek(time - 1 / session.fps)}>
            <ChevronLeft />
          </button>
          <button className="icon play" aria-label={playing ? '暂停' : '播放'} onClick={onToggle}>
            {playing ? <Pause /> : <Play />}
          </button>
          <button className="icon" aria-label="下一帧" onClick={() => onSeek(time + 1 / session.fps)}>
            <ChevronRight />
          </button>
          <button
            className="icon"
            aria-label="下一拍"
            disabled={!shot || index === session.shots.length - 1}
            onClick={() => onSelect(session.shots[index + 1])}
          >
            <SkipForward />
          </button>
          <button
            className="icon rate"
            aria-label="播放速度"
            onClick={() => onRate(rate === 1 ? 0.5 : rate === 0.5 ? 0.25 : 1)}
          >
            {rate}×
          </button>
          {real && (
            <button className="icon" aria-label={mute ? '取消静音' : '静音'} onClick={() => setMute(!mute)}>
              {mute ? <VolumeX /> : <Volume2 />}
            </button>
          )}
          <button className="icon" aria-label={expanded ? '退出全屏' : '全屏'} onClick={full}>
            {expanded ? <Minimize /> : <Maximize />}
          </button>
        </div>
        {!expanded && (
          <>
            {shot && <ShotRail shots={session.shots} id={shot.id} onSelect={onSelect} />}
            {real && (
              <div className="row legend">
                <span>
                  {!shot
                    ? '未找到连续挥拍'
                    : !shot.trajectory.length
                      ? '本拍未跟到球'
                      : shot.trajectory[shot.trajectory.length - 1].time < shot.contactTime
                        ? '仅跟踪到来球'
                        : shot.trajectory.some(
                              (p, i) =>
                                p.visible === false ||
                                (i > 0 && p.time - shot.trajectory[i - 1].time > 0.095),
                            )
                          ? '实线跟踪 · 虚线推算'
                          : '实线为跟踪球路'}
                </span>
                <button className="link" onClick={onEdit}>
                  <PencilLine />
                  {shot ? '校正 / 补拍' : '标记击球'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
