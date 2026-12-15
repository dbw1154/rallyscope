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
  const pos = (s: ShotRecord) => ({
    x: (45 + (s.landingCourt.x / 8.23) * 150) / 240,
    y: (36 + (s.landingCourt.y / 11.885) * 194) / 248,
  })
  const court = (large: boolean) => (
    <div className="map">
      <svg viewBox="0 0 240 248" aria-label="对侧半场">
        <path d="M20 36H220V230H20Z" fill="#157773" stroke="#a2d8cc" strokeWidth="1.5" />
        <path
          d="M45 36V230M195 36V230M45 126H195M120 126V230M120 36V43"
          stroke="#adddce"
          fill="none"
          strokeWidth="1.5"
        />
        <path d="M12 230H228" stroke="white" strokeWidth="3" />
        <path d="M12 235H228" stroke="#a2d8cc" strokeDasharray="2 2" />
      </svg>
      {valid.map((s) => {
        const { x, y } = pos(s)
        const current = active === s,
          estimate = s.landingSource === 'projected'
        return (
          <button
            key={s.id}
            aria-label={'第 ' + s.id + ' 拍' + (estimate ? '推算' : '') + '落点'}
            aria-pressed={current}
            style={{ left: x * 100 + '%', top: y * 100 + '%', color: accent(s) }}
            onClick={(e) => {
              let nearest = s
              if (e.detail) {
                const r = e.currentTarget.parentElement!.getBoundingClientRect()
                const d = (p: ShotRecord) =>
                  Math.hypot(pos(p).x * r.width + r.x - e.clientX, pos(p).y * r.height + r.y - e.clientY)
                nearest = valid.reduce((a, b) => (d(a) < d(b) ? a : b), s)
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
  const note = !valid.includes(active)
    ? '本拍未定位'
    : (active.landingCourt.y < 0 ? '底线外 ' : '距底线 ') +
      Math.abs(active.landingCourt.y).toFixed(1) +
      ' 米' +
      (active.landingCourt.x < 0 || active.landingCourt.x > 8.23 ? ' · 边线外' : '')
  return (
    <div className="map-panel">
      <div className="row">
        <h2>落点分布</h2>
        <button
          aria-label="放大球场"
          className="icon"
          onClick={() => {
            onPause()
            setOpen(true)
          }}
        >
          <Maximize2 />
        </button>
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
            {note}。{estimates ? '虚线圈为球路推算，不能用于判断压线。' : ''}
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
                  {s.landingSource === 'projected' ? '推算 · ' : ''}
                  {s.landingCourt.y < 0 ? '底线外' : '距底线'} {Math.abs(s.landingCourt.y).toFixed(1)} 米
                </span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  )
})
