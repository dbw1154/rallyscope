import { memo, useId, useMemo } from 'react'
import { flightAt } from '../engine/trace'
import type { FlightProfile, ShotRecord } from '../types/analysis'
import { clock, hand, numberOf } from './TopBar'

export function MetricGrid({ items }: { items: [string, string | number, string][] }) {
  return (
    <dl className="metrics">
      {items.map(([label, value, unit]) => (
        <div key={label}>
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

type Playhead = { time: number; onSeek: (t: number) => void }
const unit = (n: number) => Math.max(0, Math.min(1, n))

function FlightChart({
  flight: f,
  elapsed,
  onSeek,
  contact,
}: {
  flight: FlightProfile
  elapsed: number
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
  const point = flightAt(f, elapsed)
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
            <path d={'M' + nx + ' 56V' + y(0.914)} strokeWidth="2.5" />
            <path d={'M' + (nx - 4) + ' ' + y(0.914) + 'h8'} strokeWidth="2" />
            <path d={'M' + nx + ' ' + y(0.914) + ' V' + y(net.y)} strokeDasharray="2 2" />
          </g>
        )}
        <path d={line} stroke="currentColor" strokeWidth="2.3" fill="none" strokeLinecap="round" />
        <circle cx="10" cy={y(f.launchHeightM)} r="2.8" fill="currentColor" />
        <ellipse cx="218" cy="56" rx="5.2" ry="2.9" stroke="currentColor" fill="var(--surface)" />
        <circle
          cx={10 + 208 * point.x}
          cy={y(point.y)}
          r="4.6"
          fill="currentColor"
          stroke="var(--surface)"
          strokeWidth="1.8"
        />
      </svg>
      <input
        aria-label="沿飞行弧线定位"
        aria-valuetext={'出球后 ' + (f.durationSec * unit(elapsed / f.durationSec)).toFixed(2) + ' 秒'}
        min="0"
        max="1"
        step=".001"
        type="range"
        value={point.x}
        onChange={(e) => {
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
function Evidence({ shot, time, onSeek }: Playhead & { shot: ShotRecord }) {
  const dots = useMemo(() => {
    const all = shot.trace?.segments.flatMap((s) => s.points) ?? shot.trajectory
    return all.filter((p, i) => p.visible !== false && (!i || p.time !== all[i - 1].time))
  }, [shot])
  if (dots.length < 2) return null
  const t = shot.contactTime,
    a = Math.min(t, dots[0].time),
    b = Math.max(t, dots[dots.length - 1].time)
  const pos = (v: number) => unit((v - a) / (b - a)) * 100 + '%'
  if (b <= a) return null
  return (
    <div className="evidence">
      <div className="evidence-line">
        {dots.map((p, i) => (
          <i key={i} className={p.time < t - 0.015 ? 'before' : ''} style={{ left: pos(p.time) }} />
        ))}
        <b style={{ left: pos(t) }} />
        <span style={{ left: pos(time) }} />
        <input
          type="range"
          min={a}
          max={b}
          value={Math.max(a, Math.min(time, b))}
          step=".001"
          aria-label="沿球点定位"
          onChange={(e) => onSeek(e.currentTarget.valueAsNumber)}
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
  basic,
  time,
  onSeek,
}: Playhead & { shot: ShotRecord; free: boolean; demo: boolean; basic?: boolean }) {
  const m = shot.metrics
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
          : '落点未确认'
  const short = shot.landingCourt.y > 11.885
  return (
    <div className="measures">
      <div className="row">
        <h2>
          <span>{numberOf(shot)}</span>
          {hand(shot)}
        </h2>
        <span className="subtle">
          {demo ? '演示数据' : basic ? '快速复盘' : physical ? '单视角估算' : '动作分析'}
        </span>
      </div>
      {basic ? (
        <MetricGrid
          items={[
            [shot.contactSource === 'manual' ? '标记时刻' : '疑似触球', clock(shot.contactTime), ''],
            ['跟踪球点', observed, '帧'],
          ]}
        />
      ) : physical ? (
        <MetricGrid
          items={[
            ['出球速度', fmt(m.exitSpeedKmh), 'km/h'],
            ['飞行时间', fmt(flight, 2), 's'],
            ['弧顶高度', fmt(m.apexHeightM, 1), 'm'],
            short ? ['落地区域', '本方', ''] : ['过网余量', fmt(m.netClearanceCm), 'cm'],
          ]}
        />
      ) : (
        <MetricGrid
          items={[
            ['触球时刻', clock(shot.contactTime), ''],
            ['跟踪球点', observed, '帧'],
            ['手腕峰速', fmt(shot.wristSpeed ?? NaN, 1), '躯干长/秒'],
            ['动作采样', shot.poseFrames.filter((p) => p.landmarks.length).length, '帧'],
          ]}
        />
      )}
      {m.flight ? (
        <FlightChart
          flight={m.flight}
          elapsed={time - shot.contactTime}
          contact={shot.contactTime}
          onSeek={onSeek}
        />
      ) : (
        <Evidence shot={shot} time={time} onSeek={onSeek} />
      )}
      <p>
        {demo
          ? '演示数据，仅用于体验。'
          : basic
            ? '拖动时间轴查看原片。点「校正」可以改时间、删除误判或补拍。'
            : free
              ? '仅跟踪画面内的球和动作。跟拍或场线不全时，无法可靠估算球速和落点。'
              : physical
                ? source + (m.flight ? ' · 可拖动弧线回看' : ' · 高度依据不足')
                : source + '。需要看清脚下位置和第一次落地，才能估速。'}
      </p>
    </div>
  )
})
