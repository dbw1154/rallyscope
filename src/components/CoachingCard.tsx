import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, X } from 'lucide-react'
import type { ShotRecord } from '../types/analysis'
import { accent, card, hand, icon, numberOf, pill } from './TopBar'

export function Sheet({title,children,onClose,maxHeight='max-h-[92dvh]'}: {
  title:string; children:ReactNode; onClose:()=>void; maxHeight?:string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const el = ref.current!
    el.showModal()
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      el.animate([{transform:'translateY(100%)'},{transform:'translateY(0)'}],{duration:240,easing:'ease-out'})
    return ()=>el.close()
  },[])
  return <dialog ref={ref} aria-label={title} onCancel={e=>{e.preventDefault();onClose()}}
    onClick={e=>{if(e.target===e.currentTarget) onClose()}}
    className={maxHeight+' fixed inset-x-0 top-auto bottom-0 mx-auto w-full max-w-xl overscroll-contain rounded-t-3xl border border-border bg-card text-white tabular-nums backdrop:bg-black/70 backdrop:backdrop-blur-sm'}>
    <div className="safe-area-bottom">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-border bg-card px-4 py-2">
        <h2 className="font-bold">{title}</h2><button className={icon} aria-label="关闭" onClick={onClose}><X size={19}/></button>
      </header>
      <div className="@container space-y-4 p-4 text-sm leading-relaxed">{children}</div>
    </div>
  </dialog>
}

export function CoachingCard({shot}: {shot: ShotRecord}) {
  const [open,setOpen] = useState(false)
  const c = shot.coaching
  const color = accent(shot.type)
  return <section className={card+' flex items-center justify-between gap-2'}>
    <div className="border-l-2 pl-3" style={{borderColor:color}}>
      <h2 className="font-bold">{c.headline}</h2>
      <p className="mt-1 text-xs text-slate-400">{c.subtext}</p>
    </div>
    <button className={pill+' shrink-0'} style={{color}} onClick={()=>setOpen(true)}>详解<ChevronRight size={15}/></button>
    {open && <Sheet title={numberOf(shot)+' '+hand(shot.type)+' · 动作详解'} onClose={()=>setOpen(false)}>
      <div className="flex items-center justify-between gap-4"><strong>{c.headline}</strong>
        <span style={{color}}><b className="text-3xl">{c.score}</b>/100</span></div>
      <ul className="list-disc space-y-2 pl-5 text-slate-300">{c.detailPoints.map((s,i)=><li key={i}>{s}</li>)}</ul>
      <div className="rounded-xl bg-[#1B1F27] p-4"><h3 className="mb-1 font-bold" style={{color}}>推荐训练</h3>{c.drillSuggestion}</div>
    </Sheet>}
  </section>
}
