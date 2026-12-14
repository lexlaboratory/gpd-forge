// GPD Forge UI — Power page (editable per-mode TDP presets). GPL-3.0-or-later.
import { SecondaryFrame } from './SecondaryFrame'
import { useEffect, useState } from 'react'
import type { Preset, TdpInfo, Telemetry, ModeId, IncumbentsInfo, PowerInput } from '../types'
import { getProfiles, setProfile, getTdp, getTelemetry, getMode, getIncumbents, getPowerInput } from '../api'
import { Badge, Button, Readout, Segmented, Slider } from '../components'
import { useToast } from '../Toast'
import { PRESET_LABEL, staleSeconds, unsampled } from './shared'
import { TunerCard } from './DashboardPage'
import { GpuClockCard } from './GpuClockCard'

const TDP_OWNER_LABEL: Record<string, string> = {
  mode: 'Perfil del modo',
  'power-source': 'Cambio de energía',
  manual: 'Control manual',
  panic: 'Enfriamiento de emergencia',
  'thermal-guardian': 'Protección térmica',
  'charge-guard': 'Protección de carga',
  'auto-fps': 'FPS automáticos',
  tuner: 'Ajuste automático',
  restore: 'Restauración de ajustes',
  'resume-restore': 'Restauración al reanudar',
  reassert: 'Reaplicación del límite',
  'game-profile': 'Perfil de juego',
}

// Draft only. A conservative suggestion must never raise an existing limit or write it on its own.
function conservative(mode: string, stored: Preset): Preset {
  const cap: Record<string, number> = { gaming: 20, 'gaming-battery': 13, ai: 20, windows: 12, battery: 8, standby: 10 }
  const stapmW = Math.min(stored.stapmW, cap[mode] ?? stored.stapmW)
  const slowW = mode === 'ai' ? stapmW : Math.min(stored.slowW, stapmW + 2)
  const fastW = mode === 'ai' ? stapmW : Math.min(stored.fastW, stapmW + 4)
  return { stapmW, slowW, fastW, tctlC: Math.min(stored.tctlC, 90) }
}

function Supply({ tele }: { tele: Telemetry | null }) {
  const [input, setInput] = useState<PowerInput | null>(null)
  const [controllers, setControllers] = useState<IncumbentsInfo | null>(null)
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function update() {
      const [info, running] = await Promise.all([getPowerInput().catch(() => null), getIncumbents().catch(() => null)])
      if (stopped) return
      setInput(info)
      setControllers(running)
      timer = setTimeout(update, 15000)
    }
    void update()
    return () => { stopped = true; clearTimeout(timer) }
  }, [])
  const connected = tele?.acKnown === false ? null : tele?.acConnected
  const drain = tele?.dischargeW
  const minutes = connected === false && input?.remainingWh != null && drain != null && drain > 0
    ? Math.round(input.remainingWh * 60 / drain) : null
  const conflicts = [controllers?.motionAssistant && 'Motion Assistant', controllers?.gpdTool && 'GPD Tool'].filter(Boolean)
  const hint = !tele ? 'Sin lectura' : connected == null ? 'Fuente desconocida' : connected ? 'Corriente externa' : 'Batería'
  return (
    <SecondaryFrame icon="battery" title="Alimentación y dock" testid="power-input" hint={hint}>
      {conflicts.length > 0 && <p role="alert" data-testid="power-conflict">Cierra {conflicts.join(' y ')} para evitar que dos aplicaciones cambien la potencia.</p>}
      <dl className="secondary-details">
        <div><dt>Flujo de batería</dt><dd>{!tele ? 'Sin lectura' : drain != null && drain > 0 ? 'Descarga · ' + drain.toFixed(1) + ' W'
          : connected && input?.charging ? input.chargeW == null ? 'Cargando' : 'Carga · ' + input.chargeW.toFixed(1) + ' W'
          : connected && input?.charging === false ? 'Sin carga activa' : 'Sin lectura'}</dd></div>
        {connected === false && <div><dt>Autonomía estimada</dt><dd data-testid="power-minutes">{minutes == null ? 'Sin lectura' : '≈ ' + minutes + ' min'}</dd></div>}
        <div><dt>Accesorio USB-C</dt><dd>{input?.typeCHint == null ? 'Sin lectura' : input.typeCHint ? 'Detectado' : 'Sin identificar'}</dd></div>
        <div><dt>Dock USB</dt><dd>{input?.dockHint == null ? 'Sin lectura' : input.dockHint ? 'Detectado' : 'Sin identificar'}</dd></div>
      </dl>
      <p className="muted">Windows identifica accesorios por nombre. El flujo de batería no indica la potencia negociada por USB-C.</p>
    </SecondaryFrame>
  )
}

export function PowerPage() {
  const [presets, setPresets] = useState<Record<string, Preset>>({})
  const [mode, setMode] = useState<string>('gaming')
  const [draft, setDraft] = useState<Preset | null>(null)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [tdp, setTdp] = useState<TdpInfo | null>(null)
  const [tele, setTele] = useState<Telemetry | null>(null)
  const [activeMode, setActiveMode] = useState<ModeId | null>(null)
  const [tdpError, setTdpError] = useState<string | null>(null)
  const toast = useToast()

  useEffect(() => {
    getProfiles().then(setPresets)
      .catch((e) => setSaveError(`No se pudieron cargar los ajustes. ${e instanceof Error ? e.message : 'Error desconocido'}`))
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function refresh() {
      const [limit, sample, active] = await Promise.all([
        getTdp().catch(() => null), getTelemetry().catch(() => null), getMode().catch(() => null),
      ])
      if (stopped) return
      setTdp(limit)
      setTdpError(limit ? null : 'No se pudo consultar el estado del TDP. Reintentando…')
      setTele(staleSeconds(sample) == null && !unsampled(sample) ? sample : null)
      setActiveMode(active)
      timer = setTimeout(refresh, 2500)
    }
    void refresh()
    return () => { stopped = true; clearTimeout(timer) }
  }, [])
  useEffect(() => { setDraft(presets[mode] ?? null) }, [mode, presets])
  useEffect(() => { setSaved(false); setSaveError(null) }, [mode])

  const isSustained = mode === 'ai'
  const edit = (k: keyof Preset, v: number) => {
    if (!draft) return
    setDraft({ ...draft, [k]: v })
    setSaved(false)
    setSaveError(null)
  }
  const apply = async () => {
    if (!draft || saving) return
    setSaving(true)
    setSaveError(null)
    setSaved(false)
    try {
      const stored = await setProfile(mode, draft)
      const next = { stapmW: stored.stapmW, fastW: stored.fastW, slowW: stored.slowW, tctlC: stored.tctlC }
      setDraft(next)
      setPresets((current) => ({ ...current, [mode]: next }))
      setSaved(true)
      toast.push({ kind: 'success', message: `Ajustes de ${PRESET_LABEL[mode] ?? mode} guardados` })
    } catch (e) {
      setSaveError(`No se pudieron guardar los ajustes. ${e instanceof Error ? e.message : 'Error desconocido'}`)
    } finally { setSaving(false) }
  }
  const desired = tdp?.intentStapmW ?? tdp?.manualStapmW ?? (activeMode ? presets[activeMode]?.stapmW : null)
  const verification = tdp?.backend === 'stub' || tdp?.verified === false
    ? 'not verified'
    : tdp?.verified == null || tdp.observedStapmW == null ? 'unknown'
    : tdp.verificationStatus ?? 'verified'
  const verifyLabel = tdp?.writing ? 'Aplicando…' : tdp?.stale ? 'Lectura anterior'
    : verification === 'verified' ? 'Verificado'
    : verification === 'mismatch' || verification === 'not verified' ? 'Sin verificar' : 'Sin lectura'
  const verifyTone = tdp?.writing || tdp?.stale ? 'muted'
    : verification === 'verified' ? 'ok'
    : verification === 'mismatch' || verification === 'not verified' ? 'warn' : 'muted'
  const lastAttempt = tdp?.atUtc ? new Date(tdp.atUtc).toLocaleString('es-MX') : '—'
  const owner = tdp?.owner ? TDP_OWNER_LABEL[tdp.owner] ?? tdp.owner : 'Sin datos'

  return (
    <>
      <SecondaryFrame icon="bolt" title="Estado del TDP" testid="tdp-status"
        hint={<Badge tone={verifyTone} testid="tdp-verification">{verifyLabel}</Badge>}>
        <div className="secondary-metrics">
          <Readout label="Deseado" value={desired == null ? '—' : String(desired)} unit={desired == null ? undefined : 'W'} testid="tdp-desired" />
          <Readout label="Última solicitud" value={tdp?.stapmW == null ? '—' : String(tdp.stapmW)} unit={tdp?.stapmW == null ? undefined : 'W'} testid="tdp-requested" />
          <Readout label="Leído del hardware" value={tdp?.observedStapmW == null ? '—' : String(tdp.observedStapmW)} unit={tdp?.observedStapmW == null ? undefined : 'W'} testid="tdp-readback" />
          <Readout label="Consumo del chip" value={tele?.packageW == null ? '—' : String(tele.packageW)} unit={tele?.packageW == null ? undefined : 'W'} testid="tdp-measured" />
        </div>
        <dl className="secondary-details">
          <div><dt>Responsable de la solicitud</dt><dd data-testid="tdp-owner">{owner}</dd></div>
          <div><dt>Último intento</dt><dd>{lastAttempt}{tdp?.attempts == null ? '' : ` · ${tdp.attempts} intento${tdp.attempts === 1 ? '' : 's'}`}</dd></div>
        </dl>
        {tdp?.backend === 'stub' && <p className="muted">Lectura simulada por el servicio.</p>}
        {(tdp?.error || tdpError) && <p role="alert" className="muted" data-testid="tdp-error">{tdp?.error ?? tdpError}</p>}
      </SecondaryFrame>
      <Supply tele={tele} />
      <SecondaryFrame icon="profiles" title="Ajustes de potencia por modo" hint="Guarda los límites que usará el modo cuando se aplique.">
        <Segmented
          label="Modo que vas a editar"
          testid="preset-modes"
          value={mode}
          onChange={setMode} disabled={saving}
          options={Object.keys(presets).map((k) => ({ id: k, label: PRESET_LABEL[k] ?? k, testid: `preset-${k}` }))}
        />
        {draft ? (
          <>
            <Button testid="preset-conservative" disabled={saving} onClick={() => {
              setDraft(conservative(mode, presets[mode]))
              setSaved(false)
              setSaveError(null)
            }}>Preparar ajuste conservador</Button>
            <div className="grid2">
              <Slider label="STAPM sostenido" testid="p-stapm" value={draft.stapmW} min={5} max={40} unit=" W" disabled={saving} onChange={(v) => edit('stapmW', v)} />
              {!isSustained && <>
                <Slider label="Pico rápido" testid="p-fast" value={draft.fastW} min={5} max={45} unit=" W" disabled={saving} onChange={(v) => edit('fastW', v)} />
                <Slider label="Pico prolongado" testid="p-slow" value={draft.slowW} min={5} max={45} unit=" W" disabled={saving} onChange={(v) => edit('slowW', v)} />
              </>}
              <Slider label="Límite térmico" testid="p-tctl" value={draft.tctlC} min={60} max={95} unit=" °C" disabled={saving} onChange={(v) => edit('tctlC', v)} />
            </div>
            {isSustained && <p className="muted" data-testid="preset-sustained-note">
              El modo IA usa un límite único de {draft.stapmW} W para STAPM y ambos picos.
            </p>}
          </>
        ) : !saveError && <p className="muted">Cargando los ajustes…</p>}
        <div className="row-end">
          {saved && <Badge tone="ok" testid="preset-saved">Ajustes guardados</Badge>}
          <Button variant="accent" testid="preset-apply" onClick={apply} disabled={!draft || saving}>{saving ? 'Guardando…' : 'Guardar ajustes'}</Button>
        </div>
        {saveError && <p role="alert" className="muted" data-testid="preset-error">{saveError}</p>}
      </SecondaryFrame>
      <GpuClockCard />
      <TunerCard />
    </>
  )
}
