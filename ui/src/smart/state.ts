import { useEffect, useRef, useState } from 'react'
import type { Guardian, ModeId, TdpInfo, Telemetry } from '../types'
import { getGuardian, getTdp } from '../api'
import { cpuBand } from '../cpuBand'
import { PRESET_LABEL, STALE_AFTER_MS, unsampled } from '../pages/shared'
import { drawIcon, type IconFrame } from './art'

const metrics = {temp:'CPU °C', watts:'APU W', tdp:'TDP W', fps:'FPS', battery:'Batería %'}
type Metric = keyof typeof metrics
export type SmartSettings = {
  style:'auto'|IconFrame['style']; metric:Metric; rotate:boolean; animate:boolean; hover:boolean
}
export type Peek = {
  frame:IconFrame; temp:string; tdp:string; watts:string; fan:string
  profile:string; status:string; metric:string
}
const key='forge.smart.v1'
const channel='forge-smart-tray'
const defaults:SmartSettings={style:'auto',metric:'temp',rotate:false,animate:true,hover:true}

function read():SmartSettings {
  try {
    const s=JSON.parse(localStorage.getItem(key) || 'null')
    if(s && ['auto','nilo','pulse','core'].includes(s.style) && Object.keys(metrics).includes(s.metric)
       && [s.hover,s.animate,s.rotate].every(v=>typeof v==='boolean')) return s
  } catch { /* A damaged preference should not break the shell. */ }
  return defaults
}
export function useSmartSettings():[SmartSettings,(patch:Partial<SmartSettings>)=>void] {
  const [value,set]=useState(read)
  useEffect(()=>{
    const reload=()=>set(read())
    window.addEventListener(key,reload)
    window.addEventListener('storage',reload)
    return ()=>{window.removeEventListener(key,reload);window.removeEventListener('storage',reload)}
  },[])
  return [value,patch=>{
    const next={...value,...patch}
    localStorage.setItem(key,JSON.stringify(next))
    window.dispatchEvent(new Event(key))
  }]
}
type Mood=IconFrame['mood']
const colors:Record<Mood,string>={
  offline:'#9daabb', guard:'#ff3659', hot:'#ff5b56', warm:'#ffbb39',
  idle:'#4bfad8', battery:'#68f49b', sleep:'#ad9cff', game:'#40aaff',
}
const profileColors: Record<ModeId,string> = {
  battery:'#56ffc3','gaming-battery':'#43dbea',windows:'#45adff',gaming:'#b08aff',ai:'#ffa961',standby:'#859bff',
}
const valid=(n:number|null|undefined):number|null=>Number.isFinite(n)?n!:null
const format=(n:number|null,unit:string,digits=0)=> (n==null?'--':n.toFixed(digits))+' '+unit
const limit=(info:TdpInfo|null,t:Telemetry|null)=> !t || !info?.verified || info.stale || info.writing || t.tdpVerified===false ?
  null : valid(info.observedStapmW)
const order=Object.keys(metrics) as Metric[]

export function describeIcon(s:SmartSettings,t:Telemetry|null,mode:ModeId,game:boolean,
  guardian:Guardian|null,tdp:number|null,recent:boolean,index:number):Peek {
  const temp=valid(t?.cpuTempC),watts=valid(t?.packageW),fan=valid(t?.fanRpm)
  const {band,label}=cpuBand(temp,guardian)
  const hot=band==='critical'||band==='high'
  const gaming=game || mode==='gaming' || mode==='gaming-battery'
  const mood:Mood=!t?'offline':guardian?.throttling?'guard':temp==null?'offline':hot?'hot':
    band==='warm'?'warm':mode==='standby'?'sleep':gaming?'game':
    mode==='battery'||(t.acKnown!==false && t.acConnected===false)?'battery':'idle'
  const style=s.style!=='auto'?s.style:mood==='guard'||mood==='offline'?'nilo':
    hot?'pulse':recent && tdp!=null?'core':gaming?'pulse':'nilo'
  const metric=s.style==='pulse'?order[(order.indexOf(s.metric)+(s.rotate?index:0))%order.length]:'temp'
  const data={temp,watts,tdp,fps:valid(t?.fps),battery:valid(t?.batteryPct)}
  const number=data[metric]
  const unavailable=style==='core'?tdp==null:style==='pulse'?number==null:!t
  const accent=unavailable?colors.offline:hot||mood==='guard'||mood==='offline'?colors[mood]:
    style==='core'?profileColors[mode] : style==='pulse' && band==='normal'?colors.idle:colors[mood]
  const frame:IconFrame={style,mood:unavailable?'offline':mood,accent,
    value:style==='pulse' && number!=null?String(Math.min(999,Math.round(number))):'--',
    fraction:style==='core' && tdp!=null?Math.max(0,Math.min(1,tdp/40)):0}
  return {frame,temp:format(temp,'°C'),tdp:format(tdp,'W'),watts:format(watts,'W',1),fan:format(fan,'RPM'),
    profile:t?PRESET_LABEL[mode]:'Sin señal',
    status:!t?'Sin datos':guardian?.throttling?'Protección':label,
    metric:style==='pulse'?metrics[metric]:style==='core'?'TDP':'Nilo'}
}
const offline=describeIcon(defaults,null,'windows',false,null,null,false,0)
type Payload={data:Peek;expires:number}
interface Bridge { invoke:(name:string,args:unknown)=>Promise<unknown> }

export function usePeek():Peek {
  const [value,set]=useState(offline)
  useEffect(()=>{
    const bus=new BroadcastChannel(channel)
    let timer=0
    const show=()=>bus.postMessage('read')
    const hide=()=>{clearTimeout(timer);set(offline)}
    bus.onmessage=({data:msg}:{data:Payload})=>{
      if (!msg?.data || msg.expires<=Date.now()) return
      clearTimeout(timer)
      set(msg.data)
      timer=window.setTimeout(hide,msg.expires-Date.now())
    }
    window.addEventListener('forge-peek-show',show)
    window.addEventListener('forge-peek-hide',hide)
    show()
    return ()=>{clearTimeout(timer);bus.close();window.removeEventListener('forge-peek-show',show);window.removeEventListener('forge-peek-hide',hide)}
  },[])
  return value
}

export function useSmartTray(tele:Telemetry|null,mode:ModeId,game:boolean) {
  const [settings]=useSmartSettings()
  const ref=useRef({tele,mode,game,settings,time:Date.now()})
  const refresh=useRef(()=>{})
  useEffect(()=>{
    const time=tele===ref.current.tele?ref.current.time:Date.now()
    ref.current={tele,mode,game,settings,time}
    refresh.current()
  },[tele,mode,game,settings])

  useEffect(()=>{
    const bridge=(window as Window & {__TAURI_INTERNALS__?:Bridge}).__TAURI_INTERNALS__
    if(!bridge) return
    const bus=new BroadcastChannel(channel)
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=32
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!
    const reduced=matchMedia('(prefers-reduced-motion: reduce)')
    let disposed=false, pending=false, lastPoll=0, previous='', transient=0
    let recentUntil=0, effectUntil=0, nextBlink=Date.now()+12000
    let effect:IconFrame['effect']
    let prevLimit:number|null=null, prevMode:ModeId|null=null, plugged:boolean|undefined
    let guardian:Guardian|null=null, info:TdpInfo|null=null
    let latest:Payload|undefined, lastPost=0
    let rotationStart=Date.now(), rotationKey=''
    function render(){
      if(disposed) return
      const now=Date.now()
      const {tele,mode,game,settings:s,time}=ref.current
      const expires=time+STALE_AFTER_MS-(tele?.sampleAgeMs??0)
      const t=tele && !unsampled(tele) && expires>now ? tele:null
      const current=limit(info,t)
      const ac=t?.acKnown===false?undefined:t?.acConnected
      if(current!=null && prevLimit!=null && current!==prevLimit) recentUntil=now+3000
      if(current!=null) prevLimit=current
      if(!t){prevLimit=null;recentUntil=0}
      const rot=s.style+s.metric+s.rotate
      if(rotationKey!==rot){rotationKey=rot;rotationStart=now}
      const data=describeIcon(s,t,mode,game,guardian,current,recentUntil>now,Math.floor((now-rotationStart)/5000))
      if(s.animate && !reduced.matches && t && data.frame.mood!=='offline'){
        if(ac && plugged===false){effect='charge';effectUntil=now+750}
        else if(prevMode && prevMode!==mode){effect='flash';effectUntil=now+450}
        else if(now>=nextBlink && data.frame.style==='nilo' && data.frame.mood!=='guard'){
          effect='blink';effectUntil=now+145;nextBlink=now+14000
        }
        if(effectUntil>now)data.frame.effect=effect
      }
      prevMode=mode
      plugged=ac
      clearTimeout(transient)
      if(effectUntil>now)transient=window.setTimeout(render,effectUntil-now+5)
      const signature=JSON.stringify([data.frame,s.hover])
      if(signature!==previous){
        previous=signature
        drawIcon(canvas,data.frame)
        const rgba=Array.from(ctx.getImageData(0,0,32,32).data)
        void bridge!.invoke('smart_icon',{rgba,hover:s.hover}).catch(()=>{previous=''})
      }
      if(!latest || JSON.stringify(latest.data)!==JSON.stringify(data) || now-lastPost>=950){
        latest={data,expires:t?expires:now+2000}
        lastPost=now
        bus.postMessage(latest)
      }
    }
    function poll(){
      render()
      if(pending || Date.now()-lastPoll<1800)return
      pending=true
      lastPoll=Date.now()
      void Promise.all([getGuardian().catch(()=>null),getTdp().catch(()=>null)]).then(([g,i])=>{
        guardian=g;info=i;pending=false;render()
        if(!disposed)window.dispatchEvent(new CustomEvent('forge-power-sample',{detail:{guardian,info}}))
      })
    }
    refresh.current=render
    bus.onmessage=e=>{if(e.data==='read'){render();if(latest)bus.postMessage(latest)}}
    window.addEventListener('forge-tray-poll',poll)
    const timer=setInterval(poll,1000)
    poll()
    return ()=>{disposed=true;refresh.current=()=>{};window.removeEventListener('forge-tray-poll',poll)
      clearInterval(timer);clearTimeout(transient);bus.close()}
  },[])
}
