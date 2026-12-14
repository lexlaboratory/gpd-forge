import { CANCEL_EVENT } from '../hooks/useSpatialNav'
import { createPortal } from 'react-dom'
import { useCallback, useState, useRef, useLayoutEffect, type CSSProperties } from 'react'
import { Button, Toggle } from '../components'
import { PRESET_LABEL } from '../pages/shared'
import { useMotion, readSettings } from './useMotion'
import './motion.css'

export type MotionProps = { profile?: string | null }

export function MotionHero({profile}:MotionProps) {
  return <MotionPanel key={profile} profile={profile || 'windows'} />
}

export function MotionPanel({profile, full = false}:{profile:string;full?:boolean}) {
  const [inspect,setInspect] = useState(false)
  const closeViewer=useCallback(()=>setInspect(false),[])
  const [settings, setSettings] = useState(() => readSettings(profile))
  const { stage, live, reduced, center, calibrate, calibrating, feedback, store, drag } = useMotion(profile, settings)
  const editable = !live || reduced
  const status = !settings.enabled ? 'Desactivado' : !live ? 'Sin señal' : reduced ? 'Vista fija' : 'En vivo'
  const state = <span className="mv-status" data-testid="motion-status" data-live={live}>
    <i />{!full && <span className="mv-sensor-label">Giroscopio · </span>}{status}</span>

  return <div className={full?'mv-page':'mv-hero'} data-testid={full?'motion-panel':'motion-hero'}>
    <section className="mv-preview">
      {full && <header><h2>Movimiento</h2>{state}</header>}
      <DeviceStage stage={stage} editable={editable} drag={drag}/>
      {inspect && <DeviceViewer close={closeViewer}/>}
      <div className="mv-actions">
        {!full && state}
        <Button testid="motion-center" onClick={center}>
          <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="1"/><path d="M12 0v6m0 12v6M0 12h6m12 0h6"/>
          </svg>Centrar
        </Button>
        {!full && <button type="button" className="mv-expand" aria-label="Ampliar GPD WIN 4" aria-haspopup="dialog"
          title="Ampliar GPD WIN 4" onClick={()=>setInspect(true)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"/>
          </svg>
        </button>}
        {full && <Button testid="motion-calibrate" disabled={!live||calibrating} onClick={calibrate}>
          {calibrating ? 'Calibrando…' : 'Calibrar'}
        </Button>}
      </div>
      {full && <p role="status">{feedback || (editable ? 'Arrastra el modelo o usa las flechas para girarlo.' : 'Mueve el equipo o déjalo quieto para calibrar.')}</p>}
    </section>
    {full && <section className="mv-controls">
      <header><h2>Giroscopio</h2>
        <Toggle on={settings.enabled} label={<span className="forge-sr">Giroscopio</span>} testid="motion-enable"
          onClick={()=> setSettings({...settings,enabled:!settings.enabled})}/>
      </header>
      {(['sensitivity','smoothing'] as const).map(key=>
        <label key={key}>
          {key==='sensitivity'?'Sensibilidad':'Suavizado'}<strong>{settings[key]} %</strong>
          <input type="range" min={key==='sensitivity'?1:0} max="100" value={settings[key]} data-testid={'motion-'+key}
            style={{'--mv-range':settings[key]+'%'} as CSSProperties}
            onChange={event=>setSettings({...settings,[key]:event.target.valueAsNumber})}/>
        </label>)}
      <div className="mv-axes">Invertir ejes
        {(['X','Y'] as const).map(key=><Button key={key} aria-label={'Invertir eje '+key}
          aria-pressed={settings[key]} variant={settings[key]?'accent':'default'}
          onClick={()=>setSettings({...settings,[key]:!settings[key]})}>{key}</Button>)}
      </div>
      <Button variant="accent" testid="motion-save" onClick={store} disabled={calibrating}>Guardar en {PRESET_LABEL[profile] || profile}</Button>
    </section>}
  </div>
}

function DeviceStage({stage,drag,editable}:Pick<ReturnType<typeof useMotion>,'stage'|'drag'> & {editable:boolean}) {
  return (
      <div className="mv-stage" ref={stage} data-drag={editable}
        role="img" aria-label={editable?'GPD WIN 4. Arrastra o usa las flechas para girar.':'GPD WIN 4 en movimiento'}
        tabIndex={editable ? 0 : undefined}
        onPointerDown={event => { if(editable) event.currentTarget.setPointerCapture(event.pointerId) }}
        onPointerMove={event => {
          if(editable && event.currentTarget.hasPointerCapture(event.pointerId)) drag(event.movementX,event.movementY)
        }}
        onKeyDown={event => {
          if(!editable || !event.key.startsWith('Arrow')) return
          event.preventDefault()
          event.stopPropagation()
          drag(event.key==='ArrowLeft'?-16:event.key==='ArrowRight'?16:0,
            event.key==='ArrowUp'?-16:event.key==='ArrowDown'?16:0)
        }}>
        <div className="mv-art"><canvas aria-hidden="true" /></div>
      </div>
  )
}

// Separate pose, no sensor subscription or settings writes while inspecting the model.
function DeviceViewer({close}:{close:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [config]=useState(()=>({...readSettings('viewer'),enabled:false,sensitivity:65}))
  const {stage,drag,center}=useMotion('viewer',config)
  useLayoutEffect(()=>{
    const node=dialog.current!
    node.showModal()
    stage.current?.focus()
    window.addEventListener(CANCEL_EVENT,close)
    return ()=>{
      window.removeEventListener(CANCEL_EVENT,close)
      node.close()
    }
  },[stage,close])
  return createPortal(<dialog ref={dialog} aria-modal="true" aria-label="GPD WIN 4" className="mv-viewer"
    onCancel={e=>{e.preventDefault();close()}}>
    <div className="viewer-heading"><strong>GPD WIN 4</strong>
      <Button aria-label="Cerrar" onClick={close}>×</Button>
    </div>
    <DeviceStage stage={stage} drag={drag} editable/>
    <div className="viewer-foot"><span>Arrastra o usa las flechas para girar.</span>
      <Button onClick={()=>{center();stage.current?.focus()}}>Centrar</Button>
    </div>
  </dialog>,document.querySelector('.shell') ?? document.body)
}
