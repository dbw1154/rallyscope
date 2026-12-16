import { ballColors, candidates, cameraShift, type Candidate } from './ballTracker'
import { RealtimePoseEngine } from './poseAnalyzer'
import type { CourtCalibration, PoseLandmark, Point2D } from '../types/analysis'

export type ScanFrame = {
  time: number
  landmarks?: PoseLandmark[]
  balls: Candidate[]
  colors?: Candidate[]
  dim?: Candidate[]
  motion: number
  pan?: Point2D
  ball?: Point2D | null
}
export type Sound = { time: number; strength: number }
export type Scan = {
  frames: ScanFrame[]
  sounds: Sound[]
  sourceFps?: number
  duration: number
  width: number
  height: number
  decoder: string
  model: string
  playable?: Blob
  elapsedMs: number
}
export type ModelRead = { loaded: number; total: number }
export type Progress = (fraction: number, label: string, detail?: ModelRead | 'basic' | 'silent') => void
export type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export function surface(width: number, height: number): Context {
  const canvas =
    typeof OffscreenCanvas === 'function'
      ? new OffscreenCanvas(width, height)
      : document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true, alpha: false })
  if (!context) throw new Error('设备无法读取视频画面，请关闭其他视频后重试。')
  return context as Context
}

export class Scanner {
  readonly ctx: Context
  readonly pose = new RealtimePoseEngine()
  private crop: Context
  private previous?: ImageData
  private lastPose = -1
  private center = 0.5
  private lastSeen = -1
  private baseline: boolean
  constructor(
    w: number,
    h: number,
    cal: CourtCalibration,
    private fps = 12,
    limit = 1056,
  ) {
    const scale = Math.min(1, limit / Math.max(w, h))
    this.ctx = surface(Math.round(w * scale), Math.round(h * scale))
    this.crop = surface(384, 384)
    this.baseline = cal.mode !== 'free' && w > h
  }

  private sample(time: number) {
    const { width: w, height: h } = this.ctx.canvas
    const image = this.ctx.getImageData(0, 0, w, h)
    const balls = this.previous ? candidates(image, this.previous) : []
    const bins = new Float32Array(40)
    let moving = 0
    const top = this.baseline ? Math.floor(0.48 * h) : Math.floor(0.15 * h)
    if (this.previous) {
      const a = image.data,
        b = this.previous.data
      for (let y = top; y < h; y += 5)
        for (let x = 0; x < w; x += 5) {
          const k = (y * w + x) * 4 + 1
          const diff = Math.abs(a[k] - b[k])
          if (diff > 34) {
            bins[Math.floor((x / w) * 40)]++
            moving++
          }
        }
    }
    const dim: Candidate[] | undefined = this.baseline ? [] : undefined
    const frame: ScanFrame = {
      time,
      balls,
      colors: ballColors(image, this.previous, dim),
      dim,
      motion: (moving * 25) / (w * (h - top)),
    }
    if (!this.baseline && this.previous) frame.pan = cameraShift(image, this.previous)
    this.previous = image
    return { frame, bins }
  }
  private prepare(time: number, bins: Float32Array) {
    const { width: w, height: h } = this.ctx.canvas
    this.lastPose = time
    // Keep the near player large in the detector without stretching portraits.
    // Motion guides reacquisition, never the swing count.
    const max = Math.max(...bins)
    if (this.baseline && max >= 9 && time - this.lastSeen > 0.2) {
      this.center = (bins.indexOf(max) + 0.5) / bins.length
    }
    const side = this.baseline ? h * 0.63 : Math.max(w, h)
    const left = this.baseline
      ? Math.max(0, Math.min(w - side, Math.round(w * this.center - side / 2)))
      : (w - side) / 2
    const y = this.baseline ? h - side : (h - side) / 2
    if (!this.baseline) this.crop.clearRect(0, 0, 384, 384)
    this.crop.drawImage(this.ctx.canvas, left, y, side, side, 0, 0, 384, 384)
    return { left, y, side, w, h }
  }
  private attach(
    frame: ScanFrame,
    l: PoseLandmark[] | null,
    { left, y, side, w, h }: ReturnType<Scanner['prepare']>,
  ) {
    frame.landmarks = l
      ? l.map((p) => ({
          x: (p.x * side + left) / w,
          y: (p.y * side + y) / h,
          z: ((p.z ?? 0) * side) / w,
          visibility: p.visibility,
        }))
      : []
    if (l && l[23] && l[24]) {
      const x = (frame.landmarks[23].x + frame.landmarks[24].x) / 2
      this.center += Math.max(-0.055, Math.min(0.055, (x - this.center) * 0.46))
      this.lastSeen = frame.time
    }
  }
  private due(time: number, focus: boolean) {
    return time - this.lastPose >= 1 / (focus ? this.fps : 6) - 0.007
  }
  read(time: number, focus = true): ScanFrame {
    const { frame, bins } = this.sample(time)
    if (this.due(time, focus) && this.pose.status === 'ready') {
      const origin = this.prepare(time, bins)
      this.attach(frame, this.pose.detectForVideo(this.crop.canvas, time * 1000), origin)
    }
    return frame
  }

  // Limit the queue to a single crop. Decode and ball detection can run
  // during inference, but the next crop always uses the last measured hip.
  private pending?: Promise<void>
  private fault?: unknown
  async finish() {
    await this.pending
    if (this.fault) throw this.fault
  }
  async readAhead(
    time: number,
    focus: boolean,
    detect: (image: ImageData, t: number) => Promise<PoseLandmark[] | null>,
  ) {
    const { frame, bins } = this.sample(time)
    if (this.due(time, focus)) {
      await this.finish()
      const origin = this.prepare(time, bins)
      this.pending = detect(this.crop.getImageData(0, 0, 384, 384), time * 1000)
        .then((l) => this.attach(frame, l, origin))
        .catch((e) => {
          this.fault = e
        })
    }
    return frame
  }
}
