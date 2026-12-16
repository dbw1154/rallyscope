import { scanMedia } from './decode'
import { makeSession } from './timeline'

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
    self.postMessage({ progress: 0.98, stage: '核对触球时刻与第一落点' })
    // Keep expensive fitting and per-shot coaching off the main thread too.
    const session = makeSession(scan, data.cal, data.source)
    self.postMessage({ scan, session })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '视频读取失败' })
  }
}
