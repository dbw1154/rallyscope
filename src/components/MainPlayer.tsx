import { Button, Toolbar } from 'glisse'
import {
  memo,
  useCallback,
  useMemo,
  useEffect,
  type CSSProperties,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minimize,
  Pause,
  Play,
  Route,
  Repeat1,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  PencilLine,
} from 'lucide-react'
import type { AnalysisSession, ShotTrace, ShotRecord } from '../types/analysis'
import { accent, hand, numberOf, clock } from './TopBar'
import { drawDemo } from './demoCourt'

import { linesFor, paintPath } from './BallOverlay'
import { speedAt } from '../engine/trace'
import { poseAt } from '../engine/timeline'
import { type PlaybackClock, usePlayhead } from './playback'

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
    if (!btn || !row) return
    const center = () => {
      row.scrollLeft = btn.offsetLeft - (row.clientWidth - btn.clientWidth) / 2
    }
    center()
    if (typeof ResizeObserver === 'undefined') return
    const observe = new ResizeObserver(center)
    observe.observe(row)
    return () => observe.disconnect()
  }, [id])
  return (
    <div className="shot-nav" data-glisse-refraction="off">
      <button
        className="step-shot"
        aria-label="上一拍"
        disabled={id <= 1}
        onClick={() => onSelect(shots[id - 2])}
      >
        <ChevronLeft />
      </button>
      <div className={shots.length <= 5 ? 'rail sparse' : 'rail'} aria-label="逐拍选择">
        {shots.map((s) => (
          <button
            key={s.id}
            ref={s.id === id ? selected : undefined}
            title={hand(s) + ' · ' + clock(s.contactTime)}
            className="shot-key"
            style={{ '--key-color': accent(s) } as CSSProperties}
            aria-pressed={s.id === id}
            aria-label={'第 ' + s.id + ' 拍 ' + hand(s)}
            onClick={() => onSelect(s)}
          >
            {numberOf(s)}
            {shots.length === 1 ? ' ' + hand(s) + ' · ' + clock(s.contactTime) : ''}
          </button>
        ))}
      </div>
      <button
        className="step-shot"
        aria-label="下一拍"
        disabled={id >= shots.length}
        onClick={() => onSelect(shots[id])}
      >
        <ChevronRight />
      </button>
    </div>
  )
})

function SpeedReadout({ shot, playhead }: { shot: ShotRecord; playhead: PlaybackClock }) {
  const flight = shot.metrics.flight!
  const label = useRef<HTMLSpanElement>(null)
  const value = useRef<HTMLElement>(null)
  const dot = useRef<SVGCircleElement>(null)
  const sketch = useMemo(() => {
    const speeds = Array.from(
      { length: 25 },
      (_, i) => speedAt(flight, (flight.durationSec * i) / 24) ?? shot.metrics.exitSpeedKmh,
    )
    const hi = Math.max(...speeds),
      lo = Math.min(...speeds)
    const y = (v: number) => 3 + (12 * (hi - v)) / Math.max(8, hi - lo)
    return { points: speeds.map((v, i) => [i * 3 + 3, y(v)].join(',')).join(' '), y }
  }, [flight, shot])
  const previous = useRef<number>(-1)
  useLayoutEffect(() => {
    previous.current = -1
  }, [shot])
  usePlayhead(playhead, (t) => {
    const dt = t - shot.contactTime
    const elapsed = Math.max(0, Math.min(flight.durationSec, dt))
    const speed = speedAt(flight, elapsed)
    const phase = dt < -0.006 ? '出球估速' : dt > flight.durationSec ? '落地前' : '当前估速'
    const digits = speed === undefined ? '—' : String(speed)
    if (value.current && value.current.textContent !== digits) value.current.textContent = digits
    if (label.current && label.current.textContent !== phase) label.current.textContent = phase
    if (dot.current && speed !== undefined && previous.current !== elapsed) {
      previous.current = elapsed
      dot.current.setAttribute('cx', String(3 + (72 * elapsed) / flight.durationSec))
      dot.current.setAttribute('cy', String(sketch.y(speed)))
    }
  })
  return (
    <div className="speed-hud" aria-label="击球后的估算速度变化">
      <div>
        <span ref={label} />
        <small>km/h</small>
      </div>
      <b ref={value} />
      <svg viewBox="0 0 78 19" aria-hidden="true">
        <path d="M3 3H75M3 15H75" stroke="#ffffff44" strokeDasharray="2 3" />
        <polyline
          points={sketch.points}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle ref={dot} r="2.8" fill="white" stroke="currentColor" />
      </svg>
    </div>
  )
}

export function MainPlayer({
  session,
  shot,
  playhead,
  videoRef,
  time,
  playing,
  rate,
  onToggle,
  onSelect,
  onSeek,
  onRate,
  onLoop,
  looping,
  onEdit,
  onFailure,
}: {
  session: AnalysisSession
  shot?: ShotRecord
  playhead: PlaybackClock
  videoRef: RefObject<HTMLVideoElement | null>
  time: number
  playing: boolean
  rate: number
  onToggle: () => void
  onSelect: (s: ShotRecord) => void
  onSeek: (t: number) => void
  onRate: (v: number) => void
  looping: boolean
  onLoop: () => void
  onEdit: () => void
  onFailure: () => void
}) {
  const [show, setShow] = useState(true)
  const [whole, setWhole] = useState(false)
  const [mute, setMute] = useState(true)
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const scrub = useRef<HTMLInputElement>(null)
  const elapsedLabel = useRef<HTMLSpanElement>(null)
  const root = useRef<HTMLElement>(null)
  const ratio = session.width && session.height ? session.width / session.height : 1.6
  const color = shot ? accent(shot) : '#65f6ca'
  const active = shot && time >= shot.startTime - 0.001 && time <= shot.endTime + 0.001
  const real = session.sourceType !== 'demo'
  const trace = useMemo<ShotTrace>(
    () =>
      shot?.trace ?? {
        camera: [],
        segments: shot?.trajectory.length ? [{ part: 'outgoing', points: shot.trajectory }] : [],
      },
    [shot],
  )
  const paths = useMemo(() => linesFor(trace), [trace])
  const hasIncoming = trace.segments.some((s) => s.part === 'incoming')
  const hasOutgoing = trace.segments.some((s) => s.part === 'outgoing' && s.points.length > 1)
  const estimate = paths.some((p) => p.estimated)
  const legend = !shot
    ? '未找到连续挥拍'
    : !paths.length
      ? shot.guides?.length
        ? '已标球点 · 暂无连续轨迹'
        : '未跟到连续球点'
      : !show
        ? '球路已隐藏'
        : (shot.guides?.length
            ? '球路已校正'
            : !hasOutgoing
              ? '仅来球'
              : hasIncoming
                ? '浅色来球 · 亮色出球'
                : '出球轨迹') + (estimate ? ' · 虚线推算' : '')
  const speed = shot?.metrics.exitSpeedKmh
  const canvasSize = expanded || window.innerWidth > 760 ? 1080 : 760
  const lastInk = useRef(false)
  usePlayhead(playhead, (t) => {
    const bar = scrub.current
    if (bar) {
      bar.value = String(t)
      bar.style.setProperty('--progress', (100 * t) / session.duration + '%')
    }
    const elapsed = elapsedLabel.current?.firstChild
    if (elapsed && elapsed.nodeValue !== clock(t)) elapsed.nodeValue = clock(t)
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    const ink = show && shot && t >= shot.startTime - 0.001 && t <= shot.endTime + 0.001
    if (real && !ink && !lastInk.current) return
    lastInk.current = !!ink
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    if (!real) drawDemo(ctx, poseAt(session.timeline ?? shot?.poseFrames ?? [], t), color)
    if (ink) paintPath(ctx, shot, trace, paths, color, t, whole || !playing, playing)
  })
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
  const full = useCallback(async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else if (expanded) setExpanded(false)
    else
      try {
        await root.current!.requestFullscreen()
      } catch {
        setExpanded(true)
      }
  }, [expanded])
  // Keep the glass controls mounted while the video clock advances.
  const canLoop = !!shot
  const transport = useMemo(
    () => (
      <Toolbar
        className="transport"
        aria-label="视频播放"
        items={[
          <Button
            size="lg"
            variant="filled"
            icon={playing ? <Pause /> : <Play />}
            aria-label={playing ? '暂停' : '播放'}
            onClick={onToggle}
          />,
          [
            {
              label: '上一帧',
              icon: <SkipBack />,
              onSelect: () => onSeek(playhead.current - 1 / session.fps),
            },
            {
              label: '下一帧',
              icon: <SkipForward />,
              onSelect: () => onSeek(playhead.current + 1 / session.fps),
            },
          ],
          'spacer',
          <Button
            aria-label="播放速度"
            size="md"
            onClick={() => onRate(rate === 1 ? 0.5 : rate === 0.5 ? 0.25 : 1)}
          >
            {rate}×
          </Button>,
          [
            ...(real
              ? [
                  {
                    label: mute ? '取消静音' : '静音',
                    icon: mute ? <VolumeX /> : <Volume2 />,
                    onSelect: () => setMute(!mute),
                  },
                ]
              : []),
            ...(canLoop
              ? [{ label: '单拍循环', icon: <Repeat1 />, pressed: looping, onSelect: onLoop }]
              : []),
            {
              label: expanded ? '退出全屏' : '全屏',
              icon: expanded ? <Minimize /> : <Maximize />,
              onSelect: full,
            },
          ],
        ]}
      />
    ),
    [
      canLoop,
      playing,
      onToggle,
      onSeek,
      session.fps,
      onRate,
      rate,
      real,
      mute,
      looping,
      onLoop,
      expanded,
      full,
    ],
  )
  return (
    <section
      className={'panel player' + (expanded ? ' expanded' : '')}
      ref={root}
      data-theme="dark"
      data-glisse-refraction="off"
      style={{ '--shot': color, '--ratio': ratio } as CSSProperties}
    >
      <div className="screen">
        <div
          className="picture"
          style={{ aspectRatio: ratio, width: 'min(100%, ' + (expanded ? 65 : 54) * ratio + 'dvh)' }}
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
            width={real ? Math.round(canvasSize * Math.min(1, ratio)) : 960}
            height={real ? Math.round(canvasSize * Math.min(1, 1 / ratio)) : 600}
            aria-label="主画面与球路"
            onClick={onToggle}
          />
        </div>
        <div className="match-hud">
          <div className="shot-badge">
            {shot && active ? (
              <>
                <i style={{ background: color }} />
                {numberOf(shot)} {hand(shot)}
                {Number.isFinite(speed) && (
                  <span>
                    出球约 <b>{speed}</b> km/h
                  </span>
                )}
              </>
            ) : shot ? (
              '拍间回放'
            ) : (
              '原片回放'
            )}
          </div>
          <button className="route-btn" aria-pressed={show} onClick={() => setShow(!show)}>
            <Route />
            球路
          </button>
        </div>
        {active && shot?.metrics.flight && <SpeedReadout shot={shot} playhead={playhead} />}
        {expanded && active && shot && <div className="match-tip">{shot.coaching.headline}</div>}
        {error && (
          <div className="video-error" role="alert">
            无法播放画面，请重新导入并选择兼容模式。
          </div>
        )}
      </div>
      <div className="player-bar">
        <div className="scrub">
          <span ref={elapsedLabel}>{clock(time)}</span>
          <div className="timeline-range">
            <input
              ref={scrub}
              className="match-seek"
              type="range"
              min={0}
              max={session.duration}
              step={0.001}
              defaultValue={time}
              aria-label="播放进度"
              aria-valuetext={clock(time)}
              onInput={(event) => onSeek(event.currentTarget.valueAsNumber)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault()
                  onSeek(playhead.current + (e.key === 'ArrowLeft' ? -1 : 1) / session.fps)
                }
              }}
            />
            {session.shots.map((s) => (
              <i key={s.id} style={{ left: (s.contactTime / session.duration) * 100 + '%' }} />
            ))}
          </div>
          <span>{clock(session.duration)}</span>
        </div>
        {transport}
        {shot && <ShotRail shots={session.shots} id={shot.id} onSelect={onSelect} />}
        <div className="row path-key">
          <span>{legend}</span>
          {shot && paths.length > 0 && show && (
            <label title="暂停时始终展示整拍">
              整拍
              <input
                type="checkbox"
                role="switch"
                className="route-toggle"
                aria-label="播放时显示整拍球路"
                checked={whole}
                onChange={(e) => setWhole(e.currentTarget.checked)}
              />
            </label>
          )}
          {real && !expanded && (
            <Button
              size="sm"
              aria-label={shot ? '校正 / 补拍' : '标记击球'}
              icon={<PencilLine />}
              onClick={onEdit}
            >
              {shot ? '校正' : '标记'}
            </Button>
          )}
        </div>
      </div>
    </section>
  )
}
