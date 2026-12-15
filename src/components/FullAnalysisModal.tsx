import { Copy, Download } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Scan } from '../engine/scan'
import { saveReview } from '../portable'
import type { AnalysisSession, ShotRecord } from '../types/analysis'
import { clock, hand, numberOf } from './TopBar'
import { Sheet } from './CoachingCard'
import { MetricGrid, fmt } from './MetricsCard'

export function FullAnalysisModal({
  session,
  onClose,
  onSelect,
  scan,
}: {
  scan?: Scan
  session: AnalysisSession
  onClose: () => void
  onSelect: (s: ShotRecord) => void
}) {
  const [message, setMessage] = useState('')
  const [progress, setProgress] = useState<number>()
  const save = useRef<AbortController | null>(null)
  useEffect(() => () => save.current?.abort(), [])
  async function exportFile() {
    if (!scan || progress !== undefined) return
    const controller = (save.current = new AbortController())
    setProgress(0)
    setMessage('')
    try {
      await saveReview(session, scan, controller.signal, setProgress)
      setMessage('已生成离线复盘，请在浏览器下载列表中查看。')
    } catch (e) {
      if (!controller.signal.aborted)
        setMessage(
          e instanceof Error && /[\u4e00-\u9fa5]/.test(e.message)
            ? e.message
            : '无法保存复盘，请检查可用空间或缩短视频。',
        )
    } finally {
      setProgress(undefined)
    }
  }
  const { summary: s, shots, diagnostics: d } = session
  const count = shots.filter((v) => Number.isFinite(v.metrics.exitSpeedKmh)).length
  const landed = shots.filter((v) => Number.isFinite(v.landingCourt.x)).length
  const distribution =
    '正手 ' +
    s.forehandCount +
    ' 拍 · 反手 ' +
    s.backhandCount +
    ' 拍 · 待确认 ' +
    (shots.length - s.forehandCount - s.backhandCount) +
    ' 拍'
  const summary = [
    session.title + ' · ' + shots.length + ' 拍',
    distribution,
    ...s.highlights,
    ...s.improvements,
  ].join('\n')
  function download() {
    const link = document.createElement('a')
    const data = JSON.stringify({
      ...session,
      videoUrl: undefined,
      summary: {
        ...s,
        overallScore: session.sourceType === 'demo' ? s.overallScore : null,
        avgExitSpeedKmh: count ? s.avgExitSpeedKmh : null,
        maxExitSpeedKmh: count ? s.maxExitSpeedKmh : null,
        avgDepthFromBaselineM: landed ? s.avgDepthFromBaselineM : null,
        avgNetClearanceCm: count ? s.avgNetClearanceCm : null,
      },
    })
    link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
    link.download = 'Rallyscope-' + session.id + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 15000)
  }
  return (
    <Sheet title="整场报告" onClose={onClose}>
      <h3>
        {session.title} · {shots.length} 拍
      </h3>
      <p>{distribution}</p>
      <MetricGrid
        items={[
          ['平均出球速度', count ? fmt(s.avgExitSpeedKmh, 1) : '—', 'km/h'],
          ['最快出球', count ? fmt(s.maxExitSpeedKmh) : '—', 'km/h'],
          ['有球路', shots.filter((a) => a.trajectory.length > 1).length, '拍'],
          ['有落点', landed, '拍'],
        ]}
      />
      <p>
        {count ? '速度仅统计 ' + count + ' 拍，含模型估算。' : '当前没有可估算速度的完整球路。'}
        {shots.some((a) => a.landingSource === 'projected') ? '落点包含推算值。' : ''}
      </p>
      {s.improvements.length > 0 && (
        <div className="inset">
          <h3>下一组优先练</h3>
          {s.improvements.map((v) => (
            <p key={v}>{v}</p>
          ))}
        </div>
      )}
      {d && (
        <details>
          <summary>识别详情</summary>
          <p>
            {session.width} × {session.height} · {d.decoder} · {(d.elapsedMs / 1000).toFixed(1)} 秒
          </p>
          <p>
            分析 {d.frames} 帧，人体识别 {d.poseFrames} / {d.poseAttempts} 次。
            {d.audio ? '已结合音轨辅助切拍。' : '未使用音轨。'}
          </p>
        </details>
      )}
      {import.meta.env.PROD && scan && (
        <div>
          <button className="button primary wide" disabled={progress !== undefined} onClick={exportFile}>
            <Download />
            {progress === undefined ? '保存离线复盘' : '正在打包 ' + progress + '%'}
          </button>
          <p>文件含视频和当前校正记录。用电脑浏览器打开即可回看，无需重新分析。请妥善保管。</p>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      <div className="shot-list">
        {shots.map((a) => (
          <button className="row" key={a.id} onClick={() => onSelect(a)}>
            <span>
              {numberOf(a)} {hand(a)} · {clock(a.contactTime)}
            </span>
            <span>
              {Number.isFinite(a.metrics.exitSpeedKmh)
                ? '约 ' + a.metrics.exitSpeedKmh + ' km/h'
                : a.confidence === 'check'
                  ? '待确认'
                  : '回看'}
            </span>
          </button>
        ))}
      </div>
      <div className="actions">
        <button className="button" onClick={download}>
          <Download />
          导出 JSON
        </button>
        <button
          className="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(summary)
              setMessage('已复制摘要')
            } catch {
              setMessage('长按复制下方文字')
            }
          }}
        >
          <Copy />
          复制摘要
        </button>
      </div>
      {message.startsWith('长按') && <textarea readOnly value={summary} />}
    </Sheet>
  )
}
