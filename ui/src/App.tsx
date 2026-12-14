// GPD Forge UI — app shell (multi-page). GPL-3.0-or-later.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AlertSummary, ModeId, ModeInfo, Telemetry } from './types'
import { getTelemetry, getModeInfo, setMode as apiSetMode, getAlertSummary } from './api'
import { useDensity } from './hooks/useDensity'
import { useHashRoute } from './hooks/useHashRoute'
import { useSpatialNav, CANCEL_EVENT } from './hooks/useSpatialNav'
import { useActiveProfile } from './hooks/useActiveProfile'
import { useToast } from './Toast'
import { noticeText } from './gameProfile'
import { DaemonOfflineBanner } from './DaemonOfflineBanner'
import {
  MODES, DashboardPage, PowerPage, FanPage, HardwarePage, DisplayPage,
  ProfilesPage, GamesPage, MonitorPage, SessionsPage, SystemPage, SettingsPage, AlertsPage, type Shared,
} from './pages'
import { staleSeconds, unsampled } from './pages/shared'
import { Wizard, isSetupDone } from './Wizard'
import { ErrorBoundary } from './ErrorBoundary'
import { CommandPalette } from './CommandPalette'
import { CrystalIcon } from './components/CrystalIcon'
import { PowerPill } from './PowerPill'

const NAV = [
  { id: 'dashboard',  label: 'Control manual' },
  { id: 'power',      label: 'Potencia' },
  { id: 'fan',        label: 'Ventilador' },
  // Replaces the old "Controller" entry, which was a whole top-level section of disabled sliders
  // advertising a feature that does not exist. Hardware reports what this board can and cannot do.
  { id: 'hardware',   label: 'Hardware' },
  { id: 'display',    label: 'Pantalla' },
  { id: 'profiles',   label: 'Perfiles' },
  // F1 (2026-09-25): per-game profiles, next to the per-app rules they are stored in.
  { id: 'games',      label: 'Juegos' },
  { id: 'monitor',    label: 'Monitor' },
  { id: 'sessions',   label: 'Sesiones' },
  { id: 'system',     label: 'Sistema' },
  { id: 'settings',   label: 'Ajustes' },
  { id: 'alerts',     label: 'Alertas' },
] as const
type PageId = typeof NAV[number]['id']
const PAGE_IDS = NAV.map((n) => n.id)

export function App() {
  // Hash routing: deep-linkable, browser back/forward works, and a notification or hotkey can open
  // a specific section. Previously the hash was read once at boot and never written.
  const [page, setPage] = useHashRoute<PageId>(PAGE_IDS, 'dashboard')
  const shellRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  // Sets data-density on <html>; the tokens do the rest. Settings gets a manual override in the
  // page redesign.
  useDensity()
  // Gamepad navigation now covers the whole app, not just the overlay. B / Escape never closes the
  // main window — it only broadcasts CANCEL_EVENT, which a surface open over the page (the Games
  // editor, since F1) answers by closing itself. LB/RB step through the sections (wrapping), so
  // Alerts is one press from the Dashboard instead of ten.
  const pageNow = useRef(page)
  pageNow.current = page
  const stepPage = useCallback((delta: number) => {
    const i = PAGE_IDS.indexOf(pageNow.current)
    setPage(PAGE_IDS[(i + delta + PAGE_IDS.length) % PAGE_IDS.length])
  }, [setPage])
  const prevPage = useCallback(() => stepPage(-1), [stepPage])
  const nextPage = useCallback(() => stepPage(1), [stepPage])
  const cancel = useCallback(() => { window.dispatchEvent(new Event(CANCEL_EVENT)) }, [])
  useSpatialNav(shellRef, { onCancel: cancel, onPrevPage: prevPage, onNextPage: nextPage })
  // "Automatic with notice" (F1): a game profile the daemon just applied is announced with what it
  // actually applied. Warn-toned when part of it was refused, so the refusal is not read as success.
  const toast = useToast()
  const activeProfile = useActiveProfile((p) =>
    toast.push({ kind: p.skipped.length > 0 ? 'warn' : 'info', message: noticeText(p), duration: 6000 }))
  const [tele, setTele] = useState<Telemetry | null>(null)
  const [active, setActive] = useState<ModeId>('windows')
  const [auto, setAuto] = useState(false)
  const [connected, setConnected] = useState(false)
  const [lastError, setLastError] = useState<string | null>(null)
  const [retryBusy, setRetryBusy] = useState(false)
  const [theme, setTheme] = useState<'dark' | 'light'>(() => (localStorage.getItem('forge-theme') as 'dark' | 'light') || 'light')
  const [textScale, setTextScale] = useState<'normal' | 'large'>(() => (localStorage.getItem('forge-textscale') as 'normal' | 'large') || 'normal')
  const [showWizard, setShowWizard] = useState(() => !isSetupDone())
  const [summary, setSummary] = useState<AlertSummary | null>(null)

  const retryConnection = async () => {
    setRetryBusy(true)
    try {
      const t = await getTelemetry()
      setTele(t); setConnected(true); setLastError(null)
    } catch (e) {
      setConnected(false)
      setLastError(e instanceof Error ? e.message : String(e))
    } finally {
      setRetryBusy(false)
    }
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('forge-theme', theme)
  }, [theme])

  useEffect(() => {
    document.documentElement.dataset.textscale = textScale
    localStorage.setItem('forge-textscale', textScale)
  }, [textScale])

  // Move focus into the new section on navigation. Without this the focus stays on the sidebar
  // button, so a screen reader announces nothing and a d-pad user has to walk back down the nav
  // every single time.
  useEffect(() => {
    const panel = pageRef.current
    if (document.activeElement?.matches('.forge-tab:focus:not(:focus-visible)') &&
        window.matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      panel?.animate([{ opacity: 0.5, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }],
        { duration: 185, easing: 'cubic-bezier(.23,1,.32,1)' })
    }
    panel?.focus({ preventScroll: true })
  }, [page])

  useEffect(() => {
    let alive = true
    const tick = () =>
      getTelemetry()
        .then((t) => { if (alive) { setTele(t); setConnected(true); setLastError(null) } })
        .catch((e: unknown) => {
          if (!alive) return
          setConnected(false)
          // `fetch` errors typically land here with a TypeError "Failed to fetch" / "NetworkError";
          // surface the message verbatim — enough to tell a port-down from a CORS preflight failure.
          setLastError(e instanceof Error ? e.message : String(e))
        })
    tick()
    const id = setInterval(tick, 1000)
    return () => { alive = false; clearInterval(id) }
  }, [])

  // A GET /mode answer is only taken if no pick happened since it was asked, and none is
  // still in flight: served before the POST, a read answers the OLD state and flips the card back.
  const pickSeq = useRef(0)
  const picksInFlight = useRef(0)
  // A daemon up to 0.4.0 answers { active } alone, and its auto-profiles always ran: that is Auto.
  const takeMode = (m: ModeInfo) => {
    setActive(m.active)
    setAuto(typeof m.auto === 'boolean' ? m.auto : true)
  }
  // Read every 2 s whatever Auto says (2026-10-11). Manual used to read once and stop, so the screen
  // kept "Manual: Windows" while the daemon had switched to gaming at 25 W; the overlay, the MCP server
  // or an agent can change the mode too, and the shell must show what is in force.
  useEffect(() => {
    let alive = true
    const read = () => {
      const seq = pickSeq.current
      getModeInfo().then((m) => {
        if (alive && seq === pickSeq.current && picksInFlight.current === 0) takeMode(m)
      }).catch(() => {})
    }
    read()
    const id = setInterval(read, 2000)
    return () => { alive = false; clearInterval(id) }
  }, [])

  useEffect(() => {
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function tick() {
      const result = await getAlertSummary(AbortSignal.any([abort.signal, AbortSignal.timeout(5000)])).catch(() => null)
      if (!abort.signal.aborted) {
        setSummary(result)
        timer = setTimeout(tick, 3000)
      }
    }
    void tick()
    return () => { abort.abort(); clearTimeout(timer) }
  }, [])

  // Resolves with whether the daemon took it, so a page that shows what the mode put in force (the
  // Dashboard's TDP control) can re-read it once the mode has actually been applied.
  // After a refused write, read what the daemon holds at once instead of leaving the guess on screen
  // until the next poll — unless another pick or toggle has happened since.
  const reread = (seq: number) => {
    getModeInfo().then((m) => { if (seq === pickSeq.current) takeMode(m) }).catch(() => {})
  }
  // A manual selection holds until another selection or a configured power transition.
  const pickMode = (id: ModeId) => {
    const seq = ++pickSeq.current; picksInFlight.current += 1
    return apiSetMode(id).then((applied) => {
      if (seq === pickSeq.current) {
        setActive(applied)
        setAuto(false)
      }
      return applied === id
    }, () => { reread(seq); return false })
      .finally(() => { picksInFlight.current -= 1 })
  }
  const shared: Shared = { tele: connected ? tele : null, active, pickMode }
  const connLabel = connected ? 'Live' : 'Offline'
  const activeMode = MODES.find((m) => m.id === active)
  // Since 2026-09-24 the daemon answers GET /telemetry from its sampler's cache. Before, a hung
  // hardware read hung the request and the panel went Offline; now a stalled sampler serves the same
  // numbers forever with a normal 200, and `sampleAgeMs` is the only thing that says so.
  const staleS = connected ? staleSeconds(tele) : null
  // Answering, but the hardware has never been read: an all-null reading must not pass for a live one
  // (audit round 3, 2026-09-24 — staleSeconds reads its null age as "not stale").
  const noReading = connected && unsampled(tele)

  const live = connected && !staleS && !noReading && summary?.monitoring && Array.isArray(summary.active)
    ? summary.active : null
  const activeCount = live?.length ?? 0
  const [expanded, setExpanded] = useState(false)
  const moreRef = useRef<HTMLButtonElement>(null)
  const primary: PageId[] = ['dashboard', 'fan', 'games', 'monitor']
  useEffect(() => {
    setExpanded(false)
    window.scrollTo(0, 0)
  }, [page])
  useEffect(() => {
    if (!expanded) return
    const close = () => { setExpanded(false); moreRef.current?.focus() }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', escape)
    window.addEventListener(CANCEL_EVENT, close)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener(CANCEL_EVENT, close)
    }
  }, [expanded])
  function navButton(n: typeof NAV[number]) {
    return <button key={n.id} type="button" className="forge-tab"
        aria-current={page === n.id ? 'page' : undefined} data-testid={`nav-${n.id}`}
        onClick={() => { setExpanded(false); setPage(n.id) }}>
      <CrystalIcon name={n.id} size={23} />
      <span>{n.label}</span>
      {n.id === 'alerts' && activeCount > 0 && <span className="forge-count">{activeCount}</span>}
    </button>
  }

  return (
    <div className="shell" lang="es" ref={shellRef} data-stale={staleS != null || noReading || undefined}>
      <a className="skip-link" href="#main-content">Ir al contenido</a>
      <main className="main">
        <header className="topbar">
          <div className="forge-brand" title="GPD Win 4 · Ryzen AI 9 HX 370" data-testid="device">
            <img src="/logo.svg" width="30" height="30" alt="" aria-hidden="true" />
            GPD FORGE
          </div>
          <div className="topbar-right">
            <span className={`conn conn-${connLabel.toLowerCase()}`} data-testid="conn">{connected ? 'En vivo' : 'Sin conexión'}</span>
            {staleS != null && (
              <span className="conn conn-stale" data-testid="telemetry-stale" role="status"
                    aria-label={`Telemetría detenida; última lectura hace ${staleS} s`}>
                Detenida · hace {staleS} s
              </span>
            )}
            {noReading && (
              <span className="conn conn-stale" data-testid="telemetry-unsampled" role="status"
                    aria-label="Aún no hay telemetría; el servicio no ha leído el equipo">
                Sin lectura
              </span>
            )}
            <PowerPill tele={connected ? tele : null} />
          </div>
        </header>
        <nav className="forge-tabs" aria-label="Secciones">
          {NAV.filter(n => primary.includes(n.id)).map(navButton)}
          <button type="button" className={`forge-tab ${expanded || !primary.includes(page) ? 'selected' : ''}`}
                  ref={moreRef} aria-expanded={expanded} aria-controls="forge-more"
                  onClick={() => setExpanded(!expanded)}>
            <CrystalIcon name="settings" size={23} />
            <span>Más</span>
            {activeCount > 0 && <span className="forge-count" aria-label={activeCount === 1 ? '1 alerta activa' : `${activeCount} alertas activas`}>{Math.min(activeCount, 99)}</span>}
          </button>
        </nav>
        <nav id="forge-more" hidden={!expanded} aria-label="Más secciones">
          {NAV.filter(n => !primary.includes(n.id)).map(navButton)}
        </nav>
        {auto && <p role="alert" className="legacy-auto">El servicio anterior sigue en automático. Elige un perfil manual.</p>}
        <h1 className={primary.includes(page) ? 'forge-sr' : 'forge-heading'}>{NAV.find(n => n.id === page)?.label}</h1>
        <span className="forge-sr" data-testid="active-mode">{auto ? 'Auto' : 'Manual'}: {activeMode?.label}</span>

        <div key={page} className="page" id="main-content" data-testid={`page-${page}`}
             ref={pageRef} tabIndex={-1} aria-label={NAV.find((n) => n.id === page)?.label}>
          {!connected && (
            <DaemonOfflineBanner
              reason={lastError}
              onRetry={retryConnection}
              busy={retryBusy}
            />
          )}
          {/* Scoped to the page body on purpose: the sidebar, the live telemetry header and the
              offline banner must survive a panel blowing up, so the app degrades to "this section
              failed" instead of an empty window. */}
          <ErrorBoundary resetKey={page}>
          {page === 'dashboard'  && <DashboardPage {...shared} />}
          {page === 'power'      && <PowerPage />}
          {page === 'fan'        && <FanPage tele={shared.tele} />}
          {page === 'hardware'   && <HardwarePage />}
          {page === 'display'    && <DisplayPage />}
          {page === 'profiles'   && <ProfilesPage />}
          {page === 'games'      && <GamesPage active={activeProfile} />}
          {page === 'monitor'    && <MonitorPage tele={shared.tele} />}
          {page === 'sessions'   && <SessionsPage />}
          {page === 'system'     && <SystemPage tele={tele} />}
          {page === 'settings'   && <SettingsPage theme={theme} setTheme={setTheme} textScale={textScale} setTextScale={setTextScale} />}
          {page === 'alerts'     && <AlertsPage active={live} />}
          </ErrorBoundary>
        </div>
      </main>

      {/* Outside the ErrorBoundary on purpose: the palette is the escape hatch when a panel has
          failed, so it must not be able to go down with one. */}
      <CommandPalette navigate={(p) => setPage(p as PageId)} pages={PAGE_IDS} />

      {showWizard && <Wizard onClose={() => setShowWizard(false)} />}
    </div>
  )
}
