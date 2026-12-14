import {useEffect, useState} from 'react'
import {getBatteryHealth, getChargeGuard, getGuardian} from '../../api'
import type {Telemetry} from '../../types'
import {atEnd, current, go, useFlight} from './recorder'
import {f, Graph, Label, saveAs, stamp, Stats, trend, useData} from './Shared'
import {BlackBox, Replay} from './Replay'
import Nilo from './Nilo'
import Time from './Time'
import './flight.css'

function DNA(){
  const {data:b,status}=useData(getBatteryHealth)
  const guard=useData(getChargeGuard)
  const [days,change]=useState(90)
  const samples=(b?.samples??[]).filter(s=>Date.parse(s.atUtc)>=Date.now()-days*86400000).sort((a,b)=>Date.parse(a.atUtc)-Date.parse(b.atUtc))
  const valid=samples.filter(s=>s.healthPercent!=null)
  const delta=valid.length>1?atEnd(valid)!.healthPercent!-valid[0].healthPercent!:null
  return <>
    <section data-testid="flight-dna">
      <Label title="Capacidad conservada" icon="leaf"/>
      {status??<>
        <strong className="fl-value">{f(b?.healthPercent,' %',1)}</strong>
        {b?.unavailable&&<p>{b.unavailable}</p>}
        <Stats rows={[
          ['Capacidad plena',f(b?.fullChargeMwh,' mWh')],['De fábrica',f(b?.designedMwh,' mWh')],
          ['Ciclos',b?.cycleCount==null?'Sin lectura':String(b.cycleCount)],['Celdas',f(b?.cellTemperatureC,' °C',1)],
        ]}/>
        <div className="fl-row">{[7,30,90,365].map(n=><button key={n} aria-pressed={n===days} onClick={()=>change(n)}>{n} d</button>)}</div>
        {delta!=null?<><Graph title="Salud por muestra · %" series={samples.map(s=>s.healthPercent)}/>
          <p>{stamp(Date.parse(valid[0].atUtc))} – {stamp(Date.parse(atEnd(valid)!.atUtc))} · Variación de {f(delta,' puntos',2)}.</p></>:
          <p>Necesitas dos lecturas de salud en el periodo para comparar la capacidad.</p>}
        <button disabled={!b?.samples?.length} onClick={()=>saveAs('Forge-bateria',b)}>Exportar historial</button>
      </>}
    </section>
    <section>
      <Label title="Tiempo con carga alta" icon="battery"/>
      {guard.status??<><strong className="fl-value">{f(guard.data?.totalHoursAtHighSoc,' h',1)}</strong>
        <p>{f(guard.data?.episodes)} episodios con el equipo enchufado y la batería al {f(guard.data?.highSocPct,' %')} o más. El guardián puede avisarte. La carga la controla el firmware.</p></>}
      <button onClick={()=>go('mission')}>Planificar autonomía</button>
    </section>
  </>
}

function Sense({t}:{t:Telemetry|null}){
  const {points,guardian}=useFlight()
  const fallback=useData(getGuardian)
  const guard=guardian??fallback.data
  const target=guard?.tempThrottleC
  const result=target!=null?trend(points,target):undefined
  const temp=t?.cpuTempC
  const state=temp==null?'Sin lectura reciente':target==null?'Sin umbral configurado':guard?.throttling?'Guardián actuando':
    temp>=target?'Umbral alcanzado':!result?'Reuniendo muestras…':!result.reliable?'Carga variable':
      result.eta?'Posible cruce en unos '+result.eta+' s':'Sin cruce previsto en 30 s'
  return <>
    <section data-testid="flight-sense">
      <Label title="Tendencia térmica" icon="temp"/>
      <strong className="fl-value">{f(temp,' °C',1)}</strong>
      <h3>{state}</h3>
      {!guardian&&fallback.status}
      <Graph title="CPU · °C" series={points.map(p=>p.cpuTempC)} forecast={temp==null||target==null||temp>=target?undefined:result?.forecast}/>
      <Stats rows={[['Pendiente',f(t?result?.slope:null,' °C/s',2)],['Umbral',f(target,' °C')],['APU',f(t?.packageW,' W',1)],['Ventilador',f(t?.fanRpm,' rpm')]]}/>
      <p>La línea discontinua estima hasta diez segundos si se mantiene la tendencia de los últimos catorce. La previsión se pausa ante saltos de potencia, ventilación o temperatura.</p>
      <p>Esta estimación no activa controles. {guard&&!guard.autoThrottle||guard&&!guard.enabled?'La reducción térmica automática está desactivada.':''}</p>
      <div className="fl-row"><button onClick={()=>go('thermal')}>Thermal Vision</button><button onClick={()=>go('box')}>Investigar incidente</button></div>
    </section>
  </>
}
export default function Flight({tele,feature}:{tele:Telemetry|null;feature:string}){
  const [expired,expire]=useState(false)
  useEffect(()=>{
    expire(false)
    const id=setTimeout(()=>expire(true),Math.max(0,3000-(tele?.sampleAgeMs??0)))
    return ()=>clearTimeout(id)
  },[tele])
  const t=!expired&&current(tele)?tele:null
  return <div className="flight">
    {feature==='box'?<BlackBox online={!!t}/>:feature==='replay'?<Replay/>:feature==='time'?<Time/>:
      feature==='dna'?<DNA/>:feature==='sense'?<Sense t={t}/>:<Nilo t={t}/>}
  </div>
}
