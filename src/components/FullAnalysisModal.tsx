import { Copy, Download } from 'lucide-react'
import { useState } from 'react'
import type { AnalysisSession } from '../types/analysis'
import { accent, numberOf, pill, primary } from './TopBar'
import { Sheet } from './CoachingCard'
import { MetricGrid } from './MetricsCard'

export interface FullAnalysisModalProps {
  open?:boolean
  session:AnalysisSession
  onClose:()=>void
  onExport:()=>void
}
export function FullAnalysisModal({open=true,session,onClose,onExport}:FullAnalysisModalProps){
  const [status,setStatus]=useState('')
  if(!open)return null
  const {summary:s,shots}=session
  const share=s.forehandCount/Math.max(1,s.forehandCount+s.backhandCount)
  const metrics:[string,string,string][]=[
    ['平均出球速度',s.avgExitSpeedKmh.toFixed(1),'km/h'],['最快球速',String(s.maxExitSpeedKmh),'km/h'],
    ['平均过网余量',s.avgNetClearanceCm.toFixed(1),'cm'],['平均距底线',s.avgDepthFromBaselineM.toFixed(1),'m'],
  ]
  const distribution='正手 '+s.forehandCount+' 拍 · 反手 '+s.backhandCount+' 拍'
  const summary=[session.title+' · '+s.overallScore+'/100',distribution,...metrics.map(m=>m.join(' ')),
    '亮点',...s.highlights,'改进建议',...s.improvements].join('\n')
  async function copy(){
    try{await navigator.clipboard.writeText(summary);setStatus('已复制摘要')}
    catch{setStatus('请长按下方摘要复制')}
  }
  return <Sheet title="完整分析" maxHeight="max-h-[88dvh]" onClose={onClose}>
    <div className="flex items-center justify-between gap-3"><strong>{session.title}</strong>
      <span className="rounded-xl bg-forehand/10 px-3 py-2 text-forehand"><b className="text-3xl">{s.overallScore}</b>/100</span></div>
    <MetricGrid items={metrics}/>
    <div>
      <div className="mb-2 flex justify-between text-xs font-semibold"><span className="text-forehand">正手 {s.forehandCount} 拍</span><span className="text-backhand">反手 {s.backhandCount} 拍</span></div>
      <div className="h-2 overflow-hidden rounded-full bg-backhand"><div className="h-full bg-forehand" style={{width:share*100+'%'}}/></div>
    </div>
    <h3 className="font-bold">逐拍出球速度 <small className="font-normal text-slate-400">km/h</small></h3>
    <div className="flex items-end gap-1 overflow-x-auto border-b border-border pb-1">
      {shots.map(shot=><div key={shot.id} className="min-w-6 flex-1 text-center text-[11px]">
        {shot.metrics.exitSpeedKmh}
        <div className="mx-auto my-1 max-w-6 rounded-t-sm" style={{background:accent(shot.type),height:86*shot.metrics.exitSpeedKmh/Math.max(1,s.maxExitSpeedKmh)}}/>
        <span className="text-slate-400">{numberOf(shot)}</span>
      </div>)}
    </div>
    {[s.highlights,s.improvements].map((items,i)=><section key={i}>
      <h3 className={'mb-1 font-bold '+(i?'text-backhand':'text-forehand')}>{i?'改进建议':'亮点'}</h3>
      <ul className="list-disc pl-5 text-slate-300">{items.map((item,j)=><li key={j}>{item}</li>)}</ul>
    </section>)}
    <div className="flex gap-2">
      <button className={primary+' flex-1'} onClick={onExport}><Download size={16}/>导出 JSON</button>
      <button className={pill+' flex-1'} onClick={copy}><Copy size={16}/>复制摘要</button>
    </div>
    <p role="status">{status}</p>
    {status.startsWith('请')&&<textarea className="w-full" readOnly value={summary} onFocus={e=>e.target.select()}/>}
  </Sheet>
}
