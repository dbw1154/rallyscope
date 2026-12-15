import { useEffect, useRef, useState } from 'react'
import { Film, Upload } from 'lucide-react'
import type { AnalysisSession, CourtCalibration } from '../types/analysis'
import { Sheet } from './CoachingCard'
import { pill, primary } from './TopBar'

const initial:CourtCalibration={corners:[{x:.32,y:.27},{x:.68,y:.27},{x:.94,y:.93},{x:.06,y:.93}]}
const clamp=(n:number)=>Math.min(1,Math.max(0,n))
export interface UploadAnalyzerModalProps {
  open?:boolean
  onClose:()=>void
  onLoadDemo:()=>void
  onSessionComplete:(session:AnalysisSession)=>void
  onAnalyzeVideo:(videoEl:HTMLVideoElement,calibration:CourtCalibration,onProgress:(progress:number,stageLabel:string)=>void)=>Promise<AnalysisSession>
}

export function UploadAnalyzerModal(props:UploadAnalyzerModalProps){
  return props.open===false?null:<UploadForm {...props}/>
}
function UploadForm({onClose,onLoadDemo,onSessionComplete,onAnalyzeVideo}:UploadAnalyzerModalProps){
  const video=useRef<HTMLVideoElement>(null)
  const file=useRef<HTMLInputElement>(null)
  const [url,setUrl]=useState('')
  const owned=useRef('')
  const [ready,setReady]=useState(false)
  const [cal,setCal]=useState(initial)
  const [busy,setBusy]=useState(false)
  const [progress,setProgress]=useState(0)
  const [stage,setStage]=useState('')
  const [error,setError]=useState('')
  useEffect(()=>()=>{if(owned.current)URL.revokeObjectURL(owned.current)},[])
  const valid=cal.corners.every((a,i,q)=>{
    const b=q[(i+1)%4],c=q[(i+2)%4]
    return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)>.002
  })
  function move(i:number,x:number,y:number){
    setCal(prev=>{
      const corners:CourtCalibration['corners']=[...prev.corners]
      corners[i]={x:clamp(x),y:clamp(y)}
      return {corners}
    })
  }
  async function analyze(){
    const el=video.current
    if(!el || busy || !valid || !ready)return
    setBusy(true);setError('');setProgress(0);setStage('读取视频')
    try{
      const result=await onAnalyzeVideo(el,cal,(n,label)=>{
        setProgress(Math.round(clamp(n>1?n/100:n)*100))
        setStage(label)
      })
      if(!video.current)return
      // The review owner releases this blob when replacing the completed session.
      const videoUrl=result.videoUrl||url
      if(videoUrl===owned.current)owned.current=''
      onSessionComplete({...result,videoUrl})
      onClose()
    }catch(e){setError(e instanceof Error?e.message:'分析失败，请更换视频后重试')}
    finally{setBusy(false)}
  }
  return <Sheet title="上传视频" onClose={()=>{if(!busy)onClose()}}>
    <input ref={file} className="hidden" type="file" accept="video/*" onChange={e=>{
      const f=e.target.files?.[0]
      if(!f)return
      if(owned.current)URL.revokeObjectURL(owned.current)
      owned.current=URL.createObjectURL(f)
      setUrl(owned.current);setReady(false);setError('');setCal(initial)
      e.target.value=''
    }}/>
    <div className="flex gap-2">
      <button disabled={busy} className={pill+' flex-1'} onClick={()=>file.current?.click()}><Upload size={16}/>选择本地视频</button>
      <button disabled={busy} className={pill+' flex-1'} onClick={()=>{onLoadDemo();onClose()}}><Film size={16}/>载入内置演示</button>
    </div>
    {url&&<>
      <p className="text-xs text-slate-300">拖动四角，对齐单打边线和两侧底线的交点。上方为远端。</p>
      <div className="relative mx-auto w-fit max-w-full">
        <video key={url} ref={video} className="block max-h-[45dvh] max-w-full rounded-xl" src={url} preload="auto" muted playsInline
          onLoadedData={()=>setReady(true)} onError={()=>{setReady(false);setError('无法读取视频，请尝试 H.264 MP4 文件')}}/>
        <svg className="pointer-events-none absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none">
          <polygon points={cal.corners.map(c=>[c.x*100,c.y*100].join(',')).join(' ')}
            stroke={valid?'#C8FF00':'#fb7185'} fill="#C8FF001A" strokeWidth={2} vectorEffect="non-scaling-stroke"/>
        </svg>
        {cal.corners.map(({x,y},i)=><button key={i} disabled={busy} aria-label={['远端左角','远端右角','近端右角','近端左角'][i]}
          className="absolute grid size-10 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center select-none"
          style={{left:x*100+'%',top:y*100+'%'}}
          onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={e=>{
            if(busy||!e.currentTarget.hasPointerCapture(e.pointerId))return
            const r=e.currentTarget.parentElement!.getBoundingClientRect()
            move(i,(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height)
          }}
          onKeyDown={e=>{
            if(!e.key.startsWith('Arrow'))return
            e.preventDefault()
            move(i,x+(e.key==='ArrowLeft'?-.01:e.key==='ArrowRight'?.01:0),y+(e.key==='ArrowUp'?-.01:e.key==='ArrowDown'?.01:0))
          }}>
          <span className="size-5 rounded-full border-2 border-white bg-forehand shadow-lg"/>
        </button>)}
      </div>
      <button className={pill} disabled={busy} onClick={()=>setCal(initial)}>重置默认底线视角</button>
      {!valid&&<p role="alert">请检查四角顺序，避免边线交叉或重叠。</p>}
      {busy&&<div role="status">{stage} · {progress}%<progress className="block w-full accent-forehand" max={100} value={progress}/></div>}
      <button disabled={busy||!ready||!valid} className={primary+' w-full'} onClick={analyze}>{busy?'分析中…':'开始 AI 分析'}</button>
    </>}
    {error&&<p role="alert" className="text-rose-300">{error}</p>}
  </Sheet>
}
