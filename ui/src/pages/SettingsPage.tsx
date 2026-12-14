// GPD Forge UI — Settings page. GPL-3.0-or-later.
import { SecondaryFrame } from './SecondaryFrame'
import { SmartSettings } from '../smart/SmartSettings'
import { useEffect, useState } from 'react'
import { Icon, Toggle, Segmented, Readout } from '../components'
import { useDensity } from '../hooks/useDensity'
import { PowerSourceCard, GuardianCard, BackupRestoreCard, UpdateNote } from './SystemPage'
import { getVersion } from '../api'
import type { DaemonVersion } from '../types'

const DENSITY_OPTIONS = [
  { id: 'auto', label: 'Automático', testid: 'density-auto' },
  { id: 'pad', label: 'Mando', testid: 'density-pad' },
  { id: 'mouse', label: 'Ratón', testid: 'density-mouse' },
] as const
type DensityChoice = typeof DENSITY_OPTIONS[number]['id']

export function SettingsPage({ theme, setTheme, textScale, setTextScale }: {
  theme: 'dark' | 'light'; setTheme: (t: 'dark' | 'light') => void
  textScale: 'normal' | 'large'; setTextScale: (t: 'normal' | 'large') => void
}) {
  const { density, auto: densityAuto, override } = useDensity()
  const densityChoice: DensityChoice = densityAuto ? 'auto' : density
  return (
    <>
      <SecondaryFrame icon="settings" title="Apariencia">
        <div className="row">
          <Toggle on={theme === 'dark'} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} label="Tema oscuro" testid="settings-theme" />
        </div>
        <div className="row">
          <Toggle on={textScale === 'large'} onClick={() => setTextScale(textScale === 'large' ? 'normal' : 'large')} label="Texto grande" testid="settings-textscale" />
        </div>
        <p className="muted">Aumenta el tamaño del texto en toda la aplicación.</p>
        <p className="muted">Tamaño de controles</p>
        <Segmented
          label="Tamaño de controles" testid="density-mode" options={DENSITY_OPTIONS} value={densityChoice}
          // 'auto' is not a density, it is the absence of a pinned one — hence override(null).
          onChange={(id) => override(id === 'auto' ? null : id)}
        />
        <p className="muted">
          El modo automático amplía los controles al usar un mando o la pantalla táctil y los compacta al usar el ratón.
        </p>
        <SmartSettings />
      </SecondaryFrame>
      <PowerSourceCard />
      <GuardianCard />
      <BackupRestoreCard />
      <SecondaryFrame icon="system" title="Acerca de GPD Forge">
        <p className="muted">Ajuste de consolas GPD de código abierto. Licencia GPL-3.0 · <a href="https://github.com/lexlaboratory/gpd-forge" target="_blank" rel="noreferrer">Repositorio de lexlaboratory</a></p>
        <VersionCard />
        <UpdateNote />
      </SecondaryFrame>
    </>
  )
}

// What this installation actually is — shell build, daemon build, and whether they agree.
//
// The mismatch line is the reason this card exists. On 2026-08-28 the app showed no telemetry while
// the daemon was healthy the entire time: the shell in Program Files predated the commit that fixed
// it. Nothing on screen could say so, and establishing it meant diffing the installed binary against
// a fresh one hunting for marker strings. A version the user can read turns that into a glance.
//
// Fields the daemon did not record render as "not recorded", never as a blank or a plausible
// substitute: an invented build date is worse than no build date, because it would be believed.
export function VersionCard() {
  const [daemon, setDaemon] = useState<DaemonVersion | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    getVersion().then((v) => { setDaemon(v); setFailed(false) }).catch(() => setFailed(true))
  }, [])

  const shell = __APP_VERSION__
  // Only claim a mismatch once the daemon has actually answered. "Unknown" is not "different".
  const mismatch = daemon !== null && daemon.version !== shell

  return (
    <div data-testid="version-card">
      <div className="stats">
        <Readout testid="version-shell" label="Aplicación" value={shell} />
        <Readout testid="version-daemon" label="Servicio" value={daemon?.version ?? (failed ? 'Sin conexión' : '--')} />
      </div>
      {mismatch && (
        <p className="muted" data-testid="version-mismatch">
          <Icon name="warn" size={16} /> La aplicación ({shell}) y el servicio ({daemon!.version}) tienen versiones distintas.
          Reinstala GPD Forge para sincronizarlas.
        </p>
      )}
      {daemon && (
        <p className="muted" data-testid="version-build">
          Compilado {daemon.builtUtc ? new Date(daemon.builtUtc).toLocaleString('es-MX') : 'en fecha desconocida'}
          {daemon.commit ? ` · revisión ${daemon.commit.slice(0, 12)}` : ' · revisión desconocida'} · {daemon.runtime}
        </p>
      )}
    </div>
  )
}
