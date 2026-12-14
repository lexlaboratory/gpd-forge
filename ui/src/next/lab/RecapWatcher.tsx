import { useEffect, useState } from 'react'
import { getSessions } from '../../api'
import { displayName, isNonGamePresenter } from '../../gameProfile'
import { duration, num } from '../../pages/sessionFormat'
import type { GameSession } from '../../types'
import './lab.css'

export const recapId='forge.lab.recap'
export function RecapWatcher(){
  const [item,setItem]=useState<GameSession|null>(null)
  useEffect(()=>{
    let disposed=false,busy=false,lastEnd=Date.now()
    async function check(){
      if(document.hidden || busy)return
      busy=true
      try{
        const data=await getSessions(10)
        const latest=data.sessions.find(s=>!isNonGamePresenter(s.app))
        if(disposed || document.hidden || !latest)return
        const end=Date.parse(latest.endedUtc)
        if(!Number.isFinite(end) || end<=lastEnd || end>Date.now())return
        const studio=new URLSearchParams(location.search).get('forge')
        if(studio && studio!=='recap')return
        lastEnd=end
        if(!studio)setItem(latest)
      }catch{ /* A failed read should not interrupt play. */ }
      finally{busy=false}
    }
    void check()
    const timer=setInterval(check,20000)
    document.addEventListener('visibilitychange',check)
    return ()=>{disposed=true;clearInterval(timer);document.removeEventListener('visibilitychange',check)}
  },[])
  useEffect(()=>{
    if(!item)return
    const timer=setTimeout(()=>setItem(null),15000)
    return ()=>clearTimeout(timer)
  },[item])
  if(!item)return null
  function open(session:GameSession){
    try{sessionStorage.setItem(recapId,session.id)}catch{/* Defaults to latest. */}
    setItem(null)
    window.dispatchEvent(new CustomEvent('forge-next',{detail:'recap'}))
  }
  return <aside className="forge-endcard" aria-label="Partida finalizada">
    <button onClick={()=>open(item)}><b>{displayName(item.app)} · {duration(item.durationSeconds)}</b>
      <span>{num(item.fpsAvg)} FPS · Ver resumen ›</span></button>
    <button aria-label="Descartar resumen" onClick={()=>setItem(null)}>×</button>
  </aside>
}
