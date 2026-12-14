import { useEffect, useState } from 'react'
import { getBudget, getSessionGames, getSessions } from '../../api'
import { displayName, isNonGamePresenter, normalizeMatch } from '../../gameProfile'
import { GameCover } from '../../pages/GameCover'
import { CrystalIcon } from '../../components/CrystalIcon'
import { duration, num, when } from '../../pages/sessionFormat'
import { PRESET_LABEL } from '../../pages/shared'
import type { GameSession, GameSummary } from '../../types'
import { Action } from './Action'
import { best } from './math'
import { runs } from './measure'
import { recapId } from './RecapWatcher'

function navigate(id:string){
  window.dispatchEvent(new CustomEvent('forge-next',{detail:id}))
}
const mode=(id:string|null)=>id?PRESET_LABEL[id]??id:'Sin perfil'
const efficiency=(s:GameSession)=>s.packageAvgW && s.packageAvgW>0 && s.fpsAvg!=null?s.fpsAvg/s.packageAvgW:null
const ratio=(s:GameSession)=>s.fps1PctLow!=null && s.fpsAvg && s.fpsAvg>0?s.fps1PctLow*100/s.fpsAvg:null
const peak=(history:GameSession[],get:(s:GameSession)=>number|null)=>{
  const valid=history.map(get).filter((n):n is number=>n!=null && Number.isFinite(n))
  return valid.length?Math.max(...valid):null
}

function Stats({data}:{data:[string,string][]}) {
  return <dl className="fgl-stats">{data.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
}
function Trend({values}:{values:number[]}){
  if(values.length<2)return <p>Sin suficientes lecturas para dibujar la trayectoria.</p>
  const max=Math.max(...values,1)
  const points=values.map((n,i)=>[360*i/(values.length-1),94-84*n/max].join(',')).join(' ')
  return <figure><svg viewBox="0 0 360 100" role="img" aria-label="Evolución de FPS de la partida">
    <path d="M0 10H360M0 52H360M0 94H360" stroke="currentColor" opacity=".18" strokeDasharray="3 3"/>
    <polygon points={'0,94 '+points+' 360,94'} fill="var(--accent-soft)"/>
    <polyline points={points} stroke="var(--accent)" fill="none" strokeWidth="2" strokeLinejoin="round" pathLength="1"/>
  </svg><figcaption>FPS de inicio a fin · escala de 0 a {num(max)}</figcaption></figure>
}
function Badges({history}:{history:GameSession[]}){
  const eligible=history.filter(s=>s.durationSeconds>=600 && s.samples>0 && s.samplesWithoutFps<=s.samples*.1)
  const targets:[string,number|null,number,string][]=[
    ['Una carga',peak(history,s=>s.onBattery?s.durationSeconds/60:null),30,'min'],
    ['Cada vatio cuenta',peak(eligible,efficiency),3,'FPS/W de APU'],
    ['Ritmo constante',peak(eligible,ratio),75,'% · 1 % bajo / media'],
  ]
  return <><h2>Marcas personales</h2>{targets.map(([title,v,target,unit],index)=>
    <div className="fgl-badge" key={title}><div className="fgl-row">
      <CrystalIcon name={['battery','bolt','speed'][index]} size={28}/>
      <b>{title}</b> {v!=null && v>=target?'Logrado':v==null?'Sin muestras':'En progreso'}</div>
      <span className="fgl-meter"><i style={{width:Math.min(100,100*(v??0)/target)+'%'}}/></span>
      <small>{num(v,target===3?2:1)} / {target} {unit}</small>
    </div>)}
    <p>Tu mejor sesión en batería y tus mejores marcas de fluidez y eficiencia en partidas de 10 min o más con FPS en al menos el 90 % de muestras.</p>
  </>
}
function sessionId(){
  try{return sessionStorage.getItem(recapId)}catch{return null}
}
import {island,native} from '../bridge'
function Launch({app}:{app:string}){
  const key='forge.steam.'+normalizeMatch(app)
  const [id,set]=useState(()=>localStorage.getItem(key)||'')
  const [note,say]=useState('')
  const valid=/^[1-9]\d{0,9}$/.test(id)&&Number(id)<=4294967295
  return <details><summary>Jugar en Steam</summary>
    <label>App ID de Steam<input inputMode="numeric" value={id} maxLength={10} onChange={e=>{set(e.target.value);say('')}}/></label>
    <button disabled={!valid||!native} onClick={async()=>{
      try{await island('steam',id);localStorage.setItem(key,id);say('Se solicitó el inicio a Steam.')}
      catch{say('No se pudo solicitar el inicio.')}
    }}>Jugar</button>
    <p role="status">{note||'Usa el identificador numérico de la tienda. Requiere Steam en Windows.'}</p>
  </details>
}
function PassportCharge({app}:{app:string}){
  const [minutes,setMinutes]=useState<number|null>(null)
  useEffect(()=>{
    let mounted=true
    void getBudget(app).then(b=>{
      if(mounted && b.game && normalizeMatch(b.game.app)===normalizeMatch(app))setMinutes(b.game.minutes)
    }).catch(()=>{})
    return ()=>{mounted=false}
  },[app])
  return minutes!=null?<p>Autonomía estimada con la carga actual y la descarga histórica de este juego · {duration(minutes*60)}</p>:null
}
export function RecordView({feature}:{feature:string}){
  const [selected,choose]=useState('')
  const [id,pick]=useState(feature==='recap'?sessionId:null)
  const [retry,again]=useState(0)
  const [all,load]=useState<{history:GameSession[],games:GameSummary[],available:boolean}|null>()
  const [results]=useState(runs)
  useEffect(()=>{
    let canceled=false
    Promise.all([getSessionGames(),getSessions(100)]).then(([g,s])=>{
      if(canceled)return
      const history=s.sessions.filter(item=>!isNonGamePresenter(item.app)).sort((a,b)=>Date.parse(b.endedUtc)-Date.parse(a.endedUtc))
      load({history,games:g.games.filter(game=>!isNonGamePresenter(game.app)),available:s.fpsAvailable})
      if(feature==='recap')try{sessionStorage.removeItem(recapId)}catch{/* Optional pointer. */}
    }).catch(()=>{if(!canceled)load(null)})
    return ()=>{canceled=true}
  },[feature,retry])
  const recap=feature==='recap'
  const item=all?.history.find(s=>s.id===id)??all?.history[0]
  const names=[...new Map([...(all?.games??[]),...(all?.history??[])].map(s=>[normalizeMatch(s.app),s.app])).values()]
  const app=recap?item?.app:names.includes(selected)?selected:names[0]
  const refresh=<button onClick={()=>{load(undefined);again(n=>n+1)}}>Actualizar</button>
  if(!all || !app)return <section><h2 role="status">{all===undefined?'Consultando partidas…':all===null?'Servicio sin conexión':
    !all.available?'Captura de FPS no disponible':'Todavía no hay partidas guardadas'}</h2>
    <p>Las fichas aparecen al terminar una partida con seguimiento de fotogramas.</p>{refresh}</section>
  const match=(s:{app:string})=>normalizeMatch(s.app)===normalizeMatch(app)
  const summary=all.games.find(match)
  const list=all.history.filter(match)
  const count=summary?.sessions??list.length
  const winner=best(results.filter(match),'efficient')
  const row=recap?item:list[0]
  const previous=row?list[list.indexOf(row)+1]:null
  const drain=summary?.energySource==='battery'?summary.whPerHour:null
  return <>
    <div className="fgl-row">
      {recap?<select aria-label="Partida" value={item?.id} onChange={e=>pick(e.target.value)}>
        {all.history.map(s=><option key={s.id} value={s.id}>{displayName(s.app)} · {when(s.endedUtc)}</option>)}</select>:
        <select aria-label="Juego" value={app} onChange={e=>choose(e.target.value)}>{names.map(n=><option key={n} value={n}>{displayName(n)}</option>)}</select>}
      {refresh}
    </div>
    <div className="fgl-grid" key={app+row?.id}>
      <section className="fgl-focus">
        <div className="fgl-game"><GameCover app={app}/><div><h2>{displayName(app)}</h2>
          <p>{recap && row ? when(row.endedUtc)+' · '+mode(row.mode):count+(count===1?' partida':' partidas')}</p>
          <strong className="fgl-hero">{duration(recap&&row?row.durationSeconds:summary?.totalSeconds??list.reduce((n,s)=>s.durationSeconds+n,0))}</strong></div>
        </div>
        {recap && row?<Stats data={[
          ['FPS medios',num(row.fpsAvg,1)],['1 % bajo',num(row.fps1PctLow,1)],['Pico de CPU',num(row.cpuTempMaxC)+' °C'],
          ['Consumo de APU',num(row.packageAvgW,1)+' W'],['Tirones / min',num(row.stuttersPerMin,1)],
          ['Energía '+(row.energySource==='battery'?'total':'APU'),num(row.energyWh,1)+' Wh']]}/>:
        <Stats data={[['FPS medios',num(summary?.fpsAvg??null,1)],['1 % bajo',num(summary?.fps1PctLow??null,1)],
          ['Pico de CPU',num(summary?.cpuTempMaxC??null)+' °C'],['Consumo de APU',num(summary?.packageAvgW??null,1)+' W'],
          ['Descarga media',num(drain??null,1)+' W'],['Máximo',num(summary?.fpsBest??null,1)+' FPS']]}/>}
        {feature==='passport' && <><PassportCharge app={app}/><Launch key={app} app={app}/></>}
        {row && <Trend values={row.fpsTrend??[]}/>}
        {!recap && row && <p>Gráfica de la última partida · {when(row.endedUtc)}</p>}
      </section>
      <section>
        {feature==='challenges'?<Badges history={list}/>:recap && row?<><h2>Lo más destacado</h2>
          <strong className="fgl-hero">{num(row.fpsMax)} FPS</strong>
          <p>Pico de fotogramas · {num(efficiency(row),2)} FPS/W de APU</p>
          {previous?.fpsAvg!=null && row.fpsAvg!=null && <p>Media frente a tu partida anterior · {row.fpsAvg>=previous.fpsAvg?'+':''}{num(row.fpsAvg-previous.fpsAvg,1)} FPS</p>}
          <p>{row.onBattery?'En batería'+(row.batteryUsedPct!=null?' · '+num(row.batteryUsedPct)+' % consumido':''):'Corriente o alimentación mixta'}</p>
          <p>{row.samplesWithoutFps} de {row.samples} muestras sin lectura de FPS.</p>
          <button onClick={()=>navigate('challenges')}>Ver retos</button>
        </>:<>
          <h2>Mejor eficiencia en Lab</h2>
          {winner?<><strong className="fgl-hero">{winner.w} W</strong>
            <p>{winner.scene} · {mode(winner.mode)} · {num(winner.fps,1)} FPS · {num(winner.fps/winner.pkg,2)} FPS/W de APU</p>
            <Action request={{w:winner.w,save:winner}} label="Guardar perfil"/></>:
            <p>Prueba este juego en Forge Lab para descubrir qué ajuste aprovecha mejor cada vatio.</p>}
          <button onClick={()=>navigate('lab')}>Abrir Forge Lab</button>
          <h2>Historial de configuración</h2>
          {list.slice(0,8).map(s=><button key={s.id} className="fgl-history" onClick={()=>{
            try{sessionStorage.setItem(recapId,s.id)}catch{/* Fallback to latest. */}
            navigate('recap')
          }}>{mode(s.mode)} · {num(s.fpsAvg)} FPS · {duration(s.durationSeconds)}
            <small>{when(s.endedUtc)} · Límite {s.frameCapFps?s.frameCapFps+' FPS':'sin fijar'}</small></button>)}
        </>}
        <p>Historial, gráficas y retos sobre las últimas 100 partidas registradas en el equipo.</p>
      </section>
    </div>
  </>
}
