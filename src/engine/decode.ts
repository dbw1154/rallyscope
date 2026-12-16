import { checkAbort } from './abort'
import { optionalSound, soundPeaks } from './sound'
import type { PoseAssets } from './modelAssets'
import {
  ALL_FORMATS,
  AudioSampleSink,
  BlobSource,
  BufferTarget,
  canEncodeVideo,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  VideoSampleSink,
  WebMOutputFormat,
  type InputVideoTrack,
  type VideoSample,
} from 'mediabunny'
import { poseClient } from './poseClient'
import type { CourtCalibration } from '../types/analysis'
import { Scanner, surface, type Scan, type Progress, type ScanFrame } from './scan'

export async function openMedia(file: Blob, force = false) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw Error('没有视频轨道，请从相册选择视频文件。')
    const codec = await track.getCodec()
    let soft = false
    if (codec === 'hevc' && (force || !(await track.canDecode()))) {
      const { registerHevcDecoder } = await import('@hevcjs/mediabunny-plugin')
      await registerHevcDecoder({ force: true })
      soft = true
    }
    if (!(await track.canDecode())) throw Error('浏览器暂不支持此编码，请导出 H.264 格式的 MP4 再选择。')
    return { input, track, decoder: soft ? 'HEVC · 软件解码' : String(codec).toUpperCase() }
  } catch (e) {
    input.dispose()
    throw e
  }
}

async function convertMedia(
  input: Input,
  track: InputVideoTrack,
  report: Progress,
  signal: AbortSignal,
  process: (s: VideoSample) => Promise<VideoSample>,
  silent: boolean,
) {
  try {
    const w = await track.getDisplayWidth(),
      h = await track.getDisplayHeight()
    const scale = Math.min(1, 1280 / Math.max(w, h))
    const width = 2 * Math.round((w * scale) / 2),
      height = 2 * Math.round((h * scale) / 2)
    const avc = await canEncodeVideo('avc', { width, height })
    const output = new Output({
      format: avc ? new Mp4OutputFormat() : new WebMOutputFormat(),
      target: new BufferTarget(),
    })
    const conversion = await Conversion.init({
      input,
      output,
      video: {
        codec: avc ? 'avc' : 'vp8',
        width,
        height,
        fit: 'contain',
        bitrate: 2500000,
        keyFrameInterval: 1,
        forceTranscode: true,
        process,
        allowTransformationMetadata: false,
      },
      audio: silent ? { discard: true } : avc ? {} : { codec: 'opus' },
    })
    if (!conversion.isValid || !conversion.utilizedTracks.includes(track))
      throw Error('设备无法生成兼容视频，请使用 H.264 MP4。')
    report(0.14, '正在本机准备兼容回放')
    const cancel = () => {
      void conversion.cancel().catch(() => {})
    }
    checkAbort(signal)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await conversion.execute()
    } finally {
      signal.removeEventListener('abort', cancel)
    }
    checkAbort(signal)
    return new Blob([output.target.buffer!], { type: avc ? 'video/mp4' : 'video/webm' })
  } finally {
    input.dispose()
  }
}

// Isolate the optional decoder. Disposing it on timeout must never close
// the video source or leave a blocked audio iterator on the video input.
async function audioCues(file: Blob, duration: number, offset: number, signal: AbortSignal) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  const close = () => input.dispose()
  signal.addEventListener('abort', close, { once: true })
  try {
    return await readSound(input, duration, offset, signal)
  } finally {
    signal.removeEventListener('abort', close)
    close()
  }
}

// High-energy audio onsets can align an observed swing, never create one on their own.
async function readSound(input: Input, duration: number, offset: number, signal: AbortSignal) {
  const track = await input.getPrimaryAudioTrack()
  if (!track || !(await track.canDecode())) return []
  const bins = new Float32Array(Math.ceil(duration * 100) + 1)
  const sink = new AudioSampleSink(track)
  let data = new Float32Array(4096)
  for await (const audio of sink.samples()) {
    try {
      checkAbort(signal)
      if (data.length < audio.numberOfFrames) data = new Float32Array(audio.numberOfFrames)
      audio.copyTo(data, { format: 'f32-planar', planeIndex: 0 })
      for (let i = 0; i < audio.numberOfFrames; i++) {
        const bin = Math.floor((audio.timestamp - offset + i / audio.sampleRate) * 100)
        if (bin >= 0 && bin < bins.length) bins[bin] += data[i] * data[i]
      }
    } finally {
      audio.close()
    }
  }
  return soundPeaks(bins)
}

export async function previewMedia(file: Blob) {
  const { input, track, decoder } = await openMedia(file, true)
  try {
    const [width, height, duration] = await Promise.all([
      track.getDisplayWidth(),
      track.getDisplayHeight(),
      track.computeDuration(),
    ])
    const frame = await new VideoSampleSink(track).getSample(Math.max(0.01, await track.getFirstTimestamp()))
    if (!frame) throw Error('无法读取首帧，请重新选择完整视频。')
    try {
      const scale = Math.min(1, 864 / Math.max(width, height))
      const ctx = surface(Math.round(width * scale), Math.round(height * scale))
      frame.draw(ctx, 0, 0, ctx.canvas.width, ctx.canvas.height)
      return {
        image: ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height),
        width,
        height,
        duration,
        decoder,
      }
    } finally {
      frame.close()
    }
  } finally {
    input.dispose()
  }
}

export async function scanMedia(
  file: Blob,
  cal: CourtCalibration,
  report: Progress,
  signal: AbortSignal,
  convert = false,
  assets: PoseAssets | null = null,
): Promise<Scan> {
  const start = performance.now()
  checkAbort(signal)
  const { input, track, decoder } = await openMedia(file, convert)
  let pipeline: Scanner | undefined
  let client: Awaited<ReturnType<typeof poseClient>>
  const dispose = () => {
    client?.close()
    pipeline?.pose.dispose()
    input.dispose()
  }
  signal.addEventListener('abort', dispose, { once: true })
  try {
    checkAbort(signal)
    const [width, height, duration, offset] = await Promise.all([
      track.getDisplayWidth(),
      track.getDisplayHeight(),
      track.computeDuration(),
      input.getFirstTimestamp().then((t) => Math.max(0, t)),
    ])
    checkAbort(signal)
    if (!width || !height || !Number.isFinite(duration) || duration <= 0) {
      throw Error('视频时长或分辨率无效。')
    }
    const scanner = new Scanner(width, height, cal, duration > 300 ? 10 : 15)
    pipeline = scanner
    report(0.11, assets ? '启动动作识别' : '准备快速复盘', assets ? undefined : 'basic')
    const audio = optionalSound(signal, (child) => audioCues(file, duration, offset, child))
    // Attach handlers immediately so cancellation cannot race initialization.
    const ready = async () => {
      if (!assets) return
      client = await poseClient(false, assets)
      checkAbort(signal)
      if (!client) await scanner.pose.init(false, assets)
    }
    const [cues] = await Promise.all([
      audio,
      ready().then(() => {
        if (!signal.aborted) report(0.12, '检查触球声音')
      }),
    ])
    const sounds = cues ?? []
    checkAbort(signal)
    if (assets && !client && scanner.pose.status !== 'ready' && typeof document === 'undefined')
      throw Error('后台姿态模型未就绪')
    report(0.13, cues ? '读取视频帧' : '已跳过音轨，按画面分析', cues ? undefined : 'silent')
    const frames: ScanFrame[] = []
    let decoded = 0
    const impacts = sounds.filter((s) => s.strength > 0.99)
    let last = -1,
      update = -1,
      idx = 0
    async function analyze(sample: VideoSample) {
      checkAbort(signal)
      const t = Math.max(0, sample.timestamp - offset)
      decoded++
      if (t - last < 1 / 30 - 0.003) return sample
      last = t
      while (idx < impacts.length && impacts[idx].time < t - 0.6) idx++
      const focus = !impacts.length || (idx < impacts.length && impacts[idx].time < t + 0.65)
      const { ctx } = scanner
      sample.draw(ctx, 0, 0, ctx.canvas.width, ctx.canvas.height)
      frames.push(client ? await scanner.readAhead(t, focus, client.detect) : scanner.read(t, focus))
      if (performance.now() - update > 150) {
        update = performance.now()
        report(
          0.15 + 0.81 * Math.min(1, t / duration),
          (convert ? '兼容解码与分析' : assets ? '追踪球路与挥拍' : '追踪球路') +
            ' · ' +
            Math.floor(t) +
            ' / ' +
            Math.ceil(duration) +
            ' 秒',
        )
        if (typeof document !== 'undefined') await new Promise((resolve) => setTimeout(resolve, 0))
      }
      return sample
    }
    let playable: Blob | undefined
    if (convert) playable = await convertMedia(input, track, report, signal, analyze, cues === undefined)
    else
      for await (const sample of new VideoSampleSink(track).samples()) {
        try {
          await analyze(sample)
        } finally {
          sample.close()
        }
      }
    await scanner.finish()
    if (!frames.length || last < duration - offset - 0.7) throw Error('视频解码提前结束，请重试。')
    return {
      frames,
      sounds,
      sourceFps: Math.round(decoded / (duration - offset)),
      duration: duration - offset,
      width,
      height,
      decoder,
      playable,
      model: client ? 'ready' : assets ? scanner.pose.status : 'basic',
      elapsedMs: performance.now() - start,
    }
  } finally {
    signal.removeEventListener('abort', dispose)
    dispose()
  }
}
