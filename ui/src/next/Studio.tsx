import {lazy,useCallback,Suspense,useState,useEffect} from 'react'
import type {Telemetry} from '../types'
import {CrystalIcon} from '../components/CrystalIcon'
import './studio.css'
const Credits=lazy(()=>import('./Credits'))
const Lab=lazy(()=>import('./lab'))
const Flight=lazy(()=>import('./flight'))
const Twin=lazy(()=>import('./twin'))
const Desk=lazy(()=>import('./Desk'))
export const groups=[
  ['Jugar','lab','mission','silent','passport','recap','challenges'],
  ['Investigar','box','replay','sense','time','dna','nilo'],
  ['Explorar','thermal','input','link'],
  ['Personalizar','compass','ghost','widgets','pet','dock'],
]
export const tools:Record<string,string[]>={
 lab:['Forge Lab','speed','Mide el rendimiento por vatio'],
 mission:['Battery Mission','battery','Juega hasta una hora objetivo'],
 silent:['Silent Gaming','moon','Busca un límite de ruido cómodo'],
 passport:['Passport','games','Consulta el historial de cada juego'],
 recap:['Session Recap','chart','Revive tu última partida'],
 challenges:['Retos','rocket','Supera tus marcas de eficiencia'],
 box:['Black Box','shield','Guarda el último minuto'],
 replay:['Replay','sessions','Reproduce un incidente'],
 sense:['Forge Sense','temp','Anticipa la tendencia térmica'],
 time:['Time Machine','profiles','Recupera ajustes anteriores'],
 dna:['Battery DNA','leaf','Sigue el desgaste de la batería'],
 nilo:['Nilo AI','cpu','Consulta al asistente local'],
 thermal:['Thermal Vision','hardware','Explora el interior de tu GPD'],
 input:['Input Studio','console','Prueba botones, sticks y gatillos'],
 link:['Forge Link','plug','Conecta tu móvil por red local'],
 compass:['Compass','motion','Configura el menú radial'],
 ghost:['Ghost Overlay','display','Superpón métricas en el juego'],
 widgets:['Widgets','sliders','Distribuye indicadores en el escritorio'],
 pet:['Nilo Desktop','bolt','Lleva a Nilo a tu escritorio'],
 dock:['Forge Dock','system','Guarda espacios por pantalla']
}
export const valid=(x:unknown):x is string=>typeof x==='string'&&(x==='studio'||x==='credits'||Object.prototype.hasOwnProperty.call(tools,x))
export function useStudio(){
 const read=()=>{const v=new URLSearchParams(location.search).get('forge');return valid(v)?v:''}
 const [feature,set]=useState(read)
 const open=useCallback((id:string)=>{
   const u=new URL(location.href)
   if(valid(id))u.searchParams.set('forge',id)
   else u.searchParams.delete('forge')
   if(u.href!==location.href)history.pushState(null,'',u)
   set(read());window.scrollTo(0,0)
 },[])
 useEffect(()=>{
  const event=(e:Event)=>open((e as CustomEvent).detail)
  const pop=()=>set(read())
  window.addEventListener('forge-next',event)
  window.addEventListener('popstate',pop)
  return ()=>{window.removeEventListener('forge-next',event);window.removeEventListener('popstate',pop)}
 },[open])
 return {feature,open}
}
export default function Studio({feature,tele,open}:{feature:string,tele:Telemetry|null,open:(s:string)=>void}){
 if(feature==='credits')return <Suspense fallback={<p>Créditos…</p>}><Credits close={()=>open('')}/></Suspense>
 const group=groups.findIndex(g=>g.includes(feature))
 const View=group===0?Lab:group===1?Flight:['thermal','input'].includes(feature)?Twin:Desk
 return <section className="studio">
 <header className="st-head">
 {group<0?<><CrystalIcon name="rocket" size={36}/><h1>Estudio</h1></>:<>
 <button onClick={()=>open('studio')}>‹ Estudio</button>
 <select aria-label="Herramienta" value={feature} onChange={e=>open(e.target.value)}>
 {groups.map(([title,...ids])=><optgroup key={title} label={title}>{ids.map(id=><option key={id} value={id}>{tools[id][0]}</option>)}</optgroup>)}
 </select></>}
 <button aria-label="Cerrar Estudio" onClick={()=>open('')}>×</button>
 </header>
 {group<0?groups.map(([name,...ids])=><section key={name} className="st-group"><h2>{name}</h2><div>
 {ids.map(id=><button key={id} data-testid={'open-'+id} onClick={()=>open(id)}>
 <CrystalIcon name={tools[id][1]} size={38}/><span>{tools[id][0]}<small>{tools[id][2]}</small></span></button>)}
 </div></section>):<Suspense fallback={<p role="status">Abriendo {tools[feature][0]}…</p>}><View key={feature} feature={feature} tele={tele}/></Suspense>}
 </section>
}
