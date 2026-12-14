import { useEffect, useRef, useState } from 'react'
import { getGuardian, getMode, getTelemetry, setMode } from './api'
import { staleSeconds, unsampled } from './pages/shared'
import './switch-notice.css'

type Input = 'gamepad' | 'mouse'
declare global {
  interface Window {
    __forgeNotice?: { mode: Input; close():Promise<void>; open():Promise<void> }
  }
}
const names = { gaming:'Gaming', 'gaming-battery':'Gaming de batería', windows:'Equilibrado' }
type Target = keyof typeof names
async function suggest(mode: Input): Promise<Target | null> {
  const [tele, guardian, active] = await Promise.all([getTelemetry(),getGuardian(),getMode()])
  if (unsampled(tele) || staleSeconds(tele) != null || guardian.throttling || tele.acKnown === false ||
    typeof tele.acConnected !== 'boolean') return null
  const next = mode === 'mouse' ? 'windows' : tele.acConnected ? 'gaming' : 'gaming-battery'
  return next === active ? null : next
}

function InputArt({pad}:{pad:boolean}) {
  return <svg viewBox="0 0 84 84" aria-hidden="true">
    <defs><linearGradient id="ice-pad" x2=".3" y2="1">
      <stop stopColor="white"/><stop offset=".38" stopColor="#88dcff"/><stop offset="1" stopColor="#3052ec"/>
    </linearGradient></defs>
    <g fill="url(#ice-pad)" stroke="#c4f5ff" strokeWidth="1.5">
      {pad ? <path d="M10 38Q14 17 29 23Q42 27 55 23Q70 17 74 38L79 58Q78 76 62 62L54 53H30L22 62Q6 76 5 58Z"/> :
        <rect x="21" y="8" width="42" height="67" rx="21"/>}
    </g>
    {pad ? <g fill="#152964"><path d="M22 30h6v6h6v6h-6v6h-6v-6h-6v-6h6z"/>
      <circle cx="56" cy="42" r="4"/><circle cx="65" cy="34" r="4"/></g> :
      <path stroke="#152964" strokeWidth="5" strokeLinecap="round" d="M42 19v11"/>}
  </svg>
}

export function SwitchNotice() {
  const [input, setInput] = useState<Input | null>(null)
  const [target, setTarget] = useState<Target | null>(null)
  const [status, show] = useState('')
  const [paused, pause] = useState(false)
  const [serial, bump] = useState(0)
  const sequence = useRef(0)
  const writing = useRef(false)
  function close() {
    sequence.current++
    setInput(null)
    void window.__forgeNotice?.close()
  }
  useEffect(() => {
    let listening = true
    function display(mode?:Input) {
      if (mode !== 'gamepad' && mode !== 'mouse') return
      const id = ++sequence.current
      setInput(mode); bump(id); setTarget(null); show(''); pause(false)
      void suggest(mode).then(next => {
        if (listening && sequence.current === id) setTarget(next)
      }).catch(() => {})
    }
    const listen = (e:Event) => display((e as CustomEvent).detail?.mode)
    window.addEventListener('forge-input-mode',listen)
    display(window.__forgeNotice?.mode)
    return () => { listening = false; window.removeEventListener('forge-input-mode',listen) }
  },[])
  useEffect(() => {
    if (!input || paused || status === 'Aplicando…') return
    const timer = setTimeout(close,8000)
    return () => clearTimeout(timer)
  },[serial,input,paused,status])
  if (!input) return null
  async function apply() {
    if (!input || !target || writing.current) return
    writing.current = true
    const id = sequence.current
    setTarget(null); show('Aplicando…')
    try {
      const next = await suggest(input)
      if (id !== sequence.current) return
      if (next !== target) { show('Estado actualizado'); setTarget(next); return }
      const active = await setMode(target)
      if (id === sequence.current) show(active === target ? names[target]+' activo' : 'Perfil sin confirmar')
    } catch {
      if (id === sequence.current) show('No se pudo confirmar')
    } finally { writing.current = false }
  }
  const pad = input === 'gamepad'
  return <aside key={serial} role="status" data-testid="switch-notice" className={'switch-note'+(window.__forgeNotice?' detached':'')}
    onMouseEnter={() => pause(true)} onMouseLeave={() => pause(false)}
    onFocus={() => pause(true)} onBlur={() => pause(false)} onKeyDown={e => {if(e.key==='Escape')close()}}>
    <InputArt pad={pad}/>
    <div><strong>{pad ? 'Modo juego' : 'Modo ratón'}</strong>
      {target ? <button onClick={apply}>Aplicar {names[target]}</button> : <div>{status || 'Perfil sin cambios'}</div>}
    </div>
    <button aria-label="Cerrar" onClick={close}>×</button>
  </aside>
}
