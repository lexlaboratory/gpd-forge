import { useEffect, useState } from 'react'
import { getDoctor, getHardwareAudit, getHealthCheck } from '../api'
import { Badge, Button } from '../components'
import { SecondaryFrame } from './SecondaryFrame'
import './doctor.css'

export interface Sample {
  at: string
  ageMs: number | null
  cpuC: number | null
  gpuC: number | null
  voltageMv: number | null
  batteryPct: number | null
  watts: number | null
  rpm: number | null
  tdp: number | null
  ac: boolean | null
}

export interface DoctorReport {
  state: 'live' | 'missing' | 'invalid' | 'stale' | 'unreadable'
  eventsReadable: boolean
  samples: Sample[]
  incidents: { recordId: number; at: string; id: number; before: Sample[] }[]
}

export interface AuditReport {
  writes: { atUtc: string; subsystem: string; operation: string; verified: boolean | null; detail: string }[]
}

const stamp = (at: string) => new Date(at).toLocaleString('es-MX')
const labels = { live: 'Grabando', missing: 'Sin registro', invalid: 'Registro dañado', stale: 'Sin actualizar', unreadable: 'Sin acceso' }

function Readings({ sample }: { sample: Sample }) {
  const value = (n: number | null, unit: string) => n == null ? '—' : n + unit
  return <div className="doctor-readings">
    <span>CPU <b>{value(sample.cpuC, ' °C')}</b></span>
    <span>GPU <b>{value(sample.gpuC, ' °C')}</b></span>
    <span>Consumo <b>{value(sample.watts, ' W')}</b></span>
    <span>Batería <b>{value(sample.batteryPct, ' %')}</b></span>
    <span>Voltaje <b>{sample.voltageMv ? (sample.voltageMv / 1000).toFixed(2) + ' V' : '—'}</b></span>
    <span>Ventilador <b>{value(sample.rpm, ' RPM')}</b></span>
  </div>
}

async function load(signal: AbortSignal) {
  const [recorder, audit, components] = await Promise.all([
    getDoctor(signal).catch(() => null), getHardwareAudit(signal).catch(() => null), getHealthCheck(signal).catch(() => null),
  ])
  return { recorder, audit, components, generatedAt: new Date().toISOString() }
}

export function DoctorCard() {
  const [data, setData] = useState<Awaited<ReturnType<typeof load>>>()
  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout>
    let controller: AbortController
    async function refresh() {
      controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 6000)
      const report = await load(controller.signal)
      clearTimeout(timeout)
      if (!live) return
      setData(report)
      timer = setTimeout(refresh, 10000)
    }
    void refresh()
    return () => { live = false; clearTimeout(timer); controller.abort() }
  }, [round])
  const report = data?.recorder
  const last = report?.samples[report.samples.length - 1]
  const audit = data?.audit
  const download = () => {
    const link = document.createElement('a')
    link.download = 'forge-doctor-' + Date.now() + '.json'
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return <SecondaryFrame icon="monitor" title="Forge Doctor" testid="doctor" hint={
    <Badge tone={report?.state === 'live' ? 'ok' : 'warn'}>{report ? labels[report.state] : data ? 'Sin conexión' : 'Consultando…'}</Badge>
  }>
    <div className="doctor">
      {last && <>
        <span>Caja negra · {stamp(last.at)}</span>
        <Readings sample={last} />
        {(last.ageMs == null || last.ageMs > 5000) && <strong>El servicio no entregó una muestra reciente.</strong>}
      </>}
      {report && !report.eventsReadable && <span>No hay acceso confirmado al registro de eventos de Windows.</span>}
      <details>
        <summary>Incidentes {report && '(' + report.incidents.length + ')'}</summary>
        {!report ? 'Sin datos del registrador.' : !report.incidents.length ? 'No hay incidentes guardados.' :
          [...report.incidents].reverse().map(i => <section key={i.recordId}>
            <strong>{i.id === 1001 ? 'Informe de error' : 'Apagado inesperado'} · {i.id}</strong>
            <p>Windows lo registró el {stamp(i.at)}. La causa no está confirmada.</p>
            {i.before.length ? i.before.map(s => <div key={s.at}>{stamp(s.at)}<Readings sample={s} /></div>) : 'Sin muestras anteriores al arranque.'}
          </section>)}
      </details>
      <details>
        <summary>Historial de hardware</summary>
        {!audit ? 'Historial no disponible.' : !audit.writes.length ? 'Sin operaciones desde el arranque.' :
          audit.writes.map((w, i) => <div className="doctor-write" key={w.atUtc + i}>
            <b>{w.subsystem.toUpperCase()} · {w.verified == null ? 'Sin confirmar' : w.verified ? 'Verificado' : 'Falló'}</b>
            <span>{stamp(w.atUtc)} · {w.operation}</span><small>{w.detail}</small>
          </div>)}
      </details>
      <details>
        <summary>Centro de reparaciones</summary>
        <p>{report?.state === 'live' ? 'El registrador está activo.' : 'Comprueba la tarea GPDForge-PowerDiagnostics en el Programador de tareas. Conserva los registros antes de reiniciarla.'}</p>
        <p>Si falta telemetría, revisa el servicio GPDForge y vuelve a consultar. Si el ventilador no responde, comprueba el modo BIOS y otros controladores activos.</p>
        <div className="row"><a href="#fan">Ventilador</a><a href="#power">Potencia</a><a href="#settings">Respaldos</a></div>
      </details>
      <div className="row">
        <Button disabled={!data} onClick={() => { setData(undefined); setRound(n => n + 1) }}>Revisar</Button>
        <Button variant="accent" disabled={!report && !audit && !data?.components} onClick={download}>Exportar informe</Button>
      </div>
    </div>
  </SecondaryFrame>
}
