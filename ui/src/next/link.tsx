import {useState,useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {actions,type Reading} from './bridge'
import {Device} from './twin/Device'
import './phone.css'
const key=location.hash.slice(1)
history.replaceState(null,'',location.pathname)
type Reply={data:Reading|null;token?:string;control:boolean;status:string}
let token=key||sessionStorage.getItem('forge-peer')||''
async function send(action:string):Promise<Reply>{
 const r=await fetch('/sync',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json','X-Forge':token},body:JSON.stringify(action),signal:AbortSignal.timeout(3000),redirect:'error'})
 if(!r.ok)throw Error(r.status===401?'Sesión no válida. Genera otro QR.':'Solicitud bloqueada')
 return r.json()
}
function Phone(){
 const [data,set]=useState<Reply|null>(null),[error,say]=useState(''),[busy,lock]=useState(false)
 const [series,trace]=useState<number[]>([])
 const [selected,choose]=useState('watts')
 const [confirm,ask]=useState('')
 const metric=useRef(selected)
 const [three,show]=useState(false)
 useEffect(()=>{
 let stopped=false,timer=0
 async function poll(){
 try{
 if(!token)throw Error('Escanea el QR en Estudio → Forge Link')
 const r=await send('read')
 if(stopped)return
 set(r);say('')
 const v=metric.current==='watts'?r.data?.watts:r.data?.cpu
 if(v!=null)trace(old=>[...old.slice(-59),v])
 }catch(e){if(!stopped){set(null);say(String(e))}}
 if(!stopped)timer=window.setTimeout(poll,document.hidden?3000:three?500:1000)
 }
 async function start(){
 if(key&&token===key){
 try{
 const resp=await send('pair')
 if(!resp.token)throw Error('QR inválido')
 token=resp.token;sessionStorage.setItem('forge-peer',token)
 }catch(e){say(String(e));return}
 }
 if(!stopped)void poll()
 }
 void start()
 return()=>{stopped=true;clearTimeout(timer)}
 },[three])
 async function change(){
 lock(true)
 try{set(await send(confirm));say('')}catch(e){say(String(e))}
 finally{lock(false);ask('')}
 }
 const r=data?.data
 const label=selected==='watts'?'W':'°C'
 const max=Math.max(1,...series)
 return <main className="phone">
 <header>GPD FORGE <span>LINK</span><strong>{r?.mode||'Sin señal'}</strong></header>
 {error&&<p role="alert">{error}</p>}
 {r?<>{r.warning&&<p role="alert">{r.warning}</p>}
 <section><button aria-label="Alternar consumo y temperatura" onClick={()=>{metric.current=selected==='watts'?'cpu':'watts';choose(metric.current);trace([])}}><b>{(selected==='watts'?r.watts:r.cpu)?.toFixed(1)??'—'}</b> {label} ⇄</button>
 <svg viewBox="0 0 300 68" role="img" aria-label={'Últimas lecturas en '+label}><polyline points={series.map((v,i)=>[300-(series.length-i-1)*5,65-v/max*60].join(',')).join(' ')} fill="none" stroke="#55e6dd" strokeWidth="2"/></svg>
 <div className="grid">{[['CPU',r.cpu,'°C'],['Ventilador',r.fan,'RPM'],['TDP',r.tdp,'W'],['Batería',r.battery,'%'],['Juego',r.fps,'FPS'],['APU',r.watts,'W']].map(([k,v,u])=><div key={k}><small>{k}</small>{v??'—'} {u}</div>)}</div>
 </section>
 <button onClick={()=>show(!three)}>{three?'Ocultar GPD':'Mostrar GPD en 3D'}</button>
 {three&&<section><Device pose={r.pose}/><small>{r.pose?.length?'Inclinación de la GPD':'Sin sensor · arrastra para girar'}</small></section>}
 {data.control?<section><h2>Solicitar ajuste</h2>
 <p role="status">{data.status||'Confirma cada solicitud en la GPD.'}</p>
 {confirm?<><p>¿Enviar «{actions[confirm]}»?</p><button disabled={busy} onClick={change}>Enviar</button> <button disabled={busy} onClick={()=>ask('')}>Volver</button></>:<div className="grid controls">{Object.entries(actions).map(([k,v])=><button key={k} disabled={!!r.warning} onClick={()=>ask(k)}>{v}</button>)}</div>}
 </section>:<small>Sólo lectura</small>}</>:!error&&<p>Esperando telemetría reciente…</p>}
 </main>
}
createRoot(document.getElementById('root')!).render(<Phone/>)
