import { memo, useId, useMemo, useRef, useState } from 'react'
import { type PlaybackClock, usePlayhead } from './playback'
import { Sheet } from './CoachingCard'
import { flightAt, speedAt } from '../engine/trace'
import type { FlightProfile, ShotRecord } from '../types/analysis'
import { hand, numberOf } from './TopBar'

export function MetricGrid({ items }: { items: [string, string | number, string][] }) {
  return (
    <dl className="metrics">
      {items.map(([label, value, unit]) => (
        <div key={label} data-field={label}>
          <dt>{label}</dt>
          <dd>
            {value}
            <small>{value === '—' ? '' : unit}</small>
          </dd>
        </div>
      ))}
    </dl>
  )
}
export const fmt = (v: number, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : '—')

type Playhead = { playhead: PlaybackClock; onSeek: (t: number) => void }
const unit = (n: number) => Math.max(0, Math.min(1, n))

function FlightChart({
  flight: f,
  playhead,
  onSeek,
  contact,
}: {
  flight: FlightProfile
  playhead: PlaybackClock
  contact: number
  onSeek: (v: number) => void
}) {
  const id = useId()
  const { line, y } = useMemo(() => {
    const peak = flightAt(f, f.initialVy / f.acceleration)
    const y = (h: number) => 56 - (44 * h) / Math.max(1.04, peak.y)
    const line = Array.from({ length: 61 }, (_, i) => {
      const p = flightAt(f, (f.durationSec * i) / 60)
      return (i ? 'L' : 'M') + (10 + p.x * 208).toFixed(2) + ' ' + y(p.y).toFixed(2)
    }).join(' ')
    return { line, y }
  }, [f])
  const cursor = useRef<SVGCircleElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const position = useRef<{ elapsed: number; flight: FlightProfile }>({ elapsed: -1, flight: f })
  usePlayhead(playhead, (t) => {
    const elapsed = Math.max(0, Math.min(f.durationSec, t - contact))
    if (position.current.elapsed === elapsed && position.current.flight === f) return
    position.current = { elapsed, flight: f }
    const point = flightAt(f, elapsed)
    if (cursor.current) {
      cursor.current.setAttribute('cx', String(10 + 208 * point.x))
      cursor.current.setAttribute('cy', String(y(point.y)))
    }
    if (input.current) {
      input.current.value = String(point.x)
      input.current.setAttribute(
        'aria-valuetext',
        '出球后 ' + (f.durationSec * unit(elapsed / f.durationSec)).toFixed(2) + ' 秒',
      )
    }
  })
  const net = f.netSec === undefined ? undefined : flightAt(f, f.netSec)
  const nx = net ? 10 + net.x * 208 : 0
  return (
    <div className="flight-graph">
      <svg viewBox="0 0 228 66" role="img" aria-label={net ? '估算飞行高度与球网位置' : '估算飞行高度'}>
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity=".23" />
            <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
          </linearGradient>
        </defs>
        <path d={line + ' L218 56 H10Z'} fill={'url(#' + id + ')'} />
        <path d="M4 56 H224" stroke="var(--secondary)" strokeOpacity=".55" />
        {net && (
          <g stroke="var(--secondary)">
            <path d={'M' + nx + ' 56V' + y(f.netHeightM ?? 0.914)} strokeWidth="2.5" />
            <path d={'M' + (nx - 4) + ' ' + y(f.netHeightM ?? 0.914) + 'h8'} strokeWidth="2" />
            <path d={'M' + nx + ' ' + y(f.netHeightM ?? 0.914) + ' V' + y(net.y)} strokeDasharray="2 2" />
          </g>
        )}
        <path d={line} stroke="currentColor" strokeWidth="2.3" fill="none" strokeLinecap="round" />
        <circle cx="10" cy={y(f.launchHeightM)} r="2.8" fill="currentColor" />
        <ellipse cx="218" cy="56" rx="5.2" ry="2.9" stroke="currentColor" fill="var(--surface)" />
        <circle ref={cursor} r="4.6" fill="currentColor" stroke="var(--surface)" strokeWidth="1.8" />
      </svg>
      <input
        aria-label="沿飞行弧线定位"
        ref={input}
        min="0"
        max="1"
        step=".001"
        type="range"
        onInput={(e) => {
          const x = e.currentTarget.valueAsNumber
          onSeek(contact + (f.durationSec * 2 * x) / (1.2 + Math.sqrt(1.44 - 0.8 * x)))
        }}
      />
      <div aria-hidden="true">
        <span>出球</span>
        {net && <span style={{ left: (nx / 228) * 100 + '%' }}>球网</span>}
        <span>落地</span>
      </div>
    </div>
  )
}

// For moving cameras a time ruler with individual detections is meaningful,
// even when court-space heights and speeds cannot be reconstructed.
function Evidence({ shot, playhead, onSeek }: Playhead & { shot: ShotRecord }) {
  const dots = useMemo(() => {
    const all = shot.trace?.segments.flatMap((s) => s.points) ?? shot.trajectory
    return all.filter((p, i) => p.visible !== false && (!i || p.time !== all[i - 1].time))
  }, [shot])
  const cursor = useRef<HTMLSpanElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const t = shot.contactTime,
    a = Math.min(t, dots[0]?.time ?? t),
    b = Math.max(t, dots[dots.length - 1]?.time ?? t)
  const pos = (v: number) => unit((v - a) / (b - a)) * 100 + '%'
  usePlayhead(playhead, (t) => {
    if (cursor.current) cursor.current.style.left = pos(t)
    if (input.current) input.current.value = String(t)
  })
  if (dots.length < 2 || b <= a) return null
  return (
    <div className="evidence">
      <div className="evidence-line">
        {dots.map((p, i) => (
          <i key={i} className={p.time < t - 0.015 ? 'before' : ''} style={{ left: pos(p.time) }} />
        ))}
        <b style={{ left: pos(t) }} />
        <span ref={cursor} />
        <input
          type="range"
          min={a}
          max={b}
          ref={input}
          step=".001"
          aria-label="沿球点定位"
          onInput={(e) => onSeek(e.currentTarget.valueAsNumber)}
        />
      </div>
      <div className="row">
        {a < t - 0.02 && (
          <button className="link" onClick={() => onSeek(a)}>
            来球
          </button>
        )}
        <button className="link" onClick={() => onSeek(t)}>
          触球
        </button>
        {b > t + 0.02 && (
          <button className="link" onClick={() => onSeek(b)}>
            出球末帧
          </button>
        )}
      </div>
    </div>
  )
}

export const MetricsCard = memo(function MetricsCard({
  shot,
  free,
  demo,
  playhead,
  onSeek,
}: Playhead & { shot: ShotRecord; free: boolean; demo: boolean }) {
  const [open, setOpen] = useState(false)
  const m = shot.metrics
  const spin =
    Number.isFinite(m.spinMaxRpm) && Number.isFinite(m.spinMinRpm)
      ? fmt(m.spinMinRpm) + '–' + fmt(m.spinMaxRpm)
      : '—'
  const endSpeed = m.flight ? speedAt(m.flight, m.flight.durationSec) : undefined
  const physical = Number.isFinite(m.exitSpeedKmh)
  const flight = shot.landingTime === undefined ? NaN : shot.landingTime - shot.contactTime
  const observed = useMemo(() => {
    const points = shot.trace?.segments.flatMap((s) => s.points) ?? shot.trajectory
    return new Set(points.filter((p) => p.visible !== false).map((p) => p.time)).size
  }, [shot])
  const source =
    shot.landingSource === 'tracked'
      ? '跟踪到反弹'
      : shot.landingSource === 'projected'
        ? '推算落点'
        : shot.landingSource === 'manual'
          ? '手动落点'
          : shot.landingSource === 'placed'
            ? '手记落点'
            : '落点未确认'
  const short = shot.landingCourt.y > 11.885
  return (
    <div className="measures">
      <div className="row">
        <h2>
          <span>{numberOf(shot)}</span>
          {hand(shot)}
        </h2>
        <button
          className="subtle metric-info"
          aria-label="查看估算说明"
          onClick={() => {
            onSeek(playhead.current)
            setOpen(true)
          }}
        >
          {demo ? '演示数据' : free ? '自由机位' : '单视角估算'} <span>ⓘ</span>
        </button>
      </div>
      {!free ? (
        <MetricGrid
          items={[
            ['出球速度', fmt(m.exitSpeedKmh), 'km/h'],
            ['上旋估值', spin, 'rpm'],
            ['弧顶高度', fmt(m.apexHeightM, 1), 'm'],
            short ? ['落地区域', '本方', ''] : ['过网余量', fmt(m.netClearanceCm), 'cm'],
          ]}
        />
      ) : (
        <MetricGrid
          items={[
            ['触球时刻', fmt(shot.contactTime, 2), 's'],
            ['跟踪球点', observed, '帧'],
            ['手腕峰速', fmt(shot.wristSpeed ?? NaN, 1), '躯干长/秒'],
            ['动作采样', shot.poseFrames.filter((p) => p.landmarks.length).length, '帧'],
          ]}
        />
      )}
      {m.flight ? (
        <FlightChart flight={m.flight} playhead={playhead} contact={shot.contactTime} onSeek={onSeek} />
      ) : (
        <Evidence shot={shot} playhead={playhead} onSeek={onSeek} />
      )}
      <p>
        {demo
          ? '演示数据，仅用于体验。'
          : free
            ? '跟拍可手记落点。固定全场可校准球场，估算速度和弧线。'
            : physical
              ? source + (m.flight ? ' · 飞行 ' + fmt(flight, 2) + ' 秒' : ' · 高度依据不足')
              : source + '。需要看清脚下位置和第一次落地，才能估速。'}
      </p>
      {open && (
        <Sheet title={numberOf(shot) + ' ' + hand(shot) + ' · 数据依据'} onClose={() => setOpen(false)}>
          <p>
            {demo ? '本拍是演示数据。' : source + ' · ' + observed + ' 帧球点。'}
            {free
              ? '自由机位缺少固定的距离标尺，不能可靠估算球速、过网或旋转。'
              : '单机位估算用于比较训练趋势，画面透视、标定和触球时间都会影响结果。'}
          </p>
          {!free && (
            <>
              <MetricGrid
                items={[
                  ['出球估速', fmt(m.exitSpeedKmh), 'km/h'],
                  ['落地前估速', fmt(endSpeed ?? NaN), 'km/h'],
                  ['飞行时间', fmt(flight, 2), 's'],
                  ['飞行水平距离', fmt(m.flight?.distanceM ?? NaN, 1), 'm'],
                  ['弧顶高度', fmt(m.apexHeightM, 1), 'm'],
                  ['过网余量', fmt(m.netClearanceCm), 'cm'],
                  ['上旋估值', spin, 'rpm'],
                  ['触球时刻', fmt(shot.contactTime, 2), 's'],
                ]}
              />
              <h3>从出球到首次落地</h3>
              <p>
                用场线、脚下位置与首落点估算距离，结合飞行时间和阻力近似，推算每一刻的速度。弧顶按球心到地面的高度计算，过网余量按球底到网带的距离计算。
              </p>
              <h3>上旋估值</h3>
              <p>
                {spin === '—'
                  ? '本拍的连续球点、弧线或下坠证据不足，无法给出可信区间。'
                  : '根据可见球点的下坠和飞行速度估算等效上旋范围。区间包含零时也可能是平击。'}
                无法从普通单镜头直接读出球缝转速或区分侧旋，不能用作精确测量。
              </p>
            </>
          )}
          <p>手动标记第一次落地后会重算飞行数据。手记区域仅用于分布图。虚线为推算，请结合原片核对。</p>
        </Sheet>
      )}
    </div>
  )
})
