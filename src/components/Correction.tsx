import { useRef, useState } from 'react'
import type { AnalysisSession, Point2D, ShotRecord } from '../types/analysis'
import type { Contact } from '../engine/timeline'
import { Sheet } from './CoachingCard'
import { clock, numberOf } from './TopBar'
import { safeGround } from '../engine/flight'

export function contactsOf(s: AnalysisSession): Contact[] {
  return s.shots.map((a) => ({
    time: a.contactTime,
    source: a.contactSource ?? 'motion',
    strength: 1,
    type: !a.typeUncertain ? a.type : undefined,
    manual:
      a.landingSource === 'manual' && a.landingImage && a.landingTime
        ? { image: a.landingImage, time: a.landingTime }
        : undefined,
  }))
}

export function Correction({
  session,
  shot,
  time,
  onChange,
  onClose,
}: {
  session: AnalysisSession
  shot?: ShotRecord
  time: number
  onChange: (events: Contact[], t: number) => void
  onClose: () => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [kind, setKind] = useState<'adjust' | 'add' | 'land'>(shot ? 'adjust' : 'add')
  const [point, setPoint] = useState<Point2D>()
  const [t, setT] = useState(shot?.contactTime ?? time)
  const [type, setType] = useState(shot?.type ?? 'forehand')
  const landing = kind === 'land'
  const start = landing ? shot!.contactTime + 0.25 : 0
  const end = landing ? Math.min(session.duration, shot!.contactTime + 2.4, shot!.endTime) : session.duration
  const fixed = contactsOf(session).filter((_, i) => kind === 'add' || i !== shot!.id - 1)
  const conflict = !landing && fixed.some((a) => Math.abs(t - a.time) < 0.45)
  const q = point && safeGround(point, session.courtCalibration)
  const invalid = landing && !(q && q.x >= -1.7 && q.x <= 9.93 && q.y >= -1.9 && q.y < 11.89)
  function move(n: number) {
    setPoint(undefined)
    setT(n)
    if (video.current) video.current.currentTime = n
  }
  function save() {
    const event: Contact = {
      time: landing ? shot!.contactTime : t,
      source: landing ? (shot!.contactSource ?? 'manual') : 'manual',
      strength: 1,
      type: landing ? (shot!.typeUncertain ? undefined : shot!.type) : type,
      manual: landing
        ? { image: point!, time: t }
        : shot?.landingSource === 'manual' && t === shot.contactTime
          ? contactsOf(session)[shot.id - 1].manual
          : undefined,
    }
    onChange([...fixed, event], event.time)
  }
  return (
    <Sheet title={shot ? '校正第 ' + numberOf(shot) + ' 拍' : '标记击球'} onClose={onClose}>
      <div className="segments">
        {shot && (
          <button
            aria-pressed={kind === 'adjust'}
            onClick={() => {
              setKind('adjust')
              move(shot.contactTime)
            }}
          >
            触球
          </button>
        )}
        {shot && session.courtCalibration.mode !== 'free' && shot.endTime > shot.contactTime + 0.3 && (
          <button
            aria-pressed={landing}
            onClick={() => {
              setKind('land')
              move(shot.landingTime ?? Math.min(shot.contactTime + 1, shot.endTime))
            }}
          >
            落点
          </button>
        )}
        <button
          aria-pressed={kind === 'add'}
          onClick={() => {
            setKind('add')
            move(time)
          }}
        >
          补一拍
        </button>
      </div>
      <p>
        {landing
          ? '拖到球第一次落地的画面，点一下球与地面的接触处。'
          : '拖动时间轴，找到球拍碰到球的那一帧。'}
      </p>
      <div className="fit-wrap">
        <video
          ref={video}
          muted
          playsInline
          preload="auto"
          src={session.videoUrl}
          onLoadedMetadata={(e) => (e.currentTarget.currentTime = t)}
          onClick={(e) => {
            if (!landing || e.currentTarget.seeking) return
            const r = e.currentTarget.getBoundingClientRect()
            setPoint({ x: (e.clientX - r.x) / r.width, y: (e.clientY - r.y) / r.height })
          }}
        />
        {point && <i className="pin" style={{ left: point.x * 100 + '%', top: point.y * 100 + '%' }} />}
      </div>
      <input
        aria-label="校正时间"
        type="range"
        min={start}
        max={end}
        step=".001"
        value={t}
        onChange={(e) => move(e.target.valueAsNumber)}
      />
      <div className="row">
        <button className="button" onClick={() => move(Math.max(start, t - 1 / session.fps))}>
          上一帧
        </button>
        {clock(t)}
        <button className="button" onClick={() => move(Math.min(end, t + 1 / session.fps))}>
          下一帧
        </button>
      </div>
      {!landing && (
        <div className="segments">
          <button aria-pressed={type === 'forehand'} onClick={() => setType('forehand')}>
            正手
          </button>
          <button aria-pressed={type === 'backhand'} onClick={() => setType('backhand')}>
            反手
          </button>
        </div>
      )}
      {conflict && <p role="alert">与已有触球时间过近，请移动时间轴。</p>}
      {point && invalid && <p role="alert">请标在对侧半场附近，或检查场线标定。</p>}
      <button className="button primary wide" onClick={save} disabled={conflict || invalid}>
        {kind === 'add' ? '添加这一拍' : '保存校正'}
      </button>
      {kind === 'adjust' && (
        <button className="link danger" onClick={() => onChange(fixed, t)}>
          移除这次误判
        </button>
      )}
    </Sheet>
  )
}
