// GPD Forge UI — Alerts page. GPL-3.0-or-later.
import { useEffect, useRef, useState } from 'react'
import type { ActiveAlert, AlertEvent } from '../types'
import { getAlerts, acknowledgeAlert, acknowledgeAllAlerts, deleteAlert } from '../api'
import { Segmented, Button, Badge } from '../components'
import type { Tone } from '../components'
import { SecondaryFrame } from './SecondaryFrame'
import './alerts.css'

const FILTERS = [
  { id: 'all', label: 'Todas' },
  { id: 'info', label: 'Información' },
  { id: 'aviso', label: 'Aviso' },
  { id: 'critica', label: 'Crítica' },
] as const
type FilterId = typeof FILTERS[number]['id']
const TONES: Record<string, Tone> = { critica: 'danger', aviso: 'warn', info: 'info' }
const labels = {
  thermal: 'Temperatura elevada', battery: 'Batería baja',
  control: 'Límite de potencia sin verificar', sensor: 'Sensor de CPU sin lectura',
}
const sev = (a: AlertEvent) => String(a.severity ?? '').toLowerCase()
const time = (utc: string) => new Date(utc).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'medium' })

function LiveConditions({ active }: { active: ActiveAlert[] | null }) {
  return <div className="live-conditions" data-testid="live-conditions" role="status">
    {!active ? 'Estado actual no disponible. Comprueba el guardián y la conexión.' : !active.length ? 'Sin alertas activas' :
      active.map(a => <div key={a.episodeId}>
        <Badge tone={a.severity === 'Critica' ? 'danger' : 'warn'}>{a.severity === 'Critica' ? 'Crítica' : 'Aviso'}</Badge>
        <strong>{labels[a.key] ?? 'Alerta del guardián'}</strong>
        <small>Desde {time(a.sinceUtc)}</small>
      </div>)}
  </div>
}

// A legacy event has no reliable episode boundary. Never infer one from nearby dates.
function episodes(items: AlertEvent[]) {
  const groups = new Map<string, AlertEvent[]>()
  for (const item of items) {
    const id = item.episodeId ?? item.id
    const group = groups.get(id)
    if (group) group.push(item)
    else groups.set(id, [item])
  }
  return [...groups.values()]
}

export function AlertsPage({ active }: { active: ActiveAlert[] | null }) {
  const [items, setItems] = useState<AlertEvent[]>([])
  const [filter, setFilter] = useState<FilterId>('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [actionError, setActionError] = useState(false)
  const [revision, setRevision] = useState(0)
  const request = useRef(0)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const id = ++request.current
    async function refresh() {
      const result = await getAlerts(false, 500).catch(() => null)
      if (request.current !== id) return
      if (result) setItems(result.alerts)
      setError(!result)
      setLoading(false)
      timer = setTimeout(refresh, 5000)
    }
    void refresh()
    return () => { request.current++; clearTimeout(timer) }
  }, [revision])
  async function update(action: () => Promise<unknown>) {
    try { await action(); setActionError(false) }
    catch { setActionError(true) }
    setRevision(n => n + 1)
  }
  const visible = episodes(items).filter(group => filter === 'all' || group.some(x => sev(x) === filter))
  function record(a: AlertEvent) {
    return <div className="alert-record" key={a.id}>
      <h3>{a.title}</h3><p>{a.message}</p>
      {a.episodeId && <small className="muted">{time(a.timestampUtc)} · {a.severity} · ×{a.count ?? 1}</small>}
      {a.technicalData && <details><summary>Detalles técnicos</summary><pre>{a.technicalData}</pre></details>}
      <div className="row-end">
        {!a.acknowledged && <Button variant="ghost" onClick={() => update(() => acknowledgeAlert(a.id))}>Marcar como leída</Button>}
        <Button variant="ghost" onClick={() => update(() => deleteAlert(a.id))}>Eliminar</Button>
      </div>
    </div>
  }
  return <div className="alerts-page">
    <SecondaryFrame icon="alerts" title="Centro de alertas">
      <LiveConditions active={active} />
      <div className="row history-heading">
        <strong>Historial</strong>
        <Button variant="ghost" onClick={() => update(acknowledgeAllAlerts)} disabled={!items.some(x => !x.acknowledged)}>Marcar todas como leídas</Button>
      </div>
      <Segmented options={FILTERS} value={filter} onChange={setFilter} label="Filtrar por gravedad" />
      {loading && <p className="muted">Cargando alertas…</p>}
      {error && <p role="alert">No se pudo cargar el historial.</p>}
      {actionError && <p role="alert">No se pudo actualizar el registro.</p>}
      {!loading && !error && !visible.length && <p className="muted" data-testid="alerts-empty">No hay alertas para este filtro.</p>}
      <div className="alert-list">
        {visible.map(group => {
          const [latest] = group
          const peak = group.find(x => sev(x) === 'critica') ?? group.find(x => sev(x) === 'aviso') ?? latest
          const severity = sev(peak)
          const recovered = group.some(x => ['guardian:throttle-cleared', 'guardian:thermal-recovered'].includes(x.dedupeKey ?? ''))
          const unread = group.some(x => !x.acknowledged)
          return <article key={latest.episodeId ?? latest.id} className={`alert-card alert-${severity} ${unread ? 'unread' : 'read'}`}>
            <div className="alert-card-head">
              <Badge tone={TONES[severity] ?? 'muted'}>{FILTERS.find(f => f.id === severity)?.label ?? 'Sin clasificar'}</Badge>
              {recovered && <Badge tone="muted">Recuperada</Badge>}
              {group.length === 1 && (latest.count ?? 1) > 1 &&
                <Badge tone="muted" testid={`alert-count-${latest.id}`}>×{latest.count}</Badge>}
              <span className="muted">{time(latest.lastSeenUtc ?? latest.timestampUtc)}</span>
            </div>
            {group.length === 1 ? record(latest) : <>
              <h3>{latest.category === 'Thermal' ? 'Episodio térmico' : latest.title}</h3>
              <details><summary>Ver registros</summary>{group.map(record)}</details>
            </>}
          </article>
        })}
      </div>
    </SecondaryFrame>
  </div>
}
