// GPD Forge UI — first-run setup wizard. GPL-3.0-or-later.
//
// Shown once: the first time this browser/profile opens GPD Forge (localStorage['forge-setup-done']
// is absent). Steps: (1) welcome, (2) incumbent power-controller check, (3) pick a default mode,
// (4) finish. Skippable at any step — either path marks the flag done so it never nags again.
//
// Self-contained: reads/writes its own localStorage flag and talks to the API directly, so mounting
// it from App.tsx is a single additive line (see App.tsx's `showWizard` state).
import { useEffect, useRef, useState } from 'react'
import type { IncumbentsInfo, ModeId } from './types'
import { getIncumbents, setMode as apiSetMode } from './api'
import { useFocusTrap } from './hooks/useFocusTrap'
import { MODES } from './pages'
import { Button } from './components/Button'
import { CrystalIcon } from './components/CrystalIcon'

export const SETUP_DONE_KEY = 'forge-setup-done'

/** True once setup has been completed or skipped. Fails open (true) if storage is unavailable —
 * never nag when we can't tell. */
export function isSetupDone(): boolean {
  try { return localStorage.getItem(SETUP_DONE_KEY) === '1' } catch { return true }
}

function markSetupDone() {
  try { localStorage.setItem(SETUP_DONE_KEY, '1') } catch { /* storage unavailable — nothing to persist */ }
}

type Step = 'welcome' | 'incumbents' | 'mode' | 'finish'
const STEPS: Step[] = ['welcome', 'incumbents', 'mode', 'finish']
const STEP_LABEL: Record<Step, string> = {
  welcome: 'Inicio', incumbents: 'Compatibilidad', mode: 'Perfil', finish: 'Confirmar',
}

export function Wizard({ onClose }: { onClose: () => void }) {
  const cardRef = useRef<HTMLDivElement>(null)
  useFocusTrap(cardRef)
  const [step, setStep] = useState<Step>('welcome')
  const [incumbents, setIncumbents] = useState<IncumbentsInfo | null>(null)
  const [checking, setChecking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [defaultMode, setDefaultMode] = useState<ModeId>('windows')

  // Run the incumbents check once, when that step is reached.
  useEffect(() => {
    if (step !== 'incumbents') return
    let current = true
    setChecking(true)
    getIncumbents()
      .then(value => { if (current) setIncumbents(value) })
      .catch(() => { if (current) setIncumbents(null) })
      .finally(() => { if (current) setChecking(false) })
    return () => { current = false }
  }, [step])

  const idx = STEPS.indexOf(step)
  const goNext = () => setStep(STEPS[Math.min(idx + 1, STEPS.length - 1)])
  const goBack = () => setStep(STEPS[Math.max(idx - 1, 0)])

  const finish = async () => {
    setSaving(true)
    setFailed(false)
    try {
      if (await apiSetMode(defaultMode) !== defaultMode) throw new Error()
      markSetupDone()
      onClose()
    } catch {
      setFailed(true)
      setSaving(false)
    }
  }
  const skip = () => { markSetupDone(); onClose() }

  const conflict = !!incumbents && (incumbents.motionAssistant || incumbents.gpdTool)
  const conflictingNames = incumbents
    ? [incumbents.motionAssistant && 'MotionAssistant', incumbents.gpdTool && 'GPD Tool'].filter(Boolean).join(' y ')
    : ''

  return (
    <div className="wizard-overlay" data-testid="wizard">
      <div className="wizard-card" ref={cardRef} role="dialog" aria-modal="true" aria-label="Configuración inicial de GPD Forge">
        <div className="wizard-steps" aria-hidden="true">
          {STEPS.map((s) => <span key={s} className={`wizard-dot ${s === step ? 'on' : ''}`} title={STEP_LABEL[s]} />)}
        </div>

        {step === 'welcome' && (
          <>
            <h2 className="card-title">Te damos la bienvenida a GPD Forge</h2>
            <p className="muted">
              Comprueba si otra aplicación controla la potencia y elige el perfil inicial. Podrás cambiarlo en cualquier momento.
            </p>
          </>
        )}

        {step === 'incumbents' && (
          <>
            <h2 className="card-title">Control de potencia</h2>
            <p className="muted" data-testid="wizard-incumbents-status">
              {checking && 'Comprobando…'}
              {!checking && incumbents && (conflict
                ? `${conflictingNames} está en ejecución. Cierra las otras herramientas de potencia antes de ajustar el TDP con Forge.`
                : 'No se detectan conflictos con otras aplicaciones.')}
              {!checking && !incumbents && 'Sin conexión al servicio. Revisa el estado en Sistema.'}
            </p>
          </>
        )}

        {step === 'mode' && (
          <>
            <h2 className="card-title">Elige tu perfil inicial</h2>
            <p className="muted">Cambia el perfil desde Control manual o al conectar y desconectar el cargador.</p>
            <div className="chips" data-testid="wizard-modes">
              {MODES.map((m) => (
                <button key={m.id} type="button" className={`chip-btn ${defaultMode === m.id ? 'on' : ''}`}
                  aria-pressed={defaultMode === m.id} onClick={() => setDefaultMode(m.id)} data-testid={`wizard-mode-${m.id}`}>
                  <CrystalIcon name={({ battery: 'leaf', windows: 'balance', gaming: 'rocket', 'gaming-battery': 'games', ai: 'cpu', standby: 'moon' })[m.id]} size={21} /> {m.label}
                </button>
              ))}
            </div>
          </>
        )}

        {step === 'finish' && (
          <>
            <h2 className="card-title">Confirma el perfil</h2>
            <p className="muted">
              Al confirmar, Forge aplicará el perfil <b>{MODES.find((m) => m.id === defaultMode)?.label}</b>.
              Las protecciones térmicas seguirán activas.
            </p>
          </>
        )}

        {failed && step === 'finish' && <p role="alert">No se confirmó el perfil. Comprueba la conexión y vuelve a intentarlo.</p>}
        <div className="row-end wizard-actions">
          <Button variant="ghost" testid="wizard-skip" disabled={saving} onClick={skip}>Omitir</Button>
          {idx > 0 && <Button testid="wizard-back" disabled={saving} onClick={goBack}>Atrás</Button>}
          {step !== 'finish'
            ? <Button variant="accent" testid="wizard-next" onClick={goNext}>Siguiente</Button>
            : <Button variant="accent" testid="wizard-finish" disabled={saving} onClick={finish}>{saving ? 'Aplicando…' : 'Aplicar'}</Button>}
        </div>
      </div>
    </div>
  )
}
