import { placeNumbers } from '../engine/mapLabels'
import { Button } from 'glisse'
import { HALF_COURT_M } from '../engine/homography'
import { Maximize2 } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import type { ShotRecord, Point2D } from '../types/analysis'
import { accent, hand, numberOf } from './TopBar'
import { Sheet } from './CoachingCard'

function PlaceBounce({
  active,
  onClose,
  onPlace,
}: {
  active: ShotRecord
  onClose: () => void
  onPlace: (point?: Point2D) => void
}) {
  const [point, setPoint] = useState<Point2D | undefined>(
    active.landingSource === 'placed' ? active.landingCourt : undefined,
  )
  const mark = (p?: Point2D) => {
    onClose()
    onPlace(p)
  }
  const clamp = (n: number) => Math.min(1, Math.max(0, n))
  return (
    <Sheet title={'手记第 ' + numberOf(active) + ' 拍落点'} onClose={onClose}>
      <p>在对方单打半场点选第一次落地的大致位置。手记落点仅用来记录分布，不参与球速和高度估算。</p>
      <span className="court-caption">远端底线</span>
      <button
        className="place-bounce"
        aria-label="点选对方半场落点"
        onClick={(e) => {
          if (!e.detail) {
            setPoint(point ?? { x: 4.115, y: 5.485 })
            return
          }
          const rect = e.currentTarget.getBoundingClientRect()
          setPoint({
            x: 8.23 * clamp((e.clientX - rect.left) / rect.width),
            y: HALF_COURT_M * clamp((e.clientY - rect.top) / rect.height),
          })
        }}
        onKeyDown={(e) => {
          if (!e.key.startsWith('Arrow')) return
          e.preventDefault()
          const p = point ?? { x: 4.115, y: 5.485 }
          setPoint({
            x:
              8.23 *
              clamp((p.x + (e.key === 'ArrowLeft' ? -0.15 : e.key === 'ArrowRight' ? 0.15 : 0)) / 8.23),
            y:
              HALF_COURT_M *
              clamp((p.y + (e.key === 'ArrowUp' ? -0.15 : e.key === 'ArrowDown' ? 0.15 : 0)) / HALF_COURT_M),
          })
        }}
      >
        {point && (
          <i style={{ left: (100 * point.x) / 8.23 + '%', top: (100 * point.y) / HALF_COURT_M + '%' }} />
        )}
      </button>
      <span className="court-caption">球网</span>
      <Button variant="filled" disabled={!point} onClick={() => mark(point)}>
        保存手记
      </Button>
      {active.landingSource === 'placed' && <Button onClick={() => mark()}>移除手记</Button>}
    </Sheet>
  )
}

export const CourtMinimap = memo(function CourtMinimap({
  shots,
  active,
  onSelect,
  onPause,
  onCalibrate,
  onLand,
  onPlace,
}: {
  shots: ShotRecord[]
  active: ShotRecord
  onSelect: (s: ShotRecord) => void
  onPause: () => void
  onCalibrate?: () => void
  onLand?: () => void
  onPlace?: (point?: Point2D) => void
}) {
  const [placing, setPlacing] = useState(false)
  const [open, setOpen] = useState(false)
  const { valid, estimates, extra, height, dots, positions, targets } = useMemo(() => {
    const valid = shots.filter((s) => Number.isFinite(s.landingCourt.x) && Number.isFinite(s.landingCourt.y))
    const estimates = valid.filter((s) => s.landingSource === 'projected').length
    const extra = Math.max(0, ...valid.map((s) => s.landingCourt.y - HALF_COURT_M))
    const height = extra > 0 ? Math.round(252 + (extra * 194) / HALF_COURT_M) : 248
    const pos = (s: ShotRecord) => ({
      x: 45 + (s.landingCourt.x / 8.23) * 150,
      y: 36 + (s.landingCourt.y / HALF_COURT_M) * 194,
    })
    const dots = valid.map(pos)
    const targets = placeNumbers(dots, height)
    const positions = targets.map((p) => ({ x: p.x / 240, y: p.y / height }))
    return { valid, estimates, extra, height, dots, positions, targets }
  }, [shots])
  const depth = (s: ShotRecord) =>
    s.landingSource === 'placed'
      ? '手记 · ' +
        (s.landingCourt.x < 2.74 ? '左侧' : s.landingCourt.x > 5.49 ? '右侧' : '中路') +
        (s.landingCourt.y < 5.485 ? '深区' : '浅区')
      : s.landingCourt.y > HALF_COURT_M
        ? '本方 · 离网 ' + (s.landingCourt.y - HALF_COURT_M).toFixed(1) + ' 米'
        : (s.landingCourt.y < 0 ? '底线外 ' : '距底线 ') + Math.abs(s.landingCourt.y).toFixed(1) + ' 米'
  const court = (large: boolean) => {
    return (
      <div className={'map' + (large ? ' large' : '')}>
        <svg viewBox={'0 0 240 ' + height} aria-label={extra > 0 ? '落点球场与球网' : '对侧半场'}>
          {extra > 0 && (
            <>
              <path d={'M20 230V' + height + 'H220V230'} fill="#194f58" stroke="#a2d8cc" strokeWidth="1.5" />
              <path
                d={'M45 230V' + height + 'M195 230V' + height + 'M120 230V' + Math.min(334, height)}
                stroke="#adddce"
                strokeWidth="1.5"
              />
              {height > 334 && <path d="M45 334H195" stroke="#adddce" strokeWidth="1.5" />}
            </>
          )}
          <path d="M20 36H220V230H20Z" fill="#157773" stroke="#a2d8cc" strokeWidth="1.5" />
          <path
            d="M45 36V230M195 36V230M45 126H195M120 126V230M120 36V43"
            stroke="#adddce"
            fill="none"
            strokeWidth="1.5"
          />
          <path d="M12 230H228" stroke="white" strokeWidth="3" />
          <path d="M12 235H228" stroke="#a2d8cc" strokeDasharray="2 2" />
          {targets.map((p, i) => {
            const { x, y } = dots[i]
            if (Math.hypot(x - p.x, y - p.y) < 1) return null
            return (
              <g key={valid[i].id} stroke={accent(valid[i])}>
                <line x1={x} y1={y} x2={p.x} y2={p.y} opacity=".76" strokeWidth={large ? 1 : 1.45} />
                <circle cx={x} cy={y} r="1.85" fill={accent(valid[i])} />
              </g>
            )
          })}
        </svg>
        {valid.map((s, i) => {
          const { x, y } = positions[i]
          const current = active === s,
            estimate = s.landingSource === 'projected'
          return (
            <button
              key={s.id}
              data-side={s.typeUncertain ? 'unknown' : s.type}
              aria-label={'第 ' + s.id + ' 拍' + (estimate ? '推算' : '') + '落点'}
              aria-pressed={current}
              style={{ left: x * 100 + '%', top: y * 100 + '%', color: accent(s) }}
              onClick={(e) => {
                let nearest = s
                if (e.detail) {
                  const r = e.currentTarget.parentElement!.getBoundingClientRect()
                  const dx = positions.map((p) =>
                    Math.hypot(p.x * r.width + r.x - e.clientX, p.y * r.height + r.y - e.clientY),
                  )
                  const min = Math.min(...dx)
                  const group = valid.filter((_, k) => dx[k] <= min + (large ? 0 : 3.5))
                  nearest = group[(group.indexOf(active) + 1) % group.length] ?? s
                }
                onSelect(nearest)
                setOpen(false)
              }}
            >
              <i className={estimate ? 'estimate' : ''}>{large && numberOf(s)}</i>
            </button>
          )
        })}
        {!valid.length && <span>{onPlace ? '可手记落点' : '尚未确认落点'}</span>}
      </div>
    )
  }
  const note = !valid.includes(active)
    ? '本拍未定位'
    : depth(active) + (active.landingCourt.x < 0 || active.landingCourt.x > 8.23 ? ' · 边线外' : '')
  return (
    <>
      <div className="map-panel">
        <div className="row">
          <h2>落点分布</h2>
          <Button
            aria-label="放大球场"
            size="md"
            icon={<Maximize2 />}
            onClick={() => {
              onPause()
              setOpen(true)
            }}
          />
        </div>
        {court(false)}
        <p>{note}</p>
        <p>
          {valid.length}/{shots.length} {estimates ? '· ' + estimates + ' 推算' : '个落点'}
        </p>
      </div>
      {(onPlace || onLand || onCalibrate) && (
        <div className="court-tools">
          {onPlace && (
            <button
              className="court-action"
              onClick={() => {
                onPause()
                setPlacing(true)
              }}
            >
              手记落点
            </button>
          )}
          {onLand && (
            <button className="court-action" onClick={onLand}>
              {valid.includes(active) ? '校正落点' : '补记落点'}
            </button>
          )}
          {onCalibrate && (
            <button className="court-action" onClick={onCalibrate}>
              校准球场
            </button>
          )}
        </div>
      )}
      {placing && onPlace && (
        <PlaceBounce active={active} onPlace={onPlace} onClose={() => setPlacing(false)} />
      )}
      {open && (
        <Sheet title="落点分布" onClose={() => setOpen(false)}>
          {court(true)}
          <p>
            {valid.length
              ? note + '。连线指向对应落点，点击编号回看。'
              : onPlace
                ? '先在落点分布下方手记位置，或用固定全场画面校准。'
                : '请先校准场地，或在球第一次落地时补记落点。'}
            {estimates ? '虚线圈为推算，不能用于判断压线。' : ''}
          </p>
          <div className="shot-list">
            {valid.map((s) => (
              <button
                className="row"
                key={s.id}
                onClick={() => {
                  onSelect(s)
                  setOpen(false)
                }}
              >
                <span>
                  {numberOf(s)} {hand(s)}
                </span>
                <span>
                  {s.landingSource === 'manual'
                    ? '手动 · '
                    : s.landingSource === 'projected'
                      ? '推算 · '
                      : ''}
                  {depth(s)}
                </span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </>
  )
})
