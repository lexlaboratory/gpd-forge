import {createRoot} from 'react-dom/client'
import {useCallback,useEffect,useState,useRef} from 'react'
import {getTelemetry} from '../api'
import {staleSeconds,unsampled} from '../pages/shared'
import {CrystalIcon} from '../components/CrystalIcon'
import {drawIcon} from '../smart/art'
import {island,metrics,readPrefs,wheel} from './bridge'
import type {Telemetry} from '../types'
import './island.css'
const id=new URLSearchParams(location.search).get('id')||'compass'
function cmd(action:string,target=''){void island(action,target).catch(()=>{})}
const icons:Record<string,string>={power:'bolt',fan:'speed',profiles:'profiles',motion:'motion',capture:'shield',display:'display',ghost:'chart',box:'hardware',input:'console',lab:'rocket',sense:'temp',thermal:'cpu',mission:'battery',sessions:'sessions',nilo:'moon',widgets:'sliders'}
const sub:Record<string,string[]>={
 power:['power','lab','mission','silent'],fan:['fan','sense','thermal','silent'],
 profiles:['profiles','passport','time','challenges'],display:['display','volume','ghost','dock'],
 volume:['up','mute','down','display'],ghost:['ghost','widgets','pet','dock']
}
Object.assign(icons,{volume:'sliders',up:'rocket',down:'leaf',mute:'moon',silent:'moon',passport:'games',time:'sessions',challenges:'rocket',dock:'plug',pet:'bolt'})
const titles:Record<string,string>={...wheel,up:'Subir',down:'Bajar',mute:'Silenciar',silent:'Silencio',passport:'Passport',time:'Restaurar',challenges:'Retos',dock:'Dock',pet:'Mascota'}
function Compass(){
 const [index,set]=useState(0)
 const [prefs,update]=useState(readPrefs)
 const chosen=useRef(0)
 function select(i:number){chosen.current=i;set(i)}
 const [section,enter]=useState('')
 const list=sub[section]||prefs.picks
 const back=useCallback(()=>{if(section){select(0);enter('')}else cmd('close')},[section])
 const go=useCallback((i:number)=>{
   const k=list[i]
   if(['up','mute','down'].includes(k))cmd('volume',k)
   else if((!section&&sub[k])||(k==='volume'&&section!=='volume')){select(0);enter(k)}
   else cmd('open',k)
 },[section,list])
 useEffect(()=>{
  let timer=0,prev=true,last=-1
  function key(e:KeyboardEvent){
   if(e.key==='Escape')back()
   if(e.key.startsWith('Arrow')){
    e.preventDefault()
    const next=(chosen.current+(['ArrowUp','ArrowLeft'].includes(e.key)?list.length-1:1))%list.length
    select(next)
    document.querySelectorAll<HTMLButtonElement>('.wheel [aria-pressed]')[next]?.focus({preventScroll:true})
   }
   if(e.key==='Enter'&&document.activeElement===document.body)go(chosen.current)
  }
  function tick(){
   const pad=Array.from(navigator.getGamepads?.()||[]).find(Boolean)
   if(pad){
    const [x,y]=pad.axes
    if(Math.hypot(x,y)>.58){
     const next=(Math.round(Math.atan2(x,-y)*list.length/(2*Math.PI))+list.length)%list.length
     if(next!==last&&prefs.vibrate)void pad.vibrationActuator?.playEffect?.('dual-rumble',{duration:35,weakMagnitude:.18,strongMagnitude:0}).catch(()=>{})
     select(next);last=next
    }
    const a=pad.buttons[0]?.pressed,b=pad.buttons[1]?.pressed
    if(!prev&&(a||b)){if(b)back();else go(chosen.current)}
    prev=a||b
   }
   timer=requestAnimationFrame(tick)
  }
  const sync=()=>update(readPrefs())
  tick();window.addEventListener('keydown',key);window.addEventListener('storage',sync)
  return()=>{cancelAnimationFrame(timer);window.removeEventListener('keydown',key);window.removeEventListener('storage',sync)}
 },[prefs,back,go,list])
 return <main className="orbit"><div className="wheel">
 <span aria-hidden="true" className="bearing" style={{transform:'rotate('+index*360/list.length+'deg)'}}/>
 <button className="hub" onClick={back} aria-label={section?'Volver':'Cerrar'}><strong>{wheel[section]||'FORGE'}</strong><small>B · {section?'Volver':'Cerrar'}</small></button>
 {list.map((k,i)=><button key={i} aria-pressed={index===i} onPointerEnter={()=>select(i)} onFocus={()=>select(i)} onClick={()=>go(i)} style={{left:50+37*Math.sin(i*2*Math.PI/list.length)+'%',top:50-37*Math.cos(i*2*Math.PI/list.length)+'%'}}>
 <CrystalIcon name={icons[k]} size={34}/>{titles[k]}</button>)}</div>
 <div className="hint">A · {titles[list[index]]}</div></main>
}
function Tile(){
 const [prefs,update]=useState(readPrefs)
 const [t,show]=useState<Telemetry|null>(null)
 const ref=useRef<HTMLCanvasElement>(null)
 useEffect(()=>{
 let done=false,timer=0,expiry=0
 const sync=()=>update(readPrefs())
 async function poll(){
 try{
 const r=await getTelemetry()
 if(done)return
 clearTimeout(expiry)
 show(staleSeconds(r)||unsampled(r)?null:r)
 expiry=window.setTimeout(()=>show(null),Math.max(0,3000-(r.sampleAgeMs||0)))
 }catch{if(!done)show(null)}
 if(!done)timer=window.setTimeout(poll,1200)
 }
 void poll();window.addEventListener('storage',sync)
 return()=>{done=true;clearTimeout(timer);clearTimeout(expiry);window.removeEventListener('storage',sync)}
 },[])
 useEffect(()=>{
 const canvas=ref.current
 if(!canvas)return
 const hot=(t?.cpuTempC??0)>=85
 drawIcon(canvas,{style:'nilo',mood:!t?'offline':hot?'hot':!t.acConnected?'battery':t.fps?'game':'idle',accent:!t?'#9eacc2':hot?'#ff8561':'#5cffe9',fraction:0,value:''})
 },[t])
 const pet=id==='pet'
 return <div className={pet?'buddy':'meter'} data-tile={id} style={{opacity:id==='ghost'?prefs.opacity/100:1}} onPointerDown={e=>{if(e.button===0&&!(e.target as HTMLElement).closest('button'))cmd('drag')}}>
 {pet?<><canvas ref={ref} width="192" height="192"/><button onClick={()=>cmd('open','nilo')}>Nilo · {t?.cpuTempC??'—'}°</button></>:(id==='ghost'?prefs.fields:[id]).map(k=>{
 const [label,key,unit]=metrics[k]||metrics.cpu,v=t?.[key]
 return <div key={k}><small>{label}</small><b>{typeof v==='number'?v.toFixed(k==='watts'?1:0):'—'} <em>{unit}</em></b></div>
 })}
 <button aria-label="Cerrar" className="dismiss" onClick={()=>cmd('close')}>×</button></div>
}
createRoot(document.getElementById('root')!).render(id==='compass'?<Compass/>:<Tile/>)
