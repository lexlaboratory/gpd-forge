// GPD Forge UI — Jobs panel (Agents / AI mode). GPL-3.0-or-later.
// Enqueue local-AI jobs with constraints; the daemon runs them only while constraints hold.
import { useEffect, useState, type FormEvent } from 'react'
import type { Job } from './types'
import { getJobs, createJob } from './api'
import { Button } from './components/Button'

export function JobsPanel() {
  const [jobs, setJobs] = useState<Job[]>([])
  const [cmd, setCmd] = useState('infer batch')
  const [requireAC, setRequireAC] = useState(true)

  const [error, setError] = useState(false)
  const refresh = () => getJobs().then(setJobs).catch(() => {})
  useEffect(() => { refresh() }, [])

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!cmd.trim()) return
    setError(false)
    try { await createJob(cmd.trim(), { requireAC }) } catch { setError(true); return }
    await refresh()
  }

  return (
    <section className="panel" data-testid="jobs-panel" aria-label="Tareas de IA local">
      <h2 className="section-title">Cola de tareas</h2>
      <p className="panel-note">
        El servicio respeta los requisitos de alimentación, temperatura y horario de cada tarea.
      </p>

      <form className="job-form" onSubmit={onSubmit}>
        <input
          className="job-input" data-testid="job-cmd" aria-label="Comando de la tarea"
          value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="Comando"
        />
        <label className="job-check">
          <input type="checkbox" data-testid="job-requireac" checked={requireAC} onChange={(e) => setRequireAC(e.target.checked)} />
          Requiere cargador
        </label>
        <Button type="submit" variant="accent" testid="job-submit">Añadir</Button>
      </form>

      {error && <p role="alert">No se pudo añadir la tarea.</p>}
      <ul className="job-list" data-testid="job-list">
        {jobs.length === 0 && <li className="job-empty">Sin tareas pendientes.</li>}
        {jobs.map((j) => (
          <li key={j.id} className="job-row" data-testid="job-row">
            <span className="job-id">{j.id}</span>
            <span className="job-cmd-text">{j.cmd}</span>
            <span className={`job-status job-status-${j.status}`} data-testid="job-status">{j.status}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
