import type { PoseLandmark } from '../types/analysis'

export async function poseClient(live = false) {
  if (
    (!live && typeof document !== 'undefined') ||
    typeof OffscreenCanvas === 'undefined' ||
    typeof Worker === 'undefined' ||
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
      const timer = setTimeout(fail, image ? 10000 : 38000)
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
        worker.postMessage({ image, t }, image ? [image.data.buffer] : [])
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
