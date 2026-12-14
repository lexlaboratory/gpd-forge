// GPD Forge UI — Alerts page (alert center). GPL-3.0-or-later.
import { SecondaryFrame } from './SecondaryFrame'
import { useEffect, useState } from 'react'
import type { AlertEvent } from '../types'
import { getAlerts, acknowledgeAlert, acknowledgeAllAlerts, deleteAlert } from '../api'
import { Segmented, Button, Badge } from '../components'
import type { Tone } from '../components'

const FILTERS = [
  { id: 'all', label: 'Todas' },
  { id: 'info', label: 'Información' },
  { id: 'aviso', label: 'Aviso' },
  { id: 'critica', label: 'Crítica' },
] as const
type FilterId = typeof FILTERS[number]['id']

const TONES: Record<string, Tone> = { critica: 'danger', aviso: 'warn', info: 'info' }

export function AlertsPage({ onChanged }: { onChanged?: () => void }) {
  const [items, setItems] = useState<AlertEvent[]>([])
  const [filter, setFilter] = useState<FilterId>('all')
  const [loading, setLoading] = useState(true)
  const load = () => getAlerts(false, 500).then((r) => setItems(r.alerts)).catch(() => {}).finally(() => setLoading(false))
  useEffect(() => { load() }, [])
  // Never assume the wire type. `severity` is a C# enum on the daemon side, and when it went out as
  // an ordinal instead of a name, calling .toLowerCase() on it threw during render and took the
  // whole app down with it. The daemon now sends names (JsonStringEnumConverter in Program.cs);
  // this keeps a future contract slip from being fatal a second time.
  const sev = (a: AlertEvent) => String(a.severity ?? '').toLowerCase()
  const visible = filter === 'all' ? items : items.filter((x) => sev(x) === filter)
  const ack = async (id: string) => { await acknowledgeAlert(id).catch(() => {}); await load(); onChanged?.() }
  const ackAll = async () => { await acknowledgeAllAlerts().catch(() => {}); await load(); onChanged?.() }
  const remove = async (id: string) => { await deleteAlert(id).catch(() => {}); await load(); onChanged?.() }
  return (
    <div className="alerts-page">
      <SecondaryFrame icon="alerts" title="Centro de alertas">
        <div className="row">
          <Segmented options={FILTERS} value={filter} onChange={setFilter} label="Filtrar por gravedad" />
          <Button variant="ghost" onClick={ackAll} disabled={!items.some((x) => !x.acknowledged)}>Marcar todas como leídas</Button>
        </div>
        {loading && <p className="muted">Cargando alertas…</p>}
        {!loading && visible.length === 0 && <p className="muted" data-testid="alerts-empty">No hay alertas para este filtro.</p>}
        <div className="alert-list" aria-live="polite">
          {visible.map((a) => <article key={a.id} className={`alert-card alert-${sev(a)} ${a.acknowledged ? 'read' : 'unread'}`}>
            <div className="alert-card-head">
              {/* Tone comes from the same normalised string as the border colour, so a severity the
                  daemon has never sent degrades to a neutral pill instead of a wrong one. */}
              <Badge tone={TONES[sev(a)] ?? 'muted'}>{FILTERS.find((f) => f.id === sev(a))?.label ?? 'Sin clasificar'}</Badge>
              {/* The daemon coalesces a continuous condition into one alert with a count. Showing
                  it is the point: one row saying "x62" is readable, sixty identical rows were not.
                  Optional because an older daemon omits the field entirely. */}
              {(a.count ?? 1) > 1 && (
                <Badge tone="muted" testid={`alert-count-${a.id}`}>&times;{a.count}</Badge>
              )}
              <span className="muted">
                {/* First seen, then last — the span is what tells you if it is still happening. */}
                {new Date(a.timestampUtc).toLocaleString('es-MX')}
                {a.lastSeenUtc && (a.count ?? 1) > 1 && ` → ${new Date(a.lastSeenUtc).toLocaleTimeString('es-MX')}`}
              </span>
            </div>
            <h3>{a.title}</h3><p>{a.message}</p>
            {a.technicalData && <details><summary>Detalles técnicos</summary><pre>{a.technicalData}</pre></details>}
            <div className="row-end">
              {!a.acknowledged && <Button variant="ghost" onClick={() => ack(a.id)}>Marcar como leída</Button>}
              <Button variant="ghost" onClick={() => remove(a.id)}>Eliminar</Button>
            </div>
          </article>)}
        </div>
      </SecondaryFrame>
    </div>
  )
}
