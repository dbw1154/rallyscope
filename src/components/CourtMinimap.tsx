import { useState, type MouseEvent } from 'react'
import { Maximize2 } from 'lucide-react'
import type { ShotRecord } from '../types/analysis'
import { accent, card, hand, icon, numberOf } from './TopBar'
import { Sheet } from './CoachingCard'

export interface CourtMinimapProps {
  shots:ShotRecord[]
  activeShot:ShotRecord
  onSelectShot:(id:number)=>void
}
export function CourtMinimap({shots,activeShot,onSelectShot}:CourtMinimapProps){
  const [open,setOpen]=useState(false)
  // Nearby landings can share a 40px hit area. Resolve taps by the nearest center.
  function pick(e:MouseEvent<HTMLButtonElement>,id:number){
    if(e.detail===0)return onSelectShot(id)
    const buttons=e.currentTarget.parentElement!.querySelectorAll('button')
    let distance=Infinity
    buttons.forEach((btn,i)=>{
      const r=btn.getBoundingClientRect()
      const d=Math.hypot(e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2)
      if(d<distance){distance=d;id=shots[i].id}
    })
    onSelectShot(id)
  }
  const court=(large:boolean)=><div className="relative mx-auto max-w-sm overflow-hidden rounded-xl bg-[#0e2926]">
    <svg viewBox="0 0 240 240" className="w-full" aria-label="对侧半场">
      <path d="M12 8H228V232H12Z" fill="#143731" stroke="#71938b" strokeWidth="2"/>
      <path d="M39 8V232M201 8V232M39 111H201M120 111V232M120 8V14" fill="none" stroke="#9abab1" strokeWidth="2"/>
      <path d="M5 232H235" stroke="#d6ece3" strokeWidth="4"/>
      <path d="M5 237H235" stroke="#9abab1" strokeWidth="4" strokeDasharray="2 3"/>
    </svg>
    {shots.map(s=>{
      const c=accent(s.type), active=activeShot.id===s.id
      return <button key={s.id} aria-label={numberOf(s)+' '+hand(s.type)+' '+s.metrics.exitSpeedKmh+' km/h'} aria-pressed={active}
        className="absolute grid size-10 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full focus-visible:z-10"
        style={{left:Math.max(5,Math.min(95,(39+s.landingCourt.x/8.23*162)/2.4))+'%',top:Math.max(4,Math.min(96,(8+s.landingCourt.y/11.885*224)/2.4))+'%'}}
        onClick={e=>pick(e,s.id)}>
        <span className="pointer-events-none grid place-items-center rounded-full text-[10px] font-black text-bg" style={{width:large?22:active?13:9,aspectRatio:1,background:c,boxShadow:active?'0 0 0 3px #0b1819,0 0 0 5px '+c+',0 0 16px 5px '+c+'99':'0 1px 3px #000'}}>{large&&numberOf(s)}</span>
      </button>
    })}
  </div>
  const footer=<p className="mt-2 text-center text-xs text-slate-400">距底线 <b className="text-base text-white">{activeShot.metrics.distanceFromBaselineM.toFixed(1)}</b> m</p>
  return <section className={card}>
    <header className="mb-2 flex items-center justify-between"><h2 className="font-bold">落点分布</h2>
      <button aria-label="放大球场" className={icon} onClick={()=>setOpen(true)}><Maximize2 size={16}/></button>
    </header>
    {court(false)}{footer}
    {open&&<Sheet title="落点分布" onClose={()=>setOpen(false)}>
      {court(true)}{footer}
      <div className="grid grid-cols-2 gap-2">{shots.map(s=><button key={s.id} onClick={()=>onSelectShot(s.id)}
        className="flex min-h-10 items-center justify-between rounded-lg border border-border bg-[#1B1F27] px-2 text-xs"
        style={{borderColor:s.id===activeShot.id?accent(s.type):undefined}}>
        <b style={{color:accent(s.type)}}>{numberOf(s)} {hand(s.type)}</b>{s.metrics.exitSpeedKmh} km/h
      </button>)}</div>
    </Sheet>}
  </section>
}
