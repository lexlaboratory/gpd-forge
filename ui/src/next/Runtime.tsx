import {useEffect,useRef,useState} from 'react'
import {getGuardian,getTdp,getTelemetry,setFan,setMode,setTdp} from '../api'
import type {Telemetry,ModeId,Guardian,TdpInfo} from '../types'
import {PRESET_LABEL,staleSeconds,unsampled} from '../pages/shared'
import {phonePose} from '../motion/useMotion'
import {actions,bus,island,link,native,readPrefs,state,update,type Tick,type Reading,type Layout} from './bridge'
import {valid} from './Studio'

export function useLink(){
 const [v,set]=useState(state)
 useEffect(()=>{const cb=()=>set(state);bus.addEventListener('change',cb);cb();return()=>bus.removeEventListener('change',cb)},[])
 return v
}
const fresh=(t:Telemetry|null)=>!!t&&!staleSeconds(t)&&!unsampled(t)
async function apply(id:string){
 const [t,g,d]=await Promise.all([getTelemetry(),getGuardian(),getTdp()])
 if(!fresh(t)||g.throttling||d.writing||d.stale||!actions[id]||!state.session?.control||state.tick?.request!==id)throw Error()
 if(id==='+1'||id==='-1'){
  const w=d.observedStapmW
  if(!d.verified||t.tdpVerified===false||w==null||w+Number(id)<5||w+Number(id)>40)throw Error()
  const result=await setTdp(w+Number(id))
  return result.verified&&result.observed===w+Number(id)
 }
 if(['Auto','Balanced','Quiet','Aggressive'].includes(id))return await setFan(id)===id
 return await setMode(id as ModeId)===id
}
const deskKey='forge.desks'
export const signature=(layout:Layout)=>layout.screens.slice().sort().join(' · ')
export function saved(){
 try{return JSON.parse(localStorage.getItem(deskKey)||'{}') as Record<string,Layout['items']>}catch{return {}}
}
export function saveLayout(l:Layout){const all=saved();all[signature(l)]=l.items;localStorage.setItem(deskKey,JSON.stringify(all))}
export async function restoreLayout(l:Layout){
 const items=saved()[signature(l)]
 if(!items)return
 for(const id of ['ghost','pet','cpu','watts','battery','fps','fan']){
 if(!!items[id]!==!!l.items[id])await island('toggle',id,readPrefs().pass)
 if(items[id])await island('position',id,items[id])
 }
}
export function Runtime({tele,mode,navigate}:{tele:Telemetry|null;mode:ModeId;navigate:(p:string)=>void}){
 const {session,tick}=useLink()
 const result=useRef(''),running=useRef(false)
 const [busy,setBusy]=useState(false)
 const current=useRef({tele,mode,at:Date.now()})
 const nav=useRef(navigate)
 nav.current=navigate
 useEffect(()=>{current.current={tele,mode,at:tele===current.current.tele?current.current.at:Date.now()}},[tele,mode])
 useEffect(()=>{
  let power:{guardian:Guardian|null;info:TdpInfo|null}|undefined
  const sample=(e:Event)=>{power=(e as CustomEvent).detail}
  const bc=new BroadcastChannel('forge-mutated')
  bc.onmessage=e=>window.dispatchEvent(new CustomEvent('forge-mutated',{detail:e.data}))
  const jump=(e:Event)=>{
   const id=(e as CustomEvent<string>).detail
   if(id==='capture')window.dispatchEvent(new Event('forge-capture'))
   else if(valid(id))window.dispatchEvent(new CustomEvent('forge-next',{detail:id}))
   else nav.current(id)
  }
  window.addEventListener('forge-island',jump)
  window.addEventListener('forge-power-sample',sample)
  let stopped=false,waiting=false,last='',checking=false
  async function check(){
   if(!native||checking)return
   checking=true
   try{
    const layout=await island('status'),sig=signature(layout)
    if(!stopped&&sig!==last&&localStorage.getItem('forge.autodock')==='1'&&saved()[sig])await restoreLayout(layout)
    last=sig
   }catch{/* screen changing */}finally{checking=false}
  }
  let testing=false
  const chord=(initial=false)=>{
    const now=!!document.querySelector('[data-pad-testing]')
    if(native&&(initial||now!==testing))void island('chord',now?'testing':readPrefs().chord).catch(()=>{})
    testing=now
  }
  const observer=new MutationObserver(()=>chord())
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-pad-testing']})
  chord(true)
  void check()
  const dock=setInterval(check,5000)
  async function send(){
   if(!native||!state.session||waiting)return
   waiting=true
   const s=state.session
   try{
    const {tele:t,mode:m,at}=current.current
    const pose=state.tick?.paired?phonePose(await native.invoke('motion_sample',{}).catch(()=>null)):[]
    const d=power?.info,g=power?.guardian
    const reading:Reading|null=t&&fresh(t)&&Date.now()-at+(t.sampleAgeMs||0)<3000?{
     cpu:t.cpuTempC,watts:t.packageW,fan:t.fanRpm,fps:t.fps,battery:t.batteryPct,mode:PRESET_LABEL[m],pose,
     tdp:d?.verified&&!d.stale&&!d.writing&&t.tdpVerified!==false?d.observedStapmW:null,
     warning:g?.throttling?'Protección térmica':g&&t.cpuTempC!=null&&t.cpuTempC>=g.tempThrottleC?'Temperatura alta':''
    }:null
    if(stopped||s!==state.session)return
    const r=result.current
    const next=await link<Tick|null>('tick',{reading,result:r||null})
    if(stopped||s!==state.session)return
    if(r)result.current=''
    update({session:next?s:null,tick:next})
   }catch{if(state.session===s){void link('stop').catch(()=>{});update({session:null,tick:null})}}
   finally{waiting=false}
  }
  const timer=setInterval(send,500)
  window.addEventListener('forge-tray-poll',send)
  return()=>{stopped=true;observer.disconnect();bc.close();clearInterval(timer);clearInterval(dock);window.removeEventListener('forge-tray-poll',send);window.removeEventListener('forge-island',jump);window.removeEventListener('forge-power-sample',sample)}
 },[])
 async function confirm(yes:boolean){
  if(!tick?.request||running.current||!session||state.session!==session||result.current)return
  running.current=true;setBusy(true)
  try{result.current=!yes?'Rechazado':await apply(tick.request)?'Confirmado':'Sin verificar'}
  catch{result.current='Cambio bloqueado o sin verificar'}
  finally{running.current=false;setBusy(false)}
 }
 return session?<aside className="st-entry" role="status"><b>Forge Link · {tick?.paired?'Conectado':'Vinculando'}</b>
 {tick?.request&&<><span>Solicitud · {actions[tick.request]}</span><button disabled={busy} onClick={()=>confirm(true)}>Confirmar</button><button disabled={busy} onClick={()=>confirm(false)}>Rechazar</button></>}
 <button disabled={busy} onClick={async()=>{await link('stop');result.current='';update({session:null,tick:null})}}>Desconectar</button></aside>:null
}
