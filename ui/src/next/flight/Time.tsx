import { useEffect, useState } from 'react'
import { MODES, PRESET_LABEL } from '../../pages/shared'
import type { ModeId } from '../../types'
import { Label, saveAs, stamp } from './Shared'
import {
  bookmark, differences, finishTrial, inspect, pin, remove, restore,
  toggleWatch, tryProfile, useSnapshots, type Snapshot,
} from './snapshots'

const nameOf=(s:Snapshot)=>(s.stable?'★ ':'')+s.name+' · '+stamp(s.at)
function Compare({target,rows,busy}:{target:Snapshot;rows:Snapshot[];busy:boolean}){
  const [live,set]=useState<Snapshot>()
  const [err,error]=useState('')
  const [against,choose]=useState(0)
  const [confirm,ask]=useState('')
  const [version,refresh]=useState(0)
  useEffect(()=>{
    let valid=true
    error('')
    set(undefined)
    inspect('Actual').then(s=>{if(valid)set(s)}).catch(()=>{if(valid)error('No se pudieron leer los ajustes actuales.')})
    return ()=>{valid=false}
  },[target,version,busy])
  const source=rows.find(s=>s.at===against)??live
  const diff=source?differences(source,target):[]
  return <>
    <label>Comparar desde
      <select value={against} onChange={e=>{choose(+e.target.value);ask('')}}>
        <option value={0}>Ajustes actuales</option>
        {rows.filter(s=>s!==target).map(s=><option key={s.at} value={s.at}>{nameOf(s)}</option>)}
      </select>
    </label>
    <div data-testid="flight-diff">
      {source?diff.length?diff.map(([key,a,b])=><div className="fl-diff" key={key}><strong>{key}</strong><span>{a}</span><b>→ {b}</b></div>):
        <p>Los ajustes compatibles coinciden.</p>:<p>{err||'Leyendo ajustes…'}</p>}
    </div>
    <div className="fl-row">
      <button disabled={busy} onClick={()=>{refresh(version+1);choose(0);ask('')}}>Actualizar</button>
      <button className="fl-primary" disabled={busy||!live||against!==0||!diff.length} onClick={()=>ask('restore')}>Restaurar</button>
      <button disabled={busy||target.stable} onClick={()=>pin(target)}>Marcar estable</button>
      <button onClick={()=>saveAs('Forge-settings-'+target.at,target.data)}>Exportar JSON</button>
      <button disabled={busy||target.stable} onClick={()=>ask('remove')}>Eliminar</button>
    </div>
    {confirm&&<div className="fl-confirm">
      <p>{confirm==='restore'?'Se guardará el estado actual y se aplicarán las diferencias a la derecha. El guardián y el control automático de FPS quedan intactos.':'Este punto se eliminará del historial local.'}</p>
      <div className="fl-row"><button disabled={busy||!live} onClick={()=>{
        if(confirm==='restore'&&live)void restore(target,live)
        else if(confirm==='remove')void remove(target)
        ask('')
      }}>Confirmar {confirm==='restore'?'restauración':'eliminación'}</button>
      <button onClick={()=>ask('')}>Cancelar</button></div>
    </div>}
  </>
}
export default function Time(){
  const {snapshots,message,pending,trial,watch}=useSnapshots()
  const [id,select]=useState(0)
  const [name,edit]=useState('')
  const [mode,set]=useState<ModeId>('battery')
  const [confirm,ask]=useState(false)
  const target=snapshots.find(s=>s.at===id)??snapshots[0]
  const stable=snapshots.find(s=>s.stable)
  const busy=pending||!!trial
  return <>
    <section>
      <Label title="Puntos de restauración" icon="profiles"><span>{snapshots.length} / 24</span></Label>
      <p>Conserva perfiles, potencia manual, ventilación, brillo y reglas de alimentación. Se reserva espacio para el último punto marcado estable.</p>
      <div className="fl-row">
        <input aria-label="Etiqueta" placeholder="Nombre opcional" maxLength={60} value={name} onChange={e=>edit(e.target.value)}/>
        <button data-testid="flight-bookmark" className="fl-primary" disabled={busy} onClick={()=>{select(0);void bookmark(name);edit('')}}>Guardar punto</button>
      </div>
      <label><input type="checkbox" checked={watch} disabled={busy} onChange={e=>toggleWatch(e.target.checked)}/> Guardar cambios compatibles desde Forge</label>
      <p role="status">{message}</p>
      {target&&<>
        <label>Volver a
          <select data-testid="flight-snapshot" value={target.at} onChange={e=>select(+e.target.value)}>
            {snapshots.map(s=><option key={s.at} value={s.at}>{nameOf(s)}</option>)}
          </select>
        </label>
        <div className="fl-row">
          {snapshots.length>1&&<button onClick={()=>select(snapshots[1].at)}>Ver cambio anterior</button>}
          {stable&&<button onClick={()=>select(stable.at)}>Ver punto estable</button>}
        </div>
        <Compare key={target.at} target={target} rows={snapshots} busy={busy}/>
      </>}
    </section>
    <section>
      <Label title="Prueba de cinco minutos" icon="speed"/>
      {trial?<><p>{PRESET_LABEL[trial.target]} activo. Retorno previsto a {PRESET_LABEL[trial.before.mode]} a las {new Date(trial.due).toLocaleTimeString('es-MX')}.</p>
        <div className="fl-row"><button disabled={pending} onClick={()=>finishTrial()}>Volver ahora</button><button disabled={pending} onClick={()=>finishTrial(true)}>Conservar</button></div></>:
        <>
          <p>Forge debe seguir abierto. Si cierras la aplicación, cambias ajustes o interviene el guardián, el retorno puede cancelarse. Se crea un punto antes de empezar.</p>
          <div className="fl-row">
            <select aria-label="Perfil en prueba" value={mode} onChange={e=>{set(e.target.value as ModeId);ask(false)}}>
              {MODES.filter(m=>m.id!=='standby').map(m=><option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
            {confirm?<><button disabled={pending} onClick={()=>{ask(false);void tryProfile(mode)}}>Aplicar {PRESET_LABEL[mode]} y volver en 5 min</button>
              <button onClick={()=>ask(false)}>Cancelar</button></>:<button disabled={pending} onClick={()=>ask(true)}>Probar perfil</button>}
          </div>
        </>}
    </section>
  </>
}
