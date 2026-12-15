import { Camera, ChartNoAxesColumn, Plus } from 'lucide-react'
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
  s.typeUncertain ? '#ffd58d' : s.type === 'forehand' ? '#65f6ca' : '#8aceff'
export const clock = (t: number) => {
  const v = Math.round(t * 100),
    pad = (n: number) => String(n).padStart(2, '0')
  return pad(Math.floor(v / 6000)) + ':' + pad(Math.floor(v / 100) % 60) + '.' + pad(v % 100)
}

export function TopBar({
  session,
  onLive,
  onUpload,
  onReport,
  portable,
  onHome,
}: {
  portable: boolean
  onHome: () => void
  session: AnalysisSession
  onLive: () => void
  onUpload: () => void
  onReport: () => void
}) {
  return (
    <>
      <header className="topbar">
        {portable ? (
          <>
            <div className="brand">Rallyscope</div>
            <span className="subtle">离线复盘</span>
          </>
        ) : (
          <>
            <button className="brand" onClick={onHome} aria-label="返回首页">
              <img alt="" src={import.meta.env.BASE_URL + 'icon.svg'} />
              Rallyscope
            </button>
            <nav>
              <button className="button soft" onClick={onLive} aria-label="实时镜头">
                <Camera />
                相机
              </button>
              <button className={primary} aria-label="导入视频" onClick={onUpload}>
                <Plus />
                导入视频
              </button>
            </nav>
          </>
        )}
      </header>
      <div className="review-title">
        <div className="inline">
          <h1>训练复盘</h1>
          <span className="subtle">
            {session.sourceType === 'demo' ? '演示' : session.sourceType === 'live' ? '录制' : '本地'} ·{' '}
            {session.shots.length} 拍
          </span>
        </div>
        <button className="link" onClick={onReport}>
          <ChartNoAxesColumn />
          整场报告
        </button>
      </div>
    </>
  )
}
