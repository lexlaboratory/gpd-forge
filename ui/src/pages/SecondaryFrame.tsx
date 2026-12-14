import type { ReactNode } from 'react'
import { CrystalIcon } from '../components/CrystalIcon'

interface Props {
  icon: string
  title: string
  hint?: ReactNode
  testid?: string
  children: ReactNode
}

export function SecondaryFrame({ icon, title, hint, testid, children }: Props) {
  return (
    <section className="card secondary-card" data-testid={testid}>
      <header className="secondary-heading">
        <div className="secondary-icon"><CrystalIcon name={icon} size={24} /></div>
        <div className="secondary-heading-body">
          <h2 className="card-title">{title}</h2>
          {hint && <div className="card-hint">{hint}</div>}
        </div>
      </header>
      {children}
    </section>
  )
}

export function DiagnosticDetails({ message, testid }: { message: string; testid?: string }) {
  return (
    <details className="secondary-diagnostic muted" data-testid={testid}>
      <summary>Detalles del servicio</summary>
      <p>{message}</p>
    </details>
  )
}
