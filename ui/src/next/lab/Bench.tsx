import { useEffect, useRef, useState } from 'react'
import { FAN_LABEL, PRESET_LABEL, reading } from '../../pages/shared'
import { when } from '../../pages/sessionFormat'
import type { Telemetry } from '../../types'
import { Action } from './Action'
import { CrystalIcon } from '../../components/CrystalIcon'
import { best, type Goal, type Run } from './math'
import { measure, runs, saveRuns } from './measure'

const labels:Record<Goal,string>={battery:'Autonomía',cool:'Menos calor',efficient:'Eficiencia',speed:'Rendimiento',silent:'Silencio'}
const group=(r:Run)=>[r.app,r.scene,r.ac?'Corriente':'Batería',PRESET_LABEL[r.mode],FAN_LABEL[r.fan]??r.fan,r.cap?r.cap+' FPS':'Sin límite solicitado'].join(' · ')

export function Bench({silent,tele}:{silent:boolean,tele:Telemetry|null}){
  const [data,update]=useState(runs)
  const [selected,choose]=useState('')
  const [target,setTarget]=useState(15)
  const [scene,setScene]=useState(data[0]?.scene??'Escena 1')
  const [ceiling,setCeiling]=useState(4000)
  const [goal,setGoal]=useState<Goal>(silent?'silent':'efficient')
  const [msg,setMsg]=useState('')
  const [pending,setPending]=useState(false)
  const cancel=useRef<AbortController|null>(null)
  useEffect(()=>()=>cancel.current?.abort(),[])
  const keys=[...new Set(data.map(group))]
  const key=keys.includes(selected)?selected:keys[0]
  const items=data.filter(r=>group(r)===key).sort((a,b)=>a.w-b.w)
  const winner=best(items,goal,ceiling)
  async function start(){
    if(cancel.current || !scene.trim())return
    const ctrl=new AbortController()
    cancel.current=ctrl
    setPending(true)
    try{
      const result=await measure(scene.trim(),ctrl.signal,setMsg)
      ctrl.signal.throwIfAborted()
      const next=[result,...runs()].slice(0,300)
      saveRuns(next)
      update(next)
      choose(group(result))
      setMsg('Medición guardada en este equipo.')
    }catch(e){setMsg(ctrl.signal.aborted?'Prueba cancelada.':e instanceof Error ? e.message:'No se pudo medir la partida.')}
    finally{cancel.current=null;setPending(false)}
  }
  function remove(at:number){
    try{
      const rest=runs().filter(r=>r.at!==at)
      saveRuns(rest)
      update(rest)
    }catch{setMsg('No se pudo eliminar la medición.')}
  }
  const scale=Math.max(1,...items.map(r=>r.fps))
  return <div className="fgl-grid">
    <section>
      {silent?<><div className="fgl-row"><CrystalIcon name="moon" size={32}/><h2>Tope de ruido orientativo</h2></div>
        <strong className="fgl-hero">{ceiling} RPM</strong>
        <input type="range" min="1000" max="8000" step="100" aria-label="Máximo observado de RPM" value={ceiling} onChange={e=>setCeiling(+e.target.value)}/>
        <p>Elige la mejor tasa de FPS registrada sin superar estas revoluciones. Las RPM son una referencia de ruido. El ventilador sigue libre para enfriar el equipo.</p>
        <p>Ahora · {reading(tele?.fanRpm)} RPM</p></>:<>
        <div className="fgl-row"><CrystalIcon name="speed" size={32}/><h2>Prueba por etapas</h2></div>
        <p>Elige un límite, vuelve al juego y repite el mismo recorrido. Para comparar, cambia sólo el TDP y mide otra vez. Requiere protección térmica activa.</p>
        <strong className="fgl-hero">{target} W</strong>
        <input aria-label="TDP de prueba" type="range" min="8" max="25" value={target} onChange={e=>setTarget(+e.target.value)} disabled={pending}/>
        <Action request={{w:target}} disabled={pending}/>
      </>}
      <label>Escena de prueba<input value={scene} disabled={pending} maxLength={48} onChange={e=>setScene(e.target.value)}/></label>
      <p>La medición usa el TDP actual. Tienes 8 s para volver al juego, 10 s de estabilización y 20 s de captura. Mantén esta vista abierta.</p>
      {pending?<button onClick={()=>cancel.current?.abort()}>Cancelar medición</button>:
        <button className="fgl-cta" disabled={!scene.trim()} onClick={start}>Medir sin cambiar ajustes</button>}
      <p role="status">{msg}</p>
    </section>
    <section className="fgl-focus">
      <div className="fgl-row"><CrystalIcon name="chart" size={32}/><h2>{silent?'Más FPS bajo tu tope':'Comparar resultados'}</h2></div>
      {keys.length?<label>Juego y condiciones<select value={key} onChange={e=>{choose(e.target.value);setScene(data.find(r=>group(r)===e.target.value)!.scene)}}>
        {keys.map(k=><option key={k}>{k}</option>)}</select></label>:null}
      {!silent && <div className="fgl-row">{(['efficient','battery','cool','speed'] as Goal[]).map(g=>
        <button key={g} aria-pressed={goal===g} onClick={()=>setGoal(g)}>{labels[g]}</button>)}</div>}
      {!items.length?<p>Al terminar una prueba verás aquí la temperatura máxima, el consumo real y los FPS de cada límite.</p>:<>
        {winner?<><strong className="fgl-hero">{winner.w} W</strong>
          <p>{items.length===1?'Única prueba disponible':labels[goal]+' entre las pruebas registradas'} · {reading(winner.fps,1)} FPS · {reading(winner.cpu)} °C máx.</p>
          <div className="fgl-row"><Action disabled={pending} request={{w:winner.w,silent:silent?winner:undefined}}/>
            <Action disabled={pending} label="Guardar perfil" request={{w:winner.w,save:winner}}/></div></>:
          <p>{silent?'Ninguna prueba con RPM verificadas cumple el tope.':'Necesitas una prueba en batería con descarga medida.'}</p>}
        <p>La eficiencia se calcula con el consumo de la APU. Las pruebas de batería comparan descarga total.</p>
        {items.map(r=><details key={r.at}>
          <summary>{r.w} W · {reading(r.fps,1)} FPS · {reading(r.fps/r.pkg,2)} FPS/W {winner===r?'★':''}
            <span className="fgl-meter"><i style={{width:100*r.fps/scale+'%'}}/></span></summary>
          <p>{when(new Date(r.at).toISOString())} · {reading(r.low,1)} FPS en el 1 % bajo · {reading(r.cpu)} °C máx. · {reading(r.rpm)} RPM máx.</p>
          <p>{reading(r.pkg,1)} W de APU · {reading(r.drain,1)} W de batería</p>
          <button disabled={pending} onClick={()=>remove(r.at)}>Eliminar prueba</button>
        </details>)}
      </>}
    </section>
  </div>
}
