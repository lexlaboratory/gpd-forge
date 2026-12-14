import { useEffect, useState } from 'react'
import { getBudget } from '../../api'
import type { BatteryBudget, Telemetry } from '../../types'
import { duration, num } from '../../pages/sessionFormat'
import { staleSeconds, unsampled } from '../../pages/shared'
import { estimate, minutesUntil } from './math'
import { Action, options } from './Action'
import { CrystalIcon } from '../../components/CrystalIcon'

export default function Mission({tele}:{tele:Telemetry|null}){
  const [minutes,setMinutes]=useState(60)
  const [clock,setClock]=useState('')
  const [byTime,setByTime]=useState(false)
  const [reserve,setReserve]=useState(10)
  const [overhead,setOverhead]=useState<number|null>(null)
  const [bright,setBright]=useState(0)
  const [fps,setFps]=useState(0)
  const [features,setFeatures]=useState<Awaited<ReturnType<typeof options>>>()
  const [budget,setBudget]=useState<BatteryBudget|null>()
  const [now,setNow]=useState(()=>new Date())
  const [refresh,setRefresh]=useState(0)
  useEffect(()=>{
    let active=true
    const poll=async()=>{
      const b=await getBudget().catch(()=>null)
      if(active){setBudget(b);setNow(new Date())}
    }
    void poll()
    void options().then(o=>{if(active)setFeatures(o)})
    const timer=setInterval(poll,15000)
    return ()=>{active=false;clearInterval(timer)}
  },[refresh])
  const live=tele && !staleSeconds(tele) && !unsampled(tele) && tele.acKnown!==false?tele:null
  const level=live?.batteryPct??0
  const goal=byTime?minutesUntil(clock,now):minutes
  // Freeze the selected overhead until the player updates it to avoid moving
  // the target on each animation frame, especially while reviewing a write.
  const measured=live && !live.acConnected && live.packageW!=null && live.dischargeW!=null && live.dischargeW>live.packageW
    ?Math.ceil(live.dischargeW-live.packageW):null
  const extra=overhead??9
  const result=budget && goal ? estimate(budget.remainingWh,level,reserve,goal,extra):null
  const w=result?.watts
  const history=budget?.game
  const suggested=w && features?.caps.length?features.caps.filter(f=>f<=(w<=12?30:w<=18?45:60)).pop():null
  const dim=features?.level!=null && features.level>50
  return <div className="fgl-grid">
    <section>
      <div className="fgl-row"><CrystalIcon name="console" size={32}/><h2>¿Cuánto quieres jugar?</h2></div>
      <div className="fgl-row"><button aria-pressed={!byTime} onClick={()=>setByTime(false)}>Duración</button>
        <button aria-pressed={byTime} onClick={()=>setByTime(true)}>Hora de fin</button></div>
      <strong className="fgl-hero">{goal?duration(goal*60):'—'}</strong>
      {byTime?<label>Próxima hora local<input type="time" value={clock} onChange={e=>setClock(e.target.value)}/></label>:
        <input aria-label="Minutos de juego" type="range" min="15" max="300" step="5" value={minutes} onChange={e=>setMinutes(+e.target.value)}/>}
      <label>Reserva al terminar · {reserve} %<input type="range" min="5" max="40" value={reserve} onChange={e=>setReserve(+e.target.value)}/></label>
      <label>Consumo adicional estimado · {extra} W<input type="range" min="1" max="30" value={extra} onChange={e=>setOverhead(+e.target.value)}/></label>
      <p>Presupuesto para pantalla, memoria y otros componentes. Ajusta la estimación según la descarga medida durante el juego.</p>
      {measured!=null && measured<=30 && <button onClick={()=>setOverhead(measured)}>Usar lectura de ahora · {measured} W</button>}
    </section>
    <section className="fgl-focus">
      <div className="fgl-row"><CrystalIcon name="battery" size={32}/><h2>Plan de batería</h2><button onClick={()=>setRefresh(v=>v+1)}>Actualizar</button></div>
      <div className="fgl-battery" role="img" aria-label={'Carga '+num(live?.batteryPct??null)+' %, reserva '+reserve+' %'}>
        <i style={{width:level+'%'}}/><b style={{width:Math.min(level,reserve)+'%'}}/></div>
      <p>{num(live?.batteryPct??null)} % de carga · {num(result?.usable??null,1)} Wh disponibles tras la reserva</p>
      {w?<><strong className="fgl-hero">{w} W</strong>
        <p>Techo de TDP estimado para tu objetivo. El consumo real depende del juego. La predicción supone una carga sostenida al límite.</p>
        {(suggested||dim) && <button onClick={()=>{setFps(suggested||0);setBright(dim?50:0)}}>
          Preparar sugerencia{suggested?' · '+suggested+' FPS':''}{dim?' · brillo al 50 %':''}</button>}
        {features?.caps.length ? <label>Límite de FPS<select value={fps} onChange={e=>setFps(+e.target.value)}>
          <option value={0}>Conservar actual</option>{features.caps.map(f=><option key={f} value={f}>{f} FPS</option>)}</select></label>:null}
        {features?.level!=null && <label>Brillo<select value={bright} onChange={e=>setBright(+e.target.value)}>
          <option value={0}>Conservar actual</option>{[30,40,50,60].map(b=><option key={b} value={b}>{b} %</option>)}</select></label>}
        {live?.acConnected?<p>Desconecta el cargador para aplicar el plan.</p>:
          <Action request={{w,battery:level,cap:features?.caps.includes(fps)?fps:0,brightness:features?.level!=null?bright:0}} label="Aplicar plan"/>}
      </>:<p role="status">{budget===undefined?'Consultando la batería…':!goal?'Elige la hora de fin.':
        !budget?.remainingWh || !live || live.batteryPct==null?'Sin lectura de capacidad. Actualiza al recuperar la señal.':
        level<=reserve?'La reserva ocupa la carga restante.':'Ni 8 W alcanzan el objetivo estimado. Prueba una duración menor.'}</p>}
      {history && history.whPerHour>0 && result && <p>Con el consumo histórico de {history.app} ({num(history.whPerHour,1)} W) y esa reserva durarías aproximadamente {duration(result.usable*3600/history.whPerHour)}.</p>}
    </section>
  </div>
}
