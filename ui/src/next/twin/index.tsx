import { useEffect, useState } from 'react'
import type { BatteryHealth, Telemetry } from '../../types'
import { getBatteryHealth, getMode } from '../../api'
import { staleSeconds, unsampled } from '../../pages/shared'
import { Device } from './Device'
import { Studio } from './Studio'
import './twin.css'

export default function Twin({tele,feature,remote=false}:{tele:Telemetry|null;feature:string;remote?:boolean}) {
  if(feature==='input') return <Studio />
  const stale=staleSeconds(tele)!==null || unsampled(tele)
  return <Vision tele={stale?null:tele} stale={stale} remote={remote}/>
}

const layers={heat:'Térmica',energy:'Energía',fan:'Refrigeración',battery:'Batería',board:'Hardware',motion:'Movimiento'}
const components={cpu:'Procesador',gpu:'Gráficos',fan:'Ventilador',battery:'Batería'}
type Part=keyof typeof components
type Layer=keyof typeof layers
type Reading=number|null|undefined
function value(n:Reading,unit:string,digits=0) {
  return n!=null && Number.isFinite(n)?n.toFixed(digits)+' '+unit:'—'
}
const ac=(t:Telemetry|null)=>!t || t.acKnown===false?'—':t.acConnected?'Externa':'Batería'

function Vision({tele:t,stale,remote}:{tele:Telemetry|null;stale:boolean;remote:boolean}) {
  const [layer,setLayer]=useState<Layer>('heat')
  const [part,setPart]=useState<Part>('cpu')
  const [health,setHealth]=useState<BatteryHealth|null>(null)
  const [profile,setProfile]=useState<string|null>(null)
  const battery=part==='battery'
  const motion=layer==='motion'
  useEffect(()=>{
    if(remote)return
    let active=true
    if(battery)void getBatteryHealth().then(h=>{if(active)setHealth(h)}).catch(()=>{if(active)setHealth(null)})
    else setHealth(null)
    if(motion)void getMode().then(m=>{if(active)setProfile(m)}).catch(()=>{})
    else setProfile(null)
    return ()=>{active=false}
  },[battery,motion,remote])
  const labels:Record<Part,string>={cpu:value(t?.cpuTempC,'°C'),gpu:value(t?.gpuTempC,'°C'),fan:value(t?.fanRpm,'rpm'),battery:value(t?.batteryPct,'%')}
  const watts=value(t?.packageW,'W',1)
  const details:Record<Part,string[][]>={
    cpu:[['Frecuencia',value(t?.cpuClockMhz,'MHz')],['Consumo APU',watts]],
    gpu:[['Fotogramas',value(t?.fps,'FPS',1)],['1 % bajo',value(t?.fps1PctLow,'FPS',1)]],
    fan:[['Control',value(t?.fanDutyPct,'%')],['CPU',labels.cpu],['GPU',labels.gpu]],
    battery:[['Fuente',ac(t)],['Descarga',value(t?.dischargeW,'W',1)],['Salud',value(health?.healthPercent,'%',1)],['Celda',value(t && health?.cellTemperatureC,'°C')]],
  }
  const notes:Record<Layer,string>={
    heat:'El color estima la distribución del calor a partir de CPU y GPU. No mide la carcasa.',
    energy:'Las líneas ilustran la fuente de energía activa. Los vatios de la APU excluyen pantalla y periféricos.',
    fan:'El giro representa las RPM a escala reducida. El flujo de aire es ilustrativo.',
    battery:'Los anillos comparan carga y salud. La alimentación externa por sí sola no confirma que esté cargando.',
    board:'Selecciona un componente en la imagen o en la lista. La distribución es esquemática.',
    motion:profile?'La inclinación sigue al giroscopio según el perfil de energía. Puedes centrar la vista.':'Giro manual mientras no haya un perfil disponible.',
  }
  return <section className="twin" aria-label="Thermal Vision" data-testid="thermal-vision">
    <div className="tw-modes" role="group" aria-label="Capa del modelo">
      {(Object.keys(layers) as Layer[]).map(id=><button key={id} type="button" aria-pressed={id===layer}
        onClick={()=>{setLayer(id);setPart(id==='battery'||id==='fan'?id:'cpu')}}>{layers[id]}</button>)}
    </div>
    <div className="tw-layout">
      <div className="tw-stage-panel">
        <div className="tw-heading"><b>GPD WIN 4</b>
          {t?<span>{layer==='energy'?ac(t)+' · '+watts:'Sensores en vivo'}</span>:<span role="status">{stale?'Lectura caducada':'Sin telemetría'}</span>}
        </div>
        <Device key={motion?'motion-'+profile:'map'} profile={profile??undefined} controls follow={!remote && motion && !!profile}>
          {layer==='battery'?<BatteryDisplay t={t} health={health} select={()=>setPart('battery')}/>:
            layer!=='motion' && <MapDisplay t={t} layer={layer} part={part} select={setPart}/>}
        </Device>
        <p key={layer} className="tw-note">{notes[layer]}</p>
      </div>
      <div className="tw-readings">
        <div className="tw-parts" role="group" aria-label="Componentes">
          {(Object.keys(components) as Part[]).map(id=>
            <button type="button" key={id} aria-pressed={part===id} onClick={()=>{
              if(layer==='battery' && id!=='battery')setLayer('board')
              setPart(id)
            }}>
              <span>{components[id]}</span><b data-testid={'tw-'+id}>{labels[id]}</b>
            </button>)}
        </div>
        <div className="tw-details" data-testid="tw-details" key={part}>
          <strong>{components[part]}</strong>
          <dl>{details[part].map(([name,reading])=><div key={name}><dt>{name}</dt><dd>{reading}</dd></div>)}</dl>
          {part==='battery' && health?.cellTemperatureC==null && <small>Sin lectura de temperatura de celda.</small>}
        </div>
      </div>
    </div>
  </section>
}

function BatteryDisplay({t,health,select}:{t:Telemetry|null;health:BatteryHealth|null;select:()=>void}) {
  return <div className="tw-map" data-layer="battery">
    <svg viewBox="0 0 800 450" aria-hidden="true">
      <rect width="800" height="450" fill="#061735"/>
      {[t?.batteryPct,health?.healthPercent].map((n,i)=>
        <g key={i} transform={'translate('+(211+378*i)+' 220)'}>
          <circle r="153" fill="#091f43" stroke="#193a65" strokeWidth="22"/>
          {n!=null && <circle className="tw-fill" r="153" fill="none" stroke={i?'#6faaff':'#52efc0'} strokeWidth="22"
            strokeLinecap="round" pathLength="100" strokeDasharray="100" strokeDashoffset={100-Math.max(0,Math.min(n,100))}
            transform="rotate(-90)"/>}
          <text textAnchor="middle" fontWeight="700" fontSize="68" fill="#fff">{value(n,'%')}</text>
          <text textAnchor="middle" fontSize="42" y="63" fill="#a5d9ff">{i?'Salud':'Carga'}</text>
        </g>)}
    </svg>
    <button type="button" className="tw-pin tw-cell" aria-label="Inspeccionar Batería" onClick={select}/>
  </div>
}

const shade=(v:Reading)=>v==null || !Number.isFinite(v)?'#688196':'hsl('+Math.max(0,Math.min(202,(95-v)*3.8))+' 94% 60%)'
function MapDisplay({t,layer,part,select}:{t:Telemetry|null;layer:Layer;part:Part;select:(p:Part)=>void}) {
  const hot=layer==='heat'
  const energy=layer==='energy'
  const airflow=layer==='fan'
  const rpm=t?.fanRpm
  const fill=(v:Reading)=>hot?shade(v):'#42cefa'
  const charge=t?.batteryPct
  const power=t && t.acKnown!==false && (t.acConnected || (t.dischargeW??0)>0)
  const color=(p:Part)=>part===p?'#fff':'#78b4ec99'
  return <div className="tw-map" data-layer={layer}>
    <svg viewBox="0 0 800 450" aria-hidden="true">
      <defs>
        <pattern id="tw-grid" width="32" height="32" patternUnits="userSpaceOnUse">
          <path d="M32 0H0V32" fill="none" stroke="#4db8ff" opacity=".21" strokeWidth="2"/>
        </pattern>
        <radialGradient id="tw-cpu-zone"><stop stopColor={shade(t?.cpuTempC)}/><stop offset="1" stopColor={shade(t?.cpuTempC)} stopOpacity="0"/></radialGradient>
        <radialGradient id="tw-gpu-zone"><stop stopColor={shade(t?.gpuTempC)}/><stop offset="1" stopColor={shade(t?.gpuTempC)} stopOpacity="0"/></radialGradient>
      </defs>
      <rect width="800" height="450" fill="#05142b"/>
      <rect width="800" height="450" fill="url(#tw-grid)"/>
      {hot && <g opacity=".83">
        {t?.cpuTempC!=null && <ellipse cx="212" cy="109" rx="325" ry="194" fill="url(#tw-cpu-zone)"/>}
        {t?.gpuTempC!=null && <ellipse cx="212" cy="247" rx="324" ry="172" fill="url(#tw-gpu-zone)"/>}
      </g>}
      <g strokeLinecap="round" fill="none">
        {[-1,0,1].map(offset=><path key={offset} d="M316 131H396L438 173H496M90 125H73L52 146V207L73 228H90M317 232H408L461 179"
          transform={'translate(0 '+offset*15+')'} stroke="#407da4" strokeWidth="4"/>)}
        <path d="M216 358V288M600 362V295M364 386V328L391 301V199M610 0V57" stroke="#417ead" strokeWidth="6"/>
        {energy && power && <path d={t.acConnected?'M610 0V31H392V120H313M392 120V249H320':'M216 361V288M364 386V328L391 301V130H313'}
          stroke="#5dfadb" strokeWidth="10" className="tw-flow"/>}
        {airflow && !!rpm && [0,1,2].map(n=><path key={n} className="tw-flow" stroke="#58f6fc" strokeWidth="10"
          transform={'translate('+n*22+' 0)'} d="M365 248C486 342 554 243 558 186L558 0"/>)}
      </g>
      {(['cpu','gpu'] as const).map((id,i)=><g key={id} transform={'translate(92 '+(57+i*127)+')'}>
        <rect width="238" height="107" rx="14" fill="#06152be6" stroke={color(id)} strokeWidth={part===id?6:3}/>
        <rect x="10" y="10" width="218" height="87" fill={fill(i?t?.gpuTempC:t?.cpuTempC)} opacity=".4" rx="8"/>
        <text x="119" y="70" textAnchor="middle" fill="white" fontSize="50" fontWeight="700">{id.toUpperCase()}</text>
      </g>)}
      <g transform="translate(600 175)">
        <circle r="135" fill="#081b33" stroke={color('fan')} strokeWidth={part==='fan'?6:3}/>
        <g className={rpm && rpm>0?'tw-rotor':''} style={{animationDuration:Math.max(.65,5200/(rpm||1))+'s'}}>
          {Array.from({length:12},(_,i)=><path key={i} d="M0 -33 Q-33 -75 4 -122 Q20 -124 40 -114 Q-3 -78 14 -30Z"
            fill={airflow?'#6fe5f7':'#559bdd'} transform={'rotate('+i*30+')'}/>)}
        </g>
        <circle r="28" fill="#164784" stroke="#9eddfa" strokeWidth="4"/>
      </g>
      <rect x="128" y="341" width="544" height="76" rx="16" fill="#071d39" stroke={color('battery')} strokeWidth={part==='battery'?6:3}/>
      <rect x="672" y="360" width="12" height="38" fill="#81aac9" rx="5"/>
      <rect x="138" y="351" width={charge==null?0:524*Math.min(1,Math.max(0,charge/100))} height="56" rx="7" fill="#26c995"/>
      <text x="400" y="395" textAnchor="middle" fontWeight="700" fontSize="46" stroke="#091a37" strokeWidth="9" paintOrder="stroke" fill="white">{value(charge,'%')}</text>
    </svg>
    {(Object.keys(components) as Part[]).map(id=>
      <button type="button" key={id} className={'tw-pin tw-'+id} aria-label={'Inspeccionar '+components[id]}
        onClick={()=>select(id)} aria-pressed={part===id} />)}
  </div>
}
