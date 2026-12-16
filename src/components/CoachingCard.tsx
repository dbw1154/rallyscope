import { memo, useState, type ReactNode } from 'react'
import { Button, Modal } from 'glisse'
import { Focus, Play } from 'lucide-react'
import type { ShotRecord } from '../types/analysis'
import { numberOf, hand, phases } from './TopBar'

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
      <div className="row">
        <h2>
          <Focus />
          本拍建议
        </h2>
        <Button
          size="md"
          onClick={() => {
            onPause()
            setOpen(true)
          }}
        >
          练习方法
        </Button>
      </div>
      <strong>{c.headline}</strong>
      <p>{c.subtext}</p>
      <Button
        size="md"
        className="replay-cue"
        icon={<Play />}
        onClick={() => onReview(shot.phaseTimes[focus])}
      >
        回看{phases[focus]}
      </Button>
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
