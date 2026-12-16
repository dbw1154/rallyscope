import { Button } from 'glisse'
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
import { contactsOf } from './components/Correction'
import { CourtEditor } from './components/UploadAnalyzerModal'
import type { Completed } from './components/UploadAnalyzerModal'
import { createDemoSession } from './data/demoSession'
import { MobileShareBanner } from './components/MobileShareBanner'
import { PlaybackClock } from './components/playback'
import { phaseAt, revise, type Contact } from './engine/timeline'
import type { AnalysisSession, ShotRecord, CourtCalibration, Point2D } from './types/analysis'

type Screen = 'review' | 'live' | 'summary' | 'upload' | 'edit' | 'court' | 'land'
const demo = (): Completed => ({ session: createDemoSession() })

export default function App({ initial }: { initial?: Completed }) {
  const [result, setResult] = useState<Completed>(initial ?? demo)
  const [home, setHome] = useState(!initial)
  const { session, scan } = result
  const [screen, setScreen] = useState<Screen>('review')
  const [recording, setRecording] = useState<{ blob: Blob; lefty: boolean }>()
  const [undo, setUndo] = useState<AnalysisSession>()
  const [time, setTime] = useState(() => session.shots[0]?.contactTime ?? 0)
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem('rallyscope-appearance') !== 'light'
    } catch {
      return true
    }
  })
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(1)
  const [loop, setLoop] = useState<ShotRecord>()
  const [show, setShow] = useState(true)
  const [warning, setWarning] = useState('')
  const videoRef = useRef<HTMLVideoElement>(null)
  const [clock] = useState(() => new PlaybackClock(time))
  const { shots, videoUrl, duration } = session
  const shot: ShotRecord | undefined = loop ?? shots.reduce((a, b) => (b.startTime <= time ? b : a), shots[0])
  const free = session.courtCalibration.mode === 'free'
  useEffect(
    () => () => {
      if (videoUrl?.startsWith('blob:')) URL.revokeObjectURL(videoUrl)
    },
    [videoUrl],
  )
  const pause = useCallback(() => {
    setTime(clock.current)
    setPlaying(false)
    videoRef.current?.pause()
  }, [clock])
  const resetLoop = useCallback(() => {
    setLoop(undefined)
    if (loop) setRate(1)
  }, [loop])
  const seek = useCallback(
    (t: number) => {
      pause()
      resetLoop()
      const next = Math.max(0, Math.min(t, duration))
      clock.present(next)
      if (videoRef.current && videoRef.current.readyState >= 1) videoRef.current.currentTime = next
      setTime(next)
    },
    [duration, pause, resetLoop, clock],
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
  const open = useCallback(
    (s: Screen) => {
      pause()
      resetLoop()
      setRecording(undefined)
      setScreen(s)
    },
    [pause, resetLoop],
  )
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
    let marker = ''
    let index = 0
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
      clock.present(t)
      // Update text only at a semantic boundary. Keep the active swing
      // and its advice stable while the frame clock advances.
      while (index + 1 < shots.length && shots[index + 1].startTime <= t) index++
      while (index > 0 && shots[index].startTime > t) index--
      const at = loop ?? shots[index]
      const next = at
        ? at.id +
          '-' +
          phaseAt(t, at.phaseTimes) +
          '-' +
          (t >= at.startTime && t <= at.endTime) +
          '-' +
          (t >= at.contactTime)
        : 'empty'
      if (next !== marker || t >= duration) {
        marker = next
        setTime(t)
      }
    }
    function tick(now: number) {
      if (stopped) return
      render(v ? v.currentTime : clock.current + ((now - previous) * rate) / 1000)
      previous = now
      raf = requestAnimationFrame(tick)
    }
    let received = performance.now()
    // Some mobile webviews expose rVFC but lose callbacks after a seek or
    // an app switch. Keep the graph and pose moving while the decoder runs.
    const catchUp = () => {
      if (!v || stopped || v.paused || raf || performance.now() - received < 350) return
      if (!v.seeking && v.currentTime > clock.current + 0.015) render(v.currentTime)
      // timeupdate is only a wake-up signal. Its interval on some phones
      // is a quarter of a second, too coarse to drive the wrist overlay.
      raf = requestAnimationFrame(() => {
        raf = 0
        catchUp()
      })
    }
    function presented(_: number, metadata: VideoFrameCallbackMetadata) {
      received = performance.now()
      if (!v || stopped) return
      // A keyframe seek can present one frame just before the requested start.
      if (!v.seeking) render(loop ? Math.max(loop.startTime, metadata.mediaTime) : metadata.mediaTime)
      callback = v.requestVideoFrameCallback(presented)
    }
    const ended = () => render(duration)
    v?.addEventListener('ended', ended)
    play()
    if (v && typeof v.requestVideoFrameCallback === 'function') {
      v.addEventListener('timeupdate', catchUp)
      callback = v.requestVideoFrameCallback(presented)
    } else raf = requestAnimationFrame(tick)
    return () => {
      stopped = true
      cancelAnimationFrame(raf)
      if (callback) v?.cancelVideoFrameCallback(callback)
      v?.removeEventListener('timeupdate', catchUp)
      v?.removeEventListener('ended', ended)
    }
  }, [playing, rate, duration, loop, videoUrl, shots, clock])
  const toggle = useCallback(() => {
    setWarning('')
    if (playing) {
      pause()
      return
    }
    if (clock.current >= duration - 0.01) seek(0)
    setPlaying(true)
  }, [duration, playing, pause, seek])
  const homeAction = useCallback(() => {
    pause()
    resetLoop()
    setHome(true)
  }, [pause, resetLoop])
  const switchTheme = useCallback(() => {
    setDark(!dark)
    try {
      localStorage.setItem('rallyscope-appearance', dark ? 'light' : 'dark')
    } catch {
      /* Private mode */
    }
  }, [dark])
  const cameraAction = useCallback(() => open('live'), [open])
  const uploadAction = useCallback(() => open('upload'), [open])
  const reportAction = useCallback(() => open('summary'), [open])
  const correct = useCallback(() => open('edit'), [open])
  const calibrate = useCallback(() => open('court'), [open])
  const land = useCallback(() => open('land'), [open])
  const toggleSkeleton = useCallback(() => setShow((v) => !v), [])
  const toggleLoop = useCallback(() => {
    if (!shot) return
    if (loop) {
      resetLoop()
      return
    }
    if (!playing || clock.current < shot.startTime || clock.current >= shot.endTime) seek(shot.startTime)
    setLoop(shot)
    setPlaying(true)
  }, [shot, loop, resetLoop, playing, seek])
  const replay = useCallback(() => {
    if (!shot) return
    if (loop && rate === 0.25) {
      pause()
      resetLoop()
      return
    }
    seek(shot.startTime)
    setLoop(shot)
    setRate(0.25)
    setPlaying(true)
  }, [shot, loop, rate, pause, resetLoop, seek])
  function edit(events: Contact[], t: number, cal?: CourtCalibration) {
    if (!scan) return
    setUndo(session)
    const next = revise(cal ? { ...session, courtCalibration: cal } : session, events, scan)
    setResult({ ...result, session: next, key: cal ? undefined : result.key })
    setScreen('review')
    seek(t)
  }
  function place(point?: Point2D) {
    if (!shot || !free) return
    const events = contactsOf(session)
    events[shot.id - 1].placed = point
    edit(events, shot.contactTime)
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
    <main
      data-glisse-refraction="off"
      data-playing={playing}
      data-theme={dark ? 'dark' : 'light'}
      className={'workspace review ' + (dark ? 'night' : 'day')}
    >
      <div className="court-light" aria-hidden="true" />
      <TopBar
        session={session}
        dark={dark}
        onTheme={switchTheme}
        portable={!!initial}
        onHome={homeAction}
        onLive={cameraAction}
        onUpload={uploadAction}
        onReport={reportAction}
      />
      {undo && (
        <div className="row notice">
          <span>复盘已更新</span>
          <Button
            icon={<Undo2 />}
            onClick={() => {
              setResult({ ...result, session: undo })
              setUndo(undefined)
            }}
          >
            撤销校正
          </Button>
        </div>
      )}
      {warning && <p role="alert">{warning}</p>}
      {d && !d.poseFrames && (
        <p className="notice">没有连续识别到球员，请换用全身入镜的视频。也可以手动标记击球。</p>
      )}
      <div className="layout">
        <div className="column">
          <MainPlayer
            key={session.id}
            session={session}
            shot={shot}
            playhead={clock}
            videoRef={videoRef}
            time={time}
            playing={playing}
            rate={rate}
            onToggle={toggle}
            onSelect={select}
            onSeek={seek}
            onEdit={correct}
            onFailure={pause}
            onRate={setRate}
            looping={!!loop}
            onLoop={toggleLoop}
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
              playhead={clock}
              timeline={session.timeline}
              videoRef={videoRef}
              time={time}
              show={show}
              onPause={pause}
              playing={playing}
              onPlay={toggle}
              fps={session.fps}
              looping={!!loop && rate === 0.25}
              lefty={session.courtCalibration.handedness === 'left'}
              onToggle={toggleSkeleton}
              onSeek={seek}
              onReplay={replay}
            />
            <section className={'panel analysis' + (free ? ' free' : '')}>
              <CourtMinimap
                shots={shots}
                active={shot}
                onSelect={select}
                onPause={pause}
                onCalibrate={scan ? calibrate : undefined}
                onLand={scan && !free && shot.endTime > shot.contactTime + 0.3 ? land : undefined}
                onPlace={free && scan ? place : undefined}
              />
              <MetricsCard
                shot={shot}
                free={free}
                playhead={clock}
                onSeek={seek}
                demo={session.sourceType === 'demo'}
              />
            </section>
          </div>
        ) : (
          <section className="panel empty">
            <h2>未确认击球</h2>
            <p>可以拖动原片，停在触球瞬间补一拍。没有证据的片段不会生成球速或落点。</p>
            <Button variant="filled" onClick={() => open('edit')}>
              手动标记
            </Button>
          </section>
        )}
      </div>
      <footer>
        <span>Rallyscope 3.2 · 本机分析</span>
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
      {screen === 'court' && (
        <CourtEditor
          video={videoRef.current}
          initial={session.courtCalibration}
          onClose={() => open('review')}
          onApply={(cal) =>
            edit(
              contactsOf(session).map((event) => ({ ...event, placed: undefined })),
              clock.current,
              cal,
            )
          }
        />
      )}
      {(screen === 'edit' || screen === 'land') && (
        <Correction
          initialLand={screen === 'land'}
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
