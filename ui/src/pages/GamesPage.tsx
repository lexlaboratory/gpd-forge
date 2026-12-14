// GPD Forge UI — Games page: every detected game and its per-game profile. GPL-3.0-or-later.
//
// F1 (2026-09-25). Built from three reads the daemon already answers:
//   GET /sessions/games   what has been played — a game is "detected" once it presented frames for a
//                         minute (core/Sessions), so the list is evidence, not a guess from a launcher;
//   GET /app-rules        which rule claims each game, and whether it carries settings of its own;
//   GET /profiles/active  which profile is in force right now (polled once, by the shell).
// Numbers follow the Sessions page's rule: null is "not measured" and renders as a dash, never as 0.
import { SecondaryFrame } from './SecondaryFrame'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ActiveGameProfile, AppRulesInfo, GameSummary, GamesResponse, ModeStats, Preset } from '../types'
import { getAppRules, getProfiles, getSessionGames } from '../api'
import { Badge, Unavailable, type Tone } from '../components'
import { describeOverrides, displayName, profileState, type ProfileKind } from '../gameProfile'
import { GameCover } from './GameCover'
import './games.css'
import { GameProfileSheet } from './GameProfileSheet'
import { AdvisorCard } from '../AdvisorCard'
import { FALLBACK_MODES } from './ProfilesPage'
import { PRESET_LABEL } from './shared'

const DASH = '—'
const num = (v: number | null | undefined, digits = 1) => (v == null || !Number.isFinite(v) ? DASH : v.toFixed(digits))
const day = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? DASH : d.toLocaleDateString('es-MX', { month: 'short', day: 'numeric' })
}

const STATE: Record<ProfileKind, { label: string; tone: Tone }> = {
  profile: { label: 'Perfil', tone: 'ok' },
  rule: { label: 'Solo modo', tone: 'info' },
  none: { label: 'Sin perfil', tone: 'muted' },
}

/** Rules change from other windows too (the overlay's save button), so the list re-reads them —
 *  paused while the editor is open, as the Profiles page does, so a refresh cannot move it mid-edit. */
const RULES_POLL_MS = 5000

export function GamesPage({ active = null }: { active?: ActiveGameProfile | null } = {}) {
  const [games, setGames] = useState<GamesResponse | null>(null)
  const [rules, setRules] = useState<AppRulesInfo | null>(null)
  const [presets, setPresets] = useState<Record<string, Preset> | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [rulesFailed, setRulesFailed] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [, refresh] = useState(0)
  const cards = useRef(new Map<string, HTMLButtonElement>())

  useEffect(() => {
    let live = true
    Promise.allSettled([getSessionGames(), getAppRules(), getProfiles()]).then(([g, r, p]) => {
      if (!live) return
      if (g.status === 'fulfilled') setGames(g.value); else setFailed(true)
      if (r.status === 'fulfilled') setRules(r.value); else setRulesFailed(true)
      if (p.status === 'fulfilled') setPresets(p.value)
      setLoading(false)
    })
    return () => { live = false }
  }, [])

  useEffect(() => {
    if (selected) return
    const id = setInterval(() => {
      getAppRules().then((r) => { setRules(r); setRulesFailed(false) }).catch(() => setRulesFailed(true))
    }, RULES_POLL_MS)
    return () => clearInterval(id)
  }, [selected])

  const close = useCallback(() => {
    const app = selected
    setSelected(null)
    // Back to the card that opened it, so a pad user continues from where they were.
    if (app) requestAnimationFrame(() => cards.current.get(app)?.focus())
  }, [selected])

  const list = games?.games ?? []
  const game = selected ? list.find((g) => g.app === selected) ?? null : null
  const fpsAvailable = games?.fpsAvailable ?? true

  return (
    <div className={`games-layout${game ? ' has-sheet' : ''}`}>
      {game && rules && (
        <GameProfileSheet
          key={game.app}
          refreshCover={() => refresh(n => n + 1)}
          game={game}
          rules={rules.rules}
          modes={rules.modes?.length ? rules.modes : FALLBACK_MODES}
          presets={presets}
          autoProfiles={rules.autoProfiles}
          onSaved={setRules}
          onClose={close}
        />
      )}

      <SecondaryFrame icon="games" title="Juegos detectados" testid="games-list"
             hint={games ? `${list.length} juego${list.length === 1 ? '' : 's'} · por tiempo de juego` : undefined}>
        {loading && <p className="muted">Cargando juegos…</p>}
        {!loading && failed && (
          <p className="muted" data-testid="games-error">
            El servicio de GPD Forge no respondió al consultar los juegos.
          </p>
        )}
        {!loading && rulesFailed && (
          <Unavailable testid="games-rules-offline"
            reason="Los perfiles de juego estarán disponibles cuando el servicio pueda consultar las reglas." />
        )}
        {/* F1 audit round 4: the cards still read "Profile" — the settings are stored — but with the
            focus worker off nothing puts them on, and the page must not let that pass unsaid. */}
        {rules && !rules.autoProfiles && (
          <p className="muted" data-testid="games-auto-off">Abre un juego para editar su perfil o aplicarlo manualmente.</p>
        )}
        {!loading && !failed && !fpsAvailable && (
          <Unavailable testid="games-no-fps"
            reason="Para detectar juegos, activa la telemetría de FPS con PresentMon." />
        )}
        {!loading && !failed && fpsAvailable && list.length === 0 && (
          <p className="muted" data-testid="games-empty">
            Los juegos aparecen después de generar fotogramas durante al menos un minuto.
          </p>
        )}

        {list.length > 0 && (
          <div className="game-grid">
            {list.map((g) => (
              <GameCard key={g.app} game={g} rules={rules} active={active} open={selected === g.app}
                disabled={!rules}
                cardRef={(el) => { if (el) cards.current.set(g.app, el); else cards.current.delete(g.app) }}
                onOpen={() => setSelected(selected === g.app ? null : g.app)} />
            ))}
          </div>
        )}
      </SecondaryFrame>

      {/* The open game's advice, else the game in front's. Applying re-reads the rules so the card's
          "Profile" state follows; an open sheet keeps its own draft and is not overwritten. */}
      <AdvisorCard game={selected} onApplied={() => { getAppRules().then(setRules).catch(() => setRulesFailed(true)) }} />
    </div>
  )
}

function GameCard({ game: g, rules, active, open, disabled, cardRef, onOpen }: {
  game: GameSummary
  rules: AppRulesInfo | null
  active: ActiveGameProfile | null
  open: boolean
  disabled: boolean
  cardRef: (el: HTMLButtonElement | null) => void
  onOpen: () => void
}) {
  const { kind, rule } = rules ? profileState(rules.rules, g.app) : { kind: 'none' as const, rule: null }
  const inForce = !!active?.active && rule != null && active.ruleId === rule.id
  const state = STATE[kind]
  const summary = kind === 'profile' ? describeOverrides(rule!.overrides)
    : kind === 'rule' ? `Usa el modo ${PRESET_LABEL[rule!.mode] ?? rule!.mode}`
    : 'Conserva tus ajustes actuales'
  return (
    <button type="button" ref={cardRef} className={`game-card${open ? ' open' : ''}${kind === 'profile' ? ' has-profile' : ''}`}
            data-testid={`games-card-${g.app}`} aria-expanded={open} disabled={disabled} onClick={onOpen}>
      <span className="game-card-head">
        <GameCover app={g.app} />
        <span className="game-name">{displayName(g.app)}</span>
        {inForce && <Badge tone="ok" testid={`games-live-${g.app}`}>Activo</Badge>}
        <Badge tone={state.tone} testid={`games-state-${g.app}`}>{state.label}</Badge>
      </span>
      <span className="game-meta">
        Última partida <span data-testid={`games-last-${g.app}`}>{day(g.lastPlayedUtc)}</span>
        {' · '}<span data-testid={`games-sessions-${g.app}`}>{g.sessions} sesi{g.sessions === 1 ? 'ón' : 'ones'}</span>
      </span>
      <span className="game-stats">
        <Stat testid={`games-fps-${g.app}`} value={num(g.fpsAvg)} label="FPS promedio" />
        <Stat testid={`games-low-${g.app}`} value={num(g.fps1PctLow)} label="1 % bajo" />
        <Stat testid={`games-watts-${g.app}`} value={num(g.packageAvgW)} unit={g.packageAvgW == null ? undefined : 'W'} label="Potencia media" />
        {/* F6: what an hour of this game costs. Labelled by basis: the battery drain is the whole
            system, the package alone leaves out the screen and board, so the two must not read alike. */}
        <Stat testid={`games-whh-${g.app}`} value={num(g.whPerHour)} unit={g.whPerHour == null ? undefined : 'Wh/h'}
              label={g.energySource === 'package' ? 'Energía del chip' : 'Energía'} />
      </span>
      <ModeComparison app={g.app} modes={g.modes} />
      <span className="game-summary" data-testid={`games-summary-${g.app}`}>{summary}</span>
    </button>
  )
}

/** The gaming vs gaming-battery A/B (F6): shown only when the game was played in both, since one side
 *  alone compares nothing. Spans, not a table: it sits inside the card's button. */
function ModeComparison({ app, modes }: { app: string; modes?: ModeStats[] }) {
  if (!modes || modes.length < 2) return null
  const basis = modes[0].energySource === 'package' ? 'Potencia del chip' : 'Descarga de batería'
  return (
    <span className="game-ab" data-testid={`games-ab-${app}`}>
      <span className="game-ab-k">Turbo y Juego eco · {basis}</span>
      {/* Units once in a header row: repeated on every cell they did not fit a 720 px card. */}
      <span className="game-ab-row game-ab-head">
        <span /><span>FPS</span><span>1 %</span><span>W</span><span>FPS/W</span>
      </span>
      {modes.map((m) => (
        <span key={m.mode} className="game-ab-row" data-testid={`games-ab-${app}-${m.mode}`}>
          <span className="game-ab-mode">{PRESET_LABEL[m.mode] ?? m.mode}</span>
          <span>{num(m.fpsAvg, 0)}</span>
          <span>{num(m.fps1PctLow, 0)}</span>
          <span>{num(m.whPerHour)}</span>
          <span>{num(m.fpsPerWatt, 2)}</span>
        </span>
      ))}
    </span>
  )
}

function Stat({ value, unit, label, testid }: { value: string; unit?: string; label: string; testid: string }) {
  return (
    <span className="game-stat" data-testid={testid}>
      <span className="game-stat-v">{value}{unit && <i>{unit}</i>}</span>
      <span className="game-stat-k">{label}</span>
    </span>
  )
}
