import { useCallback, useEffect, useRef, useState } from 'react'
import { Home } from './components/Home'
import { Undo2 } from 'lucide-react'
import {
  CoachingCard,
  Correction,
  CourtMinimap,
  FullAnalysisModal,
  KineticChainPanel,
  LiveCameraView,
  MainPlayer,
  MetricsCard,
  TopBar,
  UploadAnalyzerModal,
} from './components'
import type { Completed } from './components/UploadAnalyzerModal'
import { createDemoSession } from './data/demoSession'
import { MobileShareBanner } from './components/MobileShareBanner'
import { poseAt, revise, type Contact } from './engine/timeline'
import type { AnalysisSession, ShotRecord } from './types/analysis'

type Screen = 'review' | 'live' | 'summary' | 'upload' | 'edit'
const demo = (): Completed => ({ session: createDemoSession() })

export default function App({ initial }: { initial?: Completed }) {
  const [result, setResult] = useState<Completed>(initial ?? demo)
  const [home, setHome] = useState(!initial)
  const { session, scan } = result
  const [screen, setScreen] = useState<Screen>('review')
  const [recording, setRecording] = useState<{ blob: Blob; lefty: boolean }>()
  const [undo, setUndo] = useState<AnalysisSession>()
  const [time, setTime] = useState(() => session.shots[0]?.contactTime ?? 0)
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(1)
  const [loop, setLoop] = useState<ShotRecord>()
  const [show, setShow] = useState(true)
  const [warning, setWarning] = useState('')
  const videoRef = useRef<HTMLVideoElement>(null)
  const clock = useRef(time)
  const { shots, videoUrl, duration } = session
  const shot: ShotRecord | undefined = loop ?? shots.reduce((a, b) => (b.startTime <= time ? b : a), shots[0])
  const frame = poseAt(session.timeline ?? shot?.poseFrames ?? [], time)
  const free = session.courtCalibration.mode === 'free'
  useEffect(
    () => () => {
      if (videoUrl?.startsWith('blob:')) URL.revokeObjectURL(videoUrl)
    },
    [videoUrl],
  )
  const pause = useCallback(() => {
    setPlaying(false)
    videoRef.current?.pause()
  }, [])
  const resetLoop = useCallback(() => {
    setLoop(undefined)
    if (loop) setRate(1)
  }, [loop])
  const seek = useCallback(
    (t: number) => {
      pause()
      resetLoop()
      const next = Math.max(0, Math.min(t, duration))
      clock.current = next
      if (videoRef.current && videoRef.current.readyState >= 1) videoRef.current.currentTime = next
      setTime(next)
    },
    [duration, pause, resetLoop],
  )
  const select = useCallback(
    (s: ShotRecord) => {
      seek(s.contactTime)
      setScreen('review')
    },
    [seek],
  )
  const review = useCallback(
    (t: number) => {
      seek(t)
      document.querySelector('.player')?.scrollIntoView({ block: 'nearest' })
    },
    [seek],
  )
  function open(s: Screen) {
    pause()
    resetLoop()
    setRecording(undefined)
    setScreen(s)
  }
  function load(data: Completed) {
    const next = data.session
    setHome(false)
    setResult(data)
    pause()
    setLoop(undefined)
    setRate(1)
    setRecording(undefined)
    setScreen('review')
    setUndo(undefined)
    setWarning('')
    const first = next.shots[0]?.contactTime ?? 0
    clock.current = first
    setTime(first)
    if (next === session) seek(first)
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    const v = videoRef.current
    if (v) v.playbackRate = rate
    if (!playing) {
      v?.pause()
      return
    }
    let stopped = false,
      raf = 0,
      callback = 0,
      previous = performance.now()
    const fail = () => {
      if (!stopped) {
        setPlaying(false)
        setWarning('播放未能启动，请再点一次播放。')
      }
    }
    const play = () => {
      if (v) void v.play().catch(fail)
    }
    function render(t: number) {
      if (stopped) return
      if (loop && (t >= loop.endTime - 0.01 || v?.ended)) {
        t = loop.startTime
        if (v) {
          v.currentTime = t
          if (v.paused) play()
        }
      } else if (t >= duration || v?.ended) {
        t = duration
        setPlaying(false)
      }
      clock.current = t
      setTime(t)
    }
    function tick(now: number) {
      if (stopped) return
      render(v ? v.currentTime : clock.current + ((now - previous) * rate) / 1000)
      previous = now
      raf = requestAnimationFrame(tick)
    }
    function presented(_: number, metadata: VideoFrameCallbackMetadata) {
      if (!v || stopped) return
      // A keyframe seek can present one frame just before the requested start.
      if (!v.seeking) render(loop ? Math.max(loop.startTime, metadata.mediaTime) : metadata.mediaTime)
      callback = v.requestVideoFrameCallback(presented)
    }
    const ended = () => render(duration)
    v?.addEventListener('ended', ended)
    play()
    if (v && typeof v.requestVideoFrameCallback === 'function')
      callback = v.requestVideoFrameCallback(presented)
    else raf = requestAnimationFrame(tick)
    return () => {
      stopped = true
      cancelAnimationFrame(raf)
      if (callback) v?.cancelVideoFrameCallback(callback)
      v?.removeEventListener('ended', ended)
    }
  }, [playing, rate, duration, loop, videoUrl])
  const toggle = () => {
    setWarning('')
    if (playing) {
      pause()
      return
    }
    if (time >= duration - 0.01) seek(0)
    setPlaying(true)
  }
  function edit(events: Contact[], t: number) {
    if (!scan) return
    setUndo(session)
    const next = revise(session, events, scan)
    setResult({ ...result, session: next })
    setScreen('review')
    seek(t)
  }
  if (screen === 'live')
    return (
      <LiveCameraView
        onBack={() => open('review')}
        onImport={() => open('upload')}
        onFinish={(blob, lefty) => {
          setRecording({ blob, lefty })
          setScreen('upload')
        }}
      />
    )
  const upload = screen === 'upload' && (
    <UploadAnalyzerModal
      onClose={() => open('review')}
      onDone={load}
      previous={result}
      recording={recording?.blob}
      lefty={recording?.lefty}
      onDemo={() => load(demo())}
    />
  )
  if (home)
    return (
      <>
        <Home
          onImport={() => open('upload')}
          onCamera={() => open('live')}
          resume={!!scan}
          onReview={() => setHome(false)}
        />
        {upload}
      </>
    )
  const d = session.diagnostics
  return (
    <main className="workspace">
      <TopBar
        session={session}
        portable={!!initial}
        onHome={() => {
          pause()
          resetLoop()
          setHome(true)
        }}
        onLive={() => open('live')}
        onUpload={() => open('upload')}
        onReport={() => open('summary')}
      />
      {undo && (
        <div className="row notice">
          <span>复盘已更新</span>
          <button
            className="link"
            onClick={() => {
              setResult({ ...result, session: undo })
              setUndo(undefined)
            }}
          >
            <Undo2 />
            撤销校正
          </button>
        </div>
      )}
      {warning && <p role="alert">{warning}</p>}
      {d && !d.poseFrames && (
        <p className="notice">
          {d.model !== 'ready'
            ? '动作模型不可用，请联网刷新并检查浏览器图形加速。'
            : '没有连续识别到球员，请换用全身入镜的视频。'}
          仍可手动标记击球。
        </p>
      )}
      <div className="layout">
        <div className="column">
          <MainPlayer
            key={session.id}
            session={session}
            shot={shot}
            frame={frame}
            videoRef={videoRef}
            time={time}
            playing={playing}
            rate={rate}
            onToggle={toggle}
            onSelect={select}
            onSeek={seek}
            onEdit={() => open('edit')}
            onFailure={pause}
            onRate={(r) => {
              setLoop(undefined)
              setRate(r)
            }}
          />
          {shot && <CoachingCard shot={shot} onReview={review} onPause={pause} />}
          {session.sourceType === 'live' && (
            <a className="link" download="训练回放" href={videoUrl}>
              保存录制视频
            </a>
          )}
        </div>
        {shot ? (
          <div className="column">
            <KineticChainPanel
              shot={shot}
              frame={frame}
              videoRef={videoRef}
              time={time}
              show={show}
              looping={!!loop}
              lefty={session.courtCalibration.handedness === 'left'}
              onToggle={() => setShow(!show)}
              onSeek={seek}
              onReplay={() => {
                if (loop) {
                  pause()
                  resetLoop()
                  return
                }
                seek(shot.startTime)
                setLoop(shot)
                setRate(0.25)
                setPlaying(true)
              }}
            />
            <section className={'panel analysis' + (free ? ' free' : '')}>
              {!free && <CourtMinimap shots={shots} active={shot} onSelect={select} onPause={pause} />}
              <MetricsCard shot={shot} free={free} demo={session.sourceType === 'demo'} />
            </section>
          </div>
        ) : (
          <section className="panel empty">
            <h2>未确认击球</h2>
            <p>可以拖动原片，停在触球瞬间补一拍。没有证据的片段不会生成球速或落点。</p>
            <button className="button primary" onClick={() => open('edit')}>
              手动标记
            </button>
          </section>
        )}
      </div>
      <footer>
        <span>Rallyscope 3.0 · 本机分析</span>
        {!initial && <MobileShareBanner />}
      </footer>
      {screen === 'summary' && (
        <FullAnalysisModal
          session={session}
          scan={scan}
          onClose={() => open('review')}
          onSelect={(s) => {
            select(s)
            window.scrollTo(0, 0)
          }}
        />
      )}
      {upload}
      {screen === 'edit' && (
        <Correction
          session={session}
          shot={shot}
          time={time}
          onChange={edit}
          onClose={() => open('review')}
        />
      )}
    </main>
  )
}
