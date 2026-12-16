import { memo, useState, type ReactNode } from 'react'
import { Button, Modal } from 'glisse'
import { Focus, Play } from 'lucide-react'
import type { CorePhase, ShotRecord } from '../types/analysis'
import { numberOf, hand, phases, clock } from './TopBar'

export function Sheet({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
}) {
  return (
    <Modal
      open
      onOpenChange={(v) => {
        if (!v) onClose()
      }}
      size="lg"
      className={wide ? 'action-window' : 'review-window'}
      data-glisse-refraction="off"
    >
      <Modal.Header>
        <Modal.Title>{title}</Modal.Title>
        <Modal.Close aria-label="关闭" />
      </Modal.Header>
      <Modal.Body>
        <div className="sheet-content">{children}</div>
      </Modal.Body>
    </Modal>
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
      <div className="coach-actions">
        <button
          className="coach-reveal"
          aria-label="练习方法"
          onClick={() => {
            onPause()
            setOpen(true)
          }}
        >
          <span>
            <Focus />第 {numberOf(shot)} 拍建议 <small>练习方法 ›</small>
          </span>
          <strong>{c.headline}</strong>
        </button>
        <button className="coach-focus" onClick={() => onReview(shot.phaseTimes[focus])}>
          <Play />
          回看{phases[focus]}
        </button>
      </div>
      <p>{c.subtext}</p>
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
          {c.phaseNotes && (
            <div className="phase-steps">
              <h3>分阶段回看</h3>
              {(Object.keys(c.phaseNotes) as CorePhase[]).map((stage) => (
                <button
                  key={stage}
                  onClick={() => {
                    setOpen(false)
                    onReview(shot.phaseTimes[stage])
                  }}
                >
                  <span>
                    {phases[stage]}
                    <small>{clock(shot.phaseTimes[stage])}</small>
                  </span>
                  <span>{c.phaseNotes![stage]}</span>
                </button>
              ))}
            </div>
          )}
          <Button
            variant="filled"
            className="wide"
            onClick={() => {
              onReview(shot.phaseTimes[focus])
              setOpen(false)
            }}
          >
            回看{phases[focus]}动作
          </Button>
        </Sheet>
      )}
    </section>
  )
})
