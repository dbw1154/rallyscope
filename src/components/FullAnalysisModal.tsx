import { Button } from 'glisse'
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
  const apexes = shots.map((v) => v.metrics.apexHeightM).filter(Number.isFinite)
  const over = shots.map((v) => v.metrics.netClearanceCm).filter(Number.isFinite)
  const depths = shots.filter((v) => Number.isFinite(v.metrics.distanceFromBaselineM))
  const spin = shots.filter((v) => Number.isFinite(v.metrics.spinMaxRpm))
  const manual = shots.filter((v) => v.landingSource === 'placed').length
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
        avgDepthFromBaselineM: depths.length ? s.avgDepthFromBaselineM : null,
        avgNetClearanceCm: shots.some((v) => Number.isFinite(v.metrics.netClearanceCm))
          ? s.avgNetClearanceCm
          : null,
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
          [
            '有球路',
            shots.filter((a) =>
              a.trace
                ? a.trace.segments.some((segment) => segment.points.length > 1)
                : a.trajectory.length > 1,
            ).length,
            '拍',
          ],
          ['有落点', landed, '拍'],
          ...(count
            ? ([
                [
                  '平均弧顶',
                  apexes.length ? fmt(apexes.reduce((a, b) => a + b, 0) / apexes.length, 1) : '—',
                  'm',
                ],
                ['平均过网余量', over.length ? fmt(s.avgNetClearanceCm) : '—', 'cm'],
              ] as [string, string, string][])
            : []),
        ]}
      />
      <p>
        {count ? '速度仅统计 ' + count + ' 拍，含模型估算。' : '当前没有可估算速度的完整球路。'}
        {manual ? '含 ' + manual + ' 个手记落点。' : ''}
        {spin.length ? spin.length + ' 拍有上旋参考范围。' : ''}
        {shots.some((a) => a.landingSource === 'projected') ? '落点包含推算值。' : ''}
      </p>
      {d && (
        <details>
          <summary>球路和估速怎么看</summary>
          <p>
            浅色线代表来球，亮色线代表出球。实线根据连续球点平滑，长缺帧或推算的部分用虚线。暂停或打开「整拍」可看全程，球出画后不延长球路。
          </p>
          <p>
            遇到漏点，可在「校正 / 补拍」的「球路」里逐帧点选网球。手动球点只修正画面轨迹，不会改变场地估算。
          </p>
          <p>
            当前估速根据场地距离和飞行时间推算。球落地后显示落地前一刻的估速。上旋范围由连续球点的下坠和速度推算，不能直接测量球缝转速。
          </p>
          <p>
            实心落点来自反弹跟踪、手动校正或手记，虚线圈来自推算。球网下方的点表示本方落地。结果仅用于练习复盘。
          </p>
        </details>
      )}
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
            分析 {d.frames} 帧，人体识别 {d.poseFrames} / {d.poseAttempts} 次。 跟到来球{' '}
            {
              shots.filter((s) => s.trace?.segments.some((p) => p.part === 'incoming' && p.points.length > 1))
                .length
            }{' '}
            拍， 跟到出球{' '}
            {
              shots.filter((s) => s.trace?.segments.some((p) => p.part === 'outgoing' && p.points.length > 1))
                .length
            }{' '}
            拍。
            {d.audio ? '已结合音轨辅助切拍。' : '未使用音轨。'}
          </p>
        </details>
      )}
      {import.meta.env.PROD && scan && (
        <div>
          <Button
            className="wide"
            icon={<Download />}
            variant="filled"
            loading={progress !== undefined}
            onClick={exportFile}
          >
            {progress === undefined ? '保存离线复盘' : '正在打包 ' + progress + '%'}
          </Button>
          <p>文件含视频和当前校正记录。用电脑浏览器打开即可回看，无需重新分析。请妥善保管。</p>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      <div className="shot-list">
        {shots.map((a) => (
          <button className="row" key={a.id} onClick={() => onSelect(a)}>
            <span className="report-shot">
              {numberOf(a)} {hand(a)} · {clock(a.contactTime)}
              <small>
                {Number.isFinite(a.metrics.spinMaxRpm)
                  ? '上旋约 ' + a.metrics.spinMinRpm + '–' + a.metrics.spinMaxRpm + ' rpm'
                  : a.coaching.headline}
              </small>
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
        <Button icon={<Download />} onClick={download}>
          导出 JSON
        </Button>
        <Button
          icon={<Copy />}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(summary)
              setMessage('已复制摘要')
            } catch {
              setMessage('长按复制下方文字')
            }
          }}
        >
          复制摘要
        </Button>
      </div>
      {message.startsWith('长按') && <textarea readOnly value={summary} />}
    </Sheet>
  )
}
