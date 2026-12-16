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
import type { Completed } from './components/UploadAnalyzerModal'
import { createDemoSession } from './data/demoSession'
import { MobileShareBanner } from './components/MobileShareBanner'
import { poseAt, revise, type Contact } from './engine/timeline'
import type { AnalysisSession, ShotRecord } from './types/analysis'

type Screen = 'review' | 'live' | 'summary' | 'upload' | 'retry' | 'edit'
const demo = (): Completed => ({ session: createDemoSession() })

export default function App({ initial }: { initial?: Completed }) {
  const [result, setResult] = useState<Completed>(initial ?? demo)
  const [home, setHome] = useState(!initial)
  const { session, scan } = result
  const [screen, setScreen] = useState<Screen>('review')
  const [recording, setRecording] = useState<{ blob: Blob; lefty: boolean }>()
  const [undo, setUndo] = useState<AnalysisSession>()
  const [time, setTime] = useState(() => session.shots[0]?.contactTime ?? 0)
  const [dark, setDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false)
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
  const switchTheme = useCallback(() => setDark((v) => !v), [])
  const cameraAction = useCallback(() => open('live'), [open])
  const uploadAction = useCallback(() => open('upload'), [open])
  const reportAction = useCallback(() => open('summary'), [open])
  const correct = useCallback(() => open('edit'), [open])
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
  const upload = (screen === 'upload' || screen === 'retry') && (
    <UploadAnalyzerModal
      onClose={() => open('review')}
      onDone={load}
      previous={result}
      recording={recording?.blob}
      retryFile={screen === 'retry' ? result.retryFile : undefined}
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
  const basic = !!d && !d.poseFrames && d.model !== 'ready'
  return (
    <main
      data-glisse-refraction={playing ? 'off' : undefined}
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
      {basic ? (
        <section className="notice basic-review">
          <div>
            <h3>快速复盘</h3>
            <p>
              {d?.audio
                ? '根据声音和可见球路标出可能的击球，请回看核对。'
                : '没有可用的击球声，可在触球时手动标记。'}
              本次未启用人体骨架。
            </p>
          </div>
          {result.retryFile && (
            <Button variant="filled" onClick={() => open('retry')}>
              重试动作识别
            </Button>
          )}
        </section>
      ) : (
        d &&
        !d.poseFrames && (
          <p className="notice">没有连续识别到球员，请换用全身入镜的视频。仍可手动标记击球。</p>
        )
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
            onEdit={correct}
            onFailure={pause}
            onRate={setRate}
            looping={!!loop}
            onLoop={toggleLoop}
          />
          {shot && !basic && <CoachingCard shot={shot} onReview={review} onPause={pause} />}
          {session.sourceType === 'live' && (
            <a className="link" download="训练回放" href={videoUrl}>
              保存录制视频
            </a>
          )}
        </div>
        {shot ? (
          <div className="column">
            {!basic && (
              <KineticChainPanel
                shot={shot}
                frame={frame}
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
            )}
            <section className={'panel analysis' + (free ? ' free' : '')}>
              {!free && <CourtMinimap shots={shots} active={shot} onSelect={select} onPause={pause} />}
              <MetricsCard
                shot={shot}
                basic={basic}
                free={free}
                time={time}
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
        <span>Rallyscope 3.1.1 · 本机分析</span>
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
