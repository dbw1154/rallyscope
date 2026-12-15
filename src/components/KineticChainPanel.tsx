import { useEffect, useRef, type RefObject } from 'react'
import { Bone, RotateCcw } from 'lucide-react'
import type { CorePhase, PoseFrame, ShotRecord } from '../types/analysis'
import { accent, card, hand, numberOf, phases, pill } from './TopBar'
import { dot, drawDemo, line } from './MainPlayer'

const steps:CorePhase[]=['backswing','forward','contact','followThrough','finish']
const bones=[[11,12,24,23,11],[11,13,15,17,19,15,21],[12,14,16,18,20,16,22],
  [23,25,27,29,31,27],[24,26,28,30,32,28],[7,3,2,1,0,4,5,6,8],[9,10]]
export interface KineticChainPanelProps {
  shot:ShotRecord
  currentPoseFrame?:PoseFrame
  videoRef:RefObject<HTMLVideoElement|null>
  showSkeleton:boolean
  onToggleSkeleton:()=>void
  onReplay:()=>void
  onSeek:(seconds:number)=>void
}

function paint(canvas:HTMLCanvasElement,video:HTMLVideoElement|null,f:PoseFrame,color:string,trace:boolean,skeleton:boolean){
  const ctx=canvas.getContext('2d')
  if(!ctx)return
  const a=f.landmarks
  const b=f.playerBox??{x:0,y:0,w:1,h:1}
  const left=Math.min(b.x,f.racketTip?.x??1)
  const right=Math.max(b.x+b.w,f.racketTip?.x??0)
  const top=Math.min(b.y,f.racketTip?.y??1)
  const bottom=Math.max(b.y+b.h,f.racketTip?.y??0)
  const aspect=video?.videoWidth && video.videoHeight?video.videoWidth/video.videoHeight:1.6
  const scale=Math.min(444/((right-left)*aspect||1),284/(bottom-top||1))
  ctx.setTransform(1,0,0,1,0,0)
  ctx.clearRect(0,0,480,360)
  ctx.translate(240,200)
  ctx.scale(scale*aspect/960,scale/600)
  ctx.translate(-(left+right)*480,-(top+bottom)*300)
  ctx.lineCap='round'
  ctx.lineJoin='round'
  if(!trace){
    if(!video)drawDemo(ctx,f,color)
    else if(video.readyState>=2)ctx.drawImage(video,0,0,960,600)
    if(!skeleton)return
  }
  const ink=trace?'#bacbdd':'#ffffff'
  ctx.shadowColor='#02060d'
  ctx.shadowBlur=5
  for(const indices of bones){
    const pts=indices.map(i=>a[i])
    if(pts.every(p=>p && (p.visibility??1)>.15))line(ctx,pts,ink,indices[0]<10?2:5)
  }
  if(a[0] && a[11] && a[12]){
    line(ctx,[a[0],{x:(a[11].x+a[12].x)/2,y:(a[11].y+a[12].y)/2}],ink,5)
    dot(ctx,a[0],ink,17)
  }
  for(const i of [11,12,13,14,15,16,23,24,25,26,27,28])if(a[i])dot(ctx,a[i],color,7)
  if(a[16] && f.racketTip)line(ctx,[a[16],f.racketTip],color,4)
  const trail=f.wristTrail
  if(trace && trail.length){
    ctx.shadowColor=color
    ctx.shadowBlur=12
    for(let i=1;i<trail.length;i++){
      ctx.globalAlpha=i/trail.length
      line(ctx,[trail[i-1],trail[i]],color,4+6*ctx.globalAlpha)
    }
    ctx.globalAlpha=1
    const tip=f.racketTip??trail[trail.length-1]
    dot(ctx,tip,color,11)
    dot(ctx,tip,'white',5)
  }
}

export function KineticChainPanel(p:KineticChainPanelProps){
  const {shot,currentPoseFrame:f,videoRef,showSkeleton}=p
  const left=useRef<HTMLCanvasElement>(null),right=useRef<HTMLCanvasElement>(null)
  const color=accent(shot.type)
  useEffect(()=>{
    if(!f)return
    const video=videoRef.current
    const redraw=()=>{if(left.current)paint(left.current,video,f,color,false,showSkeleton)}
    redraw()
    if(right.current)paint(right.current,video,f,color,true,true)
    video?.addEventListener('seeked',redraw)
    video?.addEventListener('loadeddata',redraw)
    return ()=>{
      video?.removeEventListener('seeked',redraw)
      video?.removeEventListener('loadeddata',redraw)
    }
  },[f,videoRef,color,showSkeleton])
  return <section className={card}>
    <header className="mb-2 flex flex-wrap items-center justify-between gap-1">
      <h2 className="font-bold">动力链 <span className="ml-1 text-xs" style={{color}}>{f?phases[f.phase]:'未检测'}</span></h2>
      <div className="flex gap-1">
        <button className={pill+' !px-2'} aria-pressed={showSkeleton} style={{color:showSkeleton?color:undefined}} onClick={p.onToggleSkeleton}><Bone size={14}/>骨骼叠加</button>
        <button className={pill+' !px-2'} onClick={p.onReplay}><RotateCcw size={14}/>0.25x 重播</button>
      </div>
    </header>
    <div className="grid grid-cols-2 gap-2.5">
      {[left,right].map((r,i)=><div key={i} className="relative aspect-4/3 overflow-hidden rounded-xl border border-border bg-[#0A0C0F]">
        {f?<canvas className="size-full" ref={r} width={480} height={360}/>:<p className="grid h-full place-items-center text-xs text-slate-400">暂无姿态数据</p>}
        <span className="absolute top-1.5 left-1.5 rounded-md bg-black/55 px-1.5 py-0.5 text-[11px] font-semibold">{i?'动作轨迹':numberOf(shot)+' '+hand(shot.type)}</span>
      </div>)}
    </div>
    <div className="mt-2.5 grid grid-cols-[1fr_1fr_1.35fr_1fr_1fr] gap-1">
      {steps.map(step=><button key={step} aria-pressed={f?.phase===step} onClick={()=>p.onSeek(shot.phaseTimes[step])}
        className="min-h-10 rounded-lg border border-border bg-[#1B1F27] text-xs font-semibold text-slate-300"
        style={f?.phase===step?{color,borderColor:color,background:color+'18'}:undefined}>{phases[step]}</button>)}
    </div>
  </section>
}
