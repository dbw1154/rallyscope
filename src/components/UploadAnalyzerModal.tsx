import { Button, Progress, SegmentedControl } from 'glisse'
import { checkAbort, withIdleLimit } from '../engine/abort'
import { useEffect, useRef, useState } from 'react'
import { Copy, FileVideo, Film, FolderOpen, ShieldCheck } from 'lucide-react'
import { analyzeFile, type Scan } from '../engine/videoPipeline'
import type { ModelRead } from '../engine/scan'
import { autoCourt } from '../engine/autoCourt'
import { DEFAULT_COURT_CALIBRATION, projectCourtToImage } from '../engine/homography'
import type { AnalysisSession, CourtCalibration } from '../types/analysis'
import { Sheet } from './CoachingCard'
import { clock } from './TopBar'

type Media = {
  file: Blob
  url: string
  width: number
  height: number
  duration: number
  convert: boolean
  image: ImageData
}
export type Completed = { session: AnalysisSession; scan?: Scan; key?: string; retryFile?: Blob }

function Elapsed() {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = performance.now()
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return <span aria-live="off">已用 {clock(seconds).slice(0, 5)}</span>
}

const mb = (bytes: number) => (bytes / 1e6).toFixed(1)

async function identify(
  file: Blob,
  url: string,
  el: HTMLVideoElement,
  signal: AbortSignal,
  force: boolean,
): Promise<Media> {
  if (!file.size) throw Error('文件是空的，请先下载完整视频。')
  if (!force) {
    const ready = await new Promise<boolean>((resolve) => {
      function finish(ok: boolean) {
        clearTimeout(timer)
        el.onloadeddata = el.oncanplay = el.onerror = null
        signal.removeEventListener('abort', fail)
        resolve(ok)
      }
      const fail = () => finish(false)
      const timer = setTimeout(fail, 7000)
      el.onloadeddata = el.oncanplay = () =>
        finish(el.videoWidth > 0 && el.videoHeight > 0 && Number.isFinite(el.duration) && el.duration > 0)
      el.onerror = fail
      signal.addEventListener('abort', fail, { once: true })
      el.src = url
      el.load()
    })
    checkAbort(signal)
    if (ready) {
      const width = el.videoWidth,
        height = el.videoHeight
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, 864 / Math.max(width, height))
      canvas.width = Math.round(width * scale)
      canvas.height = Math.round(height * scale)
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(el, 0, 0, canvas.width, canvas.height)
      return {
        file,
        url,
        width,
        height,
        duration: el.duration,
        image: ctx.getImageData(0, 0, canvas.width, canvas.height),
        convert: false,
      }
    }
  }
  checkAbort(signal)
  const { previewMedia } = await import('../engine/decode')
  const preview = await previewMedia(file)
  return { ...preview, file, url, convert: true }
}

const clamp = (n: number) => Math.min(1, Math.max(0, n))
function Calibration({
  media,
  cal,
  setCal,
}: {
  media: Media
  cal: CourtCalibration
  setCal: (c: CourtCalibration) => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    ref.current?.getContext('2d')?.putImageData(media.image, 0, 0)
  }, [media])
  function move(i: number, x: number, y: number) {
    const corners: CourtCalibration['corners'] = [...cal.corners]
    corners[i] = { x: clamp(x), y: clamp(y) }
    setCal({ ...cal, corners, auto: false })
  }
  let grid = ''
  try {
    const p = (x: number, y: number) => {
      const q = projectCourtToImage({ x, y }, cal)
      return [100 * q.x, 100 * q.y].join(',')
    }
    grid =
      'M' +
      p(0, 5.485) +
      'L' +
      p(8.23, 5.485) +
      'M' +
      p(0, 18.285) +
      'L' +
      p(8.23, 18.285) +
      'M' +
      p(4.115, 5.485) +
      'L' +
      p(4.115, 18.285)
  } catch {
    /* Corners can coincide while dragging. */
  }
  return (
    <div className="fit-wrap">
      <canvas aria-label="视频首帧" ref={ref} width={media.image.width} height={media.image.height} />
      {cal.mode !== 'free' && (
        <>
          <svg className="quad" viewBox="0 0 100 100" preserveAspectRatio="none">
            <polygon
              points={cal.corners.map((c) => [c.x * 100, c.y * 100].join(',')).join(' ')}
              vectorEffect="non-scaling-stroke"
            />
            <path d={grid} fill="none" vectorEffect="non-scaling-stroke" />
          </svg>
          {cal.corners.map(({ x, y }, i) => (
            <button
              key={i}
              className="corner"
              aria-label={['远端左角', '远端右角', '近端右角', '近端左角'][i]}
              style={{ left: x * 100 + '%', top: y * 100 + '%' }}
              onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
              onPointerMove={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
                const r = e.currentTarget.parentElement!.getBoundingClientRect()
                move(i, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)
              }}
              onKeyDown={(e) => {
                if (!e.key.startsWith('Arrow')) return
                e.preventDefault()
                move(
                  i,
                  x + (e.key === 'ArrowLeft' ? -0.004 : e.key === 'ArrowRight' ? 0.004 : 0),
                  y + (e.key === 'ArrowUp' ? -0.004 : e.key === 'ArrowDown' ? 0.004 : 0),
                )
              }}
            >
              <i>{i + 1}</i>
            </button>
          ))}
        </>
      )}
    </div>
  )
}

function valid(c: CourtCalibration) {
  return (
    c.mode === 'free' ||
    c.corners.every((a, i, q) => {
      const b = q[(i + 1) % 4],
        d = q[(i + 2) % 4]
      return (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x) > 0.002
    })
  )
}

async function keyFor(file: Blob, cal: CourtCalibration) {
  if (!crypto.subtle || file.size > 100 * 1024 * 1024) return
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return Array.from(new Uint8Array(digest)).join('-') + JSON.stringify(cal)
}

export function UploadAnalyzerModal({
  onClose,
  onDemo,
  onDone,
  recording,
  previous,
  lefty,
  retryFile,
}: {
  lefty?: boolean
  retryFile?: Blob
  onClose: () => void
  onDemo: () => void
  onDone: (r: Completed) => void
  recording?: Blob
  previous: Completed
}) {
  const video = useRef<HTMLVideoElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const videoTypes = 'video/*,.mp4,.mov,.m4v,.webm,.mkv,.3gp'
  function choose(all = false) {
    if (!input.current) return
    input.current.accept = all ? '' : videoTypes
    input.current.click()
  }
  const controller = useRef<AbortController | null>(null)
  const skip = useRef<AbortController | null>(null)
  const owned = useRef('')
  const [media, setMedia] = useState<Media>()
  const [cal, setCal] = useState<CourtCalibration>(DEFAULT_COURT_CALIBRATION)
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState('')
  const [progress, setProgress] = useState(0)
  const [model, setModel] = useState<ModelRead>()
  const [basic, setBasic] = useState(false)
  const [silent, setSilent] = useState(false)
  const [copyState, setCopyState] = useState<'pending' | 'done' | 'fallback'>('pending')
  const siteUrl = location.origin + location.pathname
  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(siteUrl)
      setCopyState('done')
    } catch {
      setCopyState('fallback')
    }
  }
  const [error, setError] = useState('')
  const [key, setKey] = useState<string>()
  const [force, setForce] = useState(false)
  function reset() {
    controller.current?.abort()
    if (owned.current) URL.revokeObjectURL(owned.current)
    owned.current = ''
  }
  useEffect(() => {
    if (recording) void pick(recording)
    else if (retryFile) void pick(retryFile)
    return reset
  }, [recording, retryFile])
  useEffect(() => {
    setKey(undefined)
    if (!media || !previous.key) return
    let stale = false
    void keyFor(media.file, cal)
      .then((k) => {
        if (!stale) setKey(k)
      })
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [media, cal, previous.key])
  async function pick(f: Blob, compatible = false) {
    reset()
    const abort = new AbortController()
    controller.current = abort
    setMedia(undefined)
    setCopyState('pending')
    setError('')
    setStage('正在检查画面和编码…')
    setProgress(0)
    setModel(undefined)
    setForce(compatible)
    setKey(undefined)
    try {
      const url = (owned.current = URL.createObjectURL(f))
      const v = video.current!
      const next = await withIdleLimit(abort.signal, 25000, (signal) =>
        identify(f, url, v, signal, compatible),
      )
      checkAbort(abort.signal)
      const court = autoCourt(next.image)
      setCal(
        f === retryFile
          ? previous.session.courtCalibration
          : {
              ...(court ?? DEFAULT_COURT_CALIBRATION),
              mode: court ? 'baseline' : 'free',
              handedness: lefty && f === recording ? 'left' : 'right',
            },
      )
      setMedia(next)
      setStage('')
    } catch (e) {
      if (!abort.signal.aborted) {
        setStage('')
        setError(
          e instanceof Error && e.name === 'TimeoutError'
            ? '浏览器读取画面超时，请确认原片已下载到本机，或换系统浏览器重试。'
            : !f.size
              ? '文件是空的，请先下载完整视频。'
              : e instanceof Error && e.message.startsWith('没有视频轨道')
                ? e.message
                : typeof VideoDecoder === 'undefined' && video.current?.error?.code === 4
                  ? '当前浏览器无法解码这段视频。请确认原片已下载到本机，再用系统浏览器或桌面版 Edge 打开本页。'
                  : '未能读取画面。请先将原片下载到本机，换系统浏览器重试，或导出为 H.264 MP4。',
        )
      }
    }
  }
  function cancel() {
    controller.current?.abort()
    setBusy(false)
    setStage('')
    setModel(undefined)
    setProgress(0)
  }
  const cached = !force && !!key && key === previous.key && !!previous.scan
  async function start() {
    if (!media || !valid(cal) || busy) return
    const abort = new AbortController()
    controller.current = abort
    const skipModel = new AbortController()
    skip.current = skipModel
    setBusy(true)
    setBasic(false)
    setSilent(false)
    setModel(undefined)
    setError('')
    setProgress(0)
    let lock: WakeLockSentinel | undefined,
      complete = false
    void navigator.wakeLock
      ?.request('screen')
      .then((l) => {
        if (abort.signal.aborted || complete) void l.release().catch(() => {})
        else lock = l
      })
      .catch(() => {})
    try {
      if (cached) {
        onDone(previous)
        return
      }
      // A cache key is optional. Never hold a finished analysis at 100%
      // waiting for a file provider or WebCrypto to settle.
      let id: string | undefined
      void keyFor(media.file, cal)
        .then((value) => {
          id = value
        })
        .catch(() => {})
      const { scan, session } = await analyzeFile(
        media.file,
        video.current!,
        cal,
        media.convert,
        (n, label, detail) => {
          if (!abort.signal.aborted) {
            setStage(label)
            setModel(typeof detail === 'object' ? detail : undefined)
            if (detail === 'basic') setBasic(true)
            if (detail === 'silent') setSilent(true)
            setProgress(Math.round(clamp(n) * 100))
          }
        },
        abort.signal,
        media.file === recording || (media.file === retryFile && previous.session.sourceType === 'live')
          ? 'live'
          : 'upload',
        skipModel.signal,
      )
      checkAbort(abort.signal)
      if (scan.playable) {
        URL.revokeObjectURL(owned.current)
        owned.current = URL.createObjectURL(scan.playable)
        scan.playable = undefined
      }
      session.videoUrl = owned.current
      owned.current = ''
      const full = scan.model === 'ready'
      onDone({ session, scan, key: full ? id : undefined, retryFile: full ? undefined : media.file })
    } catch (e) {
      if (abort.signal.aborted) return
      setError(
        e instanceof Error && /[\u4e00-\u9fa5]/.test(e.message)
          ? e.message
          : '当前设备解码失败，请重试或改用 H.264 MP4。',
      )
      setBusy(false)
      setStage('')
    } finally {
      complete = true
      void lock?.release().catch(() => {})
    }
  }
  const change = (mode: CourtCalibration['mode']) => setCal({ ...cal, mode })
  return (
    <Sheet
      title={busy ? (basic ? '快速复盘' : '正在分析') : recording ? '录制复盘' : '导入视频'}
      onClose={() => {
        if (busy) cancel()
        else onClose()
      }}
    >
      <video ref={video} playsInline muted preload="auto" className="decoder" />
      <input
        ref={input}
        className="decoder"
        id="practice-video"
        aria-hidden="true"
        tabIndex={-1}
        disabled={busy}
        type="file"
        accept={videoTypes}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (file) void pick(file)
        }}
      />
      {!media && !stage && (
        <>
          <label
            className="picker"
            role="button"
            tabIndex={0}
            htmlFor="practice-video"
            onClick={() => {
              if (input.current) input.current.accept = videoTypes
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                choose()
              }
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              if (e.dataTransfer.files[0]) void pick(e.dataTransfer.files[0])
            }}
          >
            <FileVideo />
            <strong>选择本地视频</strong>
            <span>选择相册视频，或拖入文件</span>
          </label>
          <Button icon={<FolderOpen />} onClick={() => choose(true)}>
            找不到视频？从文件中选择
          </Button>
          <p className="privacy">
            <ShieldCheck />
            视频只在当前设备处理。
          </p>
          <div className="inset">
            <h3>怎么拍更准</h3>
            <p>看球路和落点，固定在底线后方，拍全两条单打边线和前后底线。</p>
            <p>看挥拍动作，侧面、斜后方和竖屏都可以。让近处球员全身和球拍入镜。</p>
          </div>
          <Button icon={<Film />} onClick={onDemo}>
            查看十拍演示
          </Button>
        </>
      )}
      {media && !busy && (
        <>
          <div className="row">
            <span>
              {media.width} × {media.height} · {clock(media.duration)}
            </span>
            <Button icon={<FolderOpen />} onClick={() => choose()}>
              重新选择
            </Button>
          </div>
          <Calibration media={media} cal={cal} setCal={setCal} />
          {media.file === retryFile && (
            <p>已保留原片和机位设置。重新分析完成后，会替换当前复盘和手动校正。</p>
          )}
          <SegmentedControl
            aria-label="拍摄机位"
            className="wide"
            items={[
              { label: '固定全场', value: 'baseline' },
              { label: '自由机位', value: 'free' },
            ]}
            value={cal.mode}
            onValueChange={(v) => change(v === 'free' ? 'free' : 'baseline')}
          />
          <p>
            {cal.mode === 'free'
              ? '适合竖屏、侧拍和移动镜头。分析挥拍和可见球路，跳过场地距离与球速。'
              : (cal.auto ? '已初步识别场线。' : '') +
                '拖动四角对齐单打边线与底线，1、2 在对面，3、4 在近侧。'}
          </p>
          <div className="row">
            <span>持拍手</span>
            <SegmentedControl
              aria-label="持拍手"
              items={[
                { label: '右手', value: 'right' },
                { label: '左手', value: 'left' },
              ]}
              value={cal.handedness}
              onValueChange={(v) => setCal({ ...cal, handedness: v === 'right' ? 'right' : 'left' })}
            />
          </div>
          {!valid(cal) && <p role="alert">请调整四角，边线不能交叉或重叠。</p>}
          {media.convert ? (
            <p>本机将同时生成兼容回放，原片不变。</p>
          ) : (
            <details>
              <summary>画面黑屏或无法播放？</summary>
              <Button size="md" onClick={() => pick(media.file, !force)}>
                改用兼容解码
              </Button>
            </details>
          )}
          <Button variant="filled" className="wide" disabled={!valid(cal)} onClick={start}>
            {cached ? '打开已有复盘' : '开始分析'}
          </Button>
        </>
      )}
      {stage && (
        <div className="progress" role="status">
          {busy && media && (
            <div className="row scan-meta">
              <span>
                <FileVideo />
                {media.width} × {media.height} · {clock(media.duration)}
              </span>
              <Elapsed />
            </div>
          )}
          <div className="row">
            <strong>{stage}</strong>
            {busy && <b>{model ? mb(model.loaded) + ' / ' + mb(model.total) + ' MB' : progress + '%'}</b>}
          </div>
          <Progress
            aria-label={model ? '模型加载进度' : '处理进度'}
            value={model ? (100 * model.loaded) / model.total : busy ? progress : undefined}
            max={100}
          />
          {model ? (
            <>
              <p>首次加载需要联网。若模型文件连续 8 秒没有新数据，将自动转为快速复盘。</p>
              <Button variant="filled" className="wide" onClick={() => skip.current?.abort()}>
                先用快速复盘
              </Button>
              <p className="scan-explain">快速复盘用击球声和球路分拍，不含骨架。稍后可用原片重试。</p>
            </>
          ) : (
            <p>
              {!busy
                ? '正在本机读取首帧。'
                : basic
                  ? '按声音和可见球路查找击球。稍后可以重试动作识别。'
                  : silent
                    ? '音轨未响应，已改用画面分析。请保持页面在前台。'
                    : stage === '检查触球声音'
                      ? '音轨只辅助判断击球时间，超时将自动跳过。'
                      : '视频只在本机处理，请保持页面在前台。'}
            </p>
          )}
          <Button className="wide" onClick={cancel}>
            {busy ? '取消分析' : '取消读取'}
          </Button>
        </div>
      )}
      {recording && (!media || media.file === recording) && (
        <a
          href={owned.current}
          download={'训练录制.' + (recording.type.includes('mp4') ? 'mp4' : 'webm')}
          className="link"
        >
          保存本次原始录制
        </a>
      )}
      {error && <p role="alert">{error}</p>}
      {error &&
        error.includes('浏览器') &&
        /^https?:$/.test(location.protocol) &&
        (copyState === 'fallback' ? (
          <div className="inset">
            <p>长按复制网址，在系统浏览器中打开</p>
            <input
              aria-label="页面地址"
              className="site-url"
              readOnly
              value={siteUrl}
              onFocus={(e) => e.currentTarget.select()}
            />
          </div>
        ) : (
          <Button icon={<Copy />} onClick={copyAddress}>
            {copyState === 'done' ? '已复制网址' : '复制页面网址'}
          </Button>
        ))}
    </Sheet>
  )
}
