import { getFan, getFrames, getGpuDesired, getGuardian, getMode, getTdp, getTelemetry } from '../../api'
import { normalizeMatch, isNonGamePresenter } from '../../gameProfile'
import { STALE_AFTER_MS, unsampled } from '../../pages/shared'
import type { Run } from './math'

const key='forge.lab.v1'
export function runs():Run[]{
  try{
    const parsed=JSON.parse(localStorage.getItem(key)??'[]')
    return Array.isArray(parsed) ? parsed.filter((r:Run)=>r && typeof r.app==='string' && typeof r.scene==='string'
      && typeof r.fan==='string' && typeof r.mode==='string' && typeof r.ac==='boolean'
      && [r.at,r.w,r.pkg,r.fps,r.cpu].every(Number.isFinite) && r.pkg>0 && r.fps>0 &&
      (r.drain==null || Number.isFinite(r.drain)) && (r.rpm==null || Number.isFinite(r.rpm))
      && (r.low==null || Number.isFinite(r.low)) && (r.cap==null || Number.isFinite(r.cap))) : []
  }catch{return []}
}
export function saveRuns(data:Run[]){
  try{localStorage.setItem(key,JSON.stringify(data.slice(0,300)))}
  catch{throw Error('No hay espacio local para guardar la medición.')}
}

export async function safeSnapshot(){
  const start=Date.now()
  const [tele,g,tdp]=await Promise.all([getTelemetry(),getGuardian(),getTdp()])
  if(!g.enabled || !g.autoThrottle || g.throttling || !Number.isFinite(g.tempThrottleC)
      || tele.cpuTempC==null || !Number.isFinite(tele.cpuTempC) || tele.cpuTempC>=g.tempThrottleC)
    throw Error('Revisa la protección térmica activa y la temperatura de la CPU antes de continuar.')
  if(unsampled(tele) || tele.sampleAgeMs==null || tele.sampleAgeMs+Date.now()-start>STALE_AFTER_MS ||
      tele.acKnown===false || tele.tdpVerified===false || tdp.stale || tdp.writing || !tdp.verified ||
      ['panic','thermal-guardian','charge-guard','tuner','auto-fps'].includes(tdp.owner??'') ||
      tdp.observedStapmW==null || !Number.isFinite(tdp.observedStapmW))
    throw Error('Se necesita telemetría reciente y un TDP verificado sin otros controles activos.')
  return {tele,w:Math.round(tdp.observedStapmW),cpu:tele.cpuTempC}
}

async function tick(){
  const [snapshot,frames]=await Promise.all([safeSnapshot(),getFrames()])
  if(!frames.available || !frames.process || isNonGamePresenter(frames.process))throw Error('Vuelve al juego y mantén activa la escena de prueba.')
  return {...snapshot,app:normalizeMatch(frames.process),metrics:frames.metrics}
}
async function config(){
  const [fan,mode,desired]=await Promise.all([getFan(),getMode(),getGpuDesired()])
  return {fan,mode,cap:desired.frameCapFps}
}

const mean=(values:number[])=>values.reduce((sum,v)=>sum+v,0)/values.length
// Give the player 8 seconds to return to the game. Discard the first 10s of
// the rolling frame probe before collecting two independent 10s windows.
export async function measure(scene:string,signal:AbortSignal,progress:(s:string)=>void):Promise<Run>{
  const pause=async()=>{
    await new Promise<void>(resolve=>setTimeout(resolve,1000))
    signal.throwIfAborted()
  }
  for(let i=8;i>0;i--){
    progress('Regresa al juego en '+i+' s')
    await pause()
  }
  const attrs=await config()
  const first=await tick()
  const ac=first.tele.acConnected
  const samples:typeof first[]=[]
  const windows:NonNullable<typeof first.metrics>[]=[]
  let prev=Date.now(),lastWindow=prev,lastSample=first.tele.sampledAtMs
  while(windows.length<2){
    progress((samples.length?'Midiendo ':'Estabilizando ')+first.app+' · '+windows.length+' / 2')
    await pause()
    const row=await tick()
    signal.throwIfAborted()
    const now=Date.now()
    if(now-prev>3500 || row.app!==first.app || row.w!==first.w || row.tele.acConnected!==ac)
      throw Error('Cambió el juego, la potencia o la alimentación, o se interrumpieron los datos. Repite la prueba.')
    prev=now
    if(samples.length && row.tele.sampledAtMs!==lastSample)samples.push(row)
    lastSample=row.tele.sampledAtMs
    if(now-lastWindow<10000)continue
    lastWindow=now
    if(!samples.length){samples.push(row);continue}
    const m=row.metrics
    if(!m || m.spanSeconds<8 || !(m.fpsAvg>0))throw Error('Faltan fotogramas. Repite la escena sin abrir menús.')
    windows.push(m)
  }
  const after=await config()
  signal.throwIfAborted()
  if(JSON.stringify(attrs)!==JSON.stringify(after))throw Error('Cambió el perfil, el ventilador o el límite de FPS. Repite la prueba.')
  const readings=(field:'packageW'|'fanRpm'|'dischargeW')=>samples.map(s=>s.tele[field]).filter((v):v is number=>v!=null && Number.isFinite(v))
  const pkg=readings('packageW')
  if(samples.length<12 || pkg.length<12 || mean(pkg)<=0)throw Error('No hay suficientes lecturas de consumo.')
  const rpm=readings('fanRpm'),drain=readings('dischargeW')
  return {...attrs,app:first.app,scene,ac,at:Date.now(),w:first.w,pkg:mean(pkg),
    cpu:Math.max(...samples.map(s=>s.cpu)),rpm:rpm.length===samples.length?Math.max(...rpm):null,
    drain:!ac && drain.length===samples.length && drain.every(v=>v>0)?mean(drain):null,
    fps:mean(windows.map(w=>w.fpsAvg)),low:Math.min(...windows.map(w=>w.fps1PctLow))}
}
