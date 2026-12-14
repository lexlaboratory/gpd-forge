// GPD Forge UI — fixed GPU clock card (Power page). GPL-3.0-or-later.
//
// What it can and cannot do is measured, not assumed (2026-10-13, GPD Win 4 / HX 370): the 890M offers
// no clock tuning through ADLX, PSMU 0x89 FIXES the clock — idle included — and only a restart hands
// it back to the driver. So the card never offers "automatic" and always says how to get back to it.
import { SecondaryFrame } from './SecondaryFrame'
import { useEffect, useState } from 'react'
import type { GpuClockInfo } from '../types'
import { getGpuClock, setGpuClock } from '../api'
import { Button, Slider } from '../components'
import { useToast } from '../Toast'

const DEFAULT_MHZ = 1400

function stateText(info: GpuClockInfo | null): string {
  if (info == null) return 'Cargando…'
  if (info.forcedMhz == null) return 'Frecuencia automática gestionada por el controlador.'
  const since = info.sinceUtc ? ` desde las ${new Date(info.sinceUtc).toLocaleTimeString('es-MX')}` : ''
  return `Frecuencia fija de ${info.forcedMhz} MHz${since}. Reinicia para volver al modo automático.`
}

export function GpuClockCard() {
  const [info, setInfo] = useState<GpuClockInfo | null>(null)
  const [draft, setDraft] = useState(DEFAULT_MHZ)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toast = useToast()

  useEffect(() => {
    getGpuClock()
      .then((v) => { setInfo(v); if (v.forcedMhz != null) setDraft(v.forcedMhz) })
      .catch((e) => setError(`No se pudo consultar la frecuencia de la GPU. ${e instanceof Error ? e.message : 'Error desconocido'}`))
  }, [])

  const apply = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const next = await setGpuClock(draft)
      setInfo(next)
      toast.push({ kind: 'success', message: `Frecuencia de GPU fijada en ${next.forcedMhz} MHz hasta reiniciar` })
    } catch (e) {
      setError(`No se pudo fijar la frecuencia de la GPU. ${e instanceof Error ? e.message : 'Error desconocido'}`)
      // Show what the daemon holds now rather than what was asked for.
      getGpuClock().then(setInfo).catch(() => {})
    } finally { setBusy(false) }
  }

  const disabled = busy || !info?.supported
  return (
    <SecondaryFrame icon="gpu" title="Frecuencia de la GPU" hint="Fija la frecuencia de la Radeon 890M hasta el próximo reinicio." testid="gpu-clock">
      <p data-testid="gpu-clock-state" role="status">{stateText(info)}</p>
      {info && !info.supported && (
        <p className="muted" data-testid="gpu-clock-unsupported">
          Requiere el controlador de potencia pawnio-strix y acceso al hardware.
        </p>
      )}
      <Slider label="Frecuencia" testid="gpu-clock-mhz" value={draft} min={info?.minMhz ?? 400} max={info?.maxMhz ?? 2900}
        step={50} unit=" MHz" onChange={setDraft} disabled={disabled} />
      <p className="muted">
        Una frecuencia fija aumenta el consumo en reposo. Reinicia la consola para recuperar la frecuencia automática.
        La suspensión y el apagado con inicio rápido conservan el ajuste.
      </p>
      <div className="row-end">
        <Button variant="accent" testid="gpu-clock-apply" onClick={apply} disabled={disabled}>
          {busy ? 'Aplicando…' : `Fijar en ${draft} MHz`}
        </Button>
      </div>
      {error && <p role="alert" className="muted" data-testid="gpu-clock-error">{error}</p>}
    </SecondaryFrame>
  )
}
