// GPD Forge — compact manual controls. GPL-3.0-or-later.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { cpuBand } from '../cpuBand'
import type { AiInfo, InferenceHold, ModeId, PowerSourceConfig, TuneGoal, TunerInfo } from '../types'
import {
  setTdp, getTdp, getAi, getGuardian, setGuardian, setAntiStandby, getTuner, startTuner,
  getPowerSource, setPowerSource, getFanInfo, setFixedFan, getGpu, getGpuClock, setFrameCap,
} from '../api'
import { Button, Frame, Readout, Segmented, Slider, Toggle, type Tone } from '../components'
import { CrystalIcon } from '../components/CrystalIcon'
import { useToast } from '../Toast'
import { JobsPanel } from '../JobsPanel'
import { StandbyPanel } from '../StandbyPanel'
import { AdvisorCard } from '../AdvisorCard'
import { reading, staleSeconds, unsampled, tdpInForce, tdpVerifiedNow, type Shared, type TdpWrite } from './shared'
import { BatteryBudgetCard } from './SystemPage'
import './cpu-band.css'
import { MotionHero } from '../motion/MotionHero'
import { PowerMeter } from '../PowerMeter'
import { ThermalGuard } from './ThermalGuard'
import './dashboard.css'

const MAX_TDP_W = 40
const MAX_CPU_C = 100
const tempTone = (c: number | null): Tone | undefined =>
  c == null ? undefined : c > 85 ? 'danger' : c > 75 ? 'warn' : 'ok'

const presets = [
  ['battery', 'Eco', 'leaf'], ['gaming-battery', 'Juego eco', 'console'],
  ['windows', 'Equilibrado', 'balance'], ['gaming', 'Turbo', 'rocket'],
  ['ai', 'IA', 'cpu'], ['standby', 'Reposo', 'moon'],
] as const

// The persisted manual override wins over the last request. If neither exists, resolve
// the real active mode before falling back to its preset, as the overlay does.
async function readLimit() {
  return getTdp()
}

// Ignore late reads after a write or a profile switch. Each sensor can fail and recover
// independently. Avoid polling faster than an already slow daemon can respond.
function useReading<T>(read: () => Promise<T>, delay: number, revision: string, busy: boolean) {
  const [value, setValue] = useState<T | null>(null)
  useEffect(() => {
    if (busy) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const update = async () => {
      const sample = await read().catch(() => null)
      if (!live) return
      setValue(sample)
      timer = setTimeout(update, sample == null ? 2000 : delay)
    }
    void update()
    return () => { live = false; clearTimeout(timer) }
  }, [read, delay, revision, busy])
  return [value, setValue] as const
}

type AdjustProps = {
  id: 'tdp' | 'fan'
  label: string
  note: string
  value: number | null
  min: number
  max: number
  disabled: boolean
  commit: (next: number) => Promise<void>
}

function Adjust({ id, label, note, value, min, max, disabled, commit }: AdjustProps) {
  const [draft, setDraft] = useState<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const current = draft ?? value
  const locked = disabled || value == null
  const unit = id === 'tdp' ? ' W' : ' %'
  useLayoutEffect(() => {
    if (locked) setDraft(null)
    return () => clearTimeout(timer.current)
  }, [locked])
  const adjust = (next: number) => {
    clearTimeout(timer.current)
    setDraft(next)
    timer.current = setTimeout(() => {
      void commit(next).finally(() => setDraft(null))
    }, 150)
  }
  const slider = <input aria-label={label} type="range" data-testid={id + '-slider'} min={min} max={max}
    value={current ?? min} disabled={locked} aria-valuetext={current == null ? 'Sin lectura' : current + unit}
    style={{ '--fill': Math.max(0, ((current ?? min) - min) * 100 / (max - min)) + '%' } as CSSProperties}
    onChange={e => adjust(Number(e.target.value))} />
  return (
    <div className="dc-row dc-adjust">
      <div className="dc-label">
        {id==='fan' && <CrystalIcon name="fan" size={23} />}
        <div>{id==='tdp'?'Límite de TDP':label}<small data-testid={id + '-badge'}>{draft != null ? 'Solicitando…' : note}</small></div>
      </div>
      {id==='fan' && slider}
      <div className="dc-step">
        <button type="button" aria-label={'Reducir ' + label} data-testid={id + '-dec'} disabled={locked || current! <= min}
          onClick={() => adjust(current! - 1)}>−</button>
        <output data-testid={id + '-value'}>{current == null ? '--' : <>{current}<span>{unit}</span></>}</output>
        <button type="button" aria-label={'Aumentar ' + label} data-testid={id + '-inc'} disabled={locked || current! >= max}
          onClick={() => adjust(current! + 1)}>+</button>
      </div>
      {id==='tdp' && <div className="dc-limits"><span>{min} W</span>{slider}<span>{max} W</span></div>}
    </div>
  )
}

const visit = (detail:string) => window.dispatchEvent(new CustomEvent('forge-next',{detail}))

export function DashboardPage({ tele, active, pickMode, favorites }: Shared & {favorites?: ReactNode}) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const writing = useRef(false)
  // A disabled control loses keyboard/gamepad focus while its POST is pending.
  // Restore only that same control, and never steal a newer user selection.
  const previousControl = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (busy) return
    const control = previousControl.current
    previousControl.current = null
    if (document.activeElement === document.body && control?.isConnected) control.focus({preventScroll:true})
  }, [busy])
  const [round, setRound] = useState(0)
  const revision = active + ':' + round
  const [tdpInfo, showTdp] = useReading(readLimit, 3000, revision, busy)
  const tdp = tdpInForce(tdpInfo) ?? tdpInfo?.intentStapmW ?? null
  const tdpPending = !!(tdpInfo?.stale || tdpInfo?.writing)
  const [fan, showFan] = useReading(getFanInfo, 2000, revision, busy)
  const [source, showSource] = useReading(getPowerSource, 15000, revision, busy)
  const [clock] = useReading(getGpuClock, 15000, revision, busy)
  const [gpu] = useReading(getGpu, 3000, revision, busy)
  const [write, setWrite] = useState<TdpWrite | null>(null)
  const [advanced, setAdvanced] = useState(false)
  useEffect(() => {
    if (active === 'ai' || active === 'standby') setAdvanced(true)
  }, [active])
  const [pendingCap, setPendingCap] = useState<number | null>(null)
  const cap = gpu?.available ? gpu.settings?.frameRateCap : null
  const capValue = cap?.enabled ? cap.value : 0
  useEffect(() => {
    if (pendingCap == null) return
    if (cap?.supported && capValue === pendingCap) { setPendingCap(null); return }
    const timer = setTimeout(() => {
      setPendingCap(null)
      toast.push({ kind: 'warn', message: 'El controlador no confirmó el límite de FPS.' })
    }, 9000)
    return () => clearTimeout(timer)
  }, [pendingCap, cap?.supported, capValue, toast])

  const change = async (action: () => Promise<void>) => {
    if (writing.current) {
      toast.push({ kind: 'warn', message: 'Hay otro ajuste en curso. Vuelve a intentarlo.' })
      return
    }
    const focus = document.activeElement
    previousControl.current = focus instanceof HTMLElement && focus.closest('.dc') ? focus : null
    writing.current = true
    setBusy(true)
    try { await action() }
    catch (e) { toast.push({ kind: 'error', message: 'No se pudo aplicar el cambio. ' + (e instanceof Error ? e.message : String(e)) }) }
    finally { writing.current = false; setRound(n => n + 1); setBusy(false) }
  }

  useEffect(() => { setWrite(null) }, [active])
  const verified = tdpInfo?.verified === true && tdpInForce(tdpInfo) != null && !tdpPending && tdpVerifiedNow(tele, write)
  const fresh = tele && staleSeconds(tele) == null && !unsampled(tele) ? tele : null
  const [guardian, showGuardian] = useReading(getGuardian, 2000, revision, busy)
  const protect = (enable: boolean) => change(async () => {
    const patch = enable ? { enabled: true, autoThrottle: true } : { autoThrottle: false }
    showGuardian(null)
    await setGuardian(patch)
    const current = await getGuardian()
    showGuardian(current)
    if (!current.enabled || current.autoThrottle !== enable) {
      throw new Error('El servicio no confirmó el estado térmico solicitado.')
    }
  })
  const cpu = Number.isFinite(fresh?.cpuTempC) ? fresh!.cpuTempC : null
  const { band, label, title } = cpuBand(cpu, guardian)
  const locked = busy || !fresh
  const rpm = fresh?.fanRpm
  const status = fan?.status
  const manual = fan?.mode === 'Manual'
  const observed = status?.observedDuty ?? status?.requestedDuty
  const duty = manual ? fan.manualDuty : observed ?? fan?.manualDuty
  const fanConfirmed = manual && status?.mode === 'Manual' && status.requestedDuty === fan.manualDuty && status.verified
  const fanNote = !fan?.controllable ? 'Sin control' : status?.error ? 'Error' :
    manual ? (fanConfirmed ? 'Verificado' : 'Sin verificar') : observed == null ? 'Prefijado · inactivo' : 'Ajustar → fijo'
  const choose = (id: ModeId) => change(async () => {
    if (!await pickMode(id)) throw new Error('Perfil rechazado.')
    setWrite(null)
    showTdp(null)
  })
  const save = (patch: Partial<PowerSourceConfig>) => change(async () => showSource(await setPowerSource(patch)))
  const profile = ([id, name, icon]: typeof presets[number]) =>
    <button key={id} data-testid={'mode-' + id} aria-pressed={!!tele && active === id}
      disabled={locked} onClick={() => void choose(id)}>
      <span className="dc-profile-icon"><CrystalIcon name={icon} size={25} /></span>{name}
    </button>

  return (
    <div className="dc">
      <section className="dc-hero" aria-label="Telemetría">
        <div className="dc-glass dc-showcase">
          <div className="dc-device">
            <div className="dc-identity">
              <h2><button type="button" title="Abrir giroscopio" onClick={()=>visit('motion')}>GPD WIN 4 <span aria-hidden="true">›</span></button></h2>
              {tele && <span>{presets.find(([id]) => id === active)?.[1] ?? 'Desconocido'}</span>}
            </div>
            <div className="handheld"><MotionHero profile={active} /></div>
          </div>
          <section className="dc-manual" aria-label="Control manual">
            <div className="dc-head">
              <h2>Potencia manual</h2>
              <ThermalGuard guardian={guardian} sensor={cpu != null} online={!!fresh} busy={busy}
                limit={verified && tdpInfo?.owner === 'thermal-guardian' ? tdpInfo.observedStapmW : null}
                protect={protect} />
            </div>
            <Adjust key={active} id="tdp" label="TDP" min={5} max={MAX_TDP_W} value={tdp}
              disabled={locked || tdpPending || !!guardian?.throttling}
              note={!fresh ? 'Sin conexión' : tdpInfo?.writing ? 'Aplicando…' : tdpInfo?.stale ? 'Lectura antigua' : tdp == null ? 'Reintentando…' : tdpInForce(tdpInfo) == null ? 'Objetivo · sin verificar' : verified ? 'Verificado' : tdpInfo?.owner === 'power-source' ? 'Por energía · sin verificar' : 'Sin verificar'}
              commit={next => change(async () => {
                const result = await setTdp(next)
                setWrite({ verified: result.verified, atMs: Date.now() })
              })} />
            <section className="dc-presets" aria-label="Perfiles manuales">
              {presets.slice(0, 4).map(profile)}
            </section>
          </section>
        </div>
        <div className="dc-glass dc-instruments">
          <PowerMeter tele={fresh} />
        </div>
        <div className="dc-glass dc-sensors">
          <button type="button" data-testid="stat-cpu" data-cpu-band={band} title={title} onClick={()=>visit('thermal')}>
            <i><CrystalIcon name="temp" size={26} /></i>
            <span>CPU <b>{label}</b></span>
            <strong>{reading(cpu)}<small> °C</small></strong>
          </button>
          <button type="button" data-testid="stat-fan" onClick={()=>visit('fan')}>
            <i style={{ '--rotor-period': 4800 / Math.max(1000, rpm ?? 0) + 's' } as CSSProperties}>
              <CrystalIcon name="fan" size={26} className={rpm && rpm > 0 ? 'is-spinning' : ''} />
            </i>
            <span>Ventilador</span>
            <strong>{reading(rpm)}<small> RPM</small></strong>
          </button>
          <button type="button" data-testid="dc-battery" onClick={()=>visit('dna')}>
            <i><CrystalIcon name="battery" size={26} /></i>
            <span>Batería</span>
            <strong>{reading(fresh?.batteryPct)}<small> %</small></strong>
          </button>
          {fresh?.fps!=null && <button type="button" className="dc-fps" onClick={()=>visit('monitor')}>
            <i><CrystalIcon name="speed" size={26} /></i>
            <span>Fluidez</span>
            <strong>{reading(fresh.fps)}<small> FPS</small></strong>
          </button>}
        </div>
      </section>
      {favorites}
      <details className="dc-secondary" open>
        <summary>Ventilación, gráficos y alimentación</summary>
        <div className="dc-extras">
          <section className="dc-glass dc-controls" aria-label="Gráficos y ventilador">
            <Adjust id="fan" label="Ventilador" min={16} max={100} disabled={locked || !fan?.controllable}
              note={fanNote} value={duty == null ? null : Math.max(16, Math.round(duty * 100 / 255))}
              commit={next => change(async () => showFan(await setFixedFan(Math.round(next * 255 / 100))))} />
            <div className="dc-row">
              <div className="dc-label"><CrystalIcon name="gpu" size={23} />GPU</div>
              <a className="dc-clock" href="#power" aria-label="Configurar reloj GPU">
                {clock?.forcedMhz != null ? clock.forcedMhz + ' MHz · fijo hasta reiniciar' :
                  clock?.supported ? 'Dinámica' : 'Ver potencia'} <span>›</span>
              </a>
            </div>
            <div className="dc-row">
              <div className="dc-label"><CrystalIcon name="speed" size={23} /><div>Límite FPS
                <small>{!cap?.supported ? 'No disponible' : pendingCap != null ? 'Pendiente' :
                  cap.enabled ? reading(cap.value) + ' FPS' : 'Sin límite'}</small></div>
              </div>
              <div className="dc-cap">
                {[0, 30, 45, 60].map(n => <button key={n} aria-pressed={!!cap?.supported && capValue === n}
                  disabled={locked || !cap?.supported || !!n && (n < (cap.min ?? 0) || n > (cap.max ?? Infinity))}
                  onClick={() => void change(async () => {
                    const result = await setFrameCap(n || null)
                    if (!result.pending && !result.applied) throw new Error(result.reason)
                    setPendingCap(n)
                  })}>{n || 'Sin límite'}</button>)}
              </div>
            </div>
          </section>
          <section className="dc-glass dc-source" aria-label="Cambio al conectar o desconectar">
            <button role="switch" title="Cambiar el perfil al conectar o desconectar el cargador" aria-checked={!!source?.enabled} disabled={busy || !source}
              onClick={() => void save({ enabled: !source?.enabled })}>
              {source ? 'Por energía' : 'Sin conexión'}<span />
            </button>
            {(['onBatteryMode', 'onAcMode'] as const).map((field, index) =>
              <label key={field}><CrystalIcon name={index ? 'plug' : 'battery'} size={20} />
                <select aria-label={index ? 'Perfil conectado' : 'Perfil en batería'} disabled={!source || busy}
                  value={source?.[field] ?? ''} onChange={e => void save({ [field]: e.target.value })}>
                  {!source && <option value="">—</option>}
                  {presets.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>)}
          </section>
        </div>
      </details>
      <details className="dc-more" open={advanced}
        onToggle={e => setAdvanced(e.currentTarget.open)}>
        <summary>Más perfiles y diagnóstico</summary>
        <div className="dc-glass dc-presets">{presets.slice(4).map(profile)}</div>
        {advanced && <>
          <AdvisorCard />
          {active === 'ai' && <><JobsPanel /><AiCard /></>}
          {active === 'standby' && <StandbyPanel />}
          <BatteryBudgetCard />
        </>}
      </details>
    </div>
  )
}

// --- Agents / AI (anti-standby + sustained profile + VRAM/UMA advisory) ------
export function AiCard() {
  const toast = useToast()
  const [info, setInfo] = useState<AiInfo | null>(null)

  useEffect(() => {
    const t = () => getAi().then(setInfo).catch(() => {})
    t(); const id = setInterval(t, 2000); return () => clearInterval(id)
  }, [])

  const toggle = async () => {
    if (!info) return
    const r = await setAntiStandby(!info.antiStandby.manual).catch(() => null)
    if (r) {
      setInfo((s) => (s ? { ...s, antiStandby: r } : s))
      toast.push({ kind: 'info', message: r.manual ? 'Suspensión impedida manualmente' : 'Retención manual liberada' })
    }
  }

  if (!info) return null
  const { antiStandby: a, sustainedProfile: p, vram } = info
  return (
    <Frame title="Suspensión y potencia sostenida" hint="Mantiene Windows activo durante una tarea de IA">
      <div className="row">
        <Toggle on={a.manual} onClick={toggle} label={a.manual ? 'Retención manual activa' : 'Retención manual inactiva'} testid="ai-antistandby-toggle" />
      </div>
      <p className="muted" data-testid="ai-antistandby-status">
        {a.active
          ? `Windows permanece activo — ${a.holders} retenciones activas.`
          : 'Sin retención — Windows puede entrar en suspensión.'}
      </p>
      <div className="stats">
        <Readout testid="ai-sustained-stapm" label="Sostenido" value={`${p.stapmW}`} unit=" W"
          fraction={p.stapmW / MAX_TDP_W} tone="info" />
        <Readout label="Límite térmico" value={`${p.tctlC}`} unit="°C" fraction={p.tctlC / MAX_CPU_C} tone={tempTone(p.tctlC)} />
        <Readout testid="ai-vram" label="iGPU VRAM/UMA" value={vram.available ? `${vram.reportedMb}` : '--'} unit={vram.available ? ' MB' : ''} />
      </div>
      <p className="muted" data-testid="ai-vram-advisory">{vram.advisory}</p>
      {vram.history && (
        <p className="muted" data-testid="ai-vram-history">{vram.history.summary}</p>
      )}
      <InferenceHoldReadout hold={info.inferenceHold} />
    </Frame>
  )
}

// Attribution for the keep-awake we take on behalf of inference GPD Forge did not start. A machine
// that will not sleep and will not say why is the complaint this feature otherwise creates, so the
// holding process and its start time are shown, not just a boolean.
//
// `cpuFraction: null` renders as "—", never as 0%: null means the last tick produced no usable
// measurement (new PID, recycled PID, stepped clock, or CPU time we were refused), and showing that
// as 0% would read as "idle" when the truth is "unknown".
export function InferenceHoldReadout({ hold }: { hold: InferenceHold | undefined }) {
  if (!hold) return null
  const pct = (f: number | null) => (f === null || f === undefined ? '—' : `${Math.round(f * 100)}%`)
  return (
    <div data-testid="ai-inference-hold">
      <p className="muted">
        {hold.holding
          ? `Activo para inferencia desde ${new Date(hold.holdingSince!).toLocaleTimeString()}.`
          : hold.enforcing
            ? 'No se detectó inferencia — Windows puede suspenderse.'
            : 'Solo observación. La inferencia detectada se muestra aquí, pero no impide la suspensión (usa GPDFORGE_INFERENCE_HOLD=1 para activarlo).'}
      </p>
      {hold.unmeasured && hold.unmeasured.length > 0 && (
        <p className="muted" data-testid="ai-inference-unmeasured">
          No se pudo leer {hold.unmeasured.map((u) => `${u.name} (${u.why})`).join(', ')} — eso no significa que no esté trabajando, y no se activa la retención por suposición.
        </p>
      )}
      {hold.workers.length > 0 && (
        <ul className="muted" data-testid="ai-inference-workers">
          {hold.workers.map((w) => (
            <li key={w.pid}>
              {w.name} (pid {w.pid}) — {pct(w.cpuFraction)} de CPU total, activo desde{' '}
              {new Date(w.busySince).toLocaleTimeString()}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// --- Auto-tuner (TDP sweep) -----------------------------------------------------
export const TUNE_GOALS: { id: TuneGoal; label: string }[] = [
  { id: 'MaxFps', label: 'Máximo FPS' },
  { id: 'BestEfficiency', label: 'Mejor eficiencia' },
  { id: 'HoldTarget', label: 'Mantener FPS objetivo' },
]

export function TunerCard() {
  const toast = useToast()
  const [goal, setGoal] = useState<TuneGoal>('MaxFps')
  const [targetFps, setTargetFps] = useState(60)
  const [info, setInfo] = useState<TunerInfo | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { getTuner().then(setInfo).catch(() => {}) }, [])

  const start = async () => {
    setBusy(true)
    const r = await startTuner({ goal, targetFps: goal === 'HoldTarget' ? targetFps : undefined }).catch(() => null)
    setBusy(false)
    if (!r) { toast.push({ kind: 'error', message: 'No se pudo iniciar el ajuste' }); return }
    setInfo(r)
    toast.push({
      kind: r.best ? 'success' : 'info',
      message: r.best ? `Mejor: ${r.best.stapmW} W → ${r.best.fps} fps` : (r.note ?? 'El ajuste terminó sin puntos utilizables'),
    })
  }

  const status = !info
    ? 'Cargando…'
    : info.running
      ? `Probando… ${info.currentStapmW} W ahora.`
      : info.best
        ? `Mejor: ${info.best.stapmW} W → ${info.best.fps} fps @ ${info.best.tempC}°C — ${info.best.note}`
        : (info.note ?? 'Aún no hay resultado — inicia el ajuste.')

  return (
    <Frame title="Ajuste automático" hint="Prueba valores de TDP y elige el mejor para tu objetivo">
      <Segmented
        label="Objetivo del ajuste"
        testid="tuner-goals"
        value={goal}
        onChange={setGoal}
        options={TUNE_GOALS.map((g) => ({ id: g.id, label: g.label, testid: `tuner-goal-${g.id}` }))}
      />
      {goal === 'HoldTarget' && (
        <Slider label="FPS objetivo" testid="tuner-target" value={targetFps} min={30} max={144} unit=" fps" onChange={(v) => setTargetFps(v)} />
      )}
      <div className="row-end">
        <Button variant="accent" testid="tuner-start" onClick={start} disabled={busy}>{busy ? 'Probando…' : 'Iniciar ajuste'}</Button>
      </div>
      <p className="muted" data-testid="tuner-status">{status}</p>
      {info?.best && (
        <div className="stats" data-testid="tuner-best">
          <Readout label="Mejor STAPM" value={`${info.best.stapmW}`} unit=" W" fraction={info.best.stapmW / MAX_TDP_W} tone="info" />
          <Readout label="FPS" value={`${info.best.fps}`} />
          <Readout label="Temp" value={`${info.best.tempC}`} unit="°C" fraction={info.best.tempC / MAX_CPU_C} tone={tempTone(info.best.tempC)} />
        </div>
      )}
      <p className="muted">Abre un juego compatible antes de iniciar el ajuste. Se necesitan muestras de FPS en vivo; si no hay muestras, no se registra ningún resultado.</p>
    </Frame>
  )
}
