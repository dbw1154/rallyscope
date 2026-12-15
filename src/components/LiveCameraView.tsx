import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Bone, Route, SwitchCamera } from 'lucide-react'
import type { AnalysisSession, LiveAnalysisState } from '../types/analysis'
import { accent, hand, icon, phases, pill, primary } from './TopBar'

export interface LiveCameraViewProps {
  onBack:()=>void
  onSessionComplete:(session:AnalysisSession)=>void
  /** Respect canvas.dataset.showSkeleton and canvas.dataset.showTrajectory when drawing. */
  onProcessFrame:(video:HTMLVideoElement,overlayCanvas:HTMLCanvasElement,timestampMs:number)=>LiveAnalysisState
  onStartRecording:()=>void
  onStopRecording:(videoUrl?:string)=>AnalysisSession|null
  onOverlayChange?:(showSkeleton:boolean,showTrajectory:boolean)=>void
}

export function LiveCameraView(props:LiveCameraViewProps){
  const video=useRef<HTMLVideoElement>(null)
  const canvas=useRef<HTMLCanvasElement>(null)
  const recorder=useRef<MediaRecorder|null>(null)
  const recording=useRef(false)
  const callbacks=useRef(props)
  useEffect(()=>{callbacks.current=props})
  const [facing,setFacing]=useState<'environment'|'user'>('environment')
  const [attempt,setAttempt]=useState(0)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [ready,setReady]=useState(false)
  const [mode,setMode]=useState<'idle'|'recording'|'saving'>('idle')
  const [state,setState]=useState<LiveAnalysisState>()
  const [skeleton,setSkeleton]=useState(true)
  const [trajectory,setTrajectory]=useState(true)
  useEffect(()=>{
    const v=video.current!,overlay=canvas.current!
    let stream:MediaStream|undefined
    let cancelled=false,raf=0,last=0
    setReady(false);setState(undefined);setError('');setNotice('')
    function release(){
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach(t=>t.stop())
      if(v.srcObject===stream)v.srcObject=null
    }
    function frame(now:number){
      if(cancelled)return
      if(v.readyState>=2 && v.videoWidth){
        if(overlay.width!==v.videoWidth || overlay.height!==v.videoHeight){
          overlay.width=v.videoWidth
          overlay.height=v.videoHeight
        }
        try{
          const next=callbacks.current.onProcessFrame(v,overlay,now)
          if(now-last>=80){setState({...next});last=now}
        }catch{
          setNotice('无法处理当前画面，请检查模型加载状态或重新进入实时镜头。')
        }
      }
      raf=requestAnimationFrame(frame)
    }
    async function open(){
      if(!window.isSecureContext || !navigator.mediaDevices?.getUserMedia){
        setError('需要支持相机的安全浏览器。请使用 npm run dev:https 或部署到 HTTPS 后重新打开。')
        return
      }
      try{
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing}},audio:false})
        if(cancelled){release();return}
        v.srcObject=stream
        await v.play()
        if(cancelled)return
        setReady(true)
        raf=requestAnimationFrame(frame)
      }catch(e){
        release()
        if(!cancelled)setError(e instanceof DOMException && e.name==='NotAllowedError'
          ?'相机权限被拒绝。请在浏览器的网站权限和系统设置中允许访问相机，再重试。'
          :'无法打开镜头，请关闭占用相机的应用，检查设备后重试。')
      }
    }
    void open()
    return ()=>{
      cancelled=true
      const r=recorder.current
      if(r){
        r.onstop=null
        r.ondataavailable=null
        if(r.state!=='inactive')r.stop()
        recorder.current=null
      }
      release()
      if(recording.current){
        recording.current=false
        try { callbacks.current.onStopRecording() } catch { /* Best-effort cleanup. */ }
      }
    }
  },[facing,attempt])

  function finish(url?:string){
    recording.current=false
    recorder.current=null
    setMode('idle')
    try{
      const result=callbacks.current.onStopRecording(url)
      if(result){
        callbacks.current.onSessionComplete(url?{...result,videoUrl:result.videoUrl||url}:result)
        if(url && result.videoUrl && url!==result.videoUrl)URL.revokeObjectURL(url)
        return
      }
      setNotice('未识别到有效击球，请让全身和球场入镜后重新录制。')
    }catch{setNotice('生成报告失败，请重新录制。')}
    if(url)URL.revokeObjectURL(url)
  }
  function record(){
    if(recording.current){
      setMode('saving')
      const r=recorder.current
      if(r && r.state!=='inactive')r.stop()
      else finish()
      return
    }
    setNotice('')
    try{props.onStartRecording()}catch{setNotice('无法启动分析，请重新进入镜头。');return}
    recording.current=true
    setMode('recording')
    try{
      const r=new MediaRecorder(video.current!.srcObject as MediaStream)
      const chunks:Blob[]=[]
      r.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)}
      r.onstop=()=>{
        if(recorder.current===r)finish(chunks.length?URL.createObjectURL(new Blob(chunks,{type:r.mimeType||chunks[0].type})):undefined)
      }
      r.start(1000)
      recorder.current=r
    }catch{setNotice('浏览器不支持视频录制，本次仅保存分析数据。')}
  }

  const idle=mode==='idle'
  const color=accent(state?.currentShotType??'forehand')
  const hud='rounded-full bg-black/65 px-3 py-2 text-xs font-semibold backdrop-blur-md'
  return <main className="safe-area fixed inset-0 z-40 flex flex-col justify-between overflow-y-auto bg-bg text-white tabular-nums">
    <video className="absolute inset-0 size-full object-cover" ref={video} playsInline muted autoPlay/>
    <canvas className="pointer-events-none absolute inset-0 size-full object-cover" ref={canvas}
      data-show-skeleton={skeleton} data-show-trajectory={trajectory} hidden={!skeleton&&!trajectory}/>
    <div className="relative space-y-3 p-4">
      <div className="flex items-center justify-between">
        <button className={icon+' bg-black/60'} disabled={!idle} aria-label="返回" onClick={props.onBack}><ArrowLeft size={20}/></button>
        <span className={hud}>{idle?'实时镜头':'🔴 录制分析'} · {Math.round(state?.fps??0)} FPS</span>
        <button className={icon+' bg-black/60'} disabled={!idle} aria-label="翻转镜头" onClick={()=>setFacing(facing==='user'?'environment':'user')}><SwitchCamera size={20}/></button>
      </div>
      <div className="flex flex-wrap justify-between gap-2">
        <span className={hud}>当前阶段 <b style={{color}}>{state?.poseDetected?hand(state.currentShotType)+' · '+phases[state.currentPhase]:'等待入镜'}</b></span>
        <span className={hud}>已识别拍数 {state?.detectedShots??0}</span>
        <span className={hud}>实时球速 <b className="text-lg" style={{color}}>{state?.ballDetected?Math.round(state.liveSpeedKmh):'—'}</b> km/h</span>
      </div>
    </div>
    {error&&<div role="alert" className="relative mx-auto max-w-sm space-y-4 p-6 text-center text-sm">
      <p>{error}</p><button className={pill} onClick={()=>setAttempt(attempt+1)}>重试</button>
    </div>}
    <div className="relative mx-auto w-full max-w-md space-y-3 bg-gradient-to-t from-black/90 to-transparent p-4">
      {(notice||state?.recentTip)&&<div role="status" className={hud+' text-center'}>{notice||state?.recentTip}</div>}
      <div className="flex justify-center gap-2">
        <button aria-pressed={skeleton} className={pill+' aria-pressed:text-forehand'} onClick={()=>{setSkeleton(!skeleton);props.onOverlayChange?.(!skeleton,trajectory)}}><Bone size={16}/>骨骼叠加</button>
        <button aria-pressed={trajectory} className={pill+' aria-pressed:text-forehand'} onClick={()=>{setTrajectory(!trajectory);props.onOverlayChange?.(skeleton,!trajectory)}}><Route size={16}/>球路追踪</button>
      </div>
      <button disabled={!ready||mode==='saving'} className={primary+' h-14 w-full !text-base'} onClick={record}>
        <i className={'size-4 bg-red-600 '+(idle?'rounded-full':'rounded-sm')}/>
        {idle?'开始录制分析':mode==='saving'?'正在生成报告…':'停止并查看报告'}
      </button>
    </div>
  </main>
}
