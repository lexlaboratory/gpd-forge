// GPD Forge — universal search. GPL-3.0-or-later.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './components/Icon'
import { CrystalIcon } from './components/CrystalIcon'
import type { ModeId } from './types'
import { getGuardian, getTdp, getTelemetry, setMode, setTdp, setBrightness, panicCool, setFan } from './api'
import { FAN_LABEL, PRESET_LABEL, STALE_AFTER_MS } from './pages/shared'
import { groups, icons, labels, sectionOf } from './sections'
import { useToast } from './Toast'
import { useFocusTrap } from './hooks/useFocusTrap'
import './command.css'

export interface Command {
  id:string
  title:string
  hint:string
  page?:string
  aliases?:string[]
  arg?:{label:string;min:number;max:number}
  run:(arg?:number)=>Promise<string>
}

// Mirrors core/Profiles/Modes.cs. ModeCatalogueTests parses this line.
const MODE_IDS: ModeId[] = ['gaming', 'gaming-battery', 'ai', 'windows', 'battery', 'standby']
const FAN_MODES = ['Auto', 'Quiet', 'Balanced', 'Aggressive']

// Aliases are search terms only. A matching name can never be sent to the daemon.
const terms:Record<string,string>={
  dashboard:'panel principal home consola manual control rápido protección térmica guardián guardian',
  games:'juegos biblioteca videojuegos reglas por juego steam juegos instalados',
  passport:'pasaporte ficha juego configuración por aplicación carátula',
  sessions:'partidas sesiones historial de juegos sesiones anteriores',
  recap:'resumen última partida estadísticas sesión',
  challenges:'logros retos desafíos challenges eficiencia marcas',
  power:'tdp watts vatios consumo potencia procesador cpu gpu frecuencias límite energía',
  profiles:'perfiles preajustes presets modos rendimiento turbo eco gaming reposo',
  display:'brillo brightness monitor hz pantalla resolución refresco luz nocturna',
  lab:'laboratorio rendimiento por vatio prueba benchmark punto óptimo eficiencia',
  fan:'ventilación cooler ventilador rpm curva velocidad disipación',
  thermal:'visión térmica gemelo digital 3d mapa calor temperaturas equipo sensores',
  sense:'predicción térmica tendencia estimación temperatura prevista',
  silent:'silencio ruido silencioso acústica ventilación tranquila',
  mission:'batería autonomía duración objetivo presupuesto energía',
  dna:'salud batería desgaste batería ciclos capacidad degradación',
  motion:'movimiento gyro gyroscope giroscopio inclinación orientación calibrar sensores imu',
  input:'mando gamepad controles botones palancas joystick sticks gatillos drift xinput',
  compass:'brújula menú radial accesos mando rueda',
  monitor:'telemetría métricas consumo estadísticas gráficos gráfica historial rendimiento fps',
  box:'caja negra grabar guardar incidente tirón lag caídas captura último minuto',
  replay:'reproducción reproducir sesión incidente línea temporal fotogramas frametime',
  alerts:'alertas mensajes avisos notificaciones advertencias errores guardian',
  time:'máquina del tiempo historial ajustes copia restaurar deshacer respaldo configuración prueba perfil',
  hardware:'dispositivo equipo componentes memoria vram ryzen gpd win 4',
  system:'sistema estado servicio doctor diagnóstico daemon versión health',
  settings:'ajustes configuración preferencias alimentación source corriente cargador energía icono inteligente bandeja tray tema idioma',
  ghost:'superposición hud osd fps pantalla juego overlay flotante',
  widgets:'indicadores escritorio medidores flotantes',
  pet:'nilo escritorio mascota gato animación compañero',
  dock:'base estación monitor externo dock pantallas espacio de trabajo',
  link:'enlace móvil teléfono control remoto android red local emparejar qr celular',
  nilo:'nilo ia asistente inteligencia artificial chat local ollama recomendaciones',
  studio:'estudio directorio catálogo herramientas funciones',
  credits:'créditos lex laboratory autores equipo desarrollo acerca de licencia',
}

export function buildCommands(navigate:(page:string)=>void,pages:readonly string[]):Command[]{
  return [
    ...pages.map((p):Command=>({
      id:'go-'+p,page:p,title:labels[p]??p,hint:p==='dashboard'?'Panel manual':groups[sectionOf(p)].label,
      run:async()=>{navigate(p);return labels[p]??p},
    })),
    ...MODE_IDS.map((m):Command=>({
      id:'mode-'+m,title:'mode '+m,hint:'Perfil · '+PRESET_LABEL[m],
      aliases:['modo '+m,'modo '+PRESET_LABEL[m],'perfil '+PRESET_LABEL[m]],
      run:async()=>{
        const actual=await setMode(m)
        if(actual!==m)throw Error('El servicio rechazó el perfil.')
        return 'Perfil · '+PRESET_LABEL[m]
      },
    })),
    {
      id:'tdp',title:'tdp',hint:'Potencia sostenida',aliases:['potencia','vatios'],
      arg:{label:'W',min:5,max:40},
      run:async w=>{
        if(w===undefined)throw Error('Indica los vatios.')
        const r=await setTdp(w)
        return r.verified&&r.observed!=null?'TDP verificado · '+r.observed+' W':'TDP solicitado · '+r.requested+' W sin verificar'
      },
    },
    {
      id:'brightness',title:'brightness',hint:'Brillo de pantalla',aliases:['brillo'],
      arg:{label:'%',min:0,max:100},
      run:async v=>{
        if(v===undefined)throw Error('Indica el brillo.')
        return 'Brillo · '+await setBrightness(v)+' %'
      },
    },
    ...FAN_MODES.map((f):Command=>({
      id:'fan-'+f.toLowerCase(),title:'fan '+f.toLowerCase(),hint:'Ventilador · '+FAN_LABEL[f],
      aliases:['ventilador '+FAN_LABEL[f],'ventilador '+f],
      run:async()=>{
        const applied=await setFan(f)
        return 'Ventilador · '+(FAN_LABEL[applied]??applied)
      },
    })),
    {
      id:'panic',title:'panic cool',hint:'TDP mínimo y ventilación máxima',aliases:['enfriamiento de emergencia'],
      run:async()=>{
        const r=await panicCool()
        return r.applied?'Enfriamiento aplicado · '+r.stapmW+' W':'Enfriamiento solicitado · '+r.stapmW+' W sin verificar'
      },
    },
  ]
}

const normalize=(s:string)=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().replace(/\s+/g,' ')
type Match={cmd:Command;score:number;execute?:boolean;arg?:number}
function search(input:string,commands:Command[]):Match[]{
  const q=normalize(input)
  const text=q.replace(/^(go|abrir|ir a|ver)(?: |$)/,'')
  const args=q.match(/^(.+?)\s+(-?\d+(?:[.,]\d+)?)\s*(w|%)?$/)
  const result:Match[]=[]
  for(const cmd of commands){
    if(cmd.page){
      const title=normalize(cmd.title),id=cmd.page
      const group=normalize(cmd.hint)
      const words=normalize(terms[id]??'')
      const tokens=(title+' '+id+' '+group+' '+words).split(' ')
      const score=!text?10:id===text?1:title===text?2:title.startsWith(text)?3:
        id.startsWith(text)?4:group===text?5:words.split(' ').includes(text)?6:
          text.split(' ').every(t=>tokens.some(w=>w.startsWith(t)))?7:0
      if(score)result.push({cmd,score})
    }else if(q&&q===text){
      if(cmd.arg&&args?.[3]&&cmd.arg.label.toLowerCase()!==args[3])continue
      const key=cmd.arg&&args?args[1]:q
      const names=[cmd.title,...(cmd.aliases??[])].map(normalize)
      const execute=names.includes(key)&&(!cmd.arg||!!args)
      if(execute||names.some(s=>s.startsWith(key))){
        result.push({cmd,score:execute?0:9,execute,arg:cmd.arg&&args?Number(args[2].replace(',','.')):undefined})
      }
    }
  }
  return result.sort((a,b)=>a.score-b.score)
}

async function checkPower(){
  const start=Date.now()
  let timer=0
  const timeout=new Promise<never>((_,fail)=>{timer=window.setTimeout(()=>fail(Error('El servicio no respondió a tiempo.')),4000)})
  const [t,g,d]=await Promise.race([Promise.all([getTelemetry(),getGuardian(),getTdp()]),timeout]).finally(()=>clearTimeout(timer))
  if(g.throttling||d.writing||d.stale||!Number.isFinite(t.cpuTempC)||!Number.isFinite(t.sampledAtMs)||t.sampleAgeMs==null||
    !Number.isFinite(t.sampleAgeMs)||t.sampleAgeMs<0||
    t.sampleAgeMs+Date.now()-start>STALE_AFTER_MS)
    throw Error('Revisa la protección térmica y la conexión antes de aplicar el cambio.')
}

export function CommandPalette({navigate,pages}:{navigate:(page:string)=>void;pages:readonly string[]}){
  const [open,setOpen]=useState(false)
  const [input,setInput]=useState('')
  const [cursor,setCursor]=useState(0)
  const [busy,setBusy]=useState(false)
  const [error,report]=useState('')
  const boxRef=useRef<HTMLDivElement>(null)
  const inputRef=useRef<HTMLInputElement>(null)
  const submitting=useRef(false)
  const toast=useToast()
  useFocusTrap(boxRef,open)
  const commands=useMemo(()=>buildCommands(navigate,pages),[navigate,pages])
  const matches=useMemo(()=>open?search(input,commands):[],[open,input,commands])
  const selected=matches[cursor]

  function query(value:string){
    setInput(value)
    setCursor(0)
    report('')
    const list=boxRef.current?.querySelector('.palette-list')
    if(list)list.scrollTop=0
  }
  useEffect(()=>{
    function show(){
      // Keep focus and Escape ownership with an existing dialog or game editor.
      if(submitting.current||document.querySelector('[aria-modal=true],dialog[open],.game-sheet'))return
      query('');setOpen(true)
    }
    function key(e:KeyboardEvent){
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
        e.preventDefault()
        if(e.repeat||submitting.current)return
        if(open)setOpen(false)
        else show()
      }else if(e.key==='Escape'&&open){
        e.preventDefault()
        e.stopImmediatePropagation()
        if(!submitting.current)setOpen(false)
      }
    }
    window.addEventListener('keydown',key,true)
    window.addEventListener('forge-search',show)
    return ()=>{
      window.removeEventListener('keydown',key,true)
      window.removeEventListener('forge-search',show)
    }
  },[open])

  async function run(row:Match){
    if(submitting.current)return
    const {cmd,execute,arg}=row
    if(cmd.page){
      setOpen(false)
      navigate(cmd.page)
      return
    }
    if(!execute){
      query(cmd.title+(cmd.arg?' ':''))
      inputRef.current?.focus()
      return
    }
    if(cmd.arg&&(arg===undefined||!Number.isInteger(arg)||arg<cmd.arg.min||arg>cmd.arg.max)){
      report('Indica un número entero entre '+cmd.arg.min+' y '+cmd.arg.max+' '+cmd.arg.label+'.')
      inputRef.current?.focus()
      return
    }
    submitting.current=true
    setBusy(true)
    report('')
    try{
      if(cmd.id!=='panic'&&cmd.id!=='brightness')await checkPower()
      const message=await cmd.run(arg)
      toast.push({kind:'success',message})
      setOpen(false)
    }catch(e){
      report(e instanceof Error?e.message:'El servicio no confirmó el cambio.')
      inputRef.current?.focus()
    }finally{
      setBusy(false)
      submitting.current=false
    }
  }

  if(!open)return null
  const keyDown=(e:React.KeyboardEvent<HTMLInputElement>)=>{
    if(e.nativeEvent.isComposing||busy||!matches.length)return
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault()
      const next=(cursor+(e.key==='ArrowDown'?1:-1)+matches.length)%matches.length
      setCursor(next)
      document.getElementById('result-'+matches[next].cmd.id)?.scrollIntoView({block:'nearest'})
    }else if(e.key==='Enter'&&selected){
      e.preventDefault()
      if(!e.repeat)void run(selected)
    }
  }
  return <div className="palette-scrim forge-search" data-instant data-testid="palette" onClick={()=>{if(!busy)setOpen(false)}}>
    <div className="palette" ref={boxRef} role="dialog" aria-modal="true" aria-label="Paleta de comandos"
      aria-busy={busy} onClick={e=>e.stopPropagation()}>
      <div className="palette-input-row">
        <span className="palette-prompt"><Icon name="search" size={20}/></span>
        <input ref={inputRef} className="palette-input" data-testid="palette-input" aria-label="Comando"
          role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="forge-results"
          aria-activedescendant={selected?'result-'+selected.cmd.id:undefined} autoComplete="off" spellCheck={false}
          value={input} readOnly={busy} placeholder="Buscar en Forge" onChange={e=>query(e.target.value)} onKeyDown={keyDown}/>
        <button className="search-close" type="button" aria-label="Cerrar búsqueda" disabled={busy} onClick={()=>setOpen(false)}>×</button>
      </div>
      <ul className="palette-list" id="forge-results" role="listbox" aria-label="Resultados" data-testid="palette-list">
        {!matches.length&&<li className="palette-empty" role="presentation">Sin resultados. Prueba con «batería», «fan» o «mando».</li>}
        {matches.map((row,i)=>{
          const {cmd,execute,arg}=row
          return <li key={cmd.id} role="presentation">
            <button type="button" id={'result-'+cmd.id} role="option" aria-selected={i===cursor}
              className={'palette-item'+(i===cursor?' on':'')} data-testid={'palette-'+cmd.id} disabled={busy}
              onFocus={()=>setCursor(i)} onPointerMove={e=>{if(e.pointerType==='mouse')setCursor(i)}} onClick={()=>void run(row)}>
              <CrystalIcon name={cmd.page?icons[cmd.page]:'bolt'} size={25}/>
              <span className="palette-title">{cmd.title}{cmd.arg&&<em> {arg??'…'} {cmd.arg.label}</em>}</span>
              <span className="palette-hint">{cmd.hint}</span>
              <span className="search-action">{cmd.page?'›':execute?'Aplicar':'Completar'}</span>
            </button>
          </li>
        })}
      </ul>
      <div className="search-info" role="status">
        {error|| (busy?'Aplicando…':!selected?'Esc para cerrar la búsqueda.':selected.execute?'Confirma con Intro o pulsa Aplicar.':
          matches.length+(matches.length===1?' resultado':' resultados')+' · ↑ ↓ para elegir · Intro para '+(selected.cmd.page?'abrir':'completar'))}
      </div>
    </div>
  </div>
}
