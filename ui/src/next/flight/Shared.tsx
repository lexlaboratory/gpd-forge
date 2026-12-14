import { useEffect, useState, type ReactNode } from 'react'
import { CrystalIcon } from '../../components/CrystalIcon'
import { reading } from '../../pages/shared'
import { atEnd, type Point } from './recorder'

export const stamp=(ms:number)=>new Date(ms).toLocaleString('es-MX',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})
export const f=(n:number|null|undefined,unit='',digits=0)=>Number.isFinite(n)?reading(n,digits)+unit:'—'
export function Label({title,icon,children}:{title:string;icon:string;children?:ReactNode}){
  return <div className="fl-row"><CrystalIcon name={icon} size={35}/><h2>{title}</h2>{children}</div>
}
export function Stats({rows}:{rows:string[][]}){
  return <dl className="fl-stats">{rows.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
}
export function saveAs(name:string,data:unknown){
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
  const a=document.createElement('a')
  a.href=url;a.download=name+'.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(url),3000)
}
export function useData<T>(load:()=>Promise<T>){
  const [data,set]=useState<T>()
  const [failed,fail]=useState(false)
  const [n,retry]=useState(0)
  useEffect(()=>{
    let alive=true
    fail(false)
    load().then(value=>{if(alive)set(value)}).catch(()=>{if(alive)fail(true)})
    return ()=>{alive=false}
  },[load,n])
  const status=failed?<div role="alert">No se pudo leer el servicio. <button onClick={()=>retry(n+1)}>Reintentar</button></div>:data===undefined?<p role="status">Leyendo…</p>:null
  return {data,status}
}

/** Deliberately split missing series instead of inventing values between measurements. */
export function Graph({series,title,index,forecast}:{series:(number|null)[];title:string;index?:number;forecast?:number}){
  const values=series.filter((n):n is number=>Number.isFinite(n))
  if(!values.length)return <p>Esperando datos de {title}…</p>
  const extent=forecast==null?values:[...values,forecast]
  const min=Math.min(...extent),max=Math.max(...extent),range=Math.max(max-min,1)
  const x=(i:number)=>10+(forecast==null?580:405)*i/Math.max(1,series.length-1)
  const y=(v:number)=>111-94*(v-min)/range
  const mark=index??series.length-1
  const v=series[mark]
  const path=series.map((value,i)=>value==null?'':(series[i-1]==null?'M':'L')+x(i)+','+y(value)).join(' ')
  return <figure className="fl-graph">
    <figcaption><strong>{title}</strong><span>{f(min,'',1)} – {f(max,'',1)}</span></figcaption>
    <svg viewBox="0 0 600 128" preserveAspectRatio="none" aria-hidden>
      {[18,48,78,108].map(b=><path key={b} d={'M10,'+b+'H590'} stroke="currentColor" opacity=".13" strokeDasharray="3 4"/>)}
      <path d={path} fill="none" stroke="currentColor" strokeWidth={2.5} vectorEffect="non-scaling-stroke"/>
      {forecast!=null&&v!=null&&<path d={'M'+x(mark)+','+y(v)+' L590,'+y(forecast)} stroke="currentColor" strokeWidth="3" strokeDasharray="6 5"/>}
      <line x1={x(mark)} y1="4" x2={x(mark)} y2="124" stroke="currentColor" opacity=".65"/>
      {v!=null&&<circle cx={x(mark)} cy={y(v)} r="6" fill="currentColor" stroke="var(--bg)" strokeWidth="2"/>}
    </svg>
  </figure>
}

export function diagnosis(points:Point[]){
  const worst=points.filter(p=>p.fps!=null&&p.fps>0).sort((a,b)=>a.fps!-b.fps!)[0]
  const prev=worst&&points.find(p=>worst.at-p.at<8000&&p.at<worst.at&&p.fps!=null&&p.fps>worst.fps!*1.25)
  if(!prev||!worst){
    if(points.some(p=>p.guard))return 'El guardián intervino en este intervalo. Revisa los límites registrados.'
    return worst?'Sin caída de FPS concluyente en este intervalo.':'Sin muestras de FPS para detectar caídas.'
  }
  const event='Los FPS bajaron de '+f(prev.fps)+' a '+f(worst.fps)+' a las '+new Date(worst.at).toLocaleTimeString('es-MX')+'. '
  if(worst.guard)return event+'Coincide con la intervención del guardián.'
  if(worst.acKnown!==false&&prev.acKnown!==false&&prev.acConnected!==worst.acConnected)return event+'Cambió la alimentación en ese intervalo.'
  if(prev.limit!=null&&worst.limit!=null&&prev.limit>worst.limit)return event+'También bajó el límite de potencia verificado.'
  return event+'La captura no permite establecer la causa.'
}

export function trend(points:Point[],target:number){
  const last=atEnd(points)
  if(last?.cpuTempC==null || Date.now()-last.at>3000)return
  const p=points.filter(s=>s.at>=last.at-14000&&s.cpuTempC!=null)
  if(p.length<7||last.at-p[0].at<6500||p.some((s,i)=>i&&s.at-p[i-1].at>3000))return
  const x=p.map(s=>(s.at-last.at)/1000),y=p.map(s=>s.cpuTempC!)
  const avg=(a:number[])=>a.reduce((s,v)=>s+v,0)/a.length
  const mx=avg(x),my=avg(y)
  const slope=avg(x.map((v,i)=>(v-mx)*(y[i]-my)))/avg(x.map(v=>(v-mx)**2))
  const noise=Math.sqrt(avg(x.map((v,i)=>(my+slope*(v-mx)-y[i])**2)))
  const eta=slope>.05?(target-last.cpuTempC)/slope:Infinity
  // Avoid extrapolating through a profile transition or a step change in fan speed or load.
  const unstable=p.some(s=>s.guard!==last.guard||
    s.packageW!=null&&last.packageW!=null&&Math.abs(s.packageW-last.packageW)>4||
    s.fanRpm!=null&&last.fanRpm!=null&&Math.abs(s.fanRpm-last.fanRpm)>650)
  const reliable=!unstable&&noise<=1.6&&Math.abs(slope)<=2
  return {slope,reliable,eta:reliable&&eta>0&&eta<=30?Math.ceil(eta):null,
    forecast:reliable?last.cpuTempC+slope*Math.min(10,eta>0?eta:10):undefined}
}
