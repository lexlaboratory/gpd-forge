// GPD Forge UI — hardware capability report. GPL-3.0-or-later.
//
// Everything GPD Forge cannot do on this machine, gathered in one place and explained.
//
// These controls used to sit inline among the working ones — LED and charge limit and undervolt on
// the Power page, keyboard backlight on Display, an OSD placeholder on Monitor, and a whole
// Controller page that was nothing but disabled sliders. They looked live, they were not, and that
// is what made the app feel like a mock-up. They still round-trip through the daemon (it validates
// and stores the request), so nothing was deleted; they are simply no longer presented as if they
// worked.
//
// The rule this page enforces: a control that cannot reach the hardware must say so next to itself,
// and say what would change that.
import { DiagnosticDetails, SecondaryFrame } from './SecondaryFrame'
import { useEffect, useState } from 'react'
import type { DaemonHealth, FanInfo, LedInfo, ChargeLimitInfo, UndervoltInfo, KeyboardBacklightInfo, TabletModeInfo } from '../types'
import { getHealth, getFanInfo, getLed, getChargeLimit, getUndervolt, getKeyboardBacklight, getTabletMode } from '../api'
import { Badge } from '../components'
import { LedCard, ChargeLimitRow, UndervoltRow } from './hardware'
import { TriggerDiagnostics } from './TriggerDiagnostics'

/** One capability, its live state, and the reason it is blocked — straight from the daemon. */
function Capability({ name, blocked, reason, detail, testid }: {
  name: string; blocked: boolean | null; reason: string | null; detail?: string; testid?: string
}) {
  return (
    <li className="rule cap-row" data-testid={testid}>
      <span className="rule-app">{name}</span>
      <Badge tone={blocked == null ? 'muted' : blocked ? 'warn' : 'ok'}>{blocked == null ? 'Sin lectura' : blocked ? 'Bloqueado' : 'Disponible'}</Badge>
      <div className="cap-reason">
        {reason ?? 'Esperando respuesta del servicio.'}
        {detail && <DiagnosticDetails message={detail} />}
      </div>
    </li>
  )
}

function CapabilityReport() {
  const [health, setHealth] = useState<DaemonHealth | null>(null)
  const [fan, setFan] = useState<FanInfo | null>(null)
  const [led, setLed] = useState<LedInfo | null>(null)
  const [charge, setCharge] = useState<ChargeLimitInfo | null>(null)
  const [uv, setUv] = useState<UndervoltInfo | null>(null)
  const [kb, setKb] = useState<KeyboardBacklightInfo | null>(null)
  const [tablet, setTablet] = useState<TabletModeInfo | null>(null)

  useEffect(() => {
    getHealth().then(setHealth).catch(() => {})
    getFanInfo().then(setFan).catch(() => {})
    getLed().then(setLed).catch(() => {})
    getChargeLimit().then(setCharge).catch(() => {})
    getUndervolt().then(setUv).catch(() => {})
    getKeyboardBacklight().then(setKb).catch(() => {})
    getTabletMode().then(setTablet).catch(() => {})
  }, [])

  return (
    <SecondaryFrame icon="hardware"
      title="Capacidades del equipo"
      hint={health ? `Servicio ${health.version} · ${health.model}` : 'Consultando el servicio…'}
      testid="capability-report"
    >
      <p className="muted">
        El servicio consulta las capacidades de este equipo. En los controles bloqueados se guardan las preferencias para cuando estén disponibles.
      </p>
      <ul className="rules">
        <Capability name="Control del ventilador (PWM)" testid="cap-fan"
          blocked={fan ? !fan.controllable : null}
          reason={fan
            ? (fan.controllable
              ? 'El controlador integrado admite curvas y velocidad manual.'
              : 'El servicio no dispone de control de ventilación en este equipo.')
            : null} />
        <Capability name="LED / RGB" testid="cap-led"
          blocked={led ? !led.controllable : null}
          reason={led ? led.controllable ? 'Control de iluminación disponible.' : 'El servicio guarda el modo y el color como preferencias.' : null}
          detail={led?.advisory} />
        <Capability name="Límite de carga de batería" testid="cap-charge"
          blocked={charge ? !charge.available : null}
          reason={charge ? charge.available ? 'El servicio informa el límite de carga.' : 'El servicio guarda el límite como preferencia.' : null}
          detail={charge?.advisory} />
        <Capability name="Reducción de voltaje / Curve Optimizer" testid="cap-undervolt"
          blocked={uv ? !uv.applied : null}
          reason={uv ? uv.applied ? 'El servicio informa un ajuste aplicado.' : 'El servicio guarda los valores como preferencias.' : null}
          detail={uv?.advisory} />
        <Capability name="Iluminación del teclado" testid="cap-keyboard"
          blocked={kb ? !kb.controllable : null}
          reason={kb ? kb.controllable ? 'Control del teclado disponible.' : 'Usa el atajo Fn del equipo para cambiar la iluminación.' : null}
          detail={kb?.advisory} />
        {/* Modo tableta is the one entry here that CAN be written — it is a registry value, not an
            EC register — so it is never "blocked".
            Note it is judged on `convertible`, NOT on `applied`: on a GET the daemon always returns
            applied:false, because that field means "this request performed a write", not "writes are
            possible". Reading it as a capability flag reported the one working item as broken. */}
        <Capability name="Modo tableta" testid="cap-tablet"
          blocked={tablet ? false : null}
          reason={tablet ? 'Windows controla el modo tableta mediante la configuración del equipo.' : null}
          detail={tablet?.advisory} />
      </ul>
    </SecondaryFrame>
  )
}

/** The two features that have no daemon endpoint at all — not gated, simply not built. */
function NotBuiltYet() {
  return (
    <SecondaryFrame icon="profiles" title="Funciones pendientes" testid="not-built">
      <ul className="rules">
        <li className="rule cap-row" data-testid="cap-controller">
          <span className="rule-app">Asignación de controles (L4/R4, giroscopio y zonas muertas)</span>
          <Badge tone="muted">Pendiente</Badge>
          <span className="cap-reason">
            La asignación funciona mediante el script externo scripts/gpd-winctl.ps1. Para integrarla se requieren ViGEmBus, HidHide y una escritura HID verificada de 1024 bytes.
          </span>
        </li>
        <li className="rule cap-row" data-testid="cap-osd">
          <span className="rule-app">Indicadores superpuestos dentro del juego</span>
          <Badge tone="muted">Pendiente</Badge>
          <span className="cap-reason">
            PresentMon ya mide los FPS y el 1 % bajo. Para mostrar esos datos dentro del juego falta coordinar el acceso a RTSS.
          </span>
        </li>
      </ul>
    </SecondaryFrame>
  )
}

export function HardwarePage() {
  return (
    <>
      <TriggerDiagnostics />
      <CapabilityReport />
      <NotBuiltYet />

      <SecondaryFrame icon="settings" title="Preferencias de hardware" testid="advisory-controls">
        <p className="muted">
          El servicio valida y guarda los cambios. La disponibilidad de cada ajuste aparece en su tarjeta.
        </p>
      </SecondaryFrame>
      <LedCard />
      <ChargeLimitRow />
      <UndervoltRow />
    </>
  )
}
