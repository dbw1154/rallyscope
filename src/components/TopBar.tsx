import { Camera, ChartNoAxesColumn, Download, Upload } from 'lucide-react'
import type { AnalysisSession, ShotRecord, SwingPhase } from '../types/analysis'

export const card = 'min-w-0 rounded-2xl border border-border bg-card p-3 text-sm tabular-nums sm:p-4'
export const pill = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-[#1B1F27] px-3 text-xs font-semibold transition hover:brightness-125 disabled:opacity-40'
export const primary = pill + ' !bg-forehand text-bg'
export const icon = 'inline-grid size-10 shrink-0 place-items-center rounded-full hover:bg-white/10 disabled:opacity-30'
export const phases: Record<SwingPhase,string> = {
  ready:'准备', backswing:'引拍', forward:'前挥', contact:'触球附近',
  followThrough:'随挥', finish:'收拍', recovery:'回位',
}
export function hand(type: ShotRecord['type']) {
  return type === 'forehand' ? '正手' : '反手'
}
export function accent(type: ShotRecord['type']) {
  return type === 'forehand' ? '#C8FF00' : '#38BDF8'
}
export function numberOf(shot: ShotRecord) {
  return shot.label.replace(/正手|反手/g,'').trim() || String(shot.id).padStart(2,'0')
}

export interface TopBarProps {
  sourceType: AnalysisSession['sourceType']
  onLive: () => void
  onUpload: () => void
  onExport: () => void
  onFullAnalysis: () => void
}

export function TopBar({sourceType,onLive,onUpload,onExport,onFullAnalysis}: TopBarProps) {
  return <header className="flex min-h-14 items-center justify-between gap-1">
    <div className="flex min-w-0 items-center gap-1">
      <svg viewBox="0 0 32 32" className="size-7 shrink-0 text-forehand max-[350px]:size-5" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
        <circle cx="16" cy="16" r="14"/>
        <path d="M4 10Q21 12 22 29M10 3Q11 20 29 22M16 16L26 6"/>
        <circle cx="23" cy="9" r="3" fill="currentColor"/>
      </svg>
      <div className="min-w-0 leading-tight">
        <h1 className="text-[clamp(14px,4.6vw,22px)] font-black italic tracking-tight">Rallyscope</h1>
        {sourceType !== 'demo' && <span className="rounded bg-white/10 px-1 text-[10px] text-slate-300">{sourceType==='live'?'镜头回放':'本地视频'}</span>}
      </div>
    </div>
    <nav className="flex shrink-0 items-center sm:gap-1">
      <button className={icon} aria-label="实时镜头" title="实时镜头" onClick={onLive}><Camera size={18}/></button>
      <button className={icon} aria-label="上传视频" title="上传视频" onClick={onUpload}><Upload size={18}/></button>
      <button className={icon} aria-label="导出" title="导出" onClick={onExport}><Download size={18}/></button>
      <button className={primary+' max-[380px]:px-2'} onClick={onFullAnalysis}><ChartNoAxesColumn size={16} className="max-[350px]:hidden"/>完整分析</button>
    </nav>
  </header>
}
