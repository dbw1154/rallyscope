import { useEffect, useRef, useState, type RefObject } from 'react'
import { Maximize, Minimize, Pause, Play, Route, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react'
import type { AnalysisSession, Point2D, PoseFrame, ShotRecord } from '../types/analysis'
import { accent, hand, icon, numberOf, pill } from './TopBar'

type Context = CanvasRenderingContext2D
export function line(ctx:Context, points:Point2D[], color:string|CanvasGradient, width:number) {
  ctx.beginPath()
  for(const p of points) ctx.lineTo(p.x*960,p.y*600)
  ctx.strokeStyle=color
  ctx.lineWidth=width
  ctx.stroke()
}
export function dot(ctx:Context,p:Point2D,color:string,r:number) {
  ctx.fillStyle=color
  ctx.beginPath()
  ctx.arc(p.x*960,p.y*600,r,0,Math.PI*2)
  ctx.fill()
}

// Project the demo's far and near singles baselines into the same space as its ball samples.
export function drawDemo(ctx:Context, frame:PoseFrame | undefined, color:string) {
  ctx.save()
  const light=ctx.createRadialGradient(480,210,10,480,300,580)
  light.addColorStop(0,'#478a70')
  light.addColorStop(.63,'#205d4a')
  light.addColorStop(1,'#092c28')
  ctx.fillStyle=light
  ctx.fillRect(0,0,960,600)
  const wall=ctx.createLinearGradient(0,0,0,140)
  wall.addColorStop(0,'#050b12')
  wall.addColorStop(.7,'#233b42')
  wall.addColorStop(1,'#0b2325')
  ctx.fillStyle=wall
  ctx.fillRect(0,0,960,140)
  for(let i=0;i<12;i++){
    ctx.fillStyle='#05131988'
    ctx.fillRect(i*80,0,4,140)
    ctx.shadowColor='#baf9ff'
    ctx.shadowBlur=22
    ctx.fillStyle='#d4ffff'
    ctx.fillRect(i*80+14,61,54,3)
    ctx.shadowBlur=0
  }
  ctx.font='italic 900 20px sans-serif'
  ctx.fillStyle='#e5fff8aa'
  ctx.textAlign='center'
  ctx.fillText('Rallyscope',480,117)
  const court=(x:number,d:number)=>{
    const p=d*.36/(.88-.52*d)
    return {x:.5+(x-.5)*(.36+.52*p),y:.27+.66*p}
  }
  const white='#edfff3c9'
  for(const x of [-1/6,0,1,7/6]) line(ctx,[court(x,0),court(x,1)],white,3)
  for(const d of [0,1]) line(ctx,[court(-1/6,d),court(7/6,d)],white,3)
  for(const d of [.231,.769]) line(ctx,[court(0,d),court(1,d)],white,2)
  line(ctx,[court(.5,.231),court(.5,.769)],white,2)
  const net=court(-.21,.5)
  const top=(x:number)=>net.y-.102+.014*Math.sin(Math.PI*x)
  ctx.fillStyle='#04191c77'
  ctx.fillRect(net.x*960,top(.5)*600,(1-2*net.x)*960,53)
  for(let i=0;i<=120;i++){
    const x=net.x+(1-2*net.x)*i/120
    line(ctx,[{x,y:top(i/120)},{x,y:net.y}],'#06171c99',i%120===0?6:1)
  }
  for(let i=0;i<10;i++) line(ctx,Array.from({length:31},(_,k)=>({
    x:net.x+(1-2*net.x)*k/30,y:top(k/30)+i*.009
  })),i?'#06171c77':white,i?1:5)
  const a=frame?.landmarks
  if(a && a.length>=33) {
    ctx.lineCap='round'
    ctx.lineJoin='round'
    const skin='#ce8e63'
    const shorts='#111c30'
    ctx.fillStyle='#00151777'
    ctx.beginPath()
    ctx.ellipse((a[27].x+a[28].x)*480,515,122,13,0,0,Math.PI*2)
    ctx.fill()
    for(const s of [0,1]){
      const hip=a[23+s], knee=a[25+s], foot=a[27+s]
      line(ctx,[hip,knee,foot],skin,23)
      line(ctx,[hip,knee],shorts,36)
      line(ctx,[foot,a[31+s]],'#edf7ff',17)
      line(ctx,[a[29+s],a[31+s]],color,5)
    }
    line(ctx,[a[0],{x:(a[11].x+a[12].x)/2,y:a[11].y}],skin,28)
    const jersey=ctx.createLinearGradient(a[11].x*960,0,a[12].x*960,0)
    jersey.addColorStop(0,'#72869d')
    jersey.addColorStop(.55,'#f3f9ff')
    jersey.addColorStop(1,'#a3bbd1')
    ctx.fillStyle=jersey
    ctx.beginPath()
    for(const i of [11,12,24,23]) ctx.lineTo(a[i].x*960,a[i].y*600)
    ctx.fill()
    line(ctx,[a[11],a[12]],'#e1eef4',29)
    line(ctx,[a[11],a[12]],shorts,6)
    const center=(a[11].x+a[12].x)*480
    ctx.font='italic 900 28px sans-serif'
    ctx.fillStyle=shorts
    ctx.fillText('R',center,a[11].y*600+47)
    line(ctx,[a[23],a[24]],shorts,21)
    dot(ctx,a[0],skin,30)
    dot(ctx,{x:a[0].x,y:a[0].y-.014},shorts,29)
    line(ctx,[a[7],a[8]],color,6)
    for(const s of [0,1]){
      line(ctx,[a[11+s],a[13+s],a[15+s]],skin,18)
      dot(ctx,a[11+s],'#dae9ef',16)
      dot(ctx,a[15+s],'#fcffff',10)
    }
    if(frame.racketTip){
      const t=frame.racketTip,w=a[16]
      ctx.translate(w.x*960,w.y*600)
      const dx=(t.x-w.x)*960,dy=(t.y-w.y)*600
      ctx.rotate(Math.atan2(dy,dx))
      const length=Math.hypot(dx,dy)
      ctx.fillStyle=shorts
      ctx.fillRect(0,-3,length*.65,6)
      ctx.beginPath()
      ctx.ellipse(length*.74,0,length*.26,16,0,0,Math.PI*2)
      ctx.fillStyle='#e4ffff44'
      ctx.fill()
      ctx.strokeStyle=color
      ctx.lineWidth=4
      ctx.stroke()
      ctx.clip()
      ctx.fillStyle='#e4ffffaa'
      for(let i=0;i<length;i+=5)ctx.fillRect(i,-16,1,32)
      for(let i=-15;i<16;i+=5)ctx.fillRect(0,i,length,1)
    }
  }
  ctx.restore()
}

export interface MainPlayerProps {
  session:AnalysisSession
  shot:ShotRecord
  currentPoseFrame?:PoseFrame
  videoRef:RefObject<HTMLVideoElement|null>
  currentTime:number
  isPlaying:boolean
  muted:boolean
  playbackRate:number
  showTrajectory:boolean
  onToggleTrajectory:()=>void
  onPlaybackError?:()=>void
  onTogglePlay:()=>void
  onToggleMute:()=>void
  onSeek:(seconds:number)=>void
  onSelectShot:(id:number)=>void
  onPlaybackRateChange:(rate:1|0.5|0.25)=>void
}

function clock(seconds:number){
  const cs=Math.round(seconds*100)
  const pad=(v:number)=>String(v).padStart(2,'0')
  return pad(Math.floor(cs/6000))+':'+pad(Math.floor(cs/100)%60)+'.'+pad(cs%100)
}

export function MainPlayer(p:MainPlayerProps){
  const {session,shot,currentPoseFrame,videoRef,currentTime,isPlaying,playbackRate,showTrajectory}=p
  const canvas=useRef<HTMLCanvasElement>(null)
  const root=useRef<HTMLElement>(null)
  const selected=useRef<HTMLButtonElement>(null)
  const [full,setFull]=useState(false)
  const [fallback,setFallback]=useState(false)
  const [error,setError]=useState(false)
  const color=accent(shot.type)
  const index=session.shots.findIndex(s=>s.id===shot.id)
  const samples=shot.trajectory
  const last=samples[samples.length-1]
  const flying=last && currentTime>=shot.contactTime && currentTime<=last.time
  const path=samples.filter(b=>b.time<=currentTime && b.visible!==false)
  const head=path[path.length-1]
  const [ratio,setRatio]=useState(1.6)
  useEffect(()=>{
    const sync=()=>setFull(document.fullscreenElement===root.current)
    document.addEventListener('fullscreenchange',sync)
    return ()=>document.removeEventListener('fullscreenchange',sync)
  },[])
  useEffect(()=>{
    const btn=selected.current
    const row=btn?.parentElement
    if(btn && row)row.scrollLeft=btn.offsetLeft-(row.clientWidth-btn.clientWidth)/2
  },[shot.id])
  useEffect(()=>{
    if(isPlaying)setError(false)
    const v=videoRef.current
    if(!v)return
    v.playbackRate=playbackRate
    let cancelled=false
    if(isPlaying)void v.play().catch(()=>{
      if(cancelled)return
      setError(true)
      p.onPlaybackError?.()
    })
    else v.pause()
    return ()=>{cancelled=true}
  },[videoRef,isPlaying,playbackRate,session.videoUrl,p.onPlaybackError])
  useEffect(()=>{
    const v=videoRef.current
    if(v && Math.abs(v.currentTime-currentTime)>(isPlaying ? .12 : .001))v.currentTime=currentTime
  },[currentTime,videoRef,isPlaying,session.videoUrl])
  useEffect(()=>{
    const ctx=canvas.current?.getContext('2d')
    if(!ctx)return
    ctx.clearRect(0,0,960,600)
    if(!session.videoUrl && session.sourceType==='demo')drawDemo(ctx,currentPoseFrame,color)
    if(showTrajectory && head){
      ctx.save()
      ctx.shadowBlur=14
      ctx.shadowColor=color
      ctx.lineJoin='round'
      line(ctx,path,color,5)
      line(ctx,path,'#ffffffcf',1.5)
      dot(ctx,head,color,9)
      dot(ctx,head,'white',4)
      ctx.restore()
    }
  },[session,currentPoseFrame,color,showTrajectory,head,path])
  const expanded=full||fallback
  const toggleFull=async()=>{
    if(fallback)setFallback(false)
    else if(full)await document.exitFullscreen()
    else try{await root.current!.requestFullscreen()}catch{setFallback(true)}
  }
  const hud='flex items-center gap-1.5 rounded-full bg-black/65 px-2.5 py-1.5 text-[11px] font-semibold text-white backdrop-blur-sm sm:text-sm'
  return <section ref={root} className={'min-w-0 bg-bg tabular-nums '+(expanded?'fixed inset-0 z-50 flex flex-col justify-center overflow-auto p-2':'')}>
    <div className="relative grid shrink-0 place-items-center overflow-hidden rounded-2xl bg-black" style={{aspectRatio:1.6,...(expanded?{width:'min(100%, calc((100dvh - 160px) * 1.6))',marginInline:'auto'}:{})}}>
      <div className="absolute" style={{aspectRatio:session.videoUrl?ratio:1.6,...(session.videoUrl && ratio<1.6?{height:'100%'}:{width:'100%'})}}>
        {session.videoUrl && <video className="size-full" ref={videoRef} src={session.videoUrl} playsInline webkit-playsinline="true" muted={p.muted}
          onLoadedMetadata={e=>{const v=e.currentTarget;setRatio(v.videoWidth/v.videoHeight);v.currentTime=currentTime}}
          onError={()=>{setError(true);p.onPlaybackError?.()}}/>}
        <canvas className="absolute inset-0 size-full" ref={canvas} width={960} height={600}/>
      </div>
      <div className="absolute inset-x-2 top-2 flex items-start justify-between gap-1">
        <span className={hud}><i className="size-2 rounded-full" style={{background:color}}/>{numberOf(shot)} {hand(shot.type)} · 出球约 {shot.metrics.exitSpeedKmh} km/h</span>
        <button aria-pressed={showTrajectory} className={hud+' min-h-10'} style={{color:showTrajectory?color:undefined}} onClick={p.onToggleTrajectory}><Route size={15}/>轨迹</button>
      </div>
      {flying && head && <span className={hud+' absolute top-14 right-2'}>当前球速 <b style={{color}}>{Math.round(head.speedKmh??shot.metrics.exitSpeedKmh)}</b> km/h</span>}
      {error && <span className={hud+' absolute bottom-2'}>无法播放视频，请暂停后重试或更换格式</span>}
    </div>
    <div className="flex flex-wrap items-center justify-between py-1">
      <div className="flex w-full items-center gap-2 sm:order-2 sm:w-auto sm:flex-1">
        <div className="relative flex h-10 flex-1 items-center">
          <input className="h-10 w-full accent-forehand" type="range" aria-label="播放进度" min={0} max={session.duration} step={0.001} value={currentTime} onChange={e=>p.onSeek(e.currentTarget.valueAsNumber)}/>
          {session.shots.map(s=><i key={s.id} className="pointer-events-none absolute top-1.5 h-1.5 w-0.5" style={{left:100*s.contactTime/session.duration+'%',background:accent(s.type)}}/>)}
        </div>
        <span className="font-mono text-[11px]">{clock(currentTime)} <span className="text-slate-400">/ {clock(session.duration)}</span></span>
      </div>
      <div className="flex sm:order-1">
        <button className={icon+' bg-forehand text-bg hover:!bg-forehand'} aria-label={isPlaying?'暂停':'播放'} onClick={p.onTogglePlay}>{isPlaying?<Pause size={18}/>:<Play size={18} fill="currentColor"/>}</button>
        <button className={icon} aria-label="上一拍" disabled={index<=0} onClick={()=>p.onSelectShot(session.shots[index-1].id)}><SkipBack size={17}/></button>
        <button className={icon} aria-label="下一拍" disabled={index>=session.shots.length-1} onClick={()=>p.onSelectShot(session.shots[index+1].id)}><SkipForward size={17}/></button>
      </div>
      <div className="flex sm:order-3">
        <button className={icon} aria-label={p.muted?'取消静音':'静音'} onClick={p.onToggleMute}>{p.muted?<VolumeX size={18}/>:<Volume2 size={18}/>}</button>
        <button className={pill+' min-w-14'} aria-label="播放速度" onClick={()=>p.onPlaybackRateChange(playbackRate===1 ? .5 : playbackRate===.5 ? .25 : 1)}>{playbackRate}x</button>
        <button className={icon} aria-label={expanded?'退出全屏':'全屏'} onClick={toggleFull}>{expanded?<Minimize size={17}/>:<Maximize size={17}/>}</button>
      </div>
    </div>
    <div className="relative flex shrink-0 gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
      {session.shots.map(s=>{
        const active=s.id===shot.id,c=accent(s.type)
        return <button key={s.id} ref={active?selected:null} className="h-10 min-w-10 flex-1 rounded-lg border text-sm font-bold" aria-pressed={active}
          style={{background:active?c:c+'09',borderColor:active?c:c+'77',color:active?'#0B0D10':c}} onClick={()=>p.onSelectShot(s.id)}>{numberOf(s)}</button>
      })}
    </div>
  </section>
}
