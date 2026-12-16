import { memo } from 'react'
import { Button, Toolbar } from 'glisse'
import { Camera, Plus, Moon, Sun } from 'lucide-react'
import type { AnalysisSession, ShotRecord, SwingPhase } from '../types/analysis'

export const card = 'panel'
export const pill = 'button'
export const primary = 'button primary'
export const icon = 'icon'
export const phases: Record<SwingPhase, string> = {
  ready: '准备',
  backswing: '引拍',
  forward: '前挥',
  contact: '触球',
  followThrough: '随挥',
  finish: '收拍',
  recovery: '回位',
}
export const numberOf = (shot: ShotRecord) => String(shot.id).padStart(2, '0')
export const hand = (s: ShotRecord) => (s.typeUncertain ? '挥拍' : s.type === 'forehand' ? '正手' : '反手')
export const accent = (s: ShotRecord) =>
  s.typeUncertain ? '#ffd58d' : s.type === 'forehand' ? '#d0f956' : '#73d9ff'
export const clock = (t: number) => {
  const v = Math.round(t * 100),
    pad = (n: number) => String(n).padStart(2, '0')
  return pad(Math.floor(v / 6000)) + ':' + pad(Math.floor(v / 100) % 60) + '.' + pad(v % 100)
}

export const TopBar = memo(function TopBar({
  session,
  dark,
  onTheme,
  onLive,
  onUpload,
  onReport,
  portable,
  onHome,
}: {
  dark: boolean
  onTheme: () => void
  portable: boolean
  onHome: () => void
  session: AnalysisSession
  onLive: () => void
  onUpload: () => void
  onReport: () => void
}) {
  const label = portable
    ? '离线复盘'
    : session.sourceType === 'demo'
      ? '演示'
      : session.sourceType === 'live'
        ? '录制'
        : '训练复盘'
  const brand = (
    <>
      <svg aria-hidden="true" viewBox="0 0 32 32" className="brand-ball">
        <circle cx="16" cy="16" r="15" fill="currentColor" />
        <path
          d="M1 18C11 19 19 10 18 1M14 31C13 22 22 13 31 14"
          fill="none"
          stroke="var(--surface)"
          strokeWidth="3"
        />
      </svg>
      Rallyscope
    </>
  )
  return (
    <header className="topbar">
      <div className="review-brand">
        {portable ? (
          <div className="brand">{brand}</div>
        ) : (
          <button className="brand" onClick={onHome} aria-label="返回首页">
            {brand}
          </button>
        )}
        <h1>
          {label} · {session.shots.length} 拍
        </h1>
      </div>
      <Toolbar
        className="top-tools"
        aria-label="复盘工具"
        items={[
          [
            { label: dark ? '浅色模式' : '深色模式', icon: dark ? <Sun /> : <Moon />, onSelect: onTheme },
            ...(portable
              ? []
              : [
                  { label: '实时镜头', icon: <Camera />, onSelect: onLive },
                  { label: '导入视频', icon: <Plus />, onSelect: onUpload },
                ]),
          ],
          <Button variant="filled" onClick={onReport} size="lg" aria-label="整场报告">
            <span>
              <span className="report-word">整场</span>报告
            </span>
          </Button>,
        ]}
      />
    </header>
  )
})
