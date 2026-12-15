import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, Focus, Play, X } from 'lucide-react'
import type { ShotRecord } from '../types/analysis'
import { numberOf, hand, phases } from './TopBar'

export function Sheet({
  title,
  children,
  onClose,
}: {
  title: string
  children: ReactNode
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    if (typeof el.showModal !== 'function') {
      el.setAttribute('open', '')
      el.classList.add('legacy-dialog')
      return () => el.removeAttribute('open')
    }
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      className="sheet"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label="关闭" onClick={onClose}>
            <X />
          </button>
        </header>
        <div className="sheet-content">{children}</div>
      </div>
    </dialog>
  )
}

export const CoachingCard = memo(function CoachingCard({
  shot,
  onReview,
  onPause,
}: {
  shot: ShotRecord
  onReview: (t: number) => void
  onPause: () => void
}) {
  const [open, setOpen] = useState(false)
  const c = shot.coaching,
    focus = c.focus ?? 'contact'
  return (
    <section className="panel coach">
      <div className="row">
        <h2>
          <Focus />
          本拍建议
        </h2>
        <button
          className="link"
          onClick={() => {
            onPause()
            setOpen(true)
          }}
        >
          练习方法
          <ChevronRight />
        </button>
      </div>
      <strong>{c.headline}</strong>
      <p>{c.subtext}</p>
      <button className="link replay-cue" onClick={() => onReview(shot.phaseTimes[focus])}>
        <Play />
        回看{phases[focus]}
      </button>
      {open && (
        <Sheet title={'第 ' + numberOf(shot) + ' 拍 · ' + hand(shot)} onClose={() => setOpen(false)}>
          <h3>{c.headline}</h3>
          {c.detailPoints.map((s, i) => (
            <p key={i}>{s}</p>
          ))}
          <div className="inset">
            <h3>下一组这样练</h3>
            <p>{c.drillSuggestion}</p>
          </div>
          <button
            className="button primary wide"
            onClick={() => {
              onReview(shot.phaseTimes[focus])
              setOpen(false)
            }}
          >
            回看{phases[focus]}动作
          </button>
        </Sheet>
      )}
    </section>
  )
})
