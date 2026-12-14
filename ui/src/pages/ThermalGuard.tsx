// GPD Forge — manual dashboard thermal protection. GPL-3.0-or-later.
import { useEffect, useRef, useState } from 'react'
import type { Guardian } from '../types'
import { CrystalIcon } from '../components/CrystalIcon'
import './thermal-guard.css'

type Props = {
  guardian: Guardian | null
  sensor: boolean
  online: boolean
  busy: boolean
  limit: number | null
  protect: (enable: boolean) => Promise<void>
}

export function ThermalGuard({ guardian: g, sensor, online, busy, limit, protect }: Props) {
  const [confirm, setConfirm] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const ready = online && g && typeof g.enabled === 'boolean' && typeof g.autoThrottle === 'boolean'
    && Number.isFinite(g.tempThrottleC) && Number.isFinite(g.tempCriticalC)
  const armed = !!(ready && g.enabled && g.autoThrottle)
  const verified = armed && g.throttling && limit != null && limit > 0
    && g.throttledToW != null && limit <= g.throttledToW
  const state = !ready ? (busy ? 'Actualizando…' : 'Sin conexión')
    : !sensor ? 'Sin sensor' : !g.enabled ? 'Desactivada' : !armed ? 'Solo avisos'
    : !g.throttling ? 'Activa' : verified ? 'Límite ' + limit + ' W' : 'Sin verificar'
  const warn = !sensor || !armed || (g?.throttling && !verified)
  useEffect(() => { if (!armed || busy) setConfirm(false) }, [armed, busy])
  const close = () => { setConfirm(false); toggle.current?.focus() }

  return <section data-testid="thermal-guard" className="dc-glass dc-guard" aria-label="Protección térmica"
    onKeyDown={e => { if (confirm && e.key === 'Escape') { e.preventDefault(); close() } }}>
    <CrystalIcon name="shield" size={26} />
    <div className="guard-label">
      <strong>Protección térmica</strong>
      {ready && <small>Reducción {g.tempThrottleC} °C · Crítica {g.tempCriticalC} °C</small>}
    </div>
    <span role="status" className="guard-state" data-warn={!!warn}>{state}</span>
    <button type="button" role="switch" ref={toggle} aria-checked={armed} disabled={!ready || busy}
      aria-label="Reducir el TDP por temperatura" aria-expanded={confirm}
      data-testid="thermal-toggle" title={armed ? 'Cambiar a solo avisos' : 'Activar protección y reducción del TDP'}
      onClick={() => armed ? setConfirm(!confirm) : void protect(true)}><span /></button>
    {confirm && armed && <div className="guard-confirm">
      <span>Forge dejará de reducir el TDP si la CPU se calienta.</span>
      <button type="button" onClick={close}>Cancelar</button>
      <button type="button" onClick={() => { close(); void protect(false) }}>Solo avisos</button>
    </div>}
  </section>
}
