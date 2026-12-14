// GPD Forge UI — daemon offline banner.
import { useState } from 'react'
import { Button } from './components/Button'

export interface DaemonOfflineBannerProps {
  reason?: string | null
  onRetry: () => void
  busy?: boolean
}

export function DaemonOfflineBanner({ reason, onRetry, busy }: DaemonOfflineBannerProps) {
  const [dismissed, setDismissed] = useState(false)
  if (dismissed) return null
  return (
    <div className="daemon-offline" role="alert" data-testid="daemon-offline">
      <div className="daemon-offline-head">
        <strong>El servicio GPD Forge no responde</strong>
        <button type="button" className="link" onClick={() => setDismissed(true)} aria-label="Descartar">×</button>
      </div>
      <p className="daemon-offline-body">
        Comprueba el estado de GPDForge en Servicios de Windows. Si acaba de arrancar,
        espera unos segundos y vuelve a intentarlo.
      </p>
      {reason && <p className="daemon-offline-reason" data-testid="daemon-offline-reason">Último error: <code>{reason}</code></p>}
      <div className="daemon-offline-actions">
        <Button onClick={onRetry} disabled={busy} testid="daemon-offline-retry">
          {busy ? 'Reintentando…' : 'Reintentar'}
        </Button>
        <a className="link" href="https://github.com/lexlaboratory/gpd-forge#installation" target="_blank" rel="noreferrer">
          Ver instrucciones →
        </a>
      </div>
    </div>
  )
}
