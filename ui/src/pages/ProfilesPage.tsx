// GPD Forge UI — Profiles page (per-app rules + MotionAssistant import). GPL-3.0-or-later.
import { SecondaryFrame } from './SecondaryFrame'
import { useCallback, useEffect, useState } from 'react'
import type { AppRule, AppRulesInfo, GpuFeature, GpuInfo, ImportResult, ModeId, Telemetry } from '../types'
import {
  importMotionAssistant,
  getAppRules, addAppRule, updateAppRule, deleteAppRule, moveAppRule, getGpu,
} from '../api'
import { Badge, Button, Chip, Segmented, Unavailable } from '../components'
import { useToast } from '../Toast'
import { PRESET_LABEL } from './shared'

// Only used before the first response arrives (or while the daemon is down): the daemon is the
// authority on which modes a rule may select, and it sends them with every ruleset.
// Mirrors core/Profiles/Modes.cs. ModeCatalogueTests parses this line.
export const FALLBACK_MODES: ModeId[] = ['battery', 'windows', 'gaming', 'gaming-battery', 'ai']

export function MotionAssistantImportCard() {
  const toast = useToast()
  const [result, setResult] = useState<ImportResult | null>(null)
  const [busy, setBusy] = useState(false)

  const doImport = async () => {
    setBusy(true)
    const r = await importMotionAssistant().catch(() => null)
    setBusy(false)
    if (!r) { toast.push({ kind: 'error', message: 'No se pudo importar desde MotionAssistant' }); return }
    setResult(r)
    toast.push({
      kind: r.found > 0 ? 'success' : 'info',
      message: r.found > 0 ? `Se importaron ${r.found} perfil${r.found === 1 ? '' : 'es'} de MotionAssistant` : `No se encontraron perfiles de MotionAssistant en ${r.path}`,
    })
  }

  return (
    <SecondaryFrame icon="profiles"
      title="Importar de MotionAssistant"
      hint={result
        ? <Badge tone={result.found > 0 ? 'ok' : 'muted'}>{result.found} perfiles encontrados</Badge>
        : "Consulta los límites de TDP guardados por MotionAssistant"}
    >
      <div className="row">
        <Button variant="accent" testid="import-ma" onClick={doImport} disabled={busy}>
          {busy ? 'Importando…' : 'Importar de MotionAssistant'}
        </Button>
      </div>
      {result && (
        <>
          <ul className="rules" data-testid="import-ma-results">
            {result.profiles.length === 0 && <li className="rule">No se encontraron perfiles en {result.path}</li>}
            {result.profiles.map((p) => (
              <li key={p.name} className="rule">
                <span className="rule-app">{p.name}</span>
                <span className="rule-arrow">→</span>
                <span className="rule-mode">{p.stapmW}/{p.fastW}/{p.slowW} W · {p.tctlC}°C</span>
              </li>
            ))}
          </ul>
          <p className="muted">Archivo de origen <code>{result.path}</code></p>
        </>
      )}
      <p className="muted">Para usar estos valores, introdúcelos en los ajustes de Potencia.</p>
    </SecondaryFrame>
  )
}

/** Editor for one rule — reused for the row being edited and for the "add" line. */
function RuleForm({ match, mode, modes, onMatch, onMode, onSave, onCancel, saveLabel, testid, busy }: {
  match: string
  mode: ModeId
  modes: ModeId[]
  onMatch: (v: string) => void
  onMode: (v: ModeId) => void
  onSave: () => void
  onCancel?: () => void
  saveLabel: string
  testid: string
  busy: boolean
}) {
  return (
    <div className="row" data-testid={testid}>
      <input
        className="job-input"
        value={match}
        placeholder="Nombre del proceso, p. ej. cyberpunk2077"
        aria-label="Nombre del proceso para la regla"
        data-testid={`${testid}-match`}
        onChange={(e) => onMatch(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') onSave() }}
      />
      <Segmented
        label="Modo para esta aplicación"
        testid={`${testid}-mode`}
        value={mode}
        options={modes.map((m) => ({ id: m, label: PRESET_LABEL[m] ?? m, testid: `${testid}-mode-${m}` }))}
        onChange={onMode}
      />
      <Button variant="accent" testid={`${testid}-save`} onClick={onSave} disabled={busy || match.trim() === ''}>
        {saveLabel}
      </Button>
      {onCancel && <Button variant="ghost" testid={`${testid}-cancel`} onClick={onCancel}>Cancelar</Button>}
    </div>
  )
}

export function PerAppRulesCard({ tele = null }: { tele?: Telemetry | null } = {}) {
  const toast = useToast()
  const [info, setInfo] = useState<AppRulesInfo | null>(null)
  const [offline, setOffline] = useState(false)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<AppRule | null>(null)
  const [draftMatch, setDraftMatch] = useState('')
  const [draftMode, setDraftMode] = useState<ModeId>('gaming')

  const load = useCallback(async () => {
    const r = await getAppRules().catch(() => null)
    if (r) { setInfo(r); setOffline(false) } else setOffline(true)
  }, [])

  // Polls so the "deciding right now" readout tracks the foreground app. Paused while a row is
  // being edited: a refresh mid-edit would yank the form out from under the keyboard.
  useEffect(() => {
    load()
    if (editing) return
    const id = setInterval(load, 3000)
    return () => clearInterval(id)
  }, [load, editing])

  const run = async (action: () => Promise<AppRulesInfo>, ok: string) => {
    setBusy(true)
    try {
      setInfo(await action())
      setOffline(false)
      toast.push({ kind: 'success', message: ok })
      return true
    } catch (e) {
      toast.push({ kind: 'error', message: e instanceof Error ? e.message : 'No se pudo cambiar la regla' })
      return false
    } finally {
      setBusy(false)
    }
  }

  const modes = info?.modes?.length ? info.modes : FALLBACK_MODES
  const active = info?.lastMatch ?? null
  const activeRule = active?.ruleId ? info?.rules.find((r) => r.id === active.ruleId) ?? null : null

  const doAdd = async () => {
    if (await run(() => addAppRule(draftMatch.trim(), draftMode), `Regla agregada para «${draftMatch.trim()}»`)) setDraftMatch('')
  }
  const doSaveEdit = async () => {
    if (!editing) return
    const target = editing
    if (await run(() => updateAppRule(target.id, { match: target.match, mode: target.mode, enabled: target.enabled }), 'Regla guardada')) setEditing(null)
  }

  return (
    <SecondaryFrame icon="profiles"
      title="Perfiles por aplicación"
      testid="per-app-profiles"
      hint={info && <Badge tone={info.autoProfiles ? 'ok' : 'muted'}>{info.autoProfiles ? 'Activo' : 'Cambio automático pausado'}</Badge>}
    >
      {offline && <Unavailable testid="rules-offline" reason="El servicio no responde. Las reglas estarán disponibles cuando se restablezca la conexión." />}

      {info && !info.autoProfiles && (
        <Unavailable
          testid="rules-auto-off"
          reason="El cambio automático de perfiles está en pausa. Puedes guardar cambios en las reglas para cuando se reanude."
        />
      )}

      {/* The daemon skips its whole rules tick while the battery query fails (acKnown: false), so the
          readout below stops moving. It said nothing about why until audit round 2 (2026-09-24). */}
      {tele?.acKnown === false && (
        <Unavailable
          testid="rules-paused"
          reason="El cambio automático está en pausa hasta que se pueda leer la fuente de energía. Se muestra la última lectura."
        />
      )}

      <p className="muted" data-testid="active-rule">
        {!info || !active
          ? 'Detectando la aplicación en primer plano…'
          : activeRule
            ? <>Modo activo <strong>{PRESET_LABEL[active.mode] ?? active.mode}</strong> · La regla <code>{activeRule.match}</code> coincide con <code>{active.process ?? 'desconocido'}</code>.</>
            : <>Modo activo <strong>{PRESET_LABEL[active.mode] ?? active.mode}</strong> · Ajuste para {active.acConnected ? 'cargador' : 'batería'} aplicado a <code>{active.process ?? 'desconocido'}</code>.</>}
      </p>

      <ul className="rules" aria-label="Reglas por aplicación, en orden de prioridad">
        {info?.rules.length === 0 && <li className="rule" data-testid="rules-empty">Las aplicaciones usarán el modo de su fuente de energía hasta que agregues reglas.</li>}
        {info?.rules.map((r, i) => (
          <li key={r.id} className="rule cap-row app-rule" data-testid="rule-row">
            {editing?.id === r.id ? (
              <RuleForm
                testid="rule-edit" busy={busy} saveLabel="Guardar"
                match={editing.match} mode={editing.mode} modes={modes}
                onMatch={(v) => setEditing({ ...editing, match: v })}
                onMode={(v) => setEditing({ ...editing, mode: v })}
                onSave={doSaveEdit}
                onCancel={() => setEditing(null)}
              />
            ) : (
              <>
                <span className="rule-app">
                  {r.match}{!r.enabled && ' '}
                  {!r.enabled && <Badge tone="muted">Desactivada</Badge>}
                  {activeRule?.id === r.id && <> <Badge tone="ok" testid="rule-active">En uso</Badge></>}
                </span>
                <span className="rule-arrow">→</span>
                <span className="rule-mode">{PRESET_LABEL[r.mode] ?? r.mode}</span>
                <span className="row">
                  <Chip on={r.enabled} testid="rule-toggle" title="Activar o desactivar esta regla" disabled={busy}
                    onClick={() => run(() => updateAppRule(r.id, { match: r.match, mode: r.mode, enabled: !r.enabled }), r.enabled ? 'Regla desactivada' : 'Regla activada')}>
                    {r.enabled ? 'Activa' : 'Inactiva'}
                  </Chip>
                  <Button testid="rule-up" title="Subir prioridad" disabled={busy || i === 0}
                    onClick={() => run(() => moveAppRule(r.id, -1), 'Prioridad aumentada')}>↑</Button>
                  <Button testid="rule-down" title="Bajar prioridad" disabled={busy || i === info.rules.length - 1}
                    onClick={() => run(() => moveAppRule(r.id, 1), 'Prioridad reducida')}>↓</Button>
                  <Button testid="rule-edit-start" disabled={busy} onClick={() => setEditing(r)}>Editar</Button>
                  <Button variant="danger" testid="rule-delete" disabled={busy}
                    onClick={() => run(() => deleteAppRule(r.id), `Regla «${r.match}» eliminada`)}>Eliminar</Button>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>

      <RuleForm
        testid="rule-add" busy={busy || offline} saveLabel="Agregar regla"
        match={draftMatch} mode={draftMode} modes={modes}
        onMatch={setDraftMatch} onMode={setDraftMode} onSave={doAdd}
      />

      <p className="muted">
        Se aplica la primera regla activa que coincide con parte del nombre del proceso en primer plano.
        La búsqueda ignora mayúsculas y la extensión <code>.exe</code>. Usa ↑ o ↓ para ajustar la prioridad.
      </p>
    </SecondaryFrame>
  )
}

export function ProfilesPage() {
  return (
    <>
      <MotionAssistantImportCard />
      <SecondaryFrame icon="profiles" title="Perfiles por aplicación" hint={<Badge tone="muted">En pausa</Badge>}>
        <p className="muted">Las reglas guardadas se conservan. Cambia el perfil desde Control manual.</p>
      </SecondaryFrame>
      <GpuProfileCard />
    </>
  )
}

// The Radeon settings each mode applies, and what the driver reports right now.
//
// It lives on this page because this is where "what happens for which app" is decided: the per-app
// rules above pick the mode, and the mode carries the GPU profile. There is no second matching
// system to configure — that was the point of attaching the profile to the mode.
//
// When ADLX is unavailable this renders NOTHING. That was a deliberate call: a greyed-out row still
// reads as "nearly working", and the honest answer is either "this machine cannot" or "you have not
// switched it on". This project has spent real time deleting controls that looked live and did not
// work; adding one back disabled would undo that.
export function GpuProfileCard() {
  const [info, setInfo] = useState<GpuInfo | null>(null)

  useEffect(() => {
    const load = () => getGpu().then(setInfo).catch(() => setInfo(null))
    load()
    const id = setInterval(load, 5000)
    return () => clearInterval(id)
  }, [])

  if (!info || !info.available) return null

  // null = the driver did not answer for this feature. Deliberately distinct from "unsupported" and
  // from "off": collapsing the three is how a panel starts lying about hardware.
  const describe = (f: GpuFeature | null | undefined) =>
    f === null || f === undefined ? 'Sin lectura'
      : !f.supported ? 'Incompatible con esta GPU'
      : f.value !== null ? `${f.enabled ? 'Activo' : 'Desactivado'} · ${f.value}`
      : f.enabled ? 'Activo' : 'Desactivado'

  const s = info.settings
  const rows: [string, string][] = s ? [
    ['Anti-Lag', describe(s.antiLag)],
    ['Chill', describe(s.chill)],
    ['Boost', describe(s.boost)],
    ['Nitidez de imagen', describe(s.imageSharpening)],
    ['Límite de FPS', describe(s.frameRateCap)],
  ] : []

  return (
    <SecondaryFrame icon="gpu" title="Perfil AMD Radeon" hint="Los ajustes se aplican al cambiar de modo.">
      <p className="muted" data-testid="gpu-adapter">
        {info.adapter ?? 'Radeon'} · ADLX {info.adlxVersion ?? 'sin versión'}
      </p>

      <div data-testid="gpu-current">
        {rows.map(([label, value]) => (
          <p className="muted" key={label}>{label}: {value}</p>
        ))}
      </div>

      {info.modeProfiles && (
        <>
          <p className="muted">Ajustes por modo</p>
          <ul className="muted" data-testid="gpu-mode-profiles">
            {Object.entries(info.modeProfiles).map(([mode, p]) => {
              const on = [p.antiLag && 'Anti-Lag', p.chill && 'Chill', p.boost && 'Boost'].filter(Boolean)
              return <li key={mode}>{PRESET_LABEL[mode] ?? mode} · {on.length > 0 ? on.join(' + ') : 'Conserva los ajustes de la GPU'}</li>
            })}
          </ul>
        </>
      )}

      <p className="muted">
        Chill es incompatible con Boost y Anti-Lag. El perfil desactiva la función incompatible antes de aplicar el ajuste.
      </p>
    </SecondaryFrame>
  )
}
