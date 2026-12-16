import { assetPath } from './engine/localAssets'
import { checkAbort } from './engine/abort'
import { makeSession, type Contact } from './engine/timeline'
import type { Scan } from './engine/scan'
import type { AnalysisSession, CourtCalibration } from './types/analysis'
import { contactsOf } from './components/Correction'

type Review = { scan: Scan; cal: CourtCalibration; contacts: Contact[]; live: boolean; type: string }
const splitAt = '<!--local-review-data-->'
const size = 3 * 512 * 1024
// Keep the original file blob for locally re-saving manual corrections. The
// offline reader never needs a network request, including when re-exporting.
let embedded: Blob | undefined
async function resources(url: string, signal: AbortSignal) {
  const module = document.querySelector<HTMLScriptElement>('script[type="module"]')
  if (embedded && module) {
    // Keep only the bundled stylesheet. Glisse adds its own at startup.
    const head = document.head.cloneNode(true) as HTMLHeadElement
    head.querySelectorAll('style:not(#review-css)').forEach((el) => el.remove())
    return {
      video: embedded,
      template:
        '<!doctype html><html lang="zh-CN">' +
        head.outerHTML +
        '<body><div id="root">正在打开本机复盘…</div>' +
        splitAt +
        module.outerHTML +
        '</body></html>',
    }
  }
  const [page, media] = await Promise.all([
    fetch(assetPath('assets/portable-v3.txt'), { signal }),
    fetch(url, { signal }),
  ])
  if (!page.ok || !media.ok) throw Error('请联网刷新一次以缓存复盘界面。')
  return { template: await page.text(), video: await media.blob() }
}
const base64 = (part: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(part)
  })

// The template contains the review UI and no footage. Only a user-initiated
// download combines the template, local blob and the current corrections.
export async function saveReview(
  session: AnalysisSession,
  scan: Scan,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  if (!session.videoUrl?.startsWith('blob:')) throw Error('无法读取本机视频。')
  const { template, video } = await resources(session.videoUrl, signal)
  const i = template.indexOf(splitAt)
  if (i < 0) throw Error('请刷新页面后再试。')
  const record: Review = {
    cal: session.courtCalibration,
    contacts: contactsOf(session),
    live: session.sourceType === 'live',
    scan: { ...scan, playable: undefined },
    type: video.type || 'video/mp4',
  }
  // Escape HTML even inside a non-executable script element.
  const json = JSON.stringify(record).replaceAll('<', '\\u003c')
  const output: BlobPart[] = [
    template.slice(0, i),
    '<script id="practice" type="application/json">',
    json,
    '</script><script id="movie" type="text/plain">',
  ]
  for (let pos = 0; pos < video.size; pos += size) {
    checkAbort(signal)
    output.push(await base64(video.slice(pos, pos + size)))
    progress(Math.min(100, Math.round(((pos + size) * 100) / video.size)))
  }
  checkAbort(signal)
  output.push('</script>', template.slice(i + splitAt.length))
  const url = URL.createObjectURL(new Blob(output, { type: 'text/html;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = '网球复盘-' + session.shots.length + '拍-' + Date.now() + '.html'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

export function openReview() {
  const meta = document.getElementById('practice'),
    movie = document.getElementById('movie')
  if (!meta || !movie) return
  const { cal, contacts, live, scan, type }: Review = JSON.parse(meta.textContent ?? '')
  const text = movie.textContent || ''
  meta.remove()
  movie.remove()
  const pieces: BlobPart[] = []
  const block = 4 * 512 * 1024
  for (let i = 0; i < text.length; i += block) {
    const s = atob(text.substring(i, i + block))
    const bytes = new Uint8Array(s.length)
    for (let j = 0; j < s.length; j++) bytes[j] = s.charCodeAt(j)
    pieces.push(bytes)
  }
  embedded = new Blob(pieces, { type })
  const videoUrl = URL.createObjectURL(embedded)
  return { session: makeSession(scan, cal, live ? 'live' : 'upload', videoUrl, contacts), scan }
}
