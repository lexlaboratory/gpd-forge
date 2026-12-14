// GPD Forge UI — Fan page. GPL-3.0-or-later.
import { SecondaryFrame } from './SecondaryFrame'
import { useEffect, useRef, useState } from 'react'
import type { Telemetry, FanInfo, FanCurve } from '../types'
import { setFan, getFanInfo, setFanManualDuty, setFanCurve } from '../api'
import { FAN_LABEL, reading, fractionOf } from './shared'
import { Badge, Button, Readout, Segmented, Slider, type Tone } from '../components'

import './cooling.css'

const curveKeys = ['p40', 'p55', 'p70', 'p80', 'p85'] as const
const floors = [16, 29, 52, 75, 93]
const defaults: FanCurve = { p40: 20, p55: 40, p70: 60, p80: 85, p85: 95 }
const fanLabel = (id: string) => id === 'Custom' ? 'Curva propia' : FAN_LABEL[id] ?? id

function CurveEditor({ value, pending, save }: {
  value: FanCurve; pending: boolean; save: (curve: FanCurve) => Promise<void>
}) {
  const [draft, setDraft] = useState(value)
  const points = [...curveKeys.map(k => [Number(k.slice(1)), draft[k]]), [90, 100]]
  const positions = points.map(([temp, percent]) => [8 + (temp - 40) * 5.6, 107 - percent])
  return (
    <section className="cooling-editor" id="curve-editor" aria-label="Curva propia">
      <p className="muted">El ventilador sube con la temperatura de la CPU. Al llegar a 90 °C pasa al 100 % sin esperar.</p>
      <svg viewBox="0 0 296 124" role="img" aria-label={points.map(([t, p]) => t + ' °C al ' + p + ' %').join(', ')}>
        <path d="M8 32H288 M8 57H288 M8 82H288 M8 107H288" stroke="var(--border)" />
        <polyline fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" points={positions.map(p => p.join(',')).join(' ')} />
        {positions.map(([x, y], i) => <g key={x} fill="currentColor">
          <circle cx={x} cy={y} r="4" />
          <text x={x} y="121" textAnchor="middle" fontSize="11">{points[i][0]}°</text>
        </g>)}
      </svg>
      {curveKeys.map((key, i) => (
        <Slider key={key} label={key.slice(1) + ' °C'} testid={'curve-' + key} value={draft[key]} unit="%"
          min={Math.max(floors[i], i ? draft[curveKeys[i - 1]] : 0)}
          max={i === curveKeys.length - 1 ? 100 : draft[curveKeys[i + 1]]}
          disabled={pending} onChange={v => setDraft({ ...draft, [key]: v })} />
      ))}
      <p className="muted">Los puntos solo pueden subir o mantenerse. Al enfriar, la reducción es gradual.</p>
      <div className="row-end">
        <Button variant="ghost" disabled={pending} onClick={() => setDraft(defaults)}>Restablecer</Button>
        <Button variant="accent" testid="curve-save" disabled={pending} onClick={() => save(draft)}>Guardar y activar</Button>
      </div>
    </section>
  )
}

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
  const [editing, setEditing] = useState(false)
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
        if (!editing) setError(next.status?.error ?? null)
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
  }, [editing])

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

  const saveCurve = async (curve: FanCurve) => {
    if (pendingRef.current) return
    writeRevision.current++
    startPending(true)
    setError(null)
    try {
      const accepted = await setFanCurve(curve)
      if (!mounted.current) return
      if (accepted.mode !== 'Custom' || !accepted.curve) throw new Error('El servicio no confirmó la curva.')
      setFanInfo(accepted)
      setExpectedStatus({ mode: 'Custom', requestedDuty: null })
      setEditing(false)
    } catch (e) {
      if (mounted.current) setError('No se guardó la curva. ' + (e instanceof Error ? e.message : ''))
    } finally { if (mounted.current) startPending(false) }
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
      {'curve' in fan && (
        <Button variant={fan.mode === 'Custom' ? 'accent' : 'ghost'} testid="fan-curve" aria-expanded={editing} aria-controls={editing ? "curve-editor" : undefined} disabled={pending}
          onClick={() => setEditing(!editing)}>
          {editing ? 'Cancelar edición' : fan.mode === 'Custom' ? 'Curva propia activa · Editar' : 'Crear o editar curva propia'}
        </Button>
      )}
      {editing && <CurveEditor value={fan.curve ?? defaults} pending={pending} save={saveCurve} />}
      {error && <p role="alert" className="muted" data-testid="fan-error">{error}</p>}
      <dl className="secondary-details" data-testid="fan-status">
        <div><dt>Velocidad solicitada</dt><dd data-testid="fan-requested-duty">{pct(requestedDuty)}</dd></div>
        <div><dt>Lectura del hardware</dt><dd data-testid="fan-readback-duty">{pct(status?.observedDuty)}</dd></div>
        <div>
          <dt>Verificación</dt>
          <dd><Badge tone={statusMatchesRequest && status?.verified ? 'ok' : status?.verified === false ? 'warn' : 'muted'} testid="fan-verification">{verificationLabel}</Badge></dd>
        </div>
        <div><dt>Modo informado</dt><dd>{status?.mode ? fanLabel(status.mode) : 'Sin lectura'}</dd></div>
        <div><dt>Última lectura</dt><dd>{status?.atUtc ? new Date(status.atUtc).toLocaleString('es-MX') : '—'}</dd></div>
      </dl>
    </SecondaryFrame>
  )
}
