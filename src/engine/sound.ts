import { checkAbort, withIdleLimit } from './abort'
import type { Sound } from './scan'

// Undefined means the audio path failed. An empty list can also mean a
// perfectly decodable recording with no usable impulses.
export async function optionalSound(
  signal: AbortSignal,
  read: (child: AbortSignal) => Promise<Sound[]>,
): Promise<Sound[] | undefined> {
  try {
    return await withIdleLimit(signal, 4000, read)
  } catch {
    checkAbort(signal)
    return undefined
  }
}

export function soundPeaks(bins: Float32Array): Sound[] {
  const peaks: Sound[] = []
  const floor = [...bins].sort((a, b) => a - b)[Math.floor(0.93 * bins.length)] || 0.001
  for (let i = 1; i < bins.length - 1; i++) {
    if (bins[i] <= bins[i - 1] || bins[i] < bins[i + 1] || bins[i] < floor * 0.6) continue
    let avg = 0
    for (let j = i - 19; j < i - 1; j++) avg += bins[j] ?? 0
    const ratio = bins[i] / (avg / 18 + floor * 0.12)
    if (ratio < 3) continue
    const strength = Math.sqrt(bins[i] / floor) * Math.min(1, Math.sqrt(ratio / 10))
    peaks.push({ time: i / 100, strength })
  }
  const chosen: Sound[] = []
  for (const p of peaks.sort((a, b) => b.strength - a.strength)) {
    if (chosen.every((t) => Math.abs(t.time - p.time) > 0.24)) chosen.push(p)
  }
  return chosen.sort((a, b) => a.time - b.time)
}

// Some mobile engines can play an MP4 but do not expose WebCodecs.
// Keep the extra decoded PCM allocation bounded on that fallback.
export async function nativePeaks(file: Blob, duration: number, signal: AbortSignal) {
  if (file.size > 96 * 1024 * 1024 || duration > 300 || typeof OfflineAudioContext === 'undefined') return []
  try {
    const context = new OfflineAudioContext(1, 1, 24000)
    const bytes = await file.arrayBuffer()
    checkAbort(signal)
    const audio = await context.decodeAudioData(bytes)
    checkAbort(signal)
    const samples = audio.getChannelData(0)
    const bins = new Float32Array(Math.ceil(duration * 100) + 1)
    for (let i = 0; i < samples.length; i++) {
      const bin = Math.floor((i * 100) / audio.sampleRate)
      if (bin < bins.length) bins[bin] += samples[i] * samples[i]
    }
    return soundPeaks(bins)
  } catch {
    return []
  }
}
