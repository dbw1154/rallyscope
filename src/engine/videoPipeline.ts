import { checkAbort } from './abort'
import type { AnalysisSession, CourtCalibration, Point2D, PoseLandmark } from '../types/analysis'
import { DEFAULT_COURT_CALIBRATION } from './homography'
import { Scanner, type Progress, type Scan, type ScanFrame } from './scan'
import { nativePeaks } from './sound'
import { makeSession } from './timeline'
export { makeSession, poseAt, phaseAt, revise, indexAt } from './timeline'
export type { Contact } from './timeline'
export type { Scan } from './scan'

function inWorker(file: Blob, cal: CourtCalibration, force: boolean, report: Progress, signal: AbortSignal) {
  return new Promise<Scan>((resolve, reject) => {
    checkAbort(signal)
    const worker = new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' })
    let timeout: number
    const reset = () => {
      clearTimeout(timeout)
      timeout = window.setTimeout(() => fail(Error('读取超时，请重新选择本地文件。')), 65000)
    }
    const end = () => {
      worker.terminate()
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
    }
    const fail = (e: unknown) => {
      end()
      reject(e)
    }
    const abort = () => fail(signal.reason)
    worker.onmessage = ({ data }) => {
      reset()
      if (data.error) fail(Error(data.error))
      else if (data.scan) {
        end()
        resolve(data.scan)
      } else report(data.progress, data.stage)
    }
    worker.onerror = (e) => {
      e.preventDefault()
      fail(Error(e.message || '设备不支持后台解码'))
    }
    worker.onmessageerror = () => fail(Error('无法接收结果，请缩短视频后重试。'))
    signal.addEventListener('abort', abort, { once: true })
    reset()
    try {
      worker.postMessage({ file, cal, force })
    } catch (e) {
      fail(e)
    }
  })
}

function seek(video: HTMLVideoElement, t: number, signal: AbortSignal) {
  checkAbort(signal)
  if (video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - t) < 0.001)
    return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer)
      video.removeEventListener('seeked', done)
      video.removeEventListener('error', fail)
      signal.removeEventListener('abort', fail)
    }
    const done = () => {
      finish()
      resolve()
    }
    const fail = () => {
      finish()
      reject(signal.aborted ? signal.reason : Error('本机解码超时，请尝试 H.264 MP4。'))
    }
    const timer = setTimeout(fail, 12000)
    video.addEventListener('seeked', done)
    video.addEventListener('error', fail)
    signal.addEventListener('abort', fail, { once: true })
    try {
      video.currentTime = t
    } catch {
      fail()
    }
  })
}

// Prefer sequential hardware playback on browsers that can play the file
// but lack VideoDecoder. Thousands of independent seeks are slow on phones.
function samplePlayback(
  video: HTMLVideoElement,
  scanner: Scanner,
  frames: ScanFrame[],
  report: Progress,
  signal: AbortSignal,
) {
  if (typeof video.requestVideoFrameCallback !== 'function') return Promise.resolve(false)
  return new Promise<boolean>((resolve, reject) => {
    let handle = 0,
      timeout = 0,
      closed = false,
      last = 0,
      update = -1
    const duration = video.duration
    let blockStart = 0,
      blockCount = 0
    function stop(success = false) {
      if (closed) return
      closed = true
      clearTimeout(timeout)
      if (handle) video.cancelVideoFrameCallback(handle)
      signal.removeEventListener('abort', abort)
      video.removeEventListener('ended', ended)
      video.removeEventListener('error', abort)
      video.pause()
      if (signal.aborted) reject(signal.reason)
      else resolve(success && frames.length > 0 && last >= duration - 0.35)
    }
    const abort = () => stop(),
      ended = () => stop(true)
    const guard = () => {
      clearTimeout(timeout)
      timeout = window.setTimeout(abort, 5000)
    }
    function read(_: number, metadata: VideoFrameCallbackMetadata) {
      if (closed) return
      const t = metadata.mediaTime
      try {
        // Subscribe before pose inference. When a slow device drops frames,
        // trade some playback speed for temporal resolution in the next block.
        handle = video.requestVideoFrameCallback(read)
        if (t - last >= 1 / 30 - 0.003 && !video.seeking) {
          const { ctx } = scanner
          ctx.drawImage(video, 0, 0, ctx.canvas.width, ctx.canvas.height)
          frames.push(scanner.read(t))
          last = t
          ++blockCount
          if (t - blockStart >= 1.2) {
            const frequency = blockCount / (t - blockStart)
            if (frequency < 21 && video.playbackRate > 0.55)
              video.playbackRate = Math.max(0.55, video.playbackRate * 0.83)
            else if (frequency > 28 && video.playbackRate < 1)
              video.playbackRate = Math.min(1, video.playbackRate * 1.08)
            blockStart = t
            blockCount = 0
          }
          if (t - update > 0.18) {
            update = t
            report(0.04 + (0.92 * t) / duration, '本机连续解码 · ' + Math.floor(t) + ' 秒')
          }
        }
        guard()
      } catch {
        stop()
      }
    }
    signal.addEventListener('abort', abort, { once: true })
    video.addEventListener('ended', ended)
    video.addEventListener('error', abort)
    guard()
    try {
      handle = video.requestVideoFrameCallback(read)
      void video.play().catch(abort)
    } catch {
      stop()
    }
  })
}

async function nativeScan(
  file: Blob,
  video: HTMLVideoElement,
  cal: CourtCalibration,
  report: Progress,
  signal: AbortSignal,
) {
  const { duration, currentTime, playbackRate, paused, videoWidth: width, videoHeight: height } = video
  if (!Number.isFinite(duration) || duration <= 0) throw Error('无法读取时长，请选择一个完整视频。')
  if (!width || !height) throw Error('此浏览器未能解码视频画面，请改用 H.264 MP4。')
  const start = performance.now()
  const scanner = new Scanner(width, height, cal, 15, 928)
  const frames: ScanFrame[] = []
  video.pause()
  try {
    report(0.02, '准备本机动作识别')
    const [sounds] = await Promise.all([nativePeaks(file, duration, signal), scanner.pose.init(true)])
    checkAbort(signal)
    await seek(video, 0, signal)
    const { ctx } = scanner
    ctx.drawImage(video, 0, 0, ctx.canvas.width, ctx.canvas.height)
    frames.push(scanner.read(0))
    const playedBefore = video.getVideoPlaybackQuality?.().totalVideoFrames ?? 0
    const complete = await samplePlayback(video, scanner, frames, report, signal)
    const played = (video.getVideoPlaybackQuality?.().totalVideoFrames ?? 0) - playedBefore
    const count = Math.ceil(duration * 18)
    const begin = frames.length ? Math.floor(frames[frames.length - 1].time * 18) + 1 : 0
    if (!complete)
      for (let i = begin; i < count; i++) {
        const t = i / 18
        await seek(video, t, signal)
        const { ctx } = scanner
        ctx.drawImage(video, 0, 0, ctx.canvas.width, ctx.canvas.height)
        frames.push(scanner.read(t))
        if (i % 4 === 0) report(0.04 + (0.92 * i) / count, '兼容采样 · ' + Math.floor(t) + ' 秒')
      }
    return {
      duration,
      width,
      height,
      frames,
      sounds,
      model: scanner.pose.status,
      sourceFps:
        complete && played > duration * 10 && played < duration * 240
          ? Math.round(played / duration)
          : undefined,
      decoder: '本机播放器',
      elapsedMs: performance.now() - start,
    }
  } finally {
    scanner.pose.dispose()
    video.playbackRate = playbackRate
    if (video.readyState >= 1) video.currentTime = currentTime
    if (!paused && !signal.aborted) void video.play().catch(() => {})
  }
}

export async function analyzeFile(
  file: Blob,
  video: HTMLVideoElement,
  cal: CourtCalibration,
  convert: boolean,
  report: Progress,
  signal: AbortSignal,
  source: 'upload' | 'live' = 'upload',
) {
  report(0, '读取视频')
  let scan: Scan
  try {
    scan = await inWorker(file, cal, convert, report, signal)
    if (scan.model !== 'ready' && !scan.playable) throw Error('后台姿态模型未就绪')
  } catch (e) {
    checkAbort(signal)
    report(0.01, '切换本机兼容模式')
    try {
      const { scanMedia } = await import('./decode')
      scan = await scanMedia(file, cal, report, signal, convert)
    } catch (retry) {
      checkAbort(signal)
      if (convert || !video.videoWidth) throw retry instanceof Error ? retry : e
      scan = await nativeScan(file, video, cal, report, signal)
    }
  }
  checkAbort(signal)
  report(0.98, '核对触球时刻与第一落点')
  await new Promise((resolve) => setTimeout(resolve, 0))
  checkAbort(signal)
  const session = makeSession(scan, cal, source)
  report(1, '分析完成')
  return { scan, session }
}

export class LiveSessionRecorder {
  private frames: ScanFrame[] = []
  constructor(private readonly calibration: CourtCalibration = DEFAULT_COURT_CALIBRATION) {}
  addFrame(time: number, landmarks: PoseLandmark[], ball: Point2D | null = null, motion = 0) {
    if (!Number.isFinite(time) || time < 0 || time <= (this.frames[this.frames.length - 1]?.time ?? -1))
      return
    this.frames.push({ time, landmarks, ball, motion, balls: [] })
  }
  stop(videoUrl?: string): AnalysisSession {
    const duration = (this.frames[this.frames.length - 1]?.time ?? 0) + 1 / 12
    const scan = {
      frames: this.frames,
      duration,
      width: 640,
      height: 360,
      model: 'live',
      decoder: '实时采样',
      elapsedMs: 0,
      sounds: [],
    }
    this.dispose()
    return makeSession(scan, this.calibration, 'live', videoUrl)
  }
  dispose() {
    this.frames = []
  }
}
