import { useEffect, useState } from 'react'
import {
  exportSettings, getGuardian, getModeInfo, getTdp, getTelemetry, importSettings, setMode, setTdp,
} from '../../api'
import { FAN_LABEL, MODES, PRESET_LABEL, STALE_AFTER_MS } from '../../pages/shared'
import type { ModeId, SettingsExport } from '../../types'

export type Snapshot={at:number;name:string;data:SettingsExport;mode:ModeId;manual:number|null;stable?:boolean}
const archive='forge.flight.snapshots.v1'
const optIn='forge.flight.watch'
const interrupted='forge.flight.trial'
const notify=()=>window.dispatchEvent(new Event('flight-history'))
const valid=(mode:ModeId)=>MODES.some(m=>m.id===mode)
function read():Snapshot[]{
  try{
    const rows=JSON.parse(localStorage.getItem(archive)||'[]')
    if(Array.isArray(rows))return rows.filter(s=>Number.isFinite(s?.at)&&valid(s?.mode)&&s?.data?.modePresets).slice(0,24)
  }catch{/* Empty when storage is unavailable. */}
  return []
}
let snapshots=read()
let message=localStorage.getItem(interrupted)?'La prueba se interrumpió. Revisa el perfil y restaura el punto previo si procede.':''
let pending=false
let trial:{before:Snapshot;target:ModeId;due:number}|null=null
let working=false
let timer:number
let queued=false
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)

function write(rows:Snapshot[]){
  localStorage.setItem(archive,JSON.stringify(rows))
  snapshots=rows
  notify()
}
export function useSnapshots(){
  const [,refresh]=useState(0)
  useEffect(()=>{
    const update=()=>refresh(v=>v+1)
    window.addEventListener('flight-history',update)
    return ()=>window.removeEventListener('flight-history',update)
  },[])
  return {snapshots,message,pending,trial,watch:localStorage.getItem(optIn)==='1'}
}
export async function inspect(name:string):Promise<Snapshot>{
  const [data,mode,tdp]=await Promise.all([exportSettings(),getModeInfo(),getTdp()])
  if(!valid(mode.active)||!data.modePresets)throw Error('Datos incompletos.')
  return {at:Date.now(),name,data,mode:mode.active,manual:tdp.manualStapmW??null}
}
function remember(snapshot:Snapshot){
  // The most recent stable checkpoint survives eviction.
  const pinned=snapshots.find(s=>s.stable)
  const rows=[snapshot,...snapshots].slice(0,24)
  if(pinned&&!rows.includes(pinned))rows[23]=pinned
  write(rows)
}
export function bookmark(name:string){
  return run(async()=>{
    remember(await inspect(name.trim().slice(0,60)||'Punto manual'))
    return 'Punto guardado en este equipo.'
  })
}
export function toggleWatch(enabled:boolean){
  return run(async()=>{
    if(enabled)remember(await inspect('Inicio del historial'))
    localStorage.setItem(optIn,enabled?'1':'0')
    return enabled?'Historial activo.':'Historial en pausa.'
  })
}
export function pin(snapshot:Snapshot){
  return run(async()=>{
    write(snapshots.map(s=>({...s,stable:s===snapshot})))
    return 'Punto estable actualizado.'
  })
}
export function remove(snapshot:Snapshot){
  return run(async()=>{write(snapshots.filter(s=>s!==snapshot));return 'Punto eliminado.'})
}

async function run(task:()=>Promise<string>){
  if(pending)return
  pending=true;notify()
  try{message=await task()}
  catch(error){message=error instanceof Error?error.message:'No se pudo completar el cambio.'}
  finally{pending=false;notify();if(queued)schedule()}
}
async function protectedMode(){
  const [guard,tele,mode,tdp]=await Promise.all([getGuardian(),getTelemetry(),getModeInfo(),getTdp()])
  if(!guard.enabled||!guard.autoThrottle||guard.throttling||!Number.isFinite(guard.tempThrottleC)||tele.cpuTempC==null||!Number.isFinite(tele.cpuTempC)||
    tele.cpuTempC>=guard.tempThrottleC||tele.sampledAtMs==null||tele.sampleAgeMs==null||
    !Number.isFinite(tele.sampleAgeMs)||tele.sampleAgeMs<0||tele.sampleAgeMs>STALE_AFTER_MS||mode.auto||mode.decidedBy||tdp.writing||tdp.stale)
    throw Error('Cambio bloqueado. Revisa la lectura térmica, el guardián activo y el control manual.')
  return {mode:mode.active,manual:tdp.manualStapmW}
}
export function differences(a:Snapshot,b:Snapshot){
  const describe=(s:Snapshot):Record<string,string>=>{
    const {data:d}=s
    const rows:Record<string,string>={
      Perfil:PRESET_LABEL[s.mode],
      'TDP manual':s.manual==null?'Según perfil':s.manual+' W',
      Brillo:d.brightness==null?'Sin lectura':d.brightness+' %',
      Ventilación:FAN_LABEL[d.fanMode]??d.fanMode,
      'Curva y PWM':JSON.stringify([d.fanCurve,d.fanManualDuty]),
      Alimentación:(d.powerSource.enabled?'Activa':'Pausada')+' · batería '+(PRESET_LABEL[d.powerSource.onBatteryMode]??'—')+' · corriente '+(PRESET_LABEL[d.powerSource.onAcMode]??'—'),
    }
    for(const [key,p] of Object.entries(d.modePresets))rows[PRESET_LABEL[key]??key]=
      [p.stapmW,p.fastW,p.slowW].join(' / ')+' W · '+p.tctlC+' °C'
    return rows
  }
  const x=describe(a),y=describe(b)
  return [...new Set([...Object.keys(x),...Object.keys(y)])].filter(k=>x[k]!==y[k]).map(k=>[k,x[k]??'—',y[k]??'—'])
}
export function restore(target:Snapshot,compared:Snapshot){
  return run(async()=>{
    if(trial||!valid(target.mode))throw Error('Termina la prueba antes de restaurar.')
    const before=await inspect('Antes de restaurar')
    if(differences(before,compared).length)throw Error('Los ajustes cambiaron. Vuelve a comparar.')
    const state=await protectedMode()
    if(state.mode!==before.mode||state.manual!==before.manual)throw Error('El perfil cambió. Vuelve a comparar.')
    const t=target.data,b=before.data
    const patch:Partial<SettingsExport>={}
    if(!same(t.modePresets,b.modePresets))patch.modePresets=t.modePresets
    if(!same(t.powerSource,b.powerSource))patch.powerSource=t.powerSource
    if(t.brightness!=null&&t.brightness!==b.brightness)patch.brightness=t.brightness
    if(!same([t.fanMode,t.fanCurve,t.fanManualDuty],[b.fanMode,b.fanCurve,b.fanManualDuty])){
      patch.fanMode=t.fanMode;patch.fanManualDuty=t.fanManualDuty;patch.fanCurve=t.fanCurve
    }
    if(target.manual!=null&&(!Number.isInteger(target.manual)||target.manual<5||target.manual>40))throw Error('Límite no válido.')
    remember(before)
    working=true
    try{
      if(Object.keys(patch).length)await importSettings(patch)
      if(target.mode!==before.mode||patch.modePresets||target.manual==null&&before.manual!=null){
        const live=await protectedMode()
        if(live.mode!==before.mode&&live.mode!==target.mode)throw Error('Cambió el perfil durante la restauración.')
        if(await setMode(target.mode)!==target.mode)throw Error('Perfil rechazado.')
      }
      if(target.manual!=null&&target.manual!==(await protectedMode()).manual){
        const result=await setTdp(target.manual)
        if(!result.verified||result.observed!==target.manual)throw Error('Potencia sin verificar.')
      }
      const after=await inspect('Tras restaurar')
      if(differences(target,after).length)throw Error('Quedan diferencias. Compara los ajustes actuales.')
      remember(after)
      localStorage.removeItem(interrupted)
      return 'Ajustes restaurados y comprobados.'
    }catch(e){throw Error('Restauración parcial o fallida. '+(e instanceof Error?e.message:'Revisa el estado.'))}
    finally{working=false}
  })
}

function clearTrial(){
  clearTimeout(timer)
  trial=null
  localStorage.removeItem(interrupted)
}
export function finishTrial(keep=false){
  if(pending&&trial){timer=window.setTimeout(()=>finishTrial(keep),500);return}
  return run(async()=>{
    const t=trial
    if(!t||keep){clearTrial();return 'Se conserva el perfil actual.'}
    clearTimeout(timer)
    trial=null
    working=true
    try{
      const state=await protectedMode()
      if(state.mode!==t.target||state.manual!=null)throw Error('Se detectó otro ajuste.')
      if(await setMode(t.before.mode)!==t.before.mode)throw Error('El servicio rechazó el perfil anterior.')
      clearTrial()
      return 'Prueba finalizada. Volviste a '+PRESET_LABEL[t.before.mode]+'.'
    }catch(e){throw Error('Sin restauración automática. Revisa el perfil. '+(e instanceof Error?e.message:''))}
    finally{working=false}
  })
}
export function tryProfile(target:ModeId){
  return run(async()=>{
    if(trial||!valid(target)||target==='standby')throw Error('Elige otro perfil.')
    const before=await inspect('Antes de la prueba')
    const state=await protectedMode()
    if(state.mode===target||before.mode!==state.mode||state.manual!=null||before.manual!=null||state.mode==='standby')
      throw Error('Usa otro perfil, sin límite manual ni reposo.')
    remember(before)
    localStorage.setItem(interrupted,String(before.at))
    working=true
    try{
      if(await setMode(target)!==target)throw Error('El servicio rechazó el cambio.')
      trial={before,target,due:Date.now()+300000}
      timer=window.setTimeout(()=>finishTrial(),300000)
      return 'Prueba activa. Mantén Forge abierto.'
    }finally{working=false}
  })
}
let delay:number
function schedule(){
  clearTimeout(delay)
  if(localStorage.getItem(optIn)!=='1'){queued=false;return}
  queued=true
  delay=window.setTimeout(()=>{
    if(pending)return
    queued=false
    void run(async()=>{
      const next=await inspect('Cambio de configuración')
      if(!snapshots.length||differences(next,snapshots[0]).length)remember(next)
      return message
    })
  },450)
}
export function watchHistory(){
  const changed=(path:string)=>{
    if(working||typeof path!=='string'||!/^\/(mode|profiles|display|fan|settings|power-source|tdp)(\/|$)/.test(path))return
    if(trial){
      clearTrial()
      message='Se canceló el retorno de la prueba por un cambio de configuración.'
      notify()
    }
    schedule()
  }
  const handler=(e:Event)=>changed((e as CustomEvent<string>).detail)
  window.addEventListener('forge-mutated',handler)
  return ()=>{clearTimeout(delay);window.removeEventListener('forge-mutated',handler)}
}
