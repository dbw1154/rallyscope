import { scanMedia } from './decode'

self.onmessage = async ({ data }) => {
  try {
    const scan = await scanMedia(
      data.file,
      data.cal,
      (progress, stage, detail) => self.postMessage({ progress, stage, detail }),
      new AbortController().signal,
      data.force,
      data.assets,
    )
    self.postMessage({ scan })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '视频读取失败' })
  }
}
