import { placeNumbers } from '../engine/mapLabels'
import { Button } from 'glisse'
import { HALF_COURT_M } from '../engine/homography'
import { Maximize2 } from 'lucide-react'
import { memo, useState } from 'react'
import type { ShotRecord } from '../types/analysis'
import { accent, hand, numberOf } from './TopBar'
import { Sheet } from './CoachingCard'

export const CourtMinimap = memo(function CourtMinimap({
  shots,
  active,
  onSelect,
  onPause,
}: {
  shots: ShotRecord[]
  active: ShotRecord
  onSelect: (s: ShotRecord) => void
  onPause: () => void
}) {
  const [open, setOpen] = useState(false)
  const valid = shots.filter((s) => Number.isFinite(s.landingCourt.x))
  const estimates = valid.filter((s) => s.landingSource === 'projected').length
  const extra = Math.max(0, ...valid.map((s) => s.landingCourt.y - HALF_COURT_M))
  const height = extra > 0 ? Math.round(252 + (extra * 194) / HALF_COURT_M) : 248
  const depth = (s: ShotRecord) =>
    s.landingCourt.y > HALF_COURT_M
      ? '本方 · 离网 ' + (s.landingCourt.y - HALF_COURT_M).toFixed(1) + ' 米'
      : (s.landingCourt.y < 0 ? '底线外 ' : '距底线 ') + Math.abs(s.landingCourt.y).toFixed(1) + ' 米'
  const pos = (s: ShotRecord) => ({
    x: (45 + (s.landingCourt.x / 8.23) * 150) / 240,
    y: (36 + (s.landingCourt.y / 11.885) * 194) / height,
  })
  const dots = valid.map(pos)
  const targets = open
    ? placeNumbers(
        dots.map((p) => ({ x: p.x * 240, y: p.y * height })),
        height,
      )
    : []
  const court = (large: boolean) => {
    const positions = large ? targets.map((p) => ({ x: p.x / 240, y: p.y / height })) : dots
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
          {large &&
            targets.map((p, i) => {
              const x = dots[i].x * 240,
                y = dots[i].y * height
              if (Math.hypot(x - p.x, y - p.y) < 1) return null
              return (
                <g key={valid[i].id} stroke={accent(valid[i])}>
                  <line x1={x} y1={y} x2={p.x} y2={p.y} opacity=".67" strokeWidth=".86" />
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
        {!valid.length && <span>尚未确认落点</span>}
      </div>
    )
  }
  const note = !valid.includes(active)
    ? '本拍未定位'
    : depth(active) + (active.landingCourt.x < 0 || active.landingCourt.x > 8.23 ? ' · 边线外' : '')
  return (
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
        {valid.length} 个落点{estimates ? ' · ' + estimates + ' 个推算' : ''}
      </p>
      {open && (
        <Sheet title="落点分布" onClose={() => setOpen(false)}>
          {court(true)}
          <p>
            {note}。连线指向实际标注位置，点击编号回看。{estimates ? '虚线圈为推算，不能用于判断压线。' : ''}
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
    </div>
  )
})
