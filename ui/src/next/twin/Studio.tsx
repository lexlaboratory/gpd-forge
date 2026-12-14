import { useEffect, useRef, useState } from 'react'
import { Device } from './Device'

const names=['A','B','X','Y','LB','RB','L2','R2','Vista','Menú','L3','R3','↑','↓','←','→','Inicio']
// XY in mm from the centre of the model, matching the landmarks of console.ts.
const pins=[
  [89,13.3],[97.1,21.4],[80.9,21.4],[89,29.5],
  [-83,43],[83,43],[-91,40],[91,40],[-80.5,-34.9],[80.5,-34.9],
  [-88.8,22.1],[86.4,-6.1],[-88.8,4],[-88.8,-11.82],[-96.7,-3.92],[-80.9,-3.92],
]
const bound=(v:number,min=0)=>Math.min(1,Math.max(min,v))
const pct=(n:number)=>Math.round(100*n)+' %'
const blank=()=>({title:'',status:'none',id:'',buttons:[] as boolean[],seen:[] as boolean[],axes:[0,0,0,0],
  trigger:[0,0],peaks:[0,0],drift:null as number[]|null,remaining:0})
type Snapshot=ReturnType<typeof blank>
const messages:Record<string,string>={
  none:'Pulsa un botón para detectar el mando.', unsupported:'Se necesita un mando estándar con dos sticks y dos gatillos.',
  denied:'El sistema impidió leer el mando.', paused:'Vuelve a la ventana para continuar.',
}
function usePad(test:boolean,reset:number,measure:number) {
  const [result,set]=useState(blank)
  const [selected,select]=useState('')
  const [choices,setChoices]=useState<string[]>([])
  const run=useRef({test,measure})
  useEffect(()=>{run.current={test,measure}},[test,measure])
  useEffect(()=>{
    let frame=0,initial='',lastSignature='',lastDevices='?',lastTime=0
    let current=blank()
    let session=false,started=0,rest=[0,0],count=0,sequence=0
    const publish=()=>{
      const signature=JSON.stringify(current)
      if(signature!==lastSignature) {
        lastSignature=signature
        set(current)
      }
    }
    const poll=(now:number)=>{
      frame=requestAnimationFrame(poll)
      const {test,measure}=run.current
      if(sequence!==measure || !test) {
        sequence=measure
        session=test && measure>0
        started=0
      }
      if(now-lastTime<(test?15:65)) return
      const interrupted=now-lastTime>250
      lastTime=now
      let devices:Gamepad[]=[]
      let status='none'
      try {
        if(document.hidden || !document.hasFocus()) status='paused'
        else devices=Array.from(navigator.getGamepads()).filter((pad):pad is Gamepad=>!!pad && pad.connected!==false)
      } catch { status='denied' }
      const ids=devices.map(pad=>pad.index+' · '+pad.id)
      if(ids.join('|')!==lastDevices) {
        lastDevices=ids.join('|')
        setChoices(ids)
      }
      const index=Math.max(0,ids.indexOf(selected))
      const pad=devices[index]
      if(!pad || pad.mapping!=='standard' || pad.buttons.length<16 ||
        pad.axes.length<4 || ![...pad.axes.slice(0,4),pad.buttons[6]?.value,pad.buttons[7]?.value].every(Number.isFinite)) {
        current={...blank(),title:pad?.id??'',id:ids[index]||'',status:pad?'unsupported':status}
        if(initial)session=false
        initial=''
        publish()
        return
      }
      if(initial!==ids[index]) {
        if(initial)session=false
        initial=ids[index]
        current=blank()
      }
      const buttons=pad.buttons.map(b=>b.pressed)
      const axes=pad.axes.slice(0,4).map(v=>Math.round(bound(v,-1)*1000)/1000)
      const trigger=[6,7].map(i=>bound(pad.buttons[i].value))
      const peaks=trigger.map((val,i)=>Math.max(val,current.peaks[i]))
      const seen=buttons.map((down,i)=>down || !!current.seen[i])
      let drift=current.drift,remaining=0
      if(test && session) {
        if(!started || interrupted) {
          started=now
          rest=[0,0]
          count=0
        }
        for(const i of [0,1])rest[i]=Math.max(rest[i],Math.hypot(axes[i*2],axes[i*2+1]))
        count++
        remaining=Math.max(1,Math.ceil((started+3000-now)/1000))
        if(now>=started+3000 && count>=30) {
          drift=rest
          session=false
          remaining=0
        }
      }
      current={title:pad.id,id:initial,status:'ready',buttons,seen,axes,trigger,peaks,drift,remaining}
      publish()
    }
    frame=requestAnimationFrame(poll)
    return ()=>cancelAnimationFrame(frame)
  },[reset,selected])
  return {result,choices,select}
}

export function Studio(){
  const [testing,start]=useState(false)
  const [reset,clear]=useState(0)
  const [measure,sample]=useState(0)
  const [zone,setZone]=useState(10)
  const {result:pad,choices,select}=usePad(testing,reset,measure)
  const ready=pad.status==='ready'
  function end(){start(false);sample(0)}
  useEffect(()=>{
    if(!testing)return
    const timer=window.setTimeout(end,60000)
    function esc(e:KeyboardEvent){if(e.key==='Escape')end()}
    window.addEventListener('keydown',esc)
    return ()=>{clearTimeout(timer);window.removeEventListener('keydown',esc)}
  },[testing])
  return <section className="twin" data-testid="input-studio" aria-label="Input Studio" data-pad-testing={testing?'':undefined}>
    <div className="tw-toolbelt">
      <button type="button" aria-pressed={testing} onClick={()=>testing?end():start(true)}>
        {testing?'Terminar prueba':'Probar mando'}</button>
      <button type="button" disabled={!testing || !ready || !!pad.remaining}
        onClick={()=>sample(n=>n+1)}>Medir reposo</button>
      <button type="button" onClick={()=>{sample(0);clear(n=>n+1)}}>Reiniciar</button>
      {choices.length>1 && <select value={pad.id} aria-label="Mando" onChange={e=>{sample(0);select(e.target.value)}}>
        {choices.map(id=><option key={id}>{id}</option>)}</select>}
    </div>
    <div className="tw-layout">
      <div className="tw-stage-panel">
        <div className="tw-heading"><b>{pad.title || 'GPD WIN 4'}</b>
          <span role="status">{ready?testing?'Prueba activa':'Vista previa':messages[pad.status]}</span></div>
        <Device controls><PadScreen pad={pad} zone={zone}/></Device>
        <div className="tw-keys" data-testid="tw-buttons">
          {names.map((label,i)=><span key={label} data-down={pad.buttons[i]} data-seen={pad.seen[i]}
            aria-label={label+' · '+(pad.buttons[i]?'Pulsado':pad.seen[i]?'Probado':'Pendiente')}>{label}</span>)}
        </div>
        <p className="tw-note">{testing?'Navegación por mando en pausa durante un minuto. Esc termina la prueba. Vista + Menú abre el panel rápido.':
          'Inicia la prueba para pulsar botones sin navegar. Los botones probados conservan un contorno.'}</p>
      </div>
      <div className="tw-readings">
        <div className="tw-details">
          <strong>Gatillos</strong>
          {['L2','R2'].map((name,i)=><div className="tw-trigger" key={name} data-testid={'tw-'+name}>
            <div><b>{name}</b><span>{ready?pct(pad.trigger[i]):'—'}</span><span>Máx. {ready?pct(pad.peaks[i]):'—'}</span></div>
            <div className="tw-rail"><i style={{transform:'scaleX('+pad.trigger[i]+')'}}/></div>
          </div>)}
        </div>
        <div className="tw-details">
          <strong>Sticks · X / Y</strong>
          <dl>{['Izq.','Der.'].map((label,i)=><div key={label}><dt>{label}</dt>
            <dd>{ready?pct(pad.axes[i*2])+' / '+pct(pad.axes[i*2+1]):'—'}</dd></div>)}</dl>
          <label className="tw-zone">Zona muerta visual <b>{zone} %</b>
            <input type="range" min={0} max={40} value={zone} aria-label="Zona muerta visual"
              onChange={e=>setZone(e.currentTarget.valueAsNumber)} />
          </label>
          <p role="status" className="tw-note">{pad.remaining>0?'Suelta ambos sticks · '+pad.remaining+' s':
            pad.drift?'Desvío máximo en reposo · Izq. '+pct(pad.drift[0])+' · Der. '+pct(pad.drift[1])+
              (pad.drift.some(n=>n>zone/100)?' · Fuera de zona':' · Dentro de zona'):
              'Suelta los sticks antes de medir el reposo durante 3 s. El círculo central solo cambia en esta vista.'}</p>
        </div>
      </div>
    </div>
  </section>
}

function PadScreen({pad,zone}:{pad:Snapshot;zone:number}) {
  const ready=pad.status==='ready'
  return <>
    <svg className="tw-map" viewBox="0 0 800 450" aria-hidden="true">
      <rect width="800" height="450" fill="#05152c"/>
      {['L','R'].map((side,i)=>{
        const x=pad.axes[i*2],y=pad.axes[i*2+1]
        return <g key={side} transform={'translate('+(205+390*i)+' 206)'}>
          <circle r="158" fill="#0c2952" stroke="#5295d7" strokeWidth="5"/>
          <circle r="79" fill="none" stroke="#4376a6" strokeWidth="2"/>
          <path d="M-158 0H158M0 -158V158" stroke="#4376a6" strokeWidth="3"/>
          <circle r={zone*1.58} fill="#36baff66" stroke="#8ed8ff" strokeWidth="3"/>
          {ready && <circle cx={x*158} cy={y*158} r="15" fill={Math.hypot(x,y)>zone/100?'#56ffe2':'#ebf3ff'}/>}
          <text y="214" textAnchor="middle" fontSize="44" fontWeight="700" fill="#c6e9ff">{side}</text>
        </g>
      })}
    </svg>
    <svg className="tw-pins" viewBox="-110 -49.0625 220 98.125" aria-hidden="true">
      {pins.map(([x,y],i)=>pad.buttons[i] && <circle key={i} cx={x} cy={-y} r={i===10||i===11?7:4} fill="#32ffee99" stroke="#8bfff9" strokeWidth=".8"/>)}
      {ready && [0,1].map(i=><circle key={i} cx={pins[i+10][0]+pad.axes[i*2]*7} cy={-pins[i+10][1]+pad.axes[i*2+1]*7}
        r="2" fill="#86feff" stroke="#004871" strokeWidth=".45"/>)}
    </svg>
  </>
}
