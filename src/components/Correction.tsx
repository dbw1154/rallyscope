import { Button, Slider, SegmentedControl } from 'glisse'
import { useRef, useState } from 'react'
import { tracePoint } from '../engine/trace'
import type { AnalysisSession, BallPoint, Point2D, ShotRecord } from '../types/analysis'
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
    guides: a.guides,
    placed: a.landingSource === 'placed' ? a.landingCourt : undefined,
    manual:
      a.landingSource === 'manual' && a.landingImage && a.landingTime
        ? { image: a.landingImage, time: a.landingTime }
        : undefined,
  }))
}

export function Correction({
  session,
  shot,
  initialLand,
  time,
  onChange,
  onClose,
}: {
  session: AnalysisSession
  shot?: ShotRecord
  initialLand?: boolean
  time: number
  onChange: (events: Contact[], t: number) => void
  onClose: () => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [kind, setKind] = useState<'adjust' | 'add' | 'land' | 'path'>(
    shot ? (initialLand ? 'land' : 'adjust') : 'add',
  )
  const [point, setPoint] = useState<Point2D>()
  const [t, setT] = useState(
    initialLand && shot
      ? (shot.landingTime ?? Math.min(shot.contactTime + 1, shot.endTime))
      : (shot?.contactTime ?? time),
  )
  const [type, setType] = useState(shot?.type ?? 'forehand')
  const landing = kind === 'land'
  const path = kind === 'path'
  const [marks, setMarks] = useState<BallPoint[]>(shot?.guides ?? [])
  const [changed, setChanged] = useState(false)
  const sameFrame = (p: BallPoint) => Math.abs(p.time - t) < 0.5 / session.fps
  const pinned = path ? marks.find(sameFrame) : point
  const auto = path && shot?.trace && !pinned ? tracePoint(shot.trace, t) : undefined
  const start = path ? shot!.startTime : landing ? shot!.contactTime + 0.25 : 0
  const end = path
    ? shot!.endTime
    : landing
      ? Math.min(session.duration, shot!.contactTime + 2.4, shot!.endTime)
      : session.duration
  const fixed = contactsOf(session).filter((_, i) => kind === 'add' || i !== shot!.id - 1)
  const conflict = !landing && !path && fixed.some((a) => Math.abs(t - a.time) < 0.45)
  const q = point && safeGround(point, session.courtCalibration)
  const invalid = landing && !(q && q.x >= -1.7 && q.x <= 9.93 && q.y >= -1.9 && q.y <= 23.77)
  function move(n: number) {
    setPoint(undefined)
    setT(n)
    if (video.current) video.current.currentTime = n
  }
  function save() {
    if (path && shot) {
      const updated = contactsOf(session)
      updated[shot.id - 1].guides = marks.length ? marks.slice().sort((a, b) => a.time - b.time) : undefined
      onChange(updated, t)
      return
    }
    const event: Contact = {
      guides: kind === 'add' ? undefined : shot?.guides,
      placed: kind === 'adjust' && shot?.landingSource === 'placed' ? shot.landingCourt : undefined,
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
      {shot && (
        <SegmentedControl
          aria-label="校正内容"
          className="edit-kind"
          items={[
            { label: '触球', value: 'adjust' },
            { label: '球路', value: 'path' },
            ...(session.courtCalibration.mode !== 'free' && shot.endTime > shot.contactTime + 0.3
              ? [{ label: '落点', value: 'land' }]
              : []),
            { label: '补一拍', value: 'add' },
          ]}
          value={kind}
          onValueChange={(v) => {
            setKind(v as typeof kind)
            move(
              v === 'adjust'
                ? shot.contactTime
                : v === 'land'
                  ? (shot.landingTime ?? Math.min(shot.contactTime + 1, shot.endTime))
                  : v === 'path' && (time < shot.startTime || time >= shot.endTime)
                    ? shot.contactTime
                    : time,
            )
          }}
        />
      )}
      <p>
        {path
          ? '拖到偏离的帧，点一下画面里的球。白圈是原轨迹，橙圈是你的标记。'
          : landing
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
            if ((!landing && !path) || e.currentTarget.seeking || e.currentTarget.readyState < 2) return
            const r = e.currentTarget.getBoundingClientRect()
            const p = { x: (e.clientX - r.x) / r.width, y: (e.clientY - r.y) / r.height }
            if (path) {
              setMarks([...marks.filter((m) => !sameFrame(m)), { ...p, time: t }])
              setChanged(true)
            } else setPoint(p)
          }}
        />
        {auto && (
          <i
            aria-hidden="true"
            className="pin model-pin"
            style={{ left: auto.x * 100 + '%', top: auto.y * 100 + '%' }}
          />
        )}
        {pinned && (
          <i
            className="pin"
            aria-label="已标球点"
            style={{ left: pinned.x * 100 + '%', top: pinned.y * 100 + '%' }}
          />
        )}
      </div>
      <Slider aria-label="校正时间" min={start} max={end} step={0.001} value={t} onValueChange={move} />
      <div className="row">
        <Button onClick={() => move(Math.max(start, t - 1 / session.fps))}>上一帧</Button>
        {clock(t)}
        <Button onClick={() => move(Math.min(end, t + 1 / session.fps))}>下一帧</Button>
      </div>
      {path && (
        <div className="row point-actions">
          <span role="status">已标 {marks.length} 个点</span>
          <Button
            size="md"
            disabled={!pinned}
            onClick={() => {
              setChanged(true)
              setMarks(marks.filter((m) => !sameFrame(m)))
            }}
          >
            移除此点
          </Button>
          <Button
            size="md"
            disabled={!marks.length}
            onClick={() => {
              setChanged(true)
              setMarks([])
            }}
          >
            清空标记
          </Button>
        </div>
      )}
      {!landing && !path && (
        <SegmentedControl
          className="wide"
          aria-label="击球类型"
          value={type}
          items={[
            { label: '正手', value: 'forehand' },
            { label: '反手', value: 'backhand' },
          ]}
          onValueChange={(v) => setType(v === 'forehand' ? 'forehand' : 'backhand')}
        />
      )}
      {conflict && <p role="alert">与已有触球时间过近，请移动时间轴。</p>}
      {point && invalid && <p role="alert">请标在球场附近，或检查场线标定。</p>}
      <Button
        variant="filled"
        className="wide"
        onClick={save}
        disabled={conflict || invalid || (path && !changed)}
      >
        {kind === 'add' ? '添加这一拍' : '保存校正'}
      </Button>
      {kind === 'adjust' && (
        <Button className="danger-link" onClick={() => onChange(fixed, t)}>
          移除这次误判
        </Button>
      )}
    </Sheet>
  )
}
