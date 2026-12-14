// GPD Forge UI — Fan page. GPL-3.0-or-later.
import { SecondaryFrame } from './SecondaryFrame'
import { useEffect, useRef, useState } from 'react'
import type { Telemetry, FanInfo } from '../types'
import { setFan, getFanInfo, setFanManualDuty } from '../api'
import { FAN_LABEL, reading, fractionOf } from './shared'
import { Badge, Readout, Segmented, Slider, type Tone } from '../components'

export const FAN_MODES = ['Auto', 'Quiet', 'Balanced', 'Aggressive', 'Manual']
export const FAN_GATE_CLOSED_ADVISORY =
  'El servicio guarda el modo hasta que el controlador admita cambios en este equipo.'
const MAX_CPU_C = 100
const MIN_EFFECTIVE_DUTY = 40
const MIN_DUTY_PCT = Math.ceil((MIN_EFFECTIVE_DUTY / 255) * 1000) / 10
const rawToPct = (duty: number) => Math.max(MIN_DUTY_PCT, Math.round((duty / 255) * 1000) / 10)
const pct = (duty: number | null | undefined) => duty == null ? '--' : `${Math.round((duty / 255) * 100)}%`
const tempTone = (c: number | null): Tone | undefined =>
  c == null ? undefined : c > 85 ? 'danger' : c > 75 ? 'warn' : 'ok'
interface ExpectedFanStatus { mode: string; requestedDuty: number | null }

export function FanPage({ tele }: { tele: Telemetry | null }) {
  const [fan, setFanInfo] = useState<FanInfo>({ mode: 'Auto', manualDuty: 128, controllable: false })
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [draftPct, setDraftPct] = useState(rawToPct(128))
  const [expectedStatus, setExpectedStatus] = useState<ExpectedFanStatus | null>(null)
  const mounted = useRef(true)
  const pendingRef = useRef(false)
  const writeRevision = useRef(0)

  useEffect(() => {
    mounted.current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const refresh = async () => {
      if (pendingRef.current) {
        timer = setTimeout(refresh, 1000)
        return
      }
      const revision = writeRevision.current
      try {
        const next = await getFanInfo()
        if (stopped) return
        if (revision !== writeRevision.current) { timer = setTimeout(refresh, 1000); return }
        setFanInfo(next)
        setDraftPct(rawToPct(next.manualDuty))
        setError(next.status?.error ?? null)
        timer = setTimeout(refresh, 1000)
      } catch (e) {
        if (stopped) return
        if (revision !== writeRevision.current) { timer = setTimeout(refresh, 1000); return }
        setError(`No se pudo actualizar el estado del ventilador. ${e instanceof Error ? e.message : 'Error desconocido'}`)
        timer = setTimeout(refresh, 2000)
      }
    }
    void refresh()
    return () => { stopped = true; mounted.current = false; if (timer) clearTimeout(timer) }
  }, [])

  const startPending = (value: boolean) => { pendingRef.current = value; setPending(value) }
  const pick = async (mode: string) => {
    writeRevision.current++
    startPending(true)
    setError(null)
    try {
      const accepted = await setFan(mode)
      if (!mounted.current) return
      setExpectedStatus({
        mode: accepted,
        requestedDuty: accepted === 'Manual' ? Math.max(MIN_EFFECTIVE_DUTY, Math.round(fan.manualDuty)) : null,
      })
      setFanInfo((current) => ({ ...current, mode: accepted }))
      try {
        const current = await getFanInfo()
        if (!mounted.current) return
        setFanInfo(current)
        setError(current.status?.error ?? null)
      } catch (e) {
        setError(`Se guardó el modo del ventilador. No se pudo actualizar su estado. ${e instanceof Error ? e.message : 'Error desconocido'}`)
      }
    } catch (e) {
      if (mounted.current) setError(`No se pudo cambiar el modo del ventilador. ${e instanceof Error ? e.message : 'Error desconocido'}`)
    } finally {
      if (mounted.current) startPending(false)
    }
  }
  const commitDuty = async (value: number) => {
    const rawDuty = Math.max(MIN_EFFECTIVE_DUTY, Math.min(255, Math.round((value / 100) * 255)))
    writeRevision.current++
    startPending(true)
    setError(null)
    try {
      const updated = await setFanManualDuty(rawDuty)
      if (!mounted.current) return
      setExpectedStatus({ mode: 'Manual', requestedDuty: rawDuty })
      setFanInfo(updated)
      setDraftPct(rawToPct(updated.manualDuty))
      setError(updated.status?.error ?? null)
    } catch (e) {
      if (mounted.current) {
        setDraftPct(rawToPct(fan.manualDuty))
        setError(`No se pudo cambiar la velocidad del ventilador. ${e instanceof Error ? e.message : 'Error desconocido'}`)
      }
    } finally {
      if (mounted.current) startPending(false)
    }
  }

  const status = fan.status
  const statusMatchesRequest = expectedStatus == null || (
    status?.mode === expectedStatus.mode &&
    (expectedStatus.requestedDuty == null || status.requestedDuty === expectedStatus.requestedDuty)
  )
  const requestedDuty = expectedStatus && !statusMatchesRequest
    ? expectedStatus.requestedDuty : status?.requestedDuty
  const verificationLabel = expectedStatus && !statusMatchesRequest ? 'Esperando confirmación'
    : status?.verified == null ? expectedStatus ? 'Pendiente' : 'Sin lectura'
      : status.verified ? 'Verificado' : 'Sin verificar'
  return (
    <SecondaryFrame icon="fan" title="Ventilador" hint={fan.controllable ? 'El modo BIOS devuelve el control al equipo.' : 'Solo se pueden guardar preferencias.'}>
      <div className="stats fan-readouts">
        <Readout label="RPM" value={reading(tele?.fanRpm)} />
        <Readout label="CPU" value={reading(tele?.cpuTempC)} unit="°C"
          fraction={fractionOf(tele?.cpuTempC, MAX_CPU_C)} tone={tempTone(tele?.cpuTempC ?? null)} />
        <Readout label="GPU" value={reading(tele?.gpuTempC)} unit="°C"
          fraction={fractionOf(tele?.gpuTempC, MAX_CPU_C)} tone={tempTone(tele?.gpuTempC ?? null)} />
      </div>
      <Segmented
        label="Modo del ventilador"
        value={fan.mode}
        onChange={pick}
        disabled={pending}
        options={FAN_MODES.map((f) => ({ id: f, label: FAN_LABEL[f] ?? f, testid: `fan-${f.toLowerCase()}` }))}
      />
      {fan.controllable ? (
        fan.mode === 'Manual' ? (
          <Slider label="Velocidad fija" testid="fan-manual-duty" value={draftPct} min={MIN_DUTY_PCT} max={100} step={0.1} unit="%"
            disabled={pending}
            onChange={setDraftPct} onCommit={commitDuty} />
        ) : (
          <p className="muted">Elige Manual para fijar la velocidad. Los otros perfiles siguen la temperatura.</p>
        )
      ) : (
        <p className="muted">{FAN_GATE_CLOSED_ADVISORY}</p>
      )}
      {error && <p role="alert" className="muted" data-testid="fan-error">{error}</p>}
      <dl className="secondary-details" data-testid="fan-status">
        <div><dt>Velocidad solicitada</dt><dd data-testid="fan-requested-duty">{pct(requestedDuty)}</dd></div>
        <div><dt>Lectura del hardware</dt><dd data-testid="fan-readback-duty">{pct(status?.observedDuty)}</dd></div>
        <div>
          <dt>Verificación</dt>
          <dd><Badge tone={statusMatchesRequest && status?.verified ? 'ok' : status?.verified === false ? 'warn' : 'muted'} testid="fan-verification">{verificationLabel}</Badge></dd>
        </div>
        <div><dt>Modo informado</dt><dd>{status?.mode ? FAN_LABEL[status.mode] ?? status.mode : 'Sin lectura'}</dd></div>
        <div><dt>Última lectura</dt><dd>{status?.atUtc ? new Date(status.atUtc).toLocaleString('es-MX') : '—'}</dd></div>
      </dl>
    </SecondaryFrame>
  )
}
