import { useMemo, type ReactNode } from 'react'
import { readSettings, useMotion } from '../../motion/useMotion'
import './device.css'

interface Props {
  pose?:readonly number[]|null
  follow?:boolean
  profile?:string
  children?:ReactNode
  controls?:boolean
}

// The phone can supply tilt from Forge Link. Only the local Motion layer may
// subscribe to sensors. Both routes share the same mesh and WebGL fallback.
export function Device({pose,follow=false,profile='windows',children,controls=false}:Props) {
  const config=useMemo(()=>{
    const settings=readSettings(profile)
    return {...settings,enabled:follow && settings.enabled}
  },[profile,follow])
  const {stage,drag,live,reduced,center}=useMotion(profile,config,pose)
  const remote=pose?.length===3 && pose.every(Number.isFinite)
  const manual=reduced || (!live && !remote)
  return <div className="twin-device">
    <div ref={stage} className="twin-stage" data-drag={manual} data-testid="twin-model"
      tabIndex={manual?0:undefined} role="group" aria-label={manual?'GPD WIN 4. Arrastra o usa las flechas para girar.':'GPD WIN 4 en movimiento'}
      onPointerDown={e=>{
        if(manual && !(e.target as HTMLElement).closest('button'))e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={e=>{if(manual && e.currentTarget.hasPointerCapture(e.pointerId))drag(e.movementX,e.movementY)}}
      onKeyDown={e=>{
        if(!manual || e.target!==e.currentTarget || !e.key.startsWith('Arrow')) return
        e.preventDefault()
        e.stopPropagation()
        drag(e.key==='ArrowLeft'?-16:e.key==='ArrowRight'?16:0,e.key==='ArrowUp'?-16:e.key==='ArrowDown'?16:0)
      }}>
      <div className="twin-art"><canvas aria-hidden="true" />
        {children && <div data-console-plane="">{children}</div>}
      </div>
    </div>
    {controls && <div className="twin-model-tools"><span>
      {reduced?'Movimiento reducido':live?'Giroscopio en vivo':follow?config.enabled?'Sin señal del giroscopio':'Giroscopio desactivado':'Arrastra o usa las flechas'}
    </span><button type="button" onClick={center}>Centrar</button></div>}
  </div>
}
