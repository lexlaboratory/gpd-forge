import { SecondaryFrame } from './SecondaryFrame'
import { useEffect, useState } from 'react'
import { Badge } from '../components'

interface TriggerValue { value: number; max: number | null }
type PadState = 'none' | 'unsupported' | 'standard'

export function TriggerDiagnostics() {
  const [padState, setPadState] = useState<PadState>('none')
  const [left, setLeft] = useState<TriggerValue>({ value: 0, max: null })
  const [right, setRight] = useState<TriggerValue>({ value: 0, max: null })

  useEffect(() => {
    let frame = 0
    let active = true
    let maxLeft: number | null = null
    let maxRight: number | null = null
    const sample = () => {
      if (!active) return
      const pads = typeof navigator.getGamepads === 'function' ? Array.from(navigator.getGamepads()) : []
      const pad = pads.find((entry) => entry != null)
      if (!pad) {
        setPadState('none')
        setLeft({ value: 0, max: maxLeft })
        setRight({ value: 0, max: maxRight })
      } else if (pad.mapping !== 'standard' || pad.buttons.length <= 7) {
        setPadState('unsupported')
      } else {
        const l = Math.min(1, Math.max(0, pad.buttons[6]?.value ?? 0))
        const r = Math.min(1, Math.max(0, pad.buttons[7]?.value ?? 0))
        maxLeft = Math.max(maxLeft ?? 0, l)
        maxRight = Math.max(maxRight ?? 0, r)
        setPadState('standard')
        setLeft({ value: l, max: maxLeft })
        setRight({ value: r, max: maxRight })
      }
      frame = requestAnimationFrame(sample)
    }
    frame = requestAnimationFrame(sample)
    return () => { active = false; cancelAnimationFrame(frame) }
  }, [])

  const pct = (value: number) => `${Math.round(value * 100)}%`
  const row = (name: string, id: string, trigger: TriggerValue) => {
    const pressed = padState === 'standard' && trigger.value > 0.05
    return (
      <div className="trigger-reading" data-testid={id}>
        <div className="trigger-reading-head">
          <strong>{name}</strong>
          <Badge tone={pressed ? 'ok' : 'muted'}>
            {padState !== 'standard' ? 'Sin lectura' : pressed ? 'Pulsado' : 'Suelto'}
          </Badge>
        </div>
        <dl className="secondary-details">
          <div><dt>Lectura actual</dt><dd>{padState === 'standard' ? pct(trigger.value) : '--'}</dd></div>
          <div><dt>Máximo</dt><dd>{trigger.max == null ? '--' : pct(trigger.max)}</dd></div>
        </dl>
      </div>
    )
  }

  return (
    <SecondaryFrame icon="games" title="Diagnóstico de gatillos" hint="Lecturas en directo de mandos con asignación estándar." testid="trigger-diagnostics">
      {padState === 'none' && <p className="muted" role="status">No se detectó un mando</p>}
      {padState === 'unsupported' && <p className="muted" role="status">La asignación de este mando es incompatible con la lectura de L2 y R2.</p>}
      <div className="trigger-readings">
        {row('L2', 'trigger-left', left)}
        {row('R2', 'trigger-right', right)}
      </div>
      <p className="muted">Mantén pulsado L2 o R2 y suéltalo para comprobar su recorrido y el máximo registrado.</p>
    </SecondaryFrame>
  )
}
