import { Button, Toolbar } from 'glisse'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Bone, Route, SwitchCamera, Video } from 'lucide-react'
import { requestPoseAssets, useWorkerModel } from '../engine/modelAssets'
import { poseClient } from '../engine/poseClient'
import { LiveTrail } from '../engine/liveTrail'
import { Scanner } from '../engine/scan'
import { classifySwingPhase } from '../engine/poseAnalyzer'
import { DEFAULT_COURT_CALIBRATION } from '../engine/homography'
import type { Point2D, PoseLandmark, SwingPhase } from '../types/analysis'
import { drawSkeleton, drawTrace } from './KineticChainPanel'
import { phases } from './TopBar'

function problem(e: unknown) {
  switch ((e as Error)?.name) {
    case 'NotAllowedError':
      return '未获得相机权限。请在网站权限和系统设置中允许相机，再重试。'
    case 'NotFoundError':
      return '没有找到相机。请检查设备，或改为导入视频。'
    case 'NotReadableError':
      return '相机可能正被占用。请关闭其他使用相机的应用后重试。'
    default:
      return '无法打开相机。请使用系统浏览器重试，或直接导入视频。'
  }
}

export function LiveCameraView({
  onBack,
  onFinish,
  onImport,
}: {
  onBack: () => void
  onFinish: (b: Blob, lefty: boolean) => void
  onImport: () => void
}) {
  const video = useRef<HTMLVideoElement>(null),
    overlay = useRef<HTMLCanvasElement>(null)
  const rec = useRef<MediaRecorder | null>(null)
  const [facing, setFacing] = useState('environment')
  const [lefty, setLefty] = useState(false)
  const [retry, setRetry] = useState(0)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [mode, setMode] = useState<'idle' | 'record' | 'saving'>('idle')
  const [aspect, setAspect] = useState(16 / 9)
  const [skeleton, setSkeleton] = useState(true),
    [path, setPath] = useState(true)
  const [info, setInfo] = useState({ pose: '准备模型', ball: false, fps: 0, seconds: 0 })
  const origin = useRef(0)
  const idle = mode === 'idle'
  useEffect(() => {
    const el = video.current!,
      canvas = overlay.current!
    let stream: MediaStream | undefined, scanner: Scanner | undefined
    let remote: Awaited<ReturnType<typeof poseClient>>
    let busy = false,
      initializing = false,
      stopped = false,
      lastIndex = 16
    let cancelled = false,
      raf = 0,
      last = -1,
      previous = -1,
      update = 0,
      rate = 0
    let pose: PoseLandmark[] = [],
      wrists: Point2D[] = []
    const loading = new AbortController()
    let loadLabel = '准备模型'
    const trail = new LiveTrail()
    let phase: SwingPhase = 'ready'
    let lastArm = 0
    const ctx = canvas.getContext('2d')!
    const stop = () => {
      stopped = true
      loading.abort()
      remote?.close()
      cancelAnimationFrame(raf)
      scanner?.pose.dispose()
      stream?.getTracks().forEach((t) => t.stop())
      if (el.srcObject === stream) el.srcObject = null
    }
    async function tick(now: number) {
      if (cancelled || stopped) return
      raf = requestAnimationFrame(tick)
      if (busy || el.readyState < 2 || !el.videoWidth || el.currentTime === previous || now - last < 45)
        return
      const w = el.videoWidth,
        h = el.videoHeight
      if (!scanner || canvas.width !== w || canvas.height !== h) {
        scanner?.pose.dispose()
        canvas.width = w
        canvas.height = h
        setAspect(w / h)
        scanner = new Scanner(w, h, { ...DEFAULT_COURT_CALIBRATION, mode: 'free' }, 12, 672)
        if (!remote && !initializing) {
          initializing = true
          // The camera joins the same verified download as the file importer.
          const setup = async () => {
            const worker = useWorkerModel() && !(navigator.hardwareConcurrency < 4)
            const files = await requestPoseAssets(worker, loading.signal, (n, total) => {
              loadLabel = '模型 ' + Math.floor((n / total) * 100) + '%'
            })
            if (stopped) return
            loadLabel = '启动识别'
            const client = worker ? await poseClient(true, files) : undefined
            if (stopped) {
              client?.close()
              return
            }
            remote = client
            if (!remote) await scanner?.pose.init(false, worker ? undefined : files)
          }
          void setup()
            .catch(() => {
              if (!stopped) setMessage('模型加载中断，可从首页提前准备。仍可录制后复盘。')
            })
            .finally(() => {
              initializing = false
            })
        }
        pose = []
        wrists = []
        trail.clear()
      }
      if (now - last > 320) {
        wrists = []
        trail.clear()
        phase = 'ready'
      }
      rate = last > 0 ? 0.85 * rate + (0.15 * 1000) / (now - last) : 0
      last = now
      previous = el.currentTime
      busy = true
      try {
        const { ctx: read } = scanner
        read.drawImage(el, 0, 0, read.canvas.width, read.canvas.height)
        const f = remote ? await scanner.readAhead(now / 1000, true, remote.detect) : scanner.read(now / 1000)
        if (remote) await scanner.finish()
        if (stopped) return
        const index = canvas.dataset.hand === 'left' ? 15 : 16
        if (index !== lastIndex) {
          wrists = []
          lastIndex = index
          phase = 'ready'
        }
        if (f.landmarks) {
          pose = f.landmarks
          const wrist = pose[index],
            a = wrists[wrists.length - 1]
          if (wrist && (wrist.visibility ?? 1) > 0.25) {
            const speed = a
              ? (Math.hypot(((wrist.x - a.x) * w) / h, wrist.y - a.y) * 1000) / Math.max(1, now - lastArm)
              : 0
            phase = classifySwingPhase(pose, speed, phase, index)
            wrists.push(wrist)
            lastArm = now
            if (wrists.length > 12) wrists.shift()
          } else {
            wrists = []
            phase = 'ready'
          }
        }
        const balls = trail.push(f, w / h)
        const viable = balls.length > 2
        ctx.clearRect(0, 0, w, h)
        if (canvas.dataset.pose === 'true') {
          drawSkeleton(ctx, pose, w, h, h / 560, '#65f6ca', index)
          drawTrace(ctx, wrists, w, h, h / 560, '#ffd061')
        }
        if (canvas.dataset.path === 'true' && viable) drawTrace(ctx, balls, w, h, h / 560, '#c4fc6a')
        if (now - update > 190) {
          setInfo({
            fps: Math.round(rate),
            pose:
              initializing || scanner.pose.status === 'loading'
                ? loadLabel
                : !remote && scanner.pose.status !== 'ready'
                  ? '模型未就绪'
                  : !pose.length
                    ? '等待入镜'
                    : phases[phase],
            ball: viable,
            seconds: Math.floor((now - origin.current) / 1000),
          })
          update = now
        }
      } catch {
        if (stopped) return
        if (remote) {
          remote.close()
          remote = undefined
          void scanner?.pose.init()
        } else setMessage('当前画面无法分析，仍可录制后复盘。')
      } finally {
        busy = false
      }
    }
    function interrupted() {
      if (cancelled) return
      setReady(false)
      if (rec.current?.state === 'recording') rec.current.stop()
      setError('相机连接已中断，请重新开启。')
      stop()
    }
    async function open() {
      setReady(false)
      setMessage('')
      setError('')
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError('当前页面不能调用相机。请用系统浏览器打开 HTTPS 网址。')
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        })
        if (cancelled) {
          stop()
          return
        }
        stream.getVideoTracks()[0].addEventListener('ended', interrupted)
        el.srcObject = stream
        await el.play()
        if (cancelled) return
        setReady(true)
        raf = requestAnimationFrame(tick)
      } catch (e) {
        stop()
        if (!cancelled) setError(problem(e))
      }
    }
    // Avoid a duplicate permission prompt on development remounts.
    const timer = setTimeout(open, 0)
    window.addEventListener('pagehide', interrupted)
    return () => {
      cancelled = true
      clearTimeout(timer)
      window.removeEventListener('pagehide', interrupted)
      const r = rec.current
      if (r) {
        r.ondataavailable = r.onstop = r.onerror = null
        if (r.state !== 'inactive') r.stop()
        rec.current = null
      }
      stop()
    }
  }, [facing, retry])
  function record() {
    if (rec.current) {
      if (rec.current.state === 'recording') {
        setMode('saving')
        rec.current.stop()
      }
      return
    }
    try {
      const mimeType = [
        'video/mp4;codecs=avc1.42E01E',
        'video/webm;codecs=vp8',
        'video/mp4',
        'video/webm',
      ].find((m) => MediaRecorder.isTypeSupported(m))
      const r = new MediaRecorder(video.current!.srcObject as MediaStream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: 3500000,
      })
      const chunks: Blob[] = []
      r.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data)
      }
      r.onerror = () => {
        setMessage('录制被中断，请检查可用存储空间。')
        setMode('idle')
        rec.current = null
      }
      r.onstop = () => {
        if (r !== rec.current) return
        rec.current = null
        setMode('idle')
        if (!chunks.length) setMessage('没有录到画面，请重试。')
        else onFinish(new Blob(chunks, { type: r.mimeType || chunks[0].type }), lefty)
      }
      r.start(1000)
      rec.current = r
      origin.current = performance.now()
      setMode('record')
      setInfo((v) => ({ ...v, seconds: 0 }))
      setMessage('')
    } catch {
      setMessage('此浏览器只能实时预览。请用系统相机录制后导入。')
    }
  }
  return (
    <main className="camera" data-glisse-refraction="off">
      <div className="court-light" aria-hidden="true" />
      <header className="row">
        <Button size="lg" icon={<ArrowLeft />} aria-label="返回" disabled={!idle} onClick={onBack} />
        <h2>{idle ? '实时镜头' : '录制中 · ' + info.seconds + ' 秒'}</h2>
        <Button
          icon={<SwitchCamera />}
          size="lg"
          disabled={!idle}
          aria-label="翻转镜头"
          onClick={() => setFacing(facing === 'user' ? 'environment' : 'user')}
        />
      </header>
      {error && (
        <div className="panel camera-error">
          <p role="alert">{error}</p>
          <div className="actions">
            <Button onClick={() => setRetry(retry + 1)}>重试</Button>
            <Button variant="filled" onClick={onImport}>
              导入视频
            </Button>
          </div>
        </div>
      )}
      <div
        className="picture"
        style={{
          aspectRatio: aspect,
          width: 'min(100%, ' + aspect * 58 + 'dvh)',
          display: error ? 'none' : '',
        }}
      >
        <video data-glisse-backdrop="" ref={video} muted playsInline autoPlay />
        <canvas ref={overlay} data-hand={lefty ? 'left' : 'right'} data-pose={skeleton} data-path={path} />
      </div>
      {!error && (
        <section className="panel">
          <div className="row">
            <strong>{ready ? info.pose : '正在开启镜头…'}</strong>
            <span>
              {info.ball ? '球路候选' : '等待来球'} · {info.fps} fps
            </span>
          </div>
          <p>{message || '实时显示骨架和移动球点。录制不含声音，停止后可校准场地并逐拍复盘。'}</p>
          <Toolbar
            className="camera-options"
            aria-label="实时分析"
            items={[
              <Button aria-label="切换持拍手" disabled={!idle} onClick={() => setLefty(!lefty)}>
                {lefty ? '左手' : '右手'}
              </Button>,
              <Button
                icon={<Bone />}
                aria-label="骨架叠加"
                aria-pressed={skeleton}
                tint={skeleton ? 'var(--action)' : 'var(--secondary)'}
                onClick={() => setSkeleton(!skeleton)}
              >
                骨架<span className="camera-extra">叠加</span>
              </Button>,
              <Button
                icon={<Route />}
                aria-label="球路追踪"
                aria-pressed={path}
                tint={path ? 'var(--action)' : 'var(--secondary)'}
                onClick={() => setPath(!path)}
              >
                球路<span className="camera-extra">追踪</span>
              </Button>,
            ]}
          />
          {typeof MediaRecorder !== 'undefined' ? (
            <Button
              variant="filled"
              icon={<Video />}
              className="wide"
              disabled={!ready || mode === 'saving'}
              onClick={record}
            >
              {idle ? '开始录制' : mode === 'saving' ? '正在保存…' : '停止并复盘'}
            </Button>
          ) : (
            <p>此浏览器不能录制，请用系统相机录好后导入。</p>
          )}
        </section>
      )}
    </main>
  )
}
