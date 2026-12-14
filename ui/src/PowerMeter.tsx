import { useEffect, useState } from 'react'
import type { Telemetry } from './types'
import { reading } from './pages/shared'
import { CrystalIcon } from './components/CrystalIcon'
import './meter.css'

type Point = { time: number; w: number }

export function PowerMeter({ tele, compact = false }: { tele?: Telemetry | null; compact?: boolean }) {
  const [points, setPoints] = useState<Point[]>([])
  const [open, setOpen] = useState(false)
  const [selection, select] = useState<number | null>(null)
  const w = Number.isFinite(tele?.packageW) ? tele!.packageW : null
  const stamp = tele?.sampledAtMs
  useEffect(() => {
    if (w == null) { setPoints([]); select(null); return }
    const time = stamp ?? Date.now()
    setPoints(old => [...old.filter(p => time > p.time && time - p.time <= 60000), { time, w }])
  }, [stamp, w])
  const mean = points.length ? points.reduce((n,p) => n + p.w,0) / points.length : null
  const peak = points.length ? Math.max(...points.map(p => p.w)) : null
  const value = reading(compact && open ? mean : w, 1)
  const number = <strong><i key={value}>{value}</i> <small>W</small></strong>
  if (compact) return <button className="mini-power" aria-pressed={open} title="Alternar consumo y media de esta ventana (hasta 60 s)" onClick={() => setOpen(!open)}>
    <CrystalIcon name="bolt" />{open ? 'Media' : 'Potencia'}{number}
  </button>
  const last = points.length - 1
  const chosen = selection == null ? last : Math.max(0,points.filter(p => p.time <= selection).length - 1)
  const x = (i:number) => 1000 * (points[i].time - points[0].time) / Math.max(1,points[last].time - points[0].time)
  const y = (p:Point) => 95 - p.w * 85 / Math.max(10,peak ?? 0)
  const trace = points.map((p,i) => x(i) + ',' + y(p)).join(' ')
  return <>
    <button data-testid="stat-pkg" className="live-meter" aria-expanded={open} onClick={() => {setOpen(!open); select(null)}}>
      <span><CrystalIcon name="bolt" size={23}/>Consumo APU</span>
      {number}
      <span>{open ? 'Ocultar gráfica' : 'Ver historial · hasta 60 s'} {open ? '−' : '+'}</span>
    </button>
    {open && <div data-testid="power-history" className="power-history">
      <div>Media {reading(mean,1)} W · Pico {reading(peak,1)} W</div>
      {last >= 0 && <div className="meter-plot">
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <polygon points={x(0)+',100 '+trace+' 1000,100'} fill="currentColor" opacity=".16"/>
          <polyline points={trace} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
          <path d={'M'+(1+x(chosen)*.998)+' 0v100'} stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
        </svg>
        <input type="range" min="0" max={last} value={chosen} aria-label="Explorar consumo"
          aria-valuetext={reading(points[chosen].w,1)+' W'}
          onChange={e => select(points[+e.target.value]?.time ?? null)}
          onPointerMove={e => {
            const box = e.currentTarget.getBoundingClientRect()
            const pos = (e.clientX-box.left)*1000/box.width
            select(points[points.findIndex((_,i) => x(i)>=pos)]?.time ?? null)
          }} onPointerLeave={() => select(null)} />
      </div>}
      {last < 0 ? 'Sin lectura' : 'Hace '+Math.round((points[last].time-points[chosen].time)/1000)+' s · '+reading(points[chosen].w,1)+' W'}
    </div>}
  </>
}
