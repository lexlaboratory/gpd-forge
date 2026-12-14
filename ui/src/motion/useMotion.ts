// GPD Forge — visual telemetry only. Never sends game inputs or writes to hardware.
import { useEffect, useRef, useState } from 'react'
import type { createConsole } from './console'

type Sample = {gx:number;gy:number;gz:number;ax:number;ay:number;az:number;timestampMs:number}
type Bridge = { __TAURI_INTERNALS__?: {invoke:(name:string)=>Promise<Sample|null>} }
type Vector = [number,number,number]
const zero = ():Vector => [0,0,0]
const defaults = {enabled:true, sensitivity:65, smoothing:20, X:false, Y:false, bias:zero()}
type Settings = typeof defaults
const key = (profile:string) => 'forge.motion.v1.'+profile

export function readSettings(profile:string):Settings {
  try {
    const s = JSON.parse(localStorage.getItem(key(profile)) || 'null')
    if(s && [s.enabled,s.X,s.Y].every(v=>typeof v==='boolean')
      && Number.isInteger(s.sensitivity) && s.sensitivity>=1 && s.sensitivity<=100
      && Number.isInteger(s.smoothing) && s.smoothing>=0 && s.smoothing<=100
      && Array.isArray(s.bias) && s.bias.length===3 && s.bias.every(Number.isFinite)) return s
  } catch { /* Browser storage may be unavailable. */ }
  return defaults
}

function valid(s:Sample|null):s is Sample {
  return !!s && Math.abs(Date.now()-s.timestampMs)<1000 && [s.timestampMs,s.gx,s.gy,s.gz,s.ax,s.ay,s.az].every(Number.isFinite)
}

// Estimate tilt from gravity on the GPD before sending it to a paired viewer.
// Gravity alone gives no heading. Ignore stale or strongly accelerated samples.
export function phonePose(raw:unknown):number[] {
  if(!raw || typeof raw!=='object') return []
  const {ax,ay,az,timestampMs}=raw as Sample
  if(![ax,ay,az,timestampMs].every(Number.isFinite) || Math.abs(Date.now()-timestampMs)>1000) return []
  const g=Math.hypot(ax,ay,az)
  if(g<.7 || g>1.3) return []
  const tilt=(v:number)=>Math.max(-.78,Math.min(.78,Math.asin(v/g)))
  return [tilt(-ay),tilt(ax),0]
}

export function useMotion(profile:string, settings:Settings, externalPose?:readonly number[]|null) {
  const stage = useRef<HTMLDivElement>(null)
  const [live,setLive] = useState(false)
  const [reduced,setReduced] = useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [feedback,setFeedback] = useState('')
  const [calibrating,setCalibrating] = useState(false)
  const config = useRef(settings)
  const bias = useRef(settings.bias)
  const calibration = useRef<Sample[]>([])
  const pose = useRef(zero())
  const target = useRef(zero())
  const repaint = useRef(()=>{})
  const visible = useRef(false)
  const [active,setActive] = useState(false)
  const enabled = settings.enabled

  useEffect(()=>{
    if(!externalPose || reduced || externalPose.length!==3 || !externalPose.every(Number.isFinite)) return
    const [x,y,z]=externalPose
    const bound=(angle:number,limit:number)=>Math.max(-limit,Math.min(angle,limit))
    pose.current=[bound(x,.78),bound(y,1.13),bound(z,.36)]
    target.current=[...pose.current]
    repaint.current()
  },[externalPose,reduced])

  useEffect(()=>{
    config.current=settings
    setFeedback('')
  },[settings])

  function center() {
    pose.current=zero()
    target.current=zero()
    repaint.current()
  }

  function drag(dx:number,dy:number) {
    const amount = settings.sensitivity/10000
    target.current[0] += dy*amount*(settings.X?-1:1)
    target.current[1] += dx*amount*(settings.Y?-1:1)
    target.current[0] = Math.max(-.78,Math.min(.78,target.current[0]))
    target.current[1] = Math.max(-1.13,Math.min(1.13,target.current[1]))
    pose.current=[...target.current]
    repaint.current()
  }

  function store() {
    try {
      localStorage.setItem(key(profile),JSON.stringify({...settings,bias:bias.current}))
      setFeedback('Ajustes guardados para este perfil.')
    } catch {setFeedback('No se pudieron guardar los ajustes en este dispositivo.')}
  }

  function calibrate() {
    calibration.current=[]
    setCalibrating(true)
    setFeedback('Deja el equipo quieto durante dos segundos.')
  }

  useEffect(()=>{
    const el = stage.current!
    const canvas = el.querySelector('canvas')!
    const art = canvas.parentElement!
    let model:ReturnType<typeof createConsole> | undefined
    let requested=false, disposed=false, intersecting=false
    const media=matchMedia('(prefers-reduced-motion: reduce)')
    const preference=()=>setReduced(media.matches)
    function draw() {
      if(!visible.current || disposed) return
      const [x,y,z]=pose.current
      if(model) {
        model.draw(art.clientWidth,art.clientHeight,x,y,z)
        art.dataset.render='3d'
        art.style.transform=''
      } else if (x||y||z) {
        art.style.transform='perspective(800px) rotateX('+(-x)+'rad) rotateY('+y+'rad) rotateZ('+(-z)+'rad)'
        if(requested) return
        requested=true
        void import('./console').then(({createConsole})=>{
          if(disposed) return
          const gl=canvas.getContext('webgl2',{alpha:true,antialias:true})
          if(!gl) return
          model=createConsole(canvas,gl)
          draw()
        }).catch(()=>{ /* Keep the offline preview on unsupported drivers. */ })
      } else art.style.transform=''
    }
    function visibility() {
      visible.current = !document.hidden && intersecting
      setActive(visible.current)
      draw()
    }
    const observer = new IntersectionObserver(entries=>{
      intersecting=entries[entries.length-1].isIntersecting
      visibility()
    })
    const resize = new ResizeObserver(draw)
    resize.observe(art)
    observer.observe(el)
    document.addEventListener('visibilitychange',visibility)
    media.addEventListener('change',preference)
    repaint.current=draw
    return ()=>{
      disposed=true
      observer.disconnect()
      resize.disconnect()
      document.removeEventListener('visibilitychange',visibility)
      media.removeEventListener('change',preference)
      model?.dispose()
    }
  },[])

  useEffect(()=>{
    const bridge=(window as Bridge).__TAURI_INTERNALS__
    if(!enabled || !active || !bridge) {
      setLive(false)
      setCalibrating(false)
      if(calibrating) setFeedback('Calibración interrumpida.')
      return
    }
    let done=false, timer=0, previous:Sample|null=null, lastFresh=performance.now()
    function lost() {
      if(calibrating) {
        setCalibrating(false)
        setFeedback('Calibración interrumpida. Sin señal.')
      }
      previous=null
      setLive(false)
    }
    function measure(s:Sample) {
      const samples=calibration.current
      const first=samples[0] || s
      if(s.timestampMs-first.timestampMs>4000 || Math.hypot(s.gx,s.gy,s.gz)>3 || Math.hypot(s.ax-first.ax,s.ay-first.ay,s.az-first.az)>.07) {
        setCalibrating(false)
        setFeedback('Se detectó movimiento. Intenta calibrar de nuevo.')
        return
      }
      samples.push(s)
      if(s.timestampMs-first.timestampMs>=2000 && samples.length>=20) {
        bias.current=(['gx','gy','gz'] as const).map(k=>samples.reduce((sum,v)=>sum+v[k],0)/samples.length) as Vector
        center()
        setCalibrating(false)
        setFeedback('Calibración lista. Guarda el perfil para conservarla.')
      }
    }
    // Screen coordinates in landscape. X across, Y up, Z toward viewer.
    // Integrate °/s using sensor time, with a deadband and bounded travel.
    // Gravity gates calibration. No absolute compass heading is inferred.
    function integrate(sample:Sample,dt:number) {
      const c=config.current
      const gain = c.sensitivity/65*Math.PI/180*dt
      const blend = 1-Math.exp(-dt/(.002+.34*c.smoothing/100))
      let changed=false
      for(const [i,rate] of [sample.gx,sample.gy,sample.gz].entries()) {
        const speed = rate-bias.current[i]
        const sign = (i===0 && c.X)||(i===1 && c.Y)?-1:1
        const prev=pose.current[i]
        const limit = i === 2 ? .36 : 1.15
        if(Math.abs(speed)>.25) target.current[i]=Math.max(-limit,Math.min(limit,target.current[i]+speed*gain*sign))
        const diff=target.current[i]-prev
        if(Math.abs(diff)>.0001) {
          pose.current[i]+=diff*blend
          changed=true
        }
      }
      if(changed) repaint.current()
    }
    async function poll() {
      if(done || !visible.current || !bridge) return
      const s=await bridge.invoke('motion_sample').catch(()=>null)
      if(done || !visible.current) return
      const now=performance.now()
      if(!valid(s)) lost()
      else if(previous && s.timestampMs===previous.timestampMs) {
        if(now-lastFresh>500) lost()
      } else {
        const dt=previous ? (s.timestampMs-previous.timestampMs)/1000 : 0
        lastFresh=now
        setLive(true)
        if(calibrating) measure(s)
        else if(!reduced && dt>0 && dt<.3) integrate(s,dt)
        previous=s
      }
      const interval = reduced && !calibrating ? 180 : 33
      timer=window.setTimeout(poll,previous ? interval : 1600)
    }
    void poll()
    return ()=>{ done=true; clearTimeout(timer) }
  },[enabled,active,calibrating,reduced])

  return {stage,live,reduced,feedback,calibrating,calibrate,center,drag,store}
}
