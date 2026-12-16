import { Button, Glass, Slider, Switch, Toolbar } from 'glisse'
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
import type { AnalysisSession, ShotTrace, PoseFrame, ShotRecord } from '../types/analysis'
import { accent, hand, numberOf, clock } from './TopBar'
import { drawDemo } from './demoCourt'

import { linesFor, paintPath } from './BallOverlay'
import { speedAt } from '../engine/trace'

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
      <Button
        icon={<ChevronLeft />}
        size="md"
        aria-label="上一拍"
        disabled={id <= 1}
        onClick={() => onSelect(shots[id - 2])}
      />
      <div className="rail" aria-label="逐拍选择">
        {shots.map((s) => (
          <Button
            key={s.id}
            ref={s.id === id ? selected : undefined}
            title={hand(s) + ' · ' + clock(s.contactTime)}
            className="shot-key"
            size="lg"
            tint={s.id === id ? '#0b1d23' : accent(s)}
            style={
              s.id === id
                ? ({ '--lg-glass': accent(s), '--lg-glass-active': accent(s) } as CSSProperties)
                : undefined
            }
            aria-pressed={s.id === id}
            aria-label={'第 ' + s.id + ' 拍 ' + hand(s)}
            onClick={() => onSelect(s)}
          >
            {numberOf(s)}
          </Button>
        ))}
      </div>
      <Button
        icon={<ChevronRight />}
        size="md"
        aria-label="下一拍"
        disabled={id >= shots.length}
        onClick={() => onSelect(shots[id])}
      />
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
  onLoop,
  looping,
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
  const playhead = useRef(time)
  useLayoutEffect(() => {
    playhead.current = time
  }, [time])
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
  const current = active ? speedAt(shot.metrics.flight, time - shot.contactTime) : undefined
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
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    if (!real) drawDemo(ctx, frame, color)
    if (show && active) paintPath(ctx, shot, trace, paths, color, time, whole || !playing, playing)
  }, [active, shot, time, frame, real, color, show, playing, whole, trace, paths])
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
      data-glisse-refraction={playing ? 'off' : undefined}
      style={{ '--shot': color, '--ratio': ratio } as CSSProperties}
    >
      <div className="screen">
        <div
          className="picture"
          style={{ aspectRatio: ratio, width: 'min(100%, ' + (expanded ? 65 : 54) * ratio + 'dvh)' }}
        >
          {session.videoUrl && (
            <video
              data-glisse-backdrop=""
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
            data-glisse-backdrop={real ? undefined : ''}
            ref={canvas}
            width={real ? Math.round(1080 * Math.min(1, ratio)) : 960}
            height={real ? Math.round(1080 * Math.min(1, 1 / ratio)) : 600}
            aria-label="主画面与球路"
            onClick={onToggle}
          />
        </div>
        <div className="match-hud">
          <Glass className="shot-badge" tint="rgb(9 22 31 / 76%)">
            {active ? (
              <>
                <i style={{ background: color }} />
                {numberOf(shot)} {hand(shot)}
                {Number.isFinite(speed) ? ' · 出球约 ' + speed + ' km/h' : ''}
              </>
            ) : shot ? (
              '拍间回放'
            ) : (
              '原片回放'
            )}
          </Glass>
          <Button
            size="md"
            tint={show ? color : '#fff'}
            icon={<Route />}
            aria-pressed={show}
            onClick={() => setShow(!show)}
          >
            球路
          </Button>
        </div>
        {shot?.metrics.flight && (
          <Glass aria-hidden={current === undefined} className="speed-hud" tint="rgb(9 22 31 / 78%)">
            <span>当前估速</span>
            <b>{current ?? '—'}</b> km/h
          </Glass>
        )}
        {error && (
          <div className="video-error" role="alert">
            无法播放画面，请重新导入并选择兼容模式。
          </div>
        )}
      </div>
      <div className="player-bar">
        <div className="scrub">
          <span>{clock(time)}</span>
          <div className="timeline-range">
            <Slider
              min={0}
              max={session.duration}
              step={0.001}
              value={time}
              aria-label="播放进度"
              aria-valuetext={clock(time)}
              onValueChange={onSeek}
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
              <Switch aria-label="播放时显示整拍球路" checked={whole} onCheckedChange={setWhole} />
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
