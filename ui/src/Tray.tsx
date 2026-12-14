// GPD Forge — desktop tray. GPL-3.0-or-later.
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { getGuardian, getMode, getTdp, getTelemetry, setMode, setTdp } from './api'
import { cpuBand } from './cpuBand'
import type { ModeId } from './types'
import { CrystalIcon } from './components/CrystalIcon'
import { MODES, reading, STALE_AFTER_MS, unsampled } from './pages/shared'
import './tokens.css'
import './tray.css'
import { PowerMeter } from './PowerMeter'

type Action = 'settings' | 'open' | 'quick' | 'quit' | 'hide'
declare global {
  interface Window { __forgeTray?: { visible?: boolean; action(name: Action): void } }
}

async function readTray() {
  const started = Date.now()
  const [tele, tdp, mode, guardian] = await Promise.all([
    getTelemetry(), getTdp(), getMode(), getGuardian().catch(() => null),
  ])
  const heat = cpuBand(Number.isFinite(tele.cpuTempC) ? tele.cpuTempC : null, guardian)
  const until = unsampled(tele) || tele.sampleAgeMs == null ? 0 : started + STALE_AFTER_MS - tele.sampleAgeMs
  return { tele, tdp, mode, heat, until, guardian }
}

type Snapshot = Awaited<ReturnType<typeof readTray>>
function syncTheme() {
  document.documentElement.dataset.theme = localStorage.getItem('forge-theme') === 'dark' ? 'dark' : 'light'
}

function Tray() {
  const [session, setSession] = useState(window.__forgeTray?.visible === false ? 0 : 1)
  const [data, setData] = useState<Snapshot | null>(null)
  const [status, setStatus] = useState('Conectando')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const writing = useRef(false)
  useEffect(() => {
    function hide() { setSession(0); setData(null) }
    function show() { syncTheme(); setData(null); setNotice(''); setStatus('Conectando'); setSession(s => s + 1) }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') window.__forgeTray?.action('hide')
    }
    window.addEventListener('forge-tray-show', show)
    window.addEventListener('forge-tray-hide', hide)
    window.addEventListener('storage', syncTheme)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('forge-tray-show', show)
      window.removeEventListener('forge-tray-hide', hide)
      window.removeEventListener('storage', syncTheme)
      window.removeEventListener('keydown', key)
    }
  }, [])

  useEffect(() => {
    if (!session || busy) return
    let active = true
    let expiry: number
    let timer: number
    function stale() { setData(null); setStatus('Sin actualizar') }
    async function poll() {
      try {
        const next = await readTray()
        if (!active || writing.current) return
        window.clearTimeout(expiry)
        const left = next.until - Date.now()
        if (left > 0) {
          setData(next)
          expiry = window.setTimeout(stale, left)
        } else stale()
      } catch {
        if (!active) return
        window.clearTimeout(expiry)
        setData(null)
        setStatus('Sin conexión')
      }
      timer = window.setTimeout(poll, 1200)
    }
    expiry = window.setTimeout(stale, STALE_AFTER_MS)
    void poll()
    return () => { active = false; window.clearTimeout(expiry); window.clearTimeout(timer) }
  }, [session, busy])

  const tele = data?.tele
  const tdp = data?.tdp
  const observed = tdp?.observedStapmW
  const watts = observed != null && Number.isFinite(observed) ? Math.round(observed) : null
  const shell = typeof window.__forgeTray?.action === 'function'
  const warning = !shell ? 'Solo lectura' : data?.guardian?.throttling ? 'Protección activa'
    : data && !data.guardian ? 'Sin guardián' : notice
  const locked = !shell || !data || !data.guardian || data.guardian.throttling === true || busy || !!tdp?.stale || !!tdp?.writing
  const verified = tdp?.verified === true && tele?.tdpVerified !== false && watts != null && watts >= 5 && watts <= 40
  const note = busy || tdp?.writing ? 'Aplicando…' : tdp?.stale ? 'Lectura antigua' : verified ? 'Verificado' : 'Sin verificar'

  async function change(value: ModeId | number) {
    if (!window.__forgeTray || writing.current || locked || Date.now() >= data.until) return
    if (typeof value === 'number' && (!verified || value < 5 || value > 40)) return
    writing.current = true
    setBusy(true)
    setNotice('')
    try {
      if (typeof value === 'number') {
        const result = await setTdp(value)
        if (!result.verified || result.observed == null) setNotice('Cambio sin verificar')
      } else if (await setMode(value) !== value) setNotice('Perfil sin confirmar')
    } catch {
      setNotice('No se pudo aplicar')
    } finally {
      setData(null)
      setStatus('Consultando')
      writing.current = false
      setBusy(false)
    }
  }

  if (!session) return null
  return <main key={session}>
    <header><button className="icon-settings" aria-label="Configurar icono de bandeja" title="Icono inteligente"
      disabled={!shell} onClick={()=>window.__forgeTray?.action('settings')}><CrystalIcon name="settings" size={24}/></button>GPD Forge<span data-band={data?.heat.band} title={data?.heat.title}>{data?.heat.label ?? status}</span></header>
    <section className="sensors">
      <div><CrystalIcon name="temp" /> CPU<strong>{reading(tele?.cpuTempC)} <small>°C</small></strong></div>
      <PowerMeter compact tele={tele} />
      <div><CrystalIcon name="fan" /> Ventilador<strong>{reading(tele?.fanRpm)} <small>RPM</small></strong></div>
    </section>
    <section className="tdp">
      <div>TDP<small aria-live="polite">{note}</small></div>
      <button aria-label="Bajar TDP 1 W" disabled={locked || !verified || watts <= 5} onClick={() => verified && change(watts - 1)}>−</button>
      <strong>{reading(watts)} <small>W</small></strong>
      <button aria-label="Subir TDP 1 W" disabled={locked || !verified || watts >= 40} onClick={() => verified && change(watts + 1)}>+</button>
    </section>
    <section className="profiles">
      <div>Perfiles rápidos<span role="status">{warning}</span></div>
      {MODES.slice(0, 4).map(({ id, label, blurb }, i) =>
        <button key={id} disabled={locked} aria-label={label} aria-pressed={data?.mode === id} title={blurb} onClick={() => change(id)}>
          <CrystalIcon name={['leaf','games','balance','rocket'][i]} size={21} />{label}
        </button>)}
    </section>
    <footer>
      <button disabled={!shell} onClick={() => window.__forgeTray?.action('open')}>Abrir consola</button>
      <button disabled={!shell} onClick={() => window.__forgeTray?.action('quick')}><CrystalIcon name="sliders" size={19} />Panel rápido</button>
      <button disabled={!shell} aria-describedby="service" onClick={() => window.__forgeTray?.action('quit')}>Salir</button>
      <small id="service">Al salir, el servicio sigue activo.</small>
    </footer>
  </main>
}

syncTheme()
createRoot(document.getElementById('root')!).render(<Tray />)
