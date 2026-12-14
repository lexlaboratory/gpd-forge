// GPD Forge UI — System page plus battery budget, power source, backup/restore, guardian, update note. GPL-3.0-or-later.
import { DiagnosticDetails, SecondaryFrame } from './SecondaryFrame'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import type { Telemetry, BatteryBudget, BatteryHealth, ChargeGuard, Guardian, PowerSourceConfig, UpdateCheck } from '../types'
import {
  getBudget, getBatteryHealth, getChargeGuard, setChargeGuard, getGuardian, setGuardian, getPowerSource, setPowerSource,
  settingsExportUrl, importSettings, checkUpdate,
} from '../api'
import { Readout, Toggle, Button, Segmented, Badge } from '../components'
import { useToast } from '../Toast'
import { DoctorCard } from './DoctorCard'
import { StandbyPanel } from '../StandbyPanel'
import { MODES } from './shared'
import { HealthCard, PanicCoolButton, FreezerCard } from './MonitorPage'

export function SystemPage({ tele }: { tele: Telemetry | null }) {
  return (
    <>
      <HealthCard />
      <PanicCoolButton />
      <DoctorCard />
      {/* Here rather than on the Dashboard next to the budget: the budget answers "how long until
          this dies", which changes minute to minute, while health answers "how much pack is left
          after two years", which changes over months. Putting a figure that barely moves in a live
          panel teaches people to stop reading the panel. */}
      <BatteryHealthCard />
      <ChargeGuardCard />
      {/* Three states, not two. `tdpVerified` is nullable since 2026-09-02: null means nothing has
          written a power limit yet (or the backend cannot report a readback), which is not the same
          claim as "the firmware reverted it". A freshly started daemon showing "TDP unverified"
          would be reporting a failure that never happened. */}
      <SecondaryFrame icon="bolt" title="Control de potencia" hint={
        <Badge tone={tele?.tdpVerified === true ? 'ok' : tele?.tdpVerified === false ? 'warn' : 'muted'}>
          {tele?.tdpVerified === true ? 'TDP verificado'
            : tele?.tdpVerified === false ? 'TDP sin verificar'
            : 'TDP sin lectura'}
        </Badge>}>
        <p className="muted">GPD Forge toma el control del TDP cuando es el único controlador activo. La opción <code>-Substitute</code> del instalador detiene y desactiva MotionAssistant y GPD Tool.</p>
      </SecondaryFrame>
      <FreezerCard />
      {/* No "not measured" caveat here any more: the daemon actually measures now, and the panel
          reports per-field whether it has a reading. A blanket warning next to real data would be
          its own kind of dishonesty. */}
      <StandbyPanel />
    </>
  )
}

export function BatteryBudgetCard() {
  const [b, setB] = useState<BatteryBudget | null>(null)
  useEffect(() => {
    const t = () => getBudget().then(setB).catch(() => {})
    t(); const id = setInterval(t, 5000); return () => clearInterval(id)
  }, [])
  if (!b || b.minutesRemaining == null) return null
  return (
    <SecondaryFrame icon="battery" title="Autonomía estimada" hint={`${b.dischargeW.toFixed(1)} W de descarga`}>
      <div className="battery-budget" data-testid="battery-budget">
        <div className="bb-main">{b.minutesRemaining}<span className="tile-unit"> min restantes</span></div>
        <div className="bb-proj">{b.projections.map((p) => <span key={p.watts} className="bb-chip">{p.watts} W → {p.minutes} min</span>)}</div>
      </div>
    </SecondaryFrame>
  )
}

/**
 * How much of the pack's factory capacity survives, and how fast it is going.
 *
 * Written around what this board WILL NOT tell us. Cycle count and cell temperature are null here
 * and the card says so with the daemon's own reason rather than hiding the rows — a missing row
 * looks like a bug, and an invented number is worse than either. The trend is likewise absent until
 * there are samples from two different days, and it explains itself while it waits.
 */
export function BatteryHealthCard() {
  const [h, setH] = useState<BatteryHealth | null>(null)
  // Fetched once per mount: capacity moves over months, so polling it would be noise.
  useEffect(() => { getBatteryHealth().then(setH).catch(() => {}) }, [])

  if (!h) return null

  if (h.unavailable) {
    return (
      <SecondaryFrame icon="battery" title="Salud de la batería">
        <p className="muted">Sin datos de capacidad de la batería.</p>
        <DiagnosticDetails message={h.unavailable} testid="battery-health-unavailable" />
      </SecondaryFrame>
    )
  }

  // No health figure means a capacity read failed. Showing the card with a dash is right; showing
  // "0 %" would announce a dead battery because a WMI query came back empty.
  const pct = h.healthPercent

  return (
    <SecondaryFrame icon="battery"
      title="Salud de la batería"
      hint={h.chemistry ? <Badge tone="muted">{h.chemistry === 'Lithium-ion' ? 'Ion de litio' : h.chemistry}</Badge> : undefined}
    >
      <div className="battery-budget" data-testid="battery-health">
        <div className="bb-main" data-testid="battery-health-pct">
          {pct == null ? '--' : pct.toFixed(1)}<span className="tile-unit"> % de la capacidad original</span>
        </div>
        <div className="bb-proj">
          {h.fullChargeMwh != null && h.designedMwh != null && (
            <span className="bb-chip" data-testid="battery-health-capacity">
              {(h.fullChargeMwh / 1000).toFixed(1)} de {(h.designedMwh / 1000).toFixed(1)} Wh
            </span>
          )}
          {h.degradationPoints != null && (
            <span className="bb-chip" data-testid="battery-health-trend">
              {h.degradationPoints >= 0 ? '−' : '+'}{Math.abs(h.degradationPoints).toFixed(1)} pts
              {' '}en {h.samples.length} muestras
            </span>
          )}
        </div>
      </div>

      {h.trendUnavailable && (
        <DiagnosticDetails message={h.trendUnavailable} testid="battery-health-trend-pending" />
      )}
      {h.cycleCountUnavailable && (
        <>
          <p className="muted">Ciclos de carga sin lectura.</p>
          <DiagnosticDetails message={h.cycleCountUnavailable} testid="battery-health-cycles-unavailable" />
        </>
      )}
      {h.cycleCount != null && (
        <p className="muted" data-testid="battery-health-cycles">Ciclos de carga {h.cycleCount}</p>
      )}
    </SecondaryFrame>
  )
}

/**
 * The charge guard.
 *
 * The card leads with what it CANNOT do, because the obvious expectation of anything called a charge
 * guard is "stop at 80 %", and this board has no path to that. Burying the refusal under a row of
 * toggles would let someone assume the feature is doing something it is not — which is worse than
 * not shipping it, since they would stop worrying about a pack that is still ageing.
 */
export function ChargeGuardCard() {
  const toast = useToast()
  const [g, setG] = useState<ChargeGuard | null>(null)
  useEffect(() => { getChargeGuard().then(setG).catch(() => {}) }, [])

  const patch = async (p: Parameters<typeof setChargeGuard>[0]) => {
    const next = await setChargeGuard(p).catch(() => null)
    if (!next) return
    // The POST returns only the settings, so merge rather than replace: assigning the response
    // wholesale would blank the counters until the next mount.
    setG((prev) => (prev ? { ...prev, ...next } : prev))
    toast.push({ kind: 'info', message: 'Protección de carga actualizada' })
  }

  if (!g) return null

  return (
    <SecondaryFrame icon="battery"
      title="Protección de carga"
      hint={<Badge tone={g.enabled ? 'ok' : 'muted'}>{g.enabled ? 'Vigilando' : 'Desactivada'}</Badge>}
    >
      <div className="battery-budget" data-testid="charge-guard">
        <div className="bb-main" data-testid="charge-guard-hours">
          {g.totalHoursAtHighSoc.toFixed(1)}<span className="tile-unit"> h con carga alta</span>
        </div>
        <div className="bb-proj">
          <span className="bb-chip">{g.episodes} episodio{g.episodes === 1 ? '' : 's'}</span>
          {g.episodeHours != null && (
            <span className="bb-chip" data-testid="charge-guard-episode">
              Conectado desde hace {g.episodeHours.toFixed(1)} h
            </span>
          )}
        </div>
      </div>

      <p className="muted">Registra las horas con carga alta y puede reducir el TDP para mantener el equipo más fresco. El control de carga queda a cargo del equipo.</p>
      <DiagnosticDetails message={g.advisory} testid="charge-guard-advisory" />

      <Toggle
        on={g.enabled}
        onClick={() => patch({ enabled: !g.enabled })}
        label="Contar las horas conectado con carga alta"
        testid="charge-guard-enabled"
      />
      <Toggle
        on={g.coolWhileCharging}
        onClick={() => patch({ coolWhileCharging: !g.coolWhileCharging })}
        label={`Limitar a ${g.coolToW} W por encima de ${g.highSocPct} % de batería`}
        testid="charge-guard-cool"
      />
    </SecondaryFrame>
  )
}

// --- Settings -----------------------------------------------------------------
export function PowerSourceCard() {
  const toast = useToast()
  const [cfg, setCfg] = useState<PowerSourceConfig | null>(null)
  useEffect(() => { getPowerSource().then(setCfg).catch(() => {}) }, [])

  const patch = async (p: Partial<PowerSourceConfig>) => {
    const n = await setPowerSource(p).catch(() => null)
    if (n) { setCfg(n); toast.push({ kind: 'info', message: 'Cambio automático de energía actualizado' }) }
  }

  if (!cfg) return null
  const options = (prefix: string) => MODES.map((m) => ({ id: m.id, label: m.label, testid: `${prefix}-${m.id}` }))
  return (
    <SecondaryFrame icon="plug" title="Cambio de energía" hint="Selecciona el modo que se activa al conectar o retirar el cargador.">
      <div className="row">
        <Toggle on={cfg.enabled} onClick={() => patch({ enabled: !cfg.enabled })} label="Cambiar de modo automáticamente" testid="powersource-enabled" />
      </div>
      <p className="muted">En batería</p>
      <Segmented label="Modo en batería" testid="powersource-battery-modes"
        options={options('powersource-battery')} value={cfg.onBatteryMode}
        onChange={(id) => patch({ onBatteryMode: id })} />
      <p className="muted">Con cargador</p>
      <Segmented label="Modo con cargador" testid="powersource-ac-modes"
        options={options('powersource-ac')} value={cfg.onAcMode}
        onChange={(id) => patch({ onAcMode: id })} />
    </SecondaryFrame>
  )
}

export function BackupRestoreCard() {
  const toast = useToast()
  const fileInput = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<unknown>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setFileName(file.name)
    setPending(null)
    file.text().then((text) => {
      try { setPending(JSON.parse(text)) }
      catch { toast.push({ kind: 'error', message: `${file.name} no es un archivo JSON válido` }) }
    }).catch(() => toast.push({ kind: 'error', message: `No se pudo leer ${file.name}` }))
  }

  const onApply = async () => {
    if (!pending) return
    setBusy(true)
    const r = await importSettings(pending).catch((error: unknown) => {
      toast.push({ kind: 'error', message: error instanceof Error ? error.message : 'No se pudo restaurar la copia' })
      return null
    })
    setBusy(false)
    if (!r) return
    toast.push({ kind: 'success', message: r.applied.length ? `Ajustes restaurados · ${r.applied.join(', ')}` : 'El archivo no contiene ajustes compatibles' })
    setPending(null)
    setFileName(null)
  }

  return (
    <SecondaryFrame icon="profiles" title="Copia de seguridad" hint="Exporta o restaura los ajustes de GPD Forge.">
      <div className="row">
        <Button variant="accent" testid="settings-export" href={settingsExportUrl()} download="gpd-forge-settings.json">Exportar ajustes</Button>
      </div>
      <div className="row">
        <input ref={fileInput} hidden type="file" accept="application/json" data-testid="settings-import-file" onChange={onFile} />
        <Button variant="ghost" onClick={() => fileInput.current?.click()}>Seleccionar archivo JSON</Button>
        <Button testid="settings-import-apply" onClick={onApply} disabled={!pending || busy}>
          {busy ? 'Restaurando…' : 'Restaurar copia'}
        </Button>
      </div>
      {fileName && <p className="muted" data-testid="settings-import-filename">Archivo seleccionado · {fileName}</p>}
    </SecondaryFrame>
  )
}

export function GuardianCard() {
  const toast = useToast()
  const [g, setG] = useState<Guardian | null>(null)
  useEffect(() => { getGuardian().then(setG).catch(() => {}) }, [])
  const patch = async (p: Partial<Guardian>) => {
    const n = await setGuardian(p).catch(() => null)
    if (n) { setG((prev) => ({ ...(prev as Guardian), ...n })); toast.push({ kind: 'info', message: 'Protección térmica actualizada' }) }
  }
  if (!g) return null
  return (
    <SecondaryFrame icon="temp" title="Protección térmica" hint={<Badge tone={g.throttling ? 'warn' : 'ok'}>{g.throttling ? 'Limitando potencia' : 'En espera'}</Badge>}>
      <p className="muted">Emite alertas por sobrecalentamiento o batería baja y reduce el TDP al alcanzar el umbral térmico.</p>
      <div className="row">
        <Toggle on={g.enabled} onClick={() => patch({ enabled: !g.enabled })} label="Activar protección térmica" testid="guardian-enabled" />
      </div>
      <div className="row">
        <Toggle on={g.autoThrottle} onClick={() => patch({ autoThrottle: !g.autoThrottle })} label="Reducir el TDP por temperatura" testid="guardian-autothrottle" />
      </div>
      <div className="stats">
        <Readout label="Umbral térmico" value={`${g.tempThrottleC}`} unit="°C" />
        <Readout label="Temperatura crítica" value={`${g.tempCriticalC}`} unit="°C" />
        <Readout label="TDP mínimo" value={`${g.throttleFloorW}`} unit="W" />
        <Readout label="Batería baja" value={`${g.batteryLowPct}`} unit="%" />
      </div>
      <p className="muted" data-testid="guardian-status">
        {g.throttling ? `Limitando a ${g.throttledToW} W. ` : 'Sin reducción de potencia. '}
        {g.lastAlert ? `Última alerta · ${g.lastAlert}` : 'Sin alertas.'}
      </p>
    </SecondaryFrame>
  )
}

// Update note — only rendered once an update is actually confirmed available.
export function UpdateNote() {
  const [info, setInfo] = useState<UpdateCheck | null>(null)
  useEffect(() => { checkUpdate().then(setInfo).catch(() => {}) }, [])
  if (!info?.updateAvailable) return null
  return (
    <p className="muted" data-testid="update-available">
      Actualización disponible → {info.latest}
      {info.url && <> · <a href={info.url} target="_blank" rel="noreferrer">Notas de la versión</a></>}
    </p>
  )
}
