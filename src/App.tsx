import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CoachingCard, CourtMinimap, FullAnalysisModal, KineticChainPanel, LiveCameraView,
  MainPlayer, MetricsCard, TopBar, UploadAnalyzerModal,
} from './components'
import { createDemoSession } from './data/demoSession'
import { MobileShareBanner } from './components/MobileShareBanner'
import {
  analyzeUploadedVideo, classifyShotType, classifySwingPhase, DEFAULT_COURT_CALIBRATION,
  detectBallInFrame, LiveSessionRecorder, projectImageToCourt, RealtimePoseEngine,
} from './engine'
import type {
  AnalysisSession, LiveAnalysisState, Point2D, PoseLandmark, ShotRecord, SwingPhase,
} from './types/analysis'

function download(session: AnalysisSession) {
  const data = JSON.stringify({ ...session, videoUrl: undefined }, null, 2)
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
  link.download = 'rallyscope-analysis.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export default function App() {
  const [session, setSession] = useState(createDemoSession)
  const [screen, setScreen] = useState<'review' | 'live' | 'upload' | 'summary'>('review')
  const [currentTime, setCurrentTime] = useState(0)
  const [isPlaying, setPlaying] = useState(false)
  const [playbackRate, setRate] = useState(1)
  const [replay, setReplay] = useState<ShotRecord | null>(null)
  const [muted, setMuted] = useState(true)
  const [showTrajectory, setTrajectory] = useState(true)
  const [showSkeleton, setSkeleton] = useState(true)
  const videoRef = useRef<HTMLVideoElement>(null)
  const clock = useRef(0)
  const { videoUrl, shots, duration } = session

  useEffect(() => () => {
    if (videoUrl?.startsWith('blob:')) URL.revokeObjectURL(videoUrl)
  }, [videoUrl])

  // Keep the last shot selected through gaps. A shared boundary belongs to the next shot.
  const activeShot = shots.reduce((last, shot) => shot.startTime <= currentTime ? shot : last, shots[0])
  const currentPoseFrame = activeShot.poseFrames.reduce((best, frame) =>
    Math.abs(frame.time - currentTime) < Math.abs(best.time - currentTime) ? frame : best,
    activeShot.poseFrames[0])

  useEffect(() => {
    if (!isPlaying) return
    const video = videoRef.current
    let previous = performance.now()
    let raf: number
    function tick(now: number) {
      const elapsed = Math.max(0, now - previous) / 1000
      previous = now
      let time = video ? video.currentTime : clock.current + elapsed * playbackRate
      if (replay && (time >= replay.endTime || video?.ended)) {
        time = replay.startTime
        if (video) {
          video.currentTime = time
          if (video.paused) void video.play().catch(() => setPlaying(false))
        }
      } else if (video?.ended || (video && time >= duration)) {
        time = 0
        video.currentTime = 0
        setPlaying(false)
      } else if (!video) {
        time %= duration
      }
      clock.current = time
      setCurrentTime(time)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [isPlaying, playbackRate, duration, replay, videoUrl])

  function seek(time: number) {
    if (replay) {
      setReplay(null)
      setRate(1)
    }
    clock.current = time
    setCurrentTime(time)
    if (videoRef.current) videoRef.current.currentTime = time
  }

  function selectShot(id: number) {
    const shot = shots.find(s => s.id === id)
    if (shot) seek(shot.startTime)
  }

  function open(screen: 'upload' | 'summary' | 'live') {
    setPlaying(false)
    if (replay) setRate(1)
    setReplay(null)
    setScreen(screen)
  }

  const stopOnError = useCallback(() => setPlaying(false), [])

  function load(next: AnalysisSession) {
    const first = next.shots[0]
    if (!first) {
      if (next.videoUrl?.startsWith('blob:') && next.videoUrl !== videoUrl) URL.revokeObjectURL(next.videoUrl)
      setScreen('review')
      return
    }
    setSession(next)
    setPlaying(false)
    setReplay(null)
    setRate(1)
    clock.current = first.startTime
    setCurrentTime(clock.current)
    setScreen('review')
  }

  const close = () => setScreen('review')
  const onExport = () => download(session)
  if (screen === 'live') return <LiveCapture onBack={close} onComplete={load}/>

  return <main className="safe-area mx-auto max-w-3xl">
    <div className="space-y-3 px-3 pb-6 sm:px-5">
      <MobileShareBanner/>
      <TopBar sourceType={session.sourceType} onLive={() => open('live')}
        onUpload={() => open('upload')} onFullAnalysis={() => open('summary')} onExport={onExport}/>
      <MainPlayer key={session.id} session={session} shot={activeShot} currentPoseFrame={currentPoseFrame}
        videoRef={videoRef} currentTime={currentTime} isPlaying={isPlaying} muted={muted}
        playbackRate={playbackRate} showTrajectory={showTrajectory}
        onToggleTrajectory={() => setTrajectory(!showTrajectory)} onToggleMute={() => setMuted(!muted)}
        onPlaybackError={stopOnError}
        onTogglePlay={() => {
          if (currentTime >= duration) seek(0)
          setPlaying(!isPlaying)
        }}
        onPlaybackRateChange={rate => { setReplay(null); setRate(rate) }}
        onSelectShot={selectShot} onSeek={seek}/>
      <KineticChainPanel shot={activeShot} currentPoseFrame={currentPoseFrame} videoRef={videoRef}
        showSkeleton={showSkeleton} onToggleSkeleton={() => setSkeleton(!showSkeleton)}
        onSeek={time => { setPlaying(false); seek(time) }}
        onReplay={() => {
          seek(activeShot.startTime)
          setReplay(activeShot)
          setRate(.25)
          setPlaying(true)
        }}/>
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <CourtMinimap shots={shots} activeShot={activeShot} onSelectShot={selectShot}/>
        <MetricsCard shot={activeShot}/>
      </div>
      <CoachingCard shot={activeShot}/>
    </div>
    {screen === 'summary' && <FullAnalysisModal session={session} onClose={close} onExport={onExport}/>}
    {screen === 'upload' && <UploadAnalyzerModal onClose={close} onLoadDemo={() => load(createDemoSession())}
      onAnalyzeVideo={analyzeUploadedVideo} onSessionComplete={load}/>}
  </main>
}

const bones = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],
  [23,24],[23,25],[25,27],[27,31],[24,26],[26,28],[28,32]]

function visible(p?: PoseLandmark): p is PoseLandmark {
  return !!p && (p.visibility ?? 1) >= .45
}

function drawOverlay(canvas: HTMLCanvasElement, pose: PoseLandmark[], wrists: Point2D[],
  balls: Point2D[], ball: Point2D | null) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { width, height, dataset } = canvas
  ctx.clearRect(0, 0, width, height)
  ctx.save()
  const unit = Math.max(1, Math.min(width, height) / 360)
  ctx.lineCap = ctx.lineJoin = 'round'
  function stroke(points: Point2D[], color: string, size: number) {
    if (!ctx || points.length < 2) return
    ctx.beginPath()
    for (const p of points) ctx.lineTo(p.x * width, p.y * height)
    ctx.strokeStyle = color
    ctx.lineWidth = size * unit
    ctx.stroke()
  }
  function circle(p: Point2D, color: string, radius: number) {
    if (!ctx) return
    ctx.beginPath()
    ctx.arc(p.x * width, p.y * height, radius * unit, 0, 2 * Math.PI)
    ctx.fillStyle = color
    ctx.fill()
  }
  if (dataset.showSkeleton !== 'false') {
    for (const [a,b] of bones) {
      if (visible(pose[a]) && visible(pose[b])) {
        stroke([pose[a], pose[b]], '#ffffffdc', 1.6)
        circle(pose[a], '#42efff', 2.5)
        circle(pose[b], '#42efff', 2.5)
      }
    }
    ctx.shadowBlur = 9 * unit
    ctx.shadowColor = '#00efff'
    stroke(wrists, '#00efff', 4)
    stroke(wrists, '#c8ff00', 1.8)
  }
  if (dataset.showTrajectory !== 'false') {
    ctx.shadowBlur = 8 * unit
    ctx.shadowColor = '#edff35'
    stroke(balls, '#edff35', 2)
    if (ball) circle(ball, '#edff35', 5)
  }
  ctx.restore()
}

function createCapture() {
  const pose = new RealtimePoseEngine()
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 180
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  void pose.init()
  let recorder: LiveSessionRecorder | undefined
  let origin = 0, lastSample = -Infinity, lastTime = 0, fps = 0
  let previous: ImageData | null = null
  let stream: HTMLVideoElement['srcObject'] = null
  let phase: SwingPhase = 'ready'
  let count = 0, lastContact = -Infinity
  const wrists: Point2D[] = [], balls: Point2D[] = []

  function process(video: HTMLVideoElement, overlay: HTMLCanvasElement, now: number): LiveAnalysisState {
    const dt = (now - lastTime) / 1000
    if (stream !== video.srcObject || dt > .3) {
      stream = video.srcObject
      previous = null
      wrists.length = balls.length = 0
      phase = 'ready'
    }
    if (lastTime && dt > 0) fps = fps ? .9 * fps + .1 / dt : 1 / dt
    lastTime = now
    ctx.drawImage(video, 0, 0, 320, 180)
    const image = ctx.getImageData(0, 0, 320, 180)
    const lastBall = balls.at(-1)
    const hit = detectBallInFrame(image, previous, lastBall ?? null)
    const ball = hit && hit.confidence >= .32 ? hit.point : null
    let liveSpeedKmh = 0
    if (ball && lastBall && dt > 0) {
      // Ground-plane displacement is only a proxy for airborne velocity.
      const a = projectImageToCourt(lastBall, DEFAULT_COURT_CALIBRATION)
      const b = projectImageToCourt(ball, DEFAULT_COURT_CALIBRATION)
      const speed = 3.6 * Math.hypot(b.x - a.x, b.y - a.y) / dt
      if (speed < 300) liveSpeedKmh = speed
    }
    if (ball) balls.push(ball)
    else balls.length = 0
    if (balls.length > 14) balls.shift()

    const landmarks = pose.detectForVideo(video, now) ?? []
    const wrist = landmarks[16], last = wrists.at(-1)
    let vx = 0, speed = 0
    if (visible(wrist)) {
      if (last && dt > 0) {
        vx = (wrist.x - last.x) / dt
        speed = Math.hypot(vx, (wrist.y - last.y) / dt)
      }
      wrists.push(wrist)
      if (wrists.length > 20) wrists.shift()
    } else wrists.length = 0
    phase = classifySwingPhase(landmarks, speed, phase)
    if (phase === 'contact' && now - lastContact >= 1400) {
      count++
      lastContact = now
    }

    if (recorder && now - lastSample >= 1000 / 12 - 1) {
      let motion = 0
      if (previous) {
        for (let i = 1; i < image.data.length; i += 16)
          motion += Math.abs(image.data[i] - previous.data[i])
      }
      recorder.addFrame(Math.max(0, now - origin) / 1000, landmarks, ball, motion / (320 * 180 / 4))
      lastSample = now
    }
    previous = image
    drawOverlay(overlay, landmarks, wrists, balls, ball)
    const recentTip = pose.status === 'loading' ? '正在加载姿态模型…'
      : pose.status === 'fallback' ? '姿态模型不可用，录制后将按画面运动估算。'
      : !visible(wrist) ? '请让全身和持拍手入镜'
      : phase === 'followThrough' ? '保持平衡，顺势随挥' : '保持机位稳定，让球场四角入镜'
    return {
      isRunning: true, isRecording: !!recorder, fps, currentPhase: phase,
      currentShotType: classifyShotType(landmarks, vx), liveSpeedKmh, detectedShots: count,
      poseDetected: landmarks.length > 0, ballDetected: !!ball, recentTip,
    }
  }

  return {
    process,
    start() {
      recorder = new LiveSessionRecorder()
      origin = performance.now()
      lastSample = lastContact = -Infinity
      count = 0
      phase = 'ready'
    },
    stop(url?: string) {
      const recording = recorder
      recorder = undefined
      if (!recording || !Number.isFinite(lastSample)) {
        recording?.dispose()
        return null
      }
      return recording.stop(url)
    },
    dispose() {
      recorder?.dispose()
      recorder = undefined
      pose.dispose()
    },
  }
}

function LiveCapture({ onBack, onComplete }: {
  onBack: () => void
  onComplete: (session: AnalysisSession) => void
}) {
  const capture = useRef<ReturnType<typeof createCapture> | null>(null)
  useEffect(() => {
    capture.current = createCapture()
    return () => {
      capture.current?.dispose()
      capture.current = null
    }
  }, [])
  return <LiveCameraView onBack={onBack} onSessionComplete={onComplete}
    onProcessFrame={(video, overlay, now) => capture.current!.process(video, overlay, now)}
    onStartRecording={() => capture.current!.start()}
    onStopRecording={url => capture.current?.stop(url) ?? null}/>
}
