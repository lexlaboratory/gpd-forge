import {useEffect,useState} from 'react'
import {QRCodeSVG} from 'qrcode.react'
import type {Telemetry} from '../types'
import {CrystalIcon} from '../components/CrystalIcon'
import {island,link,metrics,native,readPrefs,update,wheel,type Layout,type Prefs,type Session} from './bridge'
import {restoreLayout,saveLayout,saved,signature,useLink} from './Runtime'
import {tools} from './Studio'
import './desk.css'

function Connect(){
 const {session,tick}=useLink()
 const [ip,setIP]=useState('')
 const [control,setControl]=useState(false)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 useEffect(()=>{if(native)void link<string>('ip').then(x=>setIP(x||'')).catch(()=>setError('Indica la IPv4 de la GPD.'))},[])
 async function start(){
 setBusy(true);setError('')
 try{update({session:await link<Session>('start',{ip,control}),tick:null})}
 catch(e){setError(String(e))}
 finally{setBusy(false)}
 }
 return session?<div className="dk-pair">
 {!tick?.paired&&<QRCodeSVG value={session.url} size={206} marginSize={4}/>}
 <div><h3>{tick?.paired?'Móvil conectado':'Escanea con la cámara del móvil'}</h3>
 <p>{session.control?'Control con confirmación local':'Sólo lectura'} · {tick?.left??120} s restantes</p>
 <p>Certificado temporal autofirmado. Verifica la huella SHA-256 en el navegador antes de continuar. Si no coincide, desconecta.</p>
 <code>{session.fingerprint}</code><p>El QR es privado y de un solo uso. Para cerrar la sesión usa Desconectar en la barra superior.</p></div>
 </div>:<>
 <p>Usa la misma red Wi-Fi privada y de confianza. La GPD abre un puerto temporal sólo en la dirección elegida. Sesión de una hora como máximo.</p>
 <label>IPv4 local <input value={ip} placeholder="192.168.1.20" onChange={e=>setIP(e.target.value)}/></label>
 <label><input type="checkbox" checked={control} onChange={e=>setControl(e.target.checked)}/> Permitir solicitudes de perfil, TDP y ventilador. Cada cambio se confirma en la GPD.</label>
 <button disabled={!native||!ip||busy} onClick={start}>Generar QR privado</button>
 <p role="status">{error}</p></>
}
export default function Desk({feature,tele}:{feature:string;tele:Telemetry|null}){
 const [prefs,set]=useState(readPrefs)
 const [layout,show]=useState<Layout>({items:{},screens:[],shortcut:false})
 const [auto,toggleAuto]=useState(()=>localStorage.getItem('forge.autodock')==='1')
 const [note,say]=useState('')
 const [busy,lock]=useState(false)
 useEffect(()=>{
 let live=true
 const sync=()=>{if(native)void island('status').then(l=>{if(live)show(l)}).catch(()=>say('No se pudo leer la distribución'))}
 sync();const timer=setInterval(sync,2000)
 return()=>{live=false;clearInterval(timer)}
 },[])
 function patch(p:Partial<Prefs>){
 const next={...prefs,...p}
 localStorage.setItem('forge.islands',JSON.stringify(next));set(next)
 if(p.chord&&native)void island('chord',p.chord).catch(()=>say('No se pudo registrar el atajo'))
 }
 async function change(id:string){
 lock(true);say('')
 try{
 if(id==='save'){saveLayout(layout);say('Distribución guardada')}
 else if(id==='restore'){await restoreLayout(layout);show(await island('status'));say('Distribución recuperada')}
 else show(await island('toggle',id,prefs.pass))
 }catch(e){say(String(e))}
 finally{lock(false)}
 }
 function toggle(id:string,label:string){
 return <button key={id} disabled={!native||busy} aria-pressed={!!layout.items[id]} onClick={()=>change(id)}>{layout.items[id]?'Cerrar':'Abrir'} {label}</button>
 }
 const sig=signature(layout)
 return <article className="desk">
 <header><CrystalIcon name={tools[feature][1]} size={48}/><div><h2>{tools[feature][0]}</h2><span>{tools[feature][2]}</span></div></header>
 {!native&&<p>La conexión y las ventanas flotantes requieren el cliente de Windows. Puedes configurar tus preferencias aquí.</p>}
 {feature==='link'&&<Connect/>}
 {feature==='compass'&&<>
 <p>Mantén la combinación medio segundo. Orienta el stick y pulsa A para abrir la herramienta. B cierra el menú.</p>
 <label>Atajo de mando <select value={prefs.chord} onChange={e=>patch({chord:e.target.value})}>
 <option value="lb">Vista + LB</option><option value="rb">Vista + RB</option><option value="sticks">L3 + R3</option><option value="none">Desactivado</option></select></label>
 <label><input type="checkbox" checked={prefs.vibrate} onChange={e=>patch({vibrate:e.target.checked})}/> Vibrar al cambiar de sector si el mando lo permite</label>
 <div className="dk-list">{prefs.picks.map((id,i)=><label key={i}>{['↑','↗','→','↘','↓','↙','←','↖'][i]} <select value={id} onChange={e=>patch({picks:prefs.picks.map((v,j)=>i===j?e.target.value:v)})}>{Object.entries(wheel).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>)}</div>
 {toggle('compass','Compass')} <span>{layout.shortcut?'Ctrl + Mayús + B · Guardar incidente':'Captura desde Black Box'}</span></>}
 {feature==='widgets'&&<><p>Arrastra cada ventana a su posición. Guarda el conjunto en Forge Dock.</p>
 <div className="dk-list">{Object.entries(metrics).map(([id,[name]])=>toggle(id,name))}</div></>}
 {feature==='ghost'&&<>
 <div className="dk-hud" style={{opacity:prefs.opacity/100}}>{prefs.fields.map(id=><b key={id}>{String(tele?.[metrics[id][1]]??'—')} {metrics[id][2]}</b>)}</div>
 <div className="dk-list">{Object.entries(metrics).map(([id,[name]])=><label key={id}><input type="checkbox" checked={prefs.fields.includes(id)} disabled={prefs.fields.includes(id)?prefs.fields.length===1:prefs.fields.length>=3} onChange={e=>patch({fields:e.target.checked?[...prefs.fields,id]:prefs.fields.filter(k=>k!==id)})}/>{name}</label>)}</div>
 <label>Opacidad {prefs.opacity}% <input type="range" min="30" max="100" value={prefs.opacity} onChange={e=>patch({opacity:Number(e.target.value)})}/></label>
 <label><input type="checkbox" checked={prefs.pass} disabled={!!layout.items.ghost} onChange={e=>patch({pass:e.target.checked})}/> Dejar pasar los clics al juego al abrir</label>
 <p>Para juegos en ventana o sin bordes. Con clics transparentes, ciérralo desde aquí.</p>
 {toggle('ghost','HUD')}</>}
 {feature==='pet'&&<><p>Nilo reacciona a la temperatura y a la batería. Arrástralo para moverlo y toca su nombre para abrir el asistente.</p>{toggle('pet','Nilo')}</>}
 {feature==='dock'&&<>
 <h3>{sig||'Buscando pantallas…'}</h3><p>Guarda las posiciones del HUD, los widgets y Nilo para esta combinación de monitores. Al recuperar se cierran las ventanas ausentes en la distribución.</p>
 <p>{Object.keys(layout.items).join(' · ')||'Sin ventanas flotantes'}</p>
 <button disabled={!sig||busy} onClick={()=>change('save')}>Guardar distribución</button> <button disabled={busy||!saved()[sig]} onClick={()=>change('restore')}>Recuperar</button>
 <label><input type="checkbox" checked={auto} onChange={e=>{toggleAuto(e.target.checked);localStorage.setItem('forge.autodock',e.target.checked?'1':'0')}}/> Recuperar al iniciar o cambiar de pantalla</label></>}
 <p role="status">{note}</p>
 </article>
}
