import { RealtimePoseEngine } from './poseAnalyzer'
const pose = new RealtimePoseEngine()
const input = new OffscreenCanvas(384, 384)
const ctx = input.getContext('2d', { alpha: false, willReadFrequently: true })!
self.onmessage = async ({ data }) => {
  try {
    if (!data.image) {
      await pose.init(true, data.assets)
      self.postMessage({ ready: pose.status === 'ready' })
      return
    }
    ctx.putImageData(data.image, 0, 0)
    const landmarks = pose.detectForVideo(input, data.t)
    self.postMessage({ ready: pose.status === 'ready', landmarks })
  } catch {
    self.postMessage({ ready: false })
  }
}
