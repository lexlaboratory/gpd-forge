import { useEffect, useRef, useState } from 'react'
import { getSessionGames, getSessions } from '../../api'
import { drawIcon } from '../../smart/art'
import { PRESET_LABEL } from '../../pages/shared'
import type { GameSession, Telemetry } from '../../types'
import { go, useFlight } from './recorder'
import { diagnosis, f, trend, useData } from './Shared'

const local='http://127.0.0.1:11434/api/'
type Model={name:string;remote_model?:string;remote_host?:string}
async function models(){
  const r=await fetch(local+'tags',{signal:AbortSignal.timeout(4000),redirect:'error'})
  if(!r.ok)throw Error()
  const list=await r.json() as {models:Model[]}
  return list.models.filter(m=>!m.remote_host&&!m.remote_model&&!/cloud/i.test(m.name)).map(m=>m.name)
}
async function history(){
  const [summary,sessions]=await Promise.all([getSessionGames(),getSessions()])
  return {games:summary.games,sessions:sessions.sessions,current:sessions.current}
}
function profile(sessions:GameSession[]){
  const byMode=new Map<string,{seconds:number;fps:number;watts:number}>()
  for(const s of sessions){
    if(!s.mode||!s.packageAvgW||!s.fpsAvg||s.durationSeconds<60)continue
    const m=byMode.get(s.mode)??{seconds:0,fps:0,watts:0}
    m.seconds+=s.durationSeconds;m.fps+=s.fpsAvg*s.durationSeconds;m.watts+=s.packageAvgW*s.durationSeconds
    byMode.set(s.mode,m)
  }
  const [best]=Array.from(byMode.entries()).sort((a,b)=>b[1].fps/b[1].watts-a[1].fps/a[1].watts)
  if(!best)return 'Necesito al menos una sesión de un minuto con FPS y consumo.'
  const [key,s]=best
  return (byMode.size>1?'El mejor promedio de FPS por vatio registrado fue con ':'Solo tengo datos de ')+
    (PRESET_LABEL[key]??key)+' a '+f(s.watts/s.seconds,' W',1)+' y '+f(s.fps/s.seconds,' FPS',1)+
    '. Compara escenas iguales en Forge Lab antes de elegir.'
}
export default function Nilo({t}:{t:Telemetry|null}){
  const {points,guardian}=useFlight()
  const {data,status}=useData(history)
  const [app,select]=useState('')
  const [q,edit]=useState('')
  const [choice,pick]=useState('')
  const [available,list]=useState<string[]>([])
  const [busy,wait]=useState(false)
  const [answer,say]=useState('')
  const [error,report]=useState('')
  const [route,link]=useState('lab')
  const canvas=useRef<HTMLCanvasElement>(null)
  const high=t?.cpuTempC!=null && guardian!=null && t.cpuTempC>=guardian.tempThrottleC
  const mood=!t?'offline':guardian?.throttling?'guard':high?'hot':busy?'game':'idle'
  useEffect(()=>{
    if(canvas.current)drawIcon(canvas.current,{style:'nilo',mood,fraction:0,value:'',accent:!t?'#91aacc':high?'#ffa54c':'#46fdda'})
  },[mood,t,high])
  const favorite=data?.games.slice().sort((a,b)=>b.totalSeconds-a.totalSeconds)[0]
  const game=app||data?.current||favorite?.app
  const guide=profile(data?.sessions.filter(s=>s.app===game)??[])
  const thermal=guardian&&trend(points,guardian.tempThrottleC)
  const focus=guardian?.throttling?'El guardián está limitando la potencia.':high?'La CPU ha alcanzado el umbral configurado.':thermal?.eta?'Podrías alcanzar el umbral en '+thermal.eta+' s si la tendencia sigue.':''
  const instant=t?'CPU '+f(t.cpuTempC,' °C')+', consumo '+f(t.packageW,' W',1)+', ventilador '+f(t.fanRpm,' rpm')+'. '+focus:'Sin lectura reciente.'
  const battery=t?'Batería '+f(t.batteryPct,' %')+'. '+(t.acKnown===false?'Fuente desconocida.':t.acConnected?'Usas corriente externa.':'Descarga de '+f(t.dischargeW,' W',1)+'.'):'Sin lectura reciente.'
  async function ask(question:string){
    if(!question.trim()||busy)return
    edit(question)
    report('')
    const matched=data?.games.find(g=>question.toLowerCase().includes(g.app.toLowerCase()))
    const advice=matched?profile(data?.sessions.filter(s=>s.app===matched.app)??[]):guide
    if(matched)select(matched.app)
    const reply=/temper|calor|cpu|ventil|grado/i.test(question)?[instant,'sense']:
      /bater|autonom|carga|duraci/i.test(question)?[battery,'mission']:
      /tir[oó]n|fall[oó]|salto|ca[ií]da|lag/i.test(question)?[t?diagnosis(points):instant,'box']:
      /perfil|juego|consum|rendimiento|fps|watts|vatios/i.test(question)||matched?[advice,'lab']:
      [instant+' Puedo revisar temperatura, batería, tirones y perfiles.','sense']
    link(reply[1])
    if(!choice){say(reply[0]);return}
    wait(true)
    say('')
    try{
      if(!(await models()).includes(choice))throw Error()
      const r=await fetch(local+'chat',{method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',
        signal:AbortSignal.timeout(45000),body:JSON.stringify({model:choice,stream:false,keep_alive:0,options:{num_predict:220,temperature:.2},
          messages:[{role:'system',content:'Eres Nilo. Responde en español en menos de 90 palabras sobre la GPD. No inventes lecturas ni indiques cambios de seguridad. No controlas el hardware. Lecturas: '+instant+' '+battery+' Historial: '+advice},
            {role:'user',content:question}]})})
      if(!r.ok)throw Error()
      const result=await r.json()
      if(typeof result?.message?.content!=='string'||!result.message.content.trim())throw Error()
      say(result.message.content.slice(0,1600))
    }catch{report('Modelo inaccesible. Respuesta de las reglas locales.');say(reply[0])}
    finally{wait(false)}
  }
  async function discover(){
    wait(true);report('')
    try{
      const all=await models()
      list(all)
      if(!all.length)report('No hay modelos locales disponibles.')
    }catch{report('No pude conectar con Ollama local. Comprueba que esté activo y permita este origen.')}
    finally{wait(false)}
  }
  return <>
    <section>
      <div className="fl-row">
        <canvas ref={canvas} width={160} height={160} aria-label="Nilo" className="fl-nilo"/>
        <div><h2>{busy?'Consultando…':'Nilo'}</h2><span>{choice||'Reglas locales'} · Solo lectura</span></div>
      </div>
      <p>{instant}</p>
      <div className="fl-row">{['Temperatura','Batería','Tirones','Mejor perfil'].map(v=>
        <button key={v} disabled={busy} onClick={()=>void ask(v)}>{v}</button>)}</div>
      <form className="fl-row" onSubmit={e=>{e.preventDefault();void ask(q)}}>
        <input data-testid="flight-question" aria-label="Pregunta" placeholder="Pregunta por tu GPD…" maxLength={500} value={q} onChange={e=>edit(e.target.value)}/>
        <button className="fl-primary" disabled={busy||!q.trim()} data-testid="flight-ask">Preguntar</button>
      </form>
      {answer&&<div className="fl-confirm"><p role="status" data-testid="flight-answer">{answer}</p>
        <button onClick={()=>go(route)}>Ver {({lab:'Forge Lab',sense:'Forge Sense',box:'Black Box',mission:'Battery Mission'} as Record<string,string>)[route]}</button></div>}
      {error&&<p role="alert">{error}</p>}
      <details>
        <summary>Modelo local opcional</summary>
        <p>Si seleccionas un modelo de Ollama, cada consulta incluye tu pregunta, telemetría y promedios del juego en este equipo. Puede aumentar el consumo. Verifica sus respuestas antes de actuar.</p>
        <div className="fl-row">
          <button disabled={busy} onClick={discover}>Buscar modelos locales</button>
          <select aria-label="Motor" disabled={busy} value={choice} onChange={e=>pick(e.target.value)}>
            <option value="">Reglas locales</option>
            {available.map(name=><option key={name}>{name}</option>)}
          </select>
        </div>
      </details>
    </section>
    <section><h2>{app?'Juego seleccionado':data?.current?'Juego actual':'Juego más usado'}</h2>
      {status??(game?<><select aria-label="Juego" value={game} onChange={e=>select(e.target.value)}>
        {Array.from(new Set([game,...data!.games.map(g=>g.app)])).map(g=><option key={g}>{g}</option>)}
      </select><p>{guide}</p></>:<p>Necesito sesiones de juego para comparar tus hábitos.</p>)}
      <button onClick={()=>go('passport')}>Ver Passport</button>
    </section>
  </>
}
