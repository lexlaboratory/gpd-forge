import { useLayoutEffect, useRef } from 'react'
import { Toggle } from '../components'
import { drawIcon, type IconFrame } from './art'
import { useSmartSettings } from './state'
import './smart.css'

const styles = [
  ['auto', 'Contextual', 'Nilo en el escritorio, temperatura al jugar y anillo al cambiar el TDP.'],
  ['nilo', 'Nilo', 'La expresión y el color de Nilo cambian con la actividad y la temperatura.'],
  ['pulse', 'Pulso', 'El número muestra la métrica elegida y la línea indica el estado térmico.'],
  ['core', 'Núcleo', 'El anillo representa el límite de TDP. El color identifica el perfil.'],
] as const

const metrics = [
  ['temp', 'Temperatura CPU'], ['watts', 'Consumo APU'], ['tdp', 'Límite TDP'],
  ['fps', 'FPS'], ['battery', 'Batería'],
] as const

const previews: IconFrame[] = [
  {style:'nilo', mood:'idle', value:'', fraction:0, accent:'#39efcf'},
  {style:'pulse', mood:'warm', value:'78', fraction:0, accent:'#ffbb42'},
  {style:'core', mood:'game', value:'', fraction:.55, accent:'#308fff'},
]

function Sample({frame}:{frame:IconFrame}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    if (canvas.current) drawIcon(canvas.current, frame)
  }, [frame])
  return <canvas ref={canvas} width="112" height="112" aria-hidden="true" />
}

export function SmartSettings() {
  const [current, patch] = useSmartSettings()
  return <section id="smart-icon-settings" tabIndex={-1} data-testid="smart-icon-settings" aria-labelledby="smart-title">
    <h3 id="smart-title">Icono inteligente</h3>
    <div role="group" aria-label="Estilo de la bandeja" className="smart-styles">
      {styles.map(([id,name],i) =>
        <button key={id} type="button" data-testid={'tray-style-'+id} aria-pressed={current.style===id}
          onClick={()=>patch({style:id})}>
          <span className="smart-sample">
            {id==='auto' ? previews.map(frame=><Sample key={frame.style} frame={frame}/>) : <Sample frame={previews[i-1]} />}
          </span>
          {name}
        </button>
      )}
    </div>
    <p className="muted" aria-live="polite">{styles.find(([id])=>current.style===id)?.[2]}</p>
    {current.style==='pulse' && <>
      <label className="smart-metric">Métrica
        <select data-testid="tray-metric" value={current.metric} disabled={current.rotate}
          onChange={e=>patch({metric:e.target.value as typeof current.metric})}>
          {metrics.map(([id,text])=><option key={id} value={id}>{text}</option>)}
        </select>
      </label>
      <Toggle testid="tray-rotate" on={current.rotate} onClick={()=>patch({rotate:!current.rotate})}
        label="Alternar métricas cada 5 s" />
    </>}
    <Toggle testid="tray-animate" on={current.animate} onClick={()=>patch({animate:!current.animate})}
      label="Animar el icono" />
    <Toggle testid="tray-hover" on={current.hover} onClick={()=>patch({hover:!current.hover})}
      label="Mostrar resumen al pasar el cursor" />
  </section>
}
