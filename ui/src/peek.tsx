import { useLayoutEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { CrystalIcon } from './components/CrystalIcon'
import { drawIcon } from './smart/art'
import { usePeek } from './smart/state'
import './tokens.css'
import './smart/smart.css'

const rows = [
  ['temp','temp','CPU'], ['tdp','speed','TDP'],
  ['watts','bolt','Consumo'], ['fan','fan','Ventilador'],
] as const

function syncTheme() {
  document.documentElement.dataset.theme = localStorage.getItem('forge-theme') === 'light' ? 'light' : 'dark'
}

function PeekCard() {
  const data = usePeek()
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(()=>{
    if(canvas.current) drawIcon(canvas.current,data.frame)
  },[data.frame])
  return <main data-testid="smart-peek" className="smart-peek">
    <header>
      <canvas ref={canvas} width="112" height="112" aria-hidden="true" />
      <div>
        <strong>GPD Forge</strong>
        <span data-testid="peek-profile">{data.profile}</span>
      </div>
    </header>
    <dl>
      {rows.map(([key,icon,label])=><div key={key}>
        <dt><CrystalIcon name={icon} size={22}/>{label}</dt>
        <dd data-testid={'peek-'+key}>{data[key]}</dd>
      </div>)}
    </dl>
    <footer>
      <span data-testid="peek-status"><i style={{backgroundColor:data.frame.accent}}/>{data.status}</span>
      <span data-testid="peek-metric">{data.metric}</span>
    </footer>
  </main>
}

syncTheme()
window.addEventListener('storage',e=>{ if(e.key==='forge-theme') syncTheme() })
window.addEventListener('forge-peek-show', syncTheme)
createRoot(document.getElementById('root')!).render(<PeekCard/>)
