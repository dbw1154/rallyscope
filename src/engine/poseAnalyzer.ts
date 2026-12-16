import type { PoseLandmarker } from '@mediapipe/tasks-vision'
import { checkAbort, withIdleLimit } from './abort'
import { requestPoseAssets, type PoseAssets } from './modelAssets'
import type { Point2D, PoseLandmark, ShotType, SwingPhase } from '../types/analysis'

const unit = (n: number) => Math.max(0, Math.min(1, n))
const visible = (p?: PoseLandmark): p is PoseLandmark =>
  !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.visibility ?? 1) >= 0.4

// Assume a right-handed player. Use anatomical shoulders to handle mirrored video.
export function classifyShotType(l: PoseLandmark[], wristVelX: number): ShotType {
  const left = l[11],
    right = l[12],
    wrist = l[16]
  const sign = visible(left) && visible(right) && left.x > right.x ? -1 : 1
  if (visible(left) && visible(right) && visible(wrist)) {
    const offset = (wrist.x - (left.x + right.x) / 2) * sign
    if (Math.abs(offset) > 0.025) return offset > 0 ? 'forehand' : 'backhand'
  }
  return wristVelX * sign < 0 ? 'backhand' : 'forehand'
}

// Speed in normalized image units per second.
export function classifySwingPhase(
  l: PoseLandmark[],
  speed: number,
  prev: SwingPhase,
  wrist = 16,
): SwingPhase {
  if (!visible(l[wrist])) return 'ready'
  switch (prev) {
    case 'ready':
      return speed > 0.14 ? 'backswing' : 'ready'
    case 'backswing':
      return speed > 0.45 ? 'forward' : 'backswing'
    case 'forward':
      return speed > 0.65 ? 'contact' : speed < 0.1 ? 'ready' : 'forward'
    case 'contact':
      return 'followThrough'
    case 'followThrough':
      return speed < 0.32 ? 'finish' : 'followThrough'
    case 'finish':
      return 'recovery'
    case 'recovery':
      return speed < 0.2 ? 'ready' : 'recovery'
  }
}

export function extractPlayerBox(landmarks: PoseLandmark[]) {
  const points = landmarks.filter(visible)
  if (!points.length) return { x: 0, y: 0, w: 0, h: 0 }
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y)
  const x = unit(Math.min(...xs) - 0.02),
    y = unit(Math.min(...ys) - 0.02)
  return { x, y, w: unit(Math.max(...xs) + 0.02) - x, h: unit(Math.max(...ys) + 0.02) - y }
}

export function estimateRacketTip(l: PoseLandmark[], type: ShotType): Point2D | undefined {
  const wrist = l[16],
    elbow = l[14]
  if (!visible(wrist) || !visible(elbow)) return
  const other = l[15]
  const twoHands =
    type === 'backhand' && visible(other) && Math.hypot(other.x - wrist.x, other.y - wrist.y) < 0.08
  const dx = twoHands ? other.x - wrist.x : wrist.x - elbow.x
  const dy = twoHands ? other.y - wrist.y : wrist.y - elbow.y
  const length = Math.min(0.16, 1.65 * Math.hypot(wrist.x - elbow.x, wrist.y - elbow.y))
  const scale = length / Math.max(0.001, Math.hypot(dx, dy))
  return { x: unit(wrist.x + dx * scale), y: unit(wrist.y + dy * scale) }
}

export class RealtimePoseEngine {
  status: 'idle' | 'loading' | 'ready' | 'fallback' = 'idle'
  private detector?: PoseLandmarker
  private pending?: Promise<void>
  private generation = 0
  private lastMs = -1

  private setup?: AbortController

  init(cpuOnly = false, assets?: PoseAssets): Promise<void> {
    if (this.pending) return this.pending
    this.status = 'loading'
    const id = ++this.generation
    this.setup = new AbortController()
    this.pending = withIdleLimit(this.setup.signal, assets ? 8500 : 35000, (signal) =>
      this.load(id, cpuOnly, signal, assets),
    ).catch(() => {
      if (this.generation === id) {
        this.generation++
        this.status = 'fallback'
      }
    })
    return this.pending
  }

  private async load(id: number, cpuOnly: boolean, signal: AbortSignal, assets?: PoseAssets) {
    const worker = typeof document === 'undefined' && typeof self !== 'undefined'
    const [{ PoseLandmarker }, files] = await Promise.all([
      import('@mediapipe/tasks-vision'),
      assets ?? requestPoseAssets(worker, signal, () => {}),
    ])
    checkAbort(signal)
    const modelAssetBuffer = new Uint8Array(await files.model.arrayBuffer())
    checkAbort(signal)
    // Use the verified local copies, including for a CPU retry. Letting the
    // runtime fetch URLs again would lose both progress and cancellation.
    const wasmLoaderPath = URL.createObjectURL(files.loader)
    const wasmBinaryPath = URL.createObjectURL(files.wasm)
    const release = () => {
      URL.revokeObjectURL(wasmLoaderPath)
      URL.revokeObjectURL(wasmBinaryPath)
    }
    signal.addEventListener('abort', release, { once: true })
    try {
      for (const delegate of worker || cpuOnly ? (['CPU'] as const) : (['GPU', 'CPU'] as const)) {
        checkAbort(signal)
        try {
          const detector = await PoseLandmarker.createFromOptions(
            { wasmLoaderPath, wasmBinaryPath },
            {
              baseOptions: { modelAssetBuffer, delegate },
              runningMode: 'VIDEO',
              minPoseDetectionConfidence: 0.33,
              minTrackingConfidence: 0.4,
              minPosePresenceConfidence: 0.35,
              numPoses: 1,
              outputSegmentationMasks: false,
            },
          )
          if (id !== this.generation || signal.aborted) detector.close()
          else {
            this.detector = detector
            this.status = 'ready'
          }
          return
        } catch {
          /* Retry CPU if GPU initialization failed. */
        }
      }
      if (id === this.generation) this.status = 'fallback'
    } finally {
      signal.removeEventListener('abort', release)
      release()
    }
  }

  detectForVideo(
    video: HTMLVideoElement | HTMLCanvasElement | OffscreenCanvas,
    timestampMs: number,
  ): PoseLandmark[] | null {
    if (!this.detector || this.status !== 'ready' || ('readyState' in video && video.readyState < 2))
      return null
    try {
      this.lastMs = Math.max(this.lastMs + 1, Math.round(timestampMs))
      return this.detector.detectForVideo(video, this.lastMs).landmarks[0] ?? null
    } catch (e) {
      console.warn('pose read', String(e))
      this.status = 'fallback'
      return null
    }
  }

  dispose() {
    this.generation++
    this.setup?.abort()
    this.setup = undefined
    try {
      this.detector?.close()
    } catch {
      /* GPU context may already be lost. */
    }
    this.detector = undefined
    this.pending = undefined
    this.lastMs = -1
    this.status = 'idle'
  }
}
