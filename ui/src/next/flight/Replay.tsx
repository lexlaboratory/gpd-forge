import { useEffect, useState } from 'react'
import { annotate, atEnd, capture, drop, go, selectClip, useFlight, type Clip, type Point } from './recorder'
import { getHistory, getSessions } from '../../api'
import type { GameSession } from '../../types'
import { diagnosis, f, Graph, Label, saveAs, stamp, Stats, useData } from './Shared'

function Metrics({p}:{p?:Point}){
  const ac=!p||p.acKnown===false?'—':p.acConnected?'Corriente':'Batería'
  return <Stats rows={[
    ['FPS',f(p?.fps)],['1 % bajo',f(p?.fps1PctLow)],['CPU',f(p?.cpuTempC,' °C')],['GPU',f(p?.gpuTempC,' °C')],
    ['TDP pedido',f(p?.requested,' W')],['TDP leído',f(p?.limit,' W')],['Consumo',f(p?.packageW,' W',1)],
    ['Ventilador',f(p?.fanRpm,' rpm')],['CPU en uso',f(p?.cpu,' %')],['GPU en uso',f(p?.gpu,' %')],
    ['Fuente',ac],['Guardián',p?.guard==null?'—':p.guard?'Actuando':'Sin recorte'],
  ]}/>
}
function clipLabel(c:Clip){return stamp(c.at)+' · '+(c.note||c.frames?.process||c.points.length+' muestras')}
export function BlackBox({online}:{online:boolean}){
  const {points,clips,busy,notice}=useFlight()
  const last=atEnd(points)
  const live=online && last && Date.now()-last.at<3000
  return <>
    <section>
      <Label title="Último minuto" icon="shield"><span>{live?points.length+(points.length===1?' lectura':' lecturas'):'Sin lectura reciente'}</span></Label>
      <Graph title="Consumo de la APU · W" series={points.map(p=>p.packageW)}/>
      <div className="fl-row">
        <button className="fl-primary" disabled={!live||busy} data-testid="flight-freeze" onClick={()=>void capture()}>Guardar incidente</button>
        <kbd>Ctrl + Mayús + B</kbd>
      </div>
      <p role="status">{notice||'Se guardan las últimas 12 capturas en este equipo. Incluyen el proceso del juego cuando se conoce.'}</p>
      <Metrics p={live?last:undefined}/>
    </section>
    <section>
      <Label title="Incidentes guardados" icon="sessions"/>
      {!clips.length&&<p>Guarda un incidente después de un tirón para analizarlo aquí.</p>}
      {clips.map((c,i)=><button className="fl-line" data-testid={i===0?'flight-open':undefined} key={c.at}
        onClick={()=>{selectClip(c.at);go('replay')}}><strong>{clipLabel(c)}</strong><span>{diagnosis(c.points)} ›</span></button>)}
    </section>
  </>
}
const series={fps:'FPS',cpuTempC:'CPU · °C',packageW:'APU · W',limit:'TDP · W',fanRpm:'Ventilador · rpm'}
function Player({clip,session}:{clip:Clip;session?:GameSession}){
  const [index,set]=useState(0)
  const [playing,play]=useState(false)
  const [speed,rate]=useState(1)
  const [key,choose]=useState<keyof typeof series>(clip.points.some(p=>p.fps!=null)?'fps':'cpuTempC')
  const [note,edit]=useState(clip.note)
  const [remove,ask]=useState(false)
  const {points,frames}=clip
  const end=points.length-1
  const p=points[index]
  useEffect(()=>{
    if(!playing)return
    if(index===end){play(false);return}
    const timer=setTimeout(()=>set(index+1),(points[index+1].at-p.at)/speed)
    return ()=>clearTimeout(timer)
  },[playing,index,end,points,p,speed])
  return <>
    <p>{diagnosis(points)}</p>
    <div className="fl-row">
      <select aria-label="Serie" value={key} onChange={e=>choose(e.target.value as keyof typeof series)}>
        {Object.entries(series).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select>
      <strong>+{((p.at-points[0].at)/1000).toFixed(1)} s / {((points[end].at-points[0].at)/1000).toFixed(1)} s</strong>
    </div>
    <Graph title={series[key]} series={points.map(p=>p[key]??null)} index={index}/>
    <input type="range" min={0} max={end} value={index} data-testid="flight-seek" aria-label="Instante" onChange={e=>{play(false);set(+e.target.value)}}/>
    <div className="fl-row">
      <button className="fl-primary" data-testid="flight-play" disabled={!end} onClick={()=>{if(index===end)set(0);play(!playing)}}>{playing?'Pausar':'Reproducir'}</button>
      {[1,2,4].map(v=><button aria-pressed={speed===v} key={v} onClick={()=>rate(v)}>{v}×</button>)}
    </div>
    <Metrics p={p}/>
    {frames?.frametimesMs?.length?<details><summary>Tiempos por fotograma al guardar</summary>
      <Graph title="Últimos 10 s como máximo · ms" series={frames.frametimesMs}/>
      <p>{f(frames.metrics?.stutters)} tirones en la ventana de fotogramas.</p>
    </details>:<p>Sin tiempos de fotogramas al guardar. Los guiones indican lecturas ausentes.</p>}
    {session?<button onClick={()=>saveAs('Forge-sesion-'+clip.at,clip)}>Exportar telemetría JSON</button>:<div className="fl-row">
      <input aria-label="Nota" placeholder="Anota qué ocurrió" maxLength={100} value={note} onChange={e=>edit(e.target.value)}/>
      <button onClick={()=>annotate(clip.at,note)}>Guardar nota</button>
      <button onClick={()=>saveAs('Forge-'+clip.at,clip)}>Exportar JSON</button>
      {remove?<><button onClick={()=>drop(clip.at)}>Confirmar eliminación</button><button onClick={()=>ask(false)}>Cancelar</button></>:<button onClick={()=>ask(true)}>Eliminar</button>}
    </div>}
  </>
}

function SessionReplay({session}:{session:GameSession}){
  const start=Date.parse(session.startedUtc),end=Date.parse(session.endedUtc)
  const [idx,set]=useState(0)
  const [running,play]=useState(false)
  const series=session.fpsTrend??[]
  const [data,load]=useState<Clip|null>()
  useEffect(()=>{
    let active=true
    if(Date.now()-end>3600000){load(null);return}
    getHistory(60).then(h=>{
      if(!active)return
      const rows=h.samples.filter(s=>s.unixMs>=start&&s.unixMs<=end).map(s=>({...s.snap,at:s.unixMs}))
      load(rows.length>1?{at:start,points:rows,frames:null,note:session.app}:null)
    }).catch(()=>{if(active)load(null)})
    return ()=>{active=false}
  },[start,end,session.app])
  useEffect(()=>{
    if(!running)return
    if(idx+1>=series.length){play(false);return}
    const timer=setTimeout(()=>set(idx+1),250)
    return ()=>clearTimeout(timer)
  },[idx,running,series.length])
  return <>
    <Stats rows={[[ 'FPS medios',f(session.fpsAvg,'',1)],['1 % bajo',f(session.fps1PctLow)],['CPU media',f(session.cpuTempAvgC,' °C',1)],['APU media',f(session.packageAvgW,' W',1)]]}/>
    {data===undefined?<p>Leyendo sesión…</p>:data?<><p>Telemetría disponible en la última hora desde {stamp(data.points[0].at)} a {stamp(atEnd(data.points)!.at)}.</p>
      <Player clip={data} session={session}/></>:series.length?<><p>Solo se conserva la tendencia de FPS. Cada paso representa un bloque de muestras, sin marca de tiempo exacta.</p>
      <Graph title={'Bloque '+(idx+1)+' de '+series.length+' · '+f(series[idx],' FPS',1)} series={series} index={idx}/>
      <input type="range" aria-label="Bloque de FPS" value={idx} min={0} max={series.length-1} onChange={e=>{play(false);set(+e.target.value)}}/>
      <button className="fl-primary" disabled={series.length<2} onClick={()=>{if(idx+1>=series.length)set(0);play(!running)}}>{running?'Pausar':'Reproducir tendencia'}</button>
    </>:<p>La sesión conserva promedios sin serie temporal.</p>}
  </>
}
export function Replay(){
  const {clip,clips,notice}=useFlight()
  const [game,choose]=useState('')
  const [sessionMode,switchTo]=useState(!clip)
  const {data,status}=useData(getSessions)
  const session=data?.sessions.find(s=>s.id===game)??data?.sessions[0]
  return <section>
    <Label title="Reproducción" icon="sessions"/>
    <div className="fl-row">
      <button aria-pressed={!sessionMode} onClick={()=>switchTo(false)}>Incidentes</button>
      <button aria-pressed={sessionMode} onClick={()=>switchTo(true)}>Sesiones</button>
    </div>
    {sessionMode?(status??(session?<><select value={session.id} aria-label="Sesión" onChange={e=>choose(e.target.value)}>
      {data?.sessions.map(s=><option key={s.id} value={s.id}>{s.app} · {stamp(Date.parse(s.startedUtc))}</option>)}
    </select><SessionReplay key={session.id} session={session}/></>:<p>No hay sesiones registradas.</p>)):!clip?<><p>Todavía no hay capturas.</p><button onClick={()=>go('box')}>Abrir Black Box</button></>:
      <><select aria-label="Incidente" value={clip.at} onChange={e=>selectClip(+e.target.value)}>
        {clips.map(c=><option key={c.at} value={c.at}>{clipLabel(c)}</option>)}
      </select><Player key={clip.at} clip={clip}/></>}
    {!sessionMode&&<p role="status">{notice}</p>}
  </section>
}
