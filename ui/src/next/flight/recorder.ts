import { useEffect, useState } from 'react'
import { BASE } from '../../api'
import type { FramesResponse, Guardian, HistoryResponse, TdpInfo, Telemetry } from '../../types'
import { STALE_AFTER_MS, staleSeconds, unsampled } from '../../pages/shared'
import { watchHistory } from './snapshots'

export type Point = Telemetry & {
  at:number; requested?:number|null; limit?:number|null; guard?:boolean
  cpu?:number|null; gpu?:number|null
}
export type Clip = {at:number; points:Point[]; frames:FramesResponse|null; note:string}
type Power = {guardian:Guardian|null; info:TdpInfo|null}
type Load = {cpu:number|null; gpu:number|null}
const key='forge.flight.clips.v1'
export const go=(feature:string)=>window.dispatchEvent(new CustomEvent('forge-next',{detail:feature}))
export const current=(t:Telemetry|null):t is Telemetry=>!!t && !unsampled(t) && staleSeconds(t)==null
export const atEnd=<T,>(a:T[]):T|undefined=>a[a.length-1]

function restore():Clip[] {
  try {
    const saved=JSON.parse(localStorage.getItem(key)||'[]')
    if(Array.isArray(saved))return saved.filter(c=>Number.isFinite(c?.at)&&Array.isArray(c.points)&&c.points.length>0&&
      c.points.every((p:Point)=>Number.isFinite(p?.at))).slice(0,12)
  } catch { /* Keep capture available when storage is disabled. */ }
  return []
}

let points:Point[]=[]
let clips=restore()
let selected=clips[0]?.at
let busy=false
let notice=''
let lastPower:(Power & {at:number})|null=null
let load:(Load & {at:number})|null=null
const changed=()=>window.dispatchEvent(new Event('flight-data'))

export function useFlight() {
  const [,render]=useState(0)
  useEffect(()=>{
    const update=()=>render(i=>i+1)
    window.addEventListener('flight-data',update)
    return ()=>window.removeEventListener('flight-data',update)
  },[])
  const clip=clips.find(c=>c.at===selected)??clips[0]
  return {points,clips,clip,busy,notice,guardian:lastPower && Date.now()-lastPower.at<5000 ? lastPower.guardian:null}
}
export function selectClip(at:number){selected=at;changed()}
function save(next:Clip[],message:string){
  clips=next
  notice=message
  try{localStorage.setItem(key,JSON.stringify(clips))}
  catch{notice='Sin espacio local. Este cambio solo dura hasta cerrar la ventana.'}
  changed()
}
export function drop(at:number){save(clips.filter(c=>c.at!==at),'Captura eliminada.')}
export function annotate(at:number,note:string){
  save(clips.map(c=>c.at===at?{...c,note:note.trim().slice(0,100)}:c),'Nota guardada.')
}

async function request<T>(path:string):Promise<T|null>{
  try{
    const r=await fetch(BASE+path,{signal:AbortSignal.timeout(3500)})
    return r.ok?await r.json():null
  }catch{return null}
}
export async function capture(){
  if(busy)return
  const at=Date.now()
  if(at-(clips[0]?.at??0)<700)return
  busy=true
  notice='Reuniendo lecturas…'
  changed()
  const frozen=points.filter(p=>p.at>=at-60000 && p.at<=at)
  try{
    const [history,frames]=await Promise.all([request<HistoryResponse>('/history?minutes=1'),request<FramesResponse>('/frames')])
    const merged=new Map<number,Point>()
    for(const row of history?.samples??[]){
      if(row.unixMs>=at-60000 && row.unixMs<=at && row.snap)
        merged.set(row.unixMs,{...row.snap,at:row.unixMs})
    }
    for(const p of frozen)merged.set(p.at,p)
    const data=Array.from(merged.values()).sort((a,b)=>a.at-b.at)
    const latest=atEnd(data)
    if(!latest || at-latest.at>STALE_AFTER_MS){notice='Sin lectura reciente. No se guardó nada.';return}
    selected=at
    save([{at,points:data,frames:frames?.available?frames:null,note:''},...clips].slice(0,12),'Captura guardada.')
  } catch {notice='No se pudo leer la telemetría.'}
  finally {busy=false;changed()}
}

/** Use the existing main-window poll. Only a bookmark fetches frame intervals or fills gaps from the daemon. */
export function useRecorder(tele:Telemetry|null){
  useEffect(()=>{
    if(!current(tele))return
    const now=Date.now()
    const at=tele.sampledAtMs??(now-(tele.sampleAgeMs??0))
    const prev=atEnd(points)
    if(prev?.at===at)return
    if(prev && prev.at>at)points=[]
    const info=lastPower && now-lastPower.at<4000?lastPower:null
    const t=info?.info
    const valid=t?.verified && !t.writing && !t.stale && tele.tdpVerified!==false
    const usage=load && now-load.at<4000?load:null
    points=[...points.filter(p=>p.at>=at-60000).slice(-120),{...tele,at,guard:info?.guardian?.throttling,
      limit:valid?t.observedStapmW:null,requested:t?.intentStapmW??t?.stapmW,cpu:usage?.cpu,gpu:usage?.gpu}]
    changed()
  },[tele])
  useEffect(()=>{
    const power=(e:Event)=>{lastPower={...(e as CustomEvent<Power>).detail,at:Date.now()}}
    const usage=(e:Event)=>{load={...(e as CustomEvent<Load>).detail,at:Date.now()}}
    const mark=()=>{void capture()}
    const keydown=(e:KeyboardEvent)=>{
      if(e.ctrlKey&&e.shiftKey&&e.code==='KeyB'&&!e.repeat){e.preventDefault();mark()}
    }
    const stop=watchHistory()
    window.addEventListener('forge-load',usage)
    window.addEventListener('forge-power-sample',power)
    window.addEventListener('forge-capture',mark)
    window.addEventListener('keydown',keydown)
    return ()=>{
      stop()
      window.removeEventListener('forge-load',usage)
      window.removeEventListener('forge-power-sample',power)
      window.removeEventListener('forge-capture',mark)
      window.removeEventListener('keydown',keydown)
    }
  },[])
}
