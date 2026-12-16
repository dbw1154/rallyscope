import type { PoseLandmark } from '../types/analysis'
import { simdSupported, type PoseAssets } from './modelAssets'

export async function poseClient(live = false, assets?: PoseAssets) {
  if (
    (!live && typeof document !== 'undefined') ||
    typeof OffscreenCanvas === 'undefined' ||
    typeof Worker === 'undefined' ||
    !simdSupported() ||
    navigator.hardwareConcurrency < 4
  )
    return
  let worker: Worker
  try {
    worker = new Worker(new URL('./pose.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return
  }
  const close = () => worker.terminate()
  function detect(image?: ImageData, t?: number) {
    return new Promise<PoseLandmark[] | null>((resolve, reject) => {
      const timer = setTimeout(fail, image ? 7500 : assets ? 9500 : 38000)
      function fail() {
        clearTimeout(timer)
        reject(Error('后台动作识别已中断'))
      }
      worker.onmessage = ({ data }) => {
        clearTimeout(timer)
        if (!data.ready) fail()
        else resolve(data.landmarks ?? null)
      }
      worker.onerror = (e) => {
        e.preventDefault()
        fail()
      }
      worker.onmessageerror = fail
      try {
        worker.postMessage(image ? { image, t } : { assets }, image ? [image.data.buffer] : [])
      } catch {
        fail()
      }
    })
  }
  try {
    await detect()
    return { detect, close }
  } catch {
    close()
  }
}
