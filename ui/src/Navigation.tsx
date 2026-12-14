import {useCallback, useEffect, useRef, useState} from 'react'
import type {RefObject} from 'react'
import {CrystalIcon} from './components/CrystalIcon'
import {useFocusTrap} from './hooks/useFocusTrap'
import {useSpatialNav, CANCEL_EVENT} from './hooks/useSpatialNav'
import {useHashRoute} from './hooks/useHashRoute'
import {ALL_IDS, groups, icons, labels, sectionOf} from './sections'
import {drawIcon} from './smart/art'

const key = 'forge-favorites-v1'
function readFavorites(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (Array.isArray(ids)) return [...new Set<string>(ids.filter(id => ALL_IDS.includes(id) && id !== 'dashboard'))].slice(0,4)
  } catch { /* use defaults */ }
  return ['lab','motion','box','link']
}

export function useNavigation(root: RefObject<HTMLDivElement|null>) {
  const [route, go] = useHashRoute()
  const [menu, show] = useState<'all'|'favorites'|null>(null)
  const [favorites, update] = useState(readFavorites)
  const navigate = useCallback((id:string) => { show(null); go(id) },[go])
  const group = groups[sectionOf(route)]
  const current = useRef(route)
  current.current = route
  useEffect(() => { show(null); window.scrollTo(0,0) },[route])
  const cancel = useCallback(() => {
    if (document.getElementById('forge-more')) return show(null)
    if (document.querySelector('[aria-modal=true],.game-sheet')) {
      window.dispatchEvent(new Event(CANCEL_EVENT))
    } else if (history.state?.forgeNav) history.back()
    else if (current.current !== 'dashboard') navigate('dashboard')
  },[navigate])
  const step = useCallback((delta:number, secondary:boolean) => {
    const section = sectionOf(current.current)
    const pages = secondary ? groups[section].pages : groups.map(g=>g.pages[0])
    const index = secondary ? pages.indexOf(current.current) : section
    navigate(pages[(index+delta+pages.length)%pages.length])
  },[navigate])
  useSpatialNav(root, {
    onCancel:cancel,
    onPrevPage:useCallback(()=>step(-1,false),[step]),
    onNextPage:useCallback(()=>step(1,false),[step]),
    onPrevTool:useCallback(()=>step(-1,true),[step]),
    onNextTool:useCallback(()=>step(1,true),[step]),
    onMenu:useCallback(()=>show('all'),[]),
    onFavorites:useCallback(()=>show('favorites'),[])
  })
  function toggle(id:string) {
    const list = favorites.includes(id) ? favorites.filter(x=>x!==id) : [...favorites,id]
    if (list.length>4) return
    update(list)
    try { localStorage.setItem(key,JSON.stringify(list)) } catch { /* session only */ }
  }
  return {route, group, navigate, menu, show, favorites, toggle}
}
type Nav = ReturnType<typeof useNavigation>

export function Rail({group,navigate}:Nav) {
  const nilo = useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    if (nilo.current) drawIcon(nilo.current,{style:'nilo',mood:'idle',fraction:0,value:'',accent:'#46fdda'})
  },[])
  return <nav className="fx-rail" aria-label="Secciones">
    <div className="fx-brand" title="GPD Win 4" data-testid="device"><img src="/logo.svg" width="32" height="32" alt=""/><strong>GPD FORGE</strong></div>
    {groups.map(g=><button key={g.id} data-testid={'nav-'+g.pages[0]} aria-label={g.label} title={g.label}
      aria-current={group===g?'page':undefined} onClick={()=>navigate(g.pages[0])}>
      <CrystalIcon name={g.icon} size={24}/><span>{g.label}</span>
    </button>)}
    <button className="fx-nilo" title="Nilo AI" aria-label="Nilo AI" onClick={()=>navigate('nilo')}>
      <canvas ref={nilo} width="64" height="64"/><span>Nilo AI</span>
    </button>
  </nav>
}

export function Subnav({group,route,navigate}:Nav) {
  const active = useRef<HTMLButtonElement>(null)
  useEffect(()=>{active.current?.scrollIntoView({inline:'nearest',block:'nearest'})},[route])
  return group.pages.length>1?<nav className="fx-sub" aria-label={group.label}>
    {group.pages.map(id=><button key={id} ref={id===route?active:null} aria-current={id===route?'page':undefined}
      data-testid={'sub-'+id} onClick={()=>navigate(id)}>{labels[id]}</button>)}
  </nav>:null
}

export function Favorites({favorites,navigate,show}:Nav) {
  return <section className="fx-favorites" aria-label="Favoritos">
    <header><h2>Favoritos</h2><button onClick={()=>show('favorites')}>Editar <CrystalIcon name="sliders" size={19}/></button></header>
    <div>{favorites.map(id=><button key={id} data-testid={'favorite-'+id} onClick={()=>navigate(id)}>
      <CrystalIcon name={icons[id]} size={29}/>{labels[id]}<span aria-hidden="true">›</span>
    </button>)}
    {!favorites.length&&<button onClick={()=>show('favorites')}>+ Añadir favorito</button>}</div>
  </section>
}

export function Directory({menu,show,navigate,favorites,toggle,route}:Nav) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref)
  const edit = menu==='favorites'
  return <div className="fx-scrim" onClick={e=>{if(e.target===e.currentTarget)show(null)}}>
    <div id="forge-more" className="fx-menu" role="dialog" aria-modal="true" aria-labelledby="fx-title" ref={ref}>
      <header><h2 id="fx-title">{edit?'Favoritos':'Todas las funciones'}</h2>
        <button onClick={()=>show(edit?'all':'favorites')}>{edit?'Ver todo':'Favoritos'}</button>
        <button aria-label="Cerrar menú" onClick={()=>show(null)}>×</button>
      </header>
      {edit&&<div className="fx-picked"><p role="status">{favorites.length} de 4 · Quita uno para cambiarlo o vuelve a añadirlo al final.</p>
        {favorites.map(id=><button key={id} onClick={()=>navigate(id)}>{labels[id]}</button>)}</div>}
      <div className="fx-columns">{groups.filter(g=>!edit||g.id!=='home').map(g=><section key={g.id}>
        <h3>{g.label}</h3>
        {g.pages.map(id=><button key={id} data-testid={['credits','studio'].includes(id)?id:'jump-'+id}
          aria-current={!edit&&route===id?'page':undefined} aria-pressed={edit?favorites.includes(id):undefined}
          disabled={edit&&!favorites.includes(id)&&favorites.length>=4}
          onClick={()=>edit?toggle(id):navigate(id)}>
          <CrystalIcon name={icons[id]} size={22}/>{labels[id]}
          {edit&&<span aria-hidden="true">{favorites.includes(id)?'★':'☆'}</span>}
        </button>)}
      </section>)}</div>
    </div>
  </div>
}
