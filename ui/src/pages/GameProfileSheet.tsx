// GPD Forge UI — the per-game profile editor (Games page). GPL-3.0-or-later.
//
// F1 (2026-09-25). Edits the overrides of ONE game's own rule (gameProfile.ts decides which rule that
// is and where it must sit to win). Every setting starts on "the mode decides": a profile is a list of
// exceptions to the mode, not a second copy of it, so nothing is written that the user did not choose.
//
// A side sheet beside the list from 1100px, stacked full width above it below that (styles.css,
// GAMES). It is in the page flow rather than floating over it, so the d-pad's spatial walk and a
// finger reach it the same way as everything else, and nothing behind it can take focus unseen.
//
// F5 (2026-09-25): "Freeze while playing" — a checklist of the heavy background apps running now
// (GET /freezer/candidates), fetched only when the section is switched on: the sheet opens often, the
// process walk is not free, and most games never use it. Switching it on ticks the measured suggestions
// that are running (Ollama, OneDrive…); a stored name that is not running stays listed, so it can be
// unticked instead of silently kept.
import { useEffect, useId, useRef, useState } from 'react'
import type { AppRule, AppRulesInfo, FreezeCandidate, GameSummary, ModeId, Preset, RuleFanMode, RuleOverrides } from '../types'
import { Button, Chip, Segmented, Stepper, Toggle, Unavailable } from '../components'
import { GameCover, ChangeCover } from './GameCover'
import { getFreezeCandidates, setMode as chooseMode, setTdp as applyLimit, setFrameCap, setGpuImage, setFan as applyFan } from '../api'
import { Icon } from '../components/Icon'
import { useToast } from '../Toast'
import { CANCEL_EVENT } from '../hooks/useSpatialNav'
import { AUTO_PROFILES_OFF_SAVED, describeOverrides, displayName, exactRule, governingRule, hasOverrides } from '../gameProfile'
import { removeGameProfile, saveGameProfile } from '../gameProfileSave'
import { FAN_LABEL, PRESET_LABEL } from './shared'
import { GameRecentSessions } from './GameRecentSessions'

const MIN_W = 5
const MAX_W = 40   // RuleOverridesPolicy's band; the daemon clamps and refuses outside it too
const clampW = (w: number) => Math.min(MAX_W, Math.max(MIN_W, Math.round(w)))

const DEFAULT = 'default'
// Off / 30 / 40 / 45 / 60: the caps that divide a 60 Hz panel's frame time evenly or nearly so (40 is
// the 120 Hz-friendly one). 0 means "cap off" to the daemon, null (DEFAULT here) "the mode decides".
const CAPS = ['0', '30', '40', '45', '60'] as const
const FANS: RuleFanMode[] = ['Auto', 'Quiet', 'Balanced', 'Aggressive']
// RSR / RIS sharpness, % (GpuImageRequest's band). 75 is where Adrenalin puts RSR out of the box; used
// only when a game turns a feature on without a stored value.
const DEFAULT_SHARPNESS = 75
const clampS = (v: number) => Math.min(100, Math.max(0, Math.round(v)))
const freezeTestid = (name: string) => `game-freeze-${name.replace(/[^a-z0-9]+/g, '-')}`

/** A feature's sharpness while it is on: the same slider-plus-stepper as the TDP row. */
function SharpnessRow({ name, testid, value, onChange }: { name: string; testid: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="tdp-row">
      <input type="range" min={0} max={100} step={5} value={value} data-testid={`${testid}-slider`}
        aria-label={`Nitidez de ${name} en porcentaje`} aria-valuetext={`${value} %`}
        onChange={(e) => onChange(clampS(Number(e.target.value)))} />
      <Stepper label={`Nitidez de ${name}`} value={value} unit="%" min={0} max={100} step={5} onChange={onChange}
        testid={testid} decTestid={`${testid}-dec`} incTestid={`${testid}-inc`} />
    </div>
  )
}

/** The freeze checklist: running heavy apps, then chosen names that are not running now. */
function FreezeList({ candidates, error, chosen, onToggle }: {
  candidates: FreezeCandidate[] | null; error: string | null; chosen: readonly string[]; onToggle: (name: string) => void
}) {
  if (error) return <Unavailable testid="game-freeze-error" reason={`No se pudieron consultar las aplicaciones en ejecución. ${error}`} />
  if (!candidates) return <p className="muted" data-testid="game-freeze-loading">Buscando aplicaciones en segundo plano…</p>
  const absent = chosen.filter((n) => !candidates.some((c) => c.name === n))
  return (
    <>
      <div className="row" data-testid="game-freeze-list" role="group" aria-label="Aplicaciones para suspender durante el juego">
        {candidates.map((c) => (
          <Chip key={c.name} on={chosen.includes(c.name)} onClick={() => onToggle(c.name)} testid={freezeTestid(c.name)}>
            {c.name} · {c.memoryMb >= 1024 ? `${(c.memoryMb / 1024).toFixed(1)} GB` : `${c.memoryMb} MB`}
          </Chip>
        ))}
        {absent.map((n) => (
          <Chip key={n} on onClick={() => onToggle(n)} testid={freezeTestid(n)} title="Sin ejecutar">{n} · sin ejecutar</Chip>
        ))}
      </div>
      {candidates.length === 0 && absent.length === 0 && (
        <p className="muted" data-testid="game-freeze-empty">No hay aplicaciones de alto consumo en segundo plano.</p>
      )}
      <p className="muted">Estas aplicaciones se suspenden mientras el juego está en primer plano y se reanudan al salir del juego o cambiar de modo.</p>
    </>
  )
}

interface Props {
  game: GameSummary
  rules: readonly AppRule[]
  modes: readonly ModeId[]
  presets: Record<string, Preset> | null
  /** GET /app-rules `autoProfiles`: false = no focus worker, so a saved profile never applies. */
  autoProfiles?: boolean
  refreshCover: () => void
  onSaved: (info: AppRulesInfo) => void
  onClose: () => void
}

export function GameProfileSheet({ game, rules, modes, presets, autoProfiles = true, refreshCover, onSaved, onClose }: Props) {
  const toast = useToast()
  const titleId = useId()
  const ref = useRef<HTMLElement>(null)
  const own = exactRule(rules, game.app)
  const governing = governingRule(rules, game.app)
  const stored = own?.overrides ?? null
  const name = displayName(game.app)

  const initialMode: ModeId = own?.mode ?? governing?.mode ?? (modes.includes('gaming') ? 'gaming' : modes[0] ?? 'gaming')
  const [mode, setMode] = useState<ModeId>(initialMode)
  const [tdpOn, setTdpOn] = useState(stored?.stapmW != null)
  const [tdp, setTdp] = useState(clampW(stored?.stapmW ?? presets?.[initialMode]?.stapmW ?? 20))
  const [cap, setCap] = useState<string>(stored?.frameCapFps == null ? DEFAULT : String(stored.frameCapFps))
  const [fan, setFan] = useState<string>(stored?.fanMode ?? DEFAULT)
  const [antiLag, setAntiLag] = useState(stored?.gpu?.antiLag === true)
  const [chill, setChill] = useState(stored?.gpu?.chill === true)
  const [rsr, setRsr] = useState(stored?.gpu?.rsr === true)
  const [rsrSharp, setRsrSharp] = useState(clampS(stored?.gpu?.rsrSharpness ?? DEFAULT_SHARPNESS))
  const [ris, setRis] = useState(stored?.gpu?.ris === true)
  const [risSharp, setRisSharp] = useState(clampS(stored?.gpu?.risSharpness ?? DEFAULT_SHARPNESS))
  const [freezeOn, setFreezeOn] = useState((stored?.freeze?.length ?? 0) > 0)
  const [freeze, setFreeze] = useState<readonly string[]>(stored?.freeze ?? [])
  const [candidates, setCandidates] = useState<FreezeCandidate[] | null>(null)
  const [candidatesError, setCandidatesError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!autoProfiles || !freezeOn || candidates) return
    let live = true
    getFreezeCandidates(game.app)
      .then((c) => {
        if (!live) return
        setCandidates(c.running)
        // First switch-on with nothing chosen: tick the measured suggestions that are running now.
        setFreeze((f) => (f.length > 0 ? f : c.running.filter((r) => r.suggested).map((r) => r.name)))
      })
      .catch((e: unknown) => { if (live) setCandidatesError(e instanceof Error ? e.message : 'Servicio no disponible') })
    return () => { live = false }
  }, [autoProfiles, freezeOn, candidates, game.app])

  // Focus moves in on open, so the next d-pad press acts inside the editor rather than on the card
  // behind it — onto the selected mode, where editing starts, not the close button. Below 1100px the
  // sheet is above the list, so it is also scrolled into view.
  useEffect(() => {
    const sheet = ref.current
    sheet?.scrollIntoView?.({ block: 'nearest' })
    const start = sheet?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
      ?? sheet?.querySelector<HTMLElement>('button:not([disabled])')
    start?.focus({ preventScroll: true })
  }, [game.app])

  // B on the pad / Escape — broadcast by the shell. Only while focus is in here: closing the command
  // palette must not close the editor under it.
  useEffect(() => {
    const onCancel = () => { if (ref.current?.contains(document.activeElement)) onClose() }
    window.addEventListener(CANCEL_EVENT, onCancel)
    return () => window.removeEventListener(CANCEL_EVENT, onCancel)
  }, [onClose])

  // A stored value outside the chips (a hand-edited 50) is still shown, so it is not lost on save.
  const capOptions = [...CAPS, ...(cap !== DEFAULT && !CAPS.includes(cap as typeof CAPS[number]) ? [cap] : [])]

  // Anti-Lag and Chill are exclusive: AMD refuses the pair, and the daemon refuses a profile asking for
  // both (bad_gpu). Turning one on turns the other off here, where the user can see it happen.
  const pickAntiLag = () => { setAntiLag(!antiLag); if (!antiLag) setChill(false) }
  const pickChill = () => { setChill(!chill); if (!chill) setAntiLag(false) }

  // Off keeps an explicit `false` the rule already had (set by hand or by an older client) rather than
  // quietly widening it to "the mode decides".
  const gpuValue = (on: boolean, before: boolean | null | undefined) => (on ? true : before === false ? false : null)
  const draft = (): RuleOverrides => {
    const a = chill ? null : gpuValue(antiLag, stored?.gpu?.antiLag)
    const c = gpuValue(chill, stored?.gpu?.chill)
    // A sharpness only rides with its feature ON: for "off" or "as the driver has it" it would be a
    // value nothing applies (the agent writes no sharpness for a feature it turns off).
    const r = gpuValue(rsr, stored?.gpu?.rsr)
    const i = gpuValue(ris, stored?.gpu?.ris)
    const gpu = { antiLag: a, chill: c, rsr: r, rsrSharpness: rsr ? rsrSharp : null, ris: i, risSharpness: ris ? risSharp : null }
    return {
      stapmW: tdpOn ? tdp : null,
      frameCapFps: cap === DEFAULT ? null : Number(cap),
      fanMode: fan === DEFAULT ? null : (fan as RuleFanMode),
      gpu: Object.values(gpu).every((v) => v == null) ? null : gpu,
      freeze: freezeOn && freeze.length > 0 ? [...freeze] : null,
    }
  }

  const run = async (action: () => Promise<AppRulesInfo>, done: string) => {
    setBusy(true)
    try {
      onSaved(await action())
      toast.push({ kind: 'success', message: done })
    } catch (e) {
      toast.push({ kind: 'error', message: e instanceof Error ? e.message : 'No se pudo guardar el perfil' })
    } finally {
      setBusy(false)
    }
  }
  const [result, setResult] = useState('')
  const apply = async () => {
    if (busy) return
    setBusy(true)
    const o = draft()
    const accepted: string[] = []
    setResult('Solicitando cambios…')
    try {
      if (await chooseMode(mode) !== mode) throw Error('El servicio rechazó el modo.')
      accepted.push(PRESET_LABEL[mode] ?? mode)
      if (o.stapmW != null) {
        const t = await applyLimit(o.stapmW)
        accepted.push(t.verified ? o.stapmW + ' W verificados' : 'TDP sin verificar')
      }
      if (o.fanMode) {
        if (await applyFan(o.fanMode) !== o.fanMode) throw Error('Ventilador sin confirmar.')
        accepted.push('ventilador solicitado')
      }
      if (o.frameCapFps != null) {
        const c = await setFrameCap(o.frameCapFps || null)
        if (!c.pending && !c.applied) throw Error(c.reason)
        accepted.push(c.pending ? 'FPS pendientes' : 'FPS aplicados')
      }
      const { rsr, rsrSharpness, ris, risSharpness } = o.gpu ?? {}
      if (rsr != null || ris != null) {
        const image = await setGpuImage({ rsr, rsrSharpness, ris, risSharpness })
        if (!image.pending && !image.applied) throw Error(image.reason)
        accepted.push(image.pending ? 'imagen pendiente' : 'imagen aplicada')
      }
      setResult(accepted.join(' · '))
    } catch (e) {
      const partial = accepted.length ? 'Cambios parciales (' + accepted.join(' · ') + '). ' : ''
      setResult(partial + (e instanceof Error ? e.message : 'Revisa el estado del servicio.'))
    } finally { setBusy(false) }
  }

  const save = () => {
    const o = draft()
    const saved = `Perfil de ${name} guardado. ${describeOverrides(hasOverrides(o) ? o : null)}`
    return run(() => saveGameProfile(game.app, mode, o), autoProfiles ? saved : `${saved} — ${AUTO_PROFILES_OFF_SAVED}`)
  }
  const remove = () => run(() => removeGameProfile(game.app), `Perfil de ${name} eliminado. El juego vuelve a usar los ajustes del modo.`)

  const toggleTdp = () => {
    // Opening the TDP row starts from the mode's own preset: the number the game runs at today.
    if (!tdpOn && stored?.stapmW == null) setTdp(clampW(presets?.[mode]?.stapmW ?? tdp))
    setTdpOn(!tdpOn)
  }

  return (
    <section className="card game-sheet" data-testid="game-sheet" ref={ref} aria-labelledby={titleId}>
      <div className="game-sheet-head">
        <div className="game-sheet-heading">
          <GameCover app={game.app} />
          <div className="secondary-heading-body">
            <h2 className="card-title game-sheet-title" id={titleId} data-testid="game-sheet-title">{name}</h2>
          </div>
        </div>
        <button type="button" className="btn btn-ghost game-sheet-close" data-testid="game-sheet-close"
                aria-label="Cerrar el editor de perfil" onClick={onClose}>
          <Icon name="close" size={18} />
        </button>
      </div>

      <ChangeCover app={game.app} refresh={refreshCover} />
      {governing && governing.id !== own?.id && (
        <p className="muted" data-testid="game-sheet-inherited">
          La regla <code>{governing.match}</code> aplica el modo {PRESET_LABEL[governing.mode] ?? governing.mode}.
          Al guardar, la regla nueva de {name} tendrá prioridad.
        </p>
      )}
      {own && !own.enabled && (
        <p className="muted" data-testid="game-sheet-disabled">Al guardar, se reactivará la regla de este juego.</p>
      )}

      <div className="sheet-field">
        <span className="sheet-label">Modo</span>
        <Segmented label="Modo para este juego" testid="game-mode" value={mode} onChange={setMode}
          options={modes.map((m) => ({ id: m, label: PRESET_LABEL[m] ?? m, testid: `game-mode-${m}` }))} />
      </div>

      <div className="sheet-field">
        <Toggle on={tdpOn} onClick={toggleTdp} label="Fijar el TDP de este juego" testid="game-tdp-toggle" />
        {tdpOn && (
          <div className="tdp-row">
            <input type="range" min={MIN_W} max={MAX_W} step={1} value={tdp} data-testid="game-tdp-slider"
              aria-label="TDP de este juego en vatios" aria-valuetext={`${tdp} W`}
              onChange={(e) => setTdp(clampW(Number(e.target.value)))} />
            <Stepper label="TDP de este juego" value={tdp} unit="W" min={MIN_W} max={MAX_W} onChange={setTdp}
              testid="game-tdp" decTestid="game-tdp-dec" incTestid="game-tdp-inc" />
          </div>
        )}
      </div>

      <div className="sheet-field">
        <span className="sheet-label">Límite de FPS</span>
        <Segmented label="Límite de FPS de este juego" testid="game-cap" value={cap} onChange={setCap}
          options={[
            ...capOptions.map((c) => ({ id: c, label: c === '0' ? 'Sin límite' : c, testid: `game-cap-${c}` })),
            { id: DEFAULT, label: 'Según el modo', testid: 'game-cap-default' },
          ]} />
      </div>

      <div className="sheet-field">
        <span className="sheet-label">Ventilador</span>
        <Segmented label="Ventilador para este juego" testid="game-fan" value={fan} onChange={setFan}
          options={[
            ...FANS.map((f) => ({ id: f, label: FAN_LABEL[f] ?? f, testid: `game-fan-${f}` })),
            { id: DEFAULT, label: 'Según el modo', testid: 'game-fan-default' },
          ]} />
      </div>

      {autoProfiles && <div className="sheet-field">
        <span className="sheet-label">Radeon</span>
        <div className="row">
          <Toggle on={antiLag} onClick={pickAntiLag} label="Anti-Lag" testid="game-antilag" />
          <Toggle on={chill} onClick={pickChill} label="Chill" testid="game-chill" />
        </div>
        <p className="muted">Al activar Anti-Lag se desactiva Chill y viceversa. Con ambos apagados, se usan los ajustes del modo.</p>
      </div>}

      <div className="sheet-field">
        <span className="sheet-label">Imagen</span>
        <Toggle on={rsr} onClick={() => setRsr(!rsr)} label="Radeon Super Resolution" testid="game-rsr" />
        {rsr && <SharpnessRow name="RSR" testid="game-rsr-sharpness" value={rsrSharp} onChange={setRsrSharp} />}
        <Toggle on={ris} onClick={() => setRis(!ris)} label="Nitidez de imagen" testid="game-ris" />
        {ris && <SharpnessRow name="Nitidez de imagen" testid="game-ris-sharpness" value={risSharp} onChange={setRisSharp} />}
        <p className="muted">
          RSR escala los juegos a pantalla completa que usan una resolución inferior a la del panel y desactiva Radeon Boost.
          {autoProfiles && 'Al salir del juego, la GPU recupera sus ajustes anteriores.'}
        </p>
      </div>

      {autoProfiles && <div className="sheet-field" data-testid="game-freeze">
        <Toggle on={freezeOn} onClick={() => setFreezeOn(!freezeOn)} label="Suspender aplicaciones en segundo plano al jugar" testid="game-freeze-toggle" />
        {freezeOn && <FreezeList candidates={candidates} error={candidatesError} chosen={freeze}
          onToggle={(n) => setFreeze(freeze.includes(n) ? freeze.filter((x) => x !== n) : [...freeze, n])} />}
      </div>}

      {autoProfiles ? (
        <p className="muted game-sheet-note">
          Se aplica mientras {name} está en primer plano con el modo {PRESET_LABEL[mode] ?? mode}.
        </p>
      ) : (
        <p className="muted" data-testid="game-auto-off">Aplicar ahora cambia el equipo sin guardar el perfil. Los ajustes se mantienen al salir del juego.
          {(freezeOn || stored?.gpu?.antiLag != null || stored?.gpu?.chill != null) &&
            ' Se omiten la suspensión de procesos y las excepciones de Chill y Anti-Lag.'}
        </p>
      )}

      {result && <p className="game-apply-result" role="status" data-testid="game-apply-result">{result}</p>}
      <div className="row game-sheet-actions">
        {!autoProfiles && <Button testid="game-apply" onClick={apply} disabled={busy}>Aplicar ahora</Button>}
        <Button variant="accent" testid="game-save" onClick={save} disabled={busy}>Guardar perfil</Button>
        {hasOverrides(stored) && (
          <Button variant="danger" testid="game-remove" onClick={remove} disabled={busy}>Eliminar perfil</Button>
        )}
      </div>

      {/* Below the actions: the history is for judging the profile, and must never push Save out of
          reach (the 1280x800 large-text check in games-page.spec). */}
      <GameRecentSessions app={game.app} />
    </section>
  )
}
