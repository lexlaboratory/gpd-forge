// GPD Forge UI — Monitor page (charts, history) plus freezer/health/panic cards. GPL-3.0-or-later.
import { DiagnosticDetails, SecondaryFrame } from './SecondaryFrame'
import { useEffect, useState } from 'react'
import type { Telemetry, HealthReport } from '../types'
import {
  getFrozen, freeze, thaw, getHistory, historyExportUrl, getHealthCheck, panicCool,
} from '../api'
import { Badge, Button, Chip, Icon, Readout } from '../components'
import { Sparkline, useHistory } from '../Chart'
import { useToast } from '../Toast'

// --- Monitor ------------------------------------------------------------------
export function MonitorPage({ tele }: { tele: Telemetry | null }) {
  const cpu = useHistory(tele?.cpuTempC ?? NaN)
  const watt = useHistory(tele?.packageW ?? NaN)
  const fps = useHistory(tele?.fps ?? NaN)
  const [sampleCount, setSampleCount] = useState<number | null>(null)

  useEffect(() => {
    const t = () => getHistory(5).then((h) => setSampleCount(h.samples.length)).catch(() => {})
    t(); const id = setInterval(t, 5000); return () => clearInterval(id)
  }, [])

  return (
    <>
      <SecondaryFrame icon="chart" title="Telemetría en directo" hint={<Badge tone={tele ? 'ok' : 'muted'}>{tele ? 'En directo · 1 Hz' : 'Sin señal'}</Badge>}>
        <div className="charts" data-testid="charts">
          <Sparkline data={cpu} label="CPU" unit="°C" color="var(--accent)" width={360} height={92} surface="var(--bg-elev)" testid="chart-cpu" />
          <Sparkline data={watt} label="Potencia" unit="W" color="var(--accent-2)" width={360} height={92} surface="var(--bg-elev)" testid="chart-watt" />
          <Sparkline data={fps} label="FPS" color="var(--good)" width={360} height={92} surface="var(--bg-elev)" testid="chart-fps" />
        </div>
        {/* No fill bars under these: package watts and FPS have no ceiling this build can honestly
            claim, and a meter drawn against a guessed maximum would be a fabricated reading. */}
        <p className="muted">Últimas 60 muestras por gráfica. Enfoca una serie o pasa el puntero sobre ella para consultar una muestra.</p>
      </SecondaryFrame>
      <SecondaryFrame icon="sessions" title="Historial de telemetría">
        <p className="muted" data-testid="history-count">
          {sampleCount === null ? 'Cargando…' : `${sampleCount} muestra${sampleCount === 1 ? '' : 's'} en los últimos 5 minutos`}
        </p>
        <div className="row-end">
          <Button variant="accent" testid="history-export" href={historyExportUrl()} download="gpd-forge-telemetry.csv">Exportar CSV</Button>
        </div>
      </SecondaryFrame>
      {/* The on-screen-display placeholder moved to the Hardware page, with the rest of what this
          build cannot do. A card that only describes an unbuilt feature does not belong among the
          working monitors. */}
    </>
  )
}

// --- System -------------------------------------------------------------------
export function FreezerCard() {
  const toast = useToast()
  const [name, setName] = useState('')
  const [frozen, setFrozen] = useState<string[]>([])
  useEffect(() => { getFrozen().then(setFrozen).catch(() => {}) }, [])
  const doFreeze = async () => {
    if (!name.trim()) return
    const r = await freeze(name.trim()).catch(() => null)
    if (r) {
      setFrozen(r.frozen)
      toast.push({ kind: r.suspended > 0 ? 'success' : 'warn', message: r.suspended > 0 ? `Se suspendieron ${r.suspended} procesos de ${name}` : `El proceso «${name}» no está disponible o está protegido` })
    }
  }
  const doThaw = async (n: string) => { const r = await thaw(n).catch(() => null); if (r) { setFrozen(r.frozen); toast.push({ kind: 'info', message: `Se reanudó ${n}` }) } }
  return (
    <SecondaryFrame icon="moon" title="Suspender procesos" hint={<Badge tone={frozen.length > 0 ? 'warn' : 'muted'}>{frozen.length} en pausa</Badge>}>
      <div className="job-form">
        <input className="job-input" data-testid="freezer-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre del proceso" aria-label="Proceso para suspender" />
        <Button testid="freezer-freeze" onClick={() => { void doFreeze() }}>Suspender</Button>
      </div>
      <ul className="job-list" data-testid="frozen-list">
        {frozen.length === 0 && <li className="job-empty">No hay procesos en pausa.</li>}
        {frozen.map((n) => (
          <li key={n} className="job-row">
            {/* .job-row is a 3-column grid; the state badge fills the leading column so the
                Thaw action still lands hard right instead of beside the name. */}
            <Badge tone="warn">En pausa</Badge>
            <span className="job-cmd-text">{n}</span>
            <Chip onClick={() => { void doThaw(n) }}>Reanudar</Chip>
          </li>
        ))}
      </ul>
      <p className="muted">Suspende los hilos del proceso indicado. El servicio requiere permisos elevados y protege los procesos críticos.</p>
    </SecondaryFrame>
  )
}

// System health check / anomaly detection — pure rules on the daemon (core/Health/HealthCheck.cs)
// evaluated against a real telemetry snapshot. Polls slowly; this is diagnostic, not live telemetry.
export const HEALTH_LEVEL_LABEL: Record<string, string> = { ok: 'Correcto', warn: 'Aviso', critical: 'Crítico' }
const HEALTH_TONE = { ok: 'ok', warn: 'warn', critical: 'danger' } as const
const HEALTH_ISSUE_LABEL: Record<string, string> = {
  telemetry_stale: 'La telemetría no se ha actualizado',
  telemetry_unavailable: 'Sin telemetría disponible',
  fan_not_spinning: 'El ventilador está detenido con la CPU caliente',
  thermal_critical: 'Temperatura crítica',
  tdp_not_holding: 'El TDP aplicado no coincide con la solicitud',
  high_discharge: 'Descarga elevada de batería',
}

export function HealthCard() {
  const [report, setReport] = useState<HealthReport | null>(null)
  useEffect(() => {
    const t = () => getHealthCheck().then(setReport).catch(() => {})
    t(); const id = setInterval(t, 5000); return () => clearInterval(id)
  }, [])

  return (
    <SecondaryFrame icon="hardware" title="Estado del sistema" testid="health-card"
      hint={report && <Badge tone={HEALTH_TONE[report.status]} testid="health-status">{HEALTH_LEVEL_LABEL[report.status] ?? report.status}</Badge>}>
      {!report ? (
        <p className="muted">Analizando la telemetría…</p>
      ) : report.issues.length === 0 ? (
        <p className="health-ok-msg" data-testid="health-ok"><Icon name="check" size={16} /> Sin anomalías detectadas.</p>
      ) : (
        <ul className="rules" data-testid="health-issues">
          {report.issues.map((i) => (
            <li key={i.code} className={`rule cap-row health-issue-${i.level}`} data-testid={`health-issue-${i.code}`}>
              <span className="rule-app">{HEALTH_ISSUE_LABEL[i.code] ?? 'Anomalía detectada'}</span>
              <Badge tone={i.level === 'critical' ? 'danger' : 'warn'}>{HEALTH_LEVEL_LABEL[i.level] ?? i.level}</Badge>
              <div className="cap-reason">
                <span>Regla {i.code}</span>
                <DiagnosticDetails message={i.message} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">Comprueba el ventilador, los límites térmicos, el TDP y la descarga de batería cada 5 segundos.</p>
    </SecondaryFrame>
  )
}

// Panic cool — a dead-simple, always-available safety action: floor TDP + max fan, right now.
export const PANIC_STAPM_W = 8
export function PanicCoolButton() {
  const toast = useToast()
  const [busy, setBusy] = useState(false)

  const go = async () => {
    setBusy(true)
    const r = await panicCool().catch(() => null)
    setBusy(false)
    if (!r) { toast.push({ kind: 'error', message: 'No se pudo enfriar porque el servicio no respondió' }); return }
    toast.push({
      kind: r.applied ? 'success' : 'warn',
      message: r.applied
        ? `Enfriamiento aplicado. TDP de ${r.stapmW} W y ventilador en modo Intenso.`
        : `Enfriamiento solicitado con ventilador en modo Intenso. TDP de ${r.stapmW} W sin verificar.`,
    })
  }

  return (
    <SecondaryFrame icon="temp" title="Enfriamiento de emergencia" testid="panic-card" hint={<Badge tone="danger">Acción inmediata</Badge>}>
      <div className="grid2">
        <Readout label="TDP sostenido" value={String(PANIC_STAPM_W)} unit="W" />
        <Readout label="Ventilador" value="Intenso" />
      </div>
      <p className="muted">Reduce de inmediato el TDP y aumenta la velocidad del ventilador.</p>
      <div className="row-end">
        <Button variant="danger" testid="panic-cool" onClick={() => { void go() }} disabled={busy}>
          {busy ? 'Enfriando…' : 'Enfriar ahora'}
        </Button>
      </div>
    </SecondaryFrame>
  )
}
