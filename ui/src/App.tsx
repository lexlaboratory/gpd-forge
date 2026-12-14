// GPD Forge UI — app shell (multi-page). GPL-3.0-or-later.
import { useEffect, useRef, useState } from 'react'
import type { AlertSummary, ModeId, ModeInfo, Telemetry } from './types'
import { getTelemetry, getModeInfo, setMode as apiSetMode, getAlertSummary } from './api'
import { useDensity } from './hooks/useDensity'
import { Rail, Subnav, Directory, Favorites, useNavigation } from './Navigation'
import { ALL_IDS, labels } from './sections'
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
import { MotionPage } from './motion/MotionPage'
import { useSmartTray } from './smart/state'
import Studio, {valid} from './next/Studio'
import {useRecorder} from './next/flight/recorder'
import {RecapWatcher} from './next/lab/RecapWatcher'
import {Runtime} from './next/Runtime'
import { SwitchNotice } from './SwitchNotice'

// Preserve the established shoulder-button order, including LB from Inicio to Alertas.
const ROUTES = {
  dashboard: 'Inicio', power: 'Potencia', fan: 'Ventilador', hardware: 'Hardware',
  display: 'Pantalla', profiles: 'Perfiles', games: 'Juegos', monitor: 'Monitor',
  sessions: 'Sesiones', motion: 'Movimiento', system: 'Sistema', settings: 'Preferencias', alerts: 'Alertas',
} as const
type PageId = keyof typeof ROUTES
const PAGE_IDS = Object.keys(ROUTES) as PageId[]
export function App() {
  const shellRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  useDensity()
  const nav = useNavigation(shellRef)
  const {route, navigate:setPage} = nav
  const feature = valid(route) ? route : ''
  const page = feature ? 'dashboard' : route as PageId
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
  const [theme, setTheme] = useState<'dark' | 'light'>(() => (localStorage.getItem('forge-theme') as 'dark' | 'light') || 'dark')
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

  // Move focus into the new section on navigation. Without this the focus stays on the navigation
  // button, so a screen reader announces nothing and a d-pad user has to walk back down the nav
  // every single time.
  useEffect(() => {
    const panel = pageRef.current
    if (document.activeElement?.matches(':is(.fx-rail,.fx-sub) button:focus:not(:focus-visible)') &&
        window.matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      panel?.animate([{ opacity: 0.5, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }],
        { duration: 185, easing: 'cubic-bezier(.23,1,.32,1)' })
    }
    panel?.focus({ preventScroll: true })
  }, [route])

  useEffect(() => {
    let alive = true
    let lastStart = 0
    const tick = () => {
      lastStart = Date.now()
      return getTelemetry()
        .then((t) => { if (alive) { setTele(t); setConnected(true); setLastError(null) } })
        .catch((e: unknown) => {
          if (!alive) return
          setConnected(false)
          // `fetch` errors typically land here with a TypeError "Failed to fetch" / "NetworkError";
          // surface the message verbatim — enough to tell a port-down from a CORS preflight failure.
          setLastError(e instanceof Error ? e.message : String(e))
        })
    }
    const resume = () => { if (Date.now() - lastStart >= 1500) void tick() }
    window.addEventListener('forge-tray-poll',resume)
    tick()
    const id = setInterval(tick, 1000)
    return () => { alive = false; clearInterval(id);window.removeEventListener('forge-tray-poll',resume) }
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
  useRecorder(shared.tele)
  useSmartTray(shared.tele, active, !!activeProfile?.active)
  useEffect(() => {
    let pending = 0
    const open = () => {
      setPage('settings')
      let attempts = 0
      const focus = () => {
        const panel = document.getElementById('smart-icon-settings')
        if (panel) {
          panel.focus({preventScroll:true})
          panel.scrollIntoView({block:'center'})
        } else if (++attempts < 30) pending = requestAnimationFrame(focus)
      }
      cancelAnimationFrame(pending)
      pending = requestAnimationFrame(focus)
    }
    window.addEventListener('forge-icon-settings',open)
    return () => { cancelAnimationFrame(pending); window.removeEventListener('forge-icon-settings',open) }
  },[setPage])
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
  return (
    <div className="shell" lang="es" ref={shellRef} data-stale={staleS != null || noReading || undefined}>
      <a className="skip-link" href="#main-content" onClick={e => { e.preventDefault(); pageRef.current?.focus() }}>Ir al contenido</a>
      <Rail {...nav}/>
      <main className="main">
        <header className="topbar">
          <button className="fx-burger" aria-label="Todas las funciones" aria-controls="forge-more" aria-expanded={!!nav.menu} onClick={()=>nav.show('all')}>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><rect x="2" y="2" width="6" height="6" rx="2"/><rect x="12" y="2" width="6" height="6" rx="2"/><rect x="2" y="12" width="6" height="6" rx="2"/><rect x="12" y="12" width="6" height="6" rx="2"/></svg>
          </button>
          <h1>{nav.group.label}</h1>
          <button className="fx-find" aria-label="Buscar función" aria-keyshortcuts="Control+k" onClick={()=>window.dispatchEvent(new Event('forge-search'))}>
            <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M13 13l5 5"/></svg>
            <span>Buscar función</span><kbd>Ctrl K</kbd>
          </button>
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
          <button className="fx-alert" data-testid="nav-alerts" aria-label={activeCount?'Alertas activas '+activeCount:'Alertas'} onClick={()=>setPage('alerts')}>
            <CrystalIcon name="alerts" size={24}/>
            {activeCount>0&&<span className="forge-count">{activeCount}</span>}
          </button>
        </header>
        <Subnav {...nav}/>
        <Runtime tele={shared.tele} mode={active} navigate={p=>{if(PAGE_IDS.includes(p as PageId))setPage(p as PageId)}}/>
        <RecapWatcher/>
        <SwitchNotice />
        {auto && <p role="alert" className="legacy-auto">El servicio anterior sigue en automático. Elige un perfil manual.</p>}
        <span className="forge-sr" data-testid="active-mode">{auto ? 'Auto' : 'Manual'}: {activeMode?.label}</span>

        <div key={feature||page} className="page" id="main-content" data-testid={`page-${feature||page}`}
             ref={pageRef} tabIndex={-1} aria-label={labels[route]}>
          {!connected && (
            <DaemonOfflineBanner
              reason={lastError}
              onRetry={retryConnection}
              busy={retryBusy}
            />
          )}
          {/* Scoped to the page body on purpose: the navigation, the live telemetry header and the
              offline banner must survive a panel blowing up, so the app degrades to "this section
              failed" instead of an empty window. */}
          <ErrorBoundary resetKey={feature||page}>
          {feature?<Studio feature={feature} open={setPage} tele={shared.tele}/>:<>
          {page === 'dashboard'  && <DashboardPage {...shared} favorites={<Favorites {...nav}/>} />}
          {page === 'motion'     && <MotionPage profile={active} />}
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
          </>}
          </ErrorBoundary>
        </div>
      </main>

      {/* Outside the ErrorBoundary on purpose: the palette is the escape hatch when a panel has
          failed, so it must not be able to go down with one. */}
      {nav.menu && <Directory {...nav}/>}
      <CommandPalette navigate={setPage} pages={ALL_IDS} />

      {showWizard && <Wizard onClose={() => setShowWizard(false)} />}
    </div>
  )
}
