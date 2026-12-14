import { useEffect, useId, useRef } from 'react'
import './lex.css'

// The five independent contours of Alex's LEX mark in its original 630 × 262 artboard.
// One set of points drives both the SVG and the WebGL geometry.
const outlines = [
  [666,338.2,773.8,338.8,719.8,245.8],
  [337.2,157,269.8,273.5,328.2,273.5,317.8,254.8,318.8,253,392.2,253.2],
  [630.8,91.2,563.5,207,577.5,232.2,547,235.8,487.8,338.8,540,338.8,574,279.5,577,278,603.5,275.8,615,295.8,590.2,338.8,642.8,338.8,667.8,295.2,654,271.2,683.2,268,708,224.8,682.2,180.2,655,225.2,628.5,227.8,616,207.5,656.8,137],
  [299.5,91.2,156,338.8,442,338.8,404,273.2,352.5,273.2,363,292.2,362.5,293.8,235,293.5,325,136.8],
  [607.5,90.8,322,91,464.5,338.8,528,228.8,476.8,228.5,465.8,246.8,464.2,247.2,440.8,205.5,542,205,568,160.2,414.8,160,400.8,136.5,581,136.2],
]
const mark = outlines.map(v=>'M'+v.join(' ')+'Z').join(' ')
const clamp=(v:number,limit:number)=>Math.max(-limit,Math.min(limit,v))

interface Renderer {
  draw:(w:number,h:number,pitch:number,yaw:number)=>void
  dispose:()=>void
}

export default function LexLogo3D() {
  const ref=useRef<HTMLDivElement>(null)
  const paint='lex-'+useId().replace(/:/g,'')
  useEffect(()=>{
    const host=ref.current!
    const canvas=host.querySelector('canvas')!
    const media=matchMedia('(prefers-reduced-motion: reduce)')
    let over=false,shown=false,done=false,paused=false,started=false
    let x=-.19,y=-.42,phase=0,vx=0,vy=0,mx=0,my=0,tiltX=0,tiltY=0,frame=0,last=0
    let drag:{id:number;x:number;y:number;at:number}|null=null
    let renderer:Renderer|undefined
    const idle=()=>!media.matches && !paused && !over && !drag
    const render=()=>{
      if(!shown || document.hidden || done) return
      const width=host.clientWidth,height=host.clientHeight
      if(!width || !height)return
      const pitch=x+tiltX, yaw=y+tiltY
      if(renderer)renderer.draw(width,height,pitch,yaw)
      else {
        // Keep a slender edge even at the exact quarter turns of a flat SVG.
        const angle=Math.abs(Math.cos(yaw))<.07 ? yaw-(Math.cos(yaw)*Math.sin(yaw)<0?-.07:.07) : yaw
        const turn='rotateY('+angle+'rad) rotateX('+(-pitch)+'rad)'
        host.style.setProperty('--lex-turn',turn)
      }
      host.dataset.render=renderer?'webgl':'svg'
      host.dataset.spin=String(idle())
      host.dataset.drag=String(!!drag)
    }
    function tick(now:number) {
      frame=0
      if(!shown || document.hidden || done)return
      const dt=last?Math.max(0,Math.min(.05,(now-last)/1000)):0
      last=now
      if(!media.matches) {
        if(!drag) {
          const decay=Math.exp(-4.2*dt)
          if(idle()) {
            const before=Math.cos(phase)
            phase+=dt*.65
            y+=.42*(before-Math.cos(phase))
          }
          y+=vy*(1-decay)/4.2
          x=clamp(x+vx*(1-decay)/4.2,.97)
          vx*=decay;vy*=decay
        }
        const blend=1-Math.exp(-13*dt)
        tiltX+=(mx-tiltX)*blend
        tiltY+=(my-tiltY)*blend
      }
      render()
      if(idle() || Math.abs(tiltX-mx)+Math.abs(tiltY-my)>.0005 || (!drag && Math.abs(vx)+Math.abs(vy)>.001))wake()
      else last=0
    }
    function wake() {
      if(shown && !frame && !document.hidden && !done)frame=requestAnimationFrame(tick)
    }
    function visibility() {
      if(!shown || document.hidden){
        cancelAnimationFrame(frame)
        last=frame=0
        return
      }
      if(!started) {
        started=true
        void import('./crystal').then(({buildLogo})=>{
          if(done)return
          renderer=buildLogo(canvas,outlines)
          render()
        }).catch(()=>lost())
      }
      render()
      wake()
    }
    function lost() {
      renderer?.dispose()
      renderer=undefined
      render()
    }
    function stop() {
      y+=tiltY;x=clamp(x+tiltX,.97)
      mx=my=tiltX=tiltY=vx=vy=0
    }
    function down(e:PointerEvent) {
      if(drag || e.button!==0)return
      paused=true
      stop()
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,at:e.timeStamp}
      host.setPointerCapture(e.pointerId)
      wake()
    }
    function move(e:PointerEvent) {
      if(!drag) {
        if(media.matches || e.pointerType==='touch')return
        over=true
        const r=host.getBoundingClientRect()
        mx=clamp((e.clientY-r.top)/r.height-.5,.5)*.44
        my=clamp((e.clientX-r.left)/r.width-.5,.5)*.66
      } else {
        if(e.pointerId!==drag.id)return
        const dx=(e.clientX-drag.x)*4.6/host.clientWidth
        const dy=(e.clientY-drag.y)*2.7/host.clientHeight
        x=clamp(x+dy,.97)
        y+=dx
        const rate=1000/Math.max(8,e.timeStamp-drag.at)
        if(!media.matches) {
          vx=.4*vx+.6*clamp(dy*rate,4)
          vy=.4*vy+.6*clamp(dx*rate,7)
        }
        drag={id:e.pointerId,x:e.clientX,y:e.clientY,at:e.timeStamp}
      }
      wake()
    }
    function up(e:PointerEvent) {
      if(!drag || drag.id!==e.pointerId)return
      if(e.type!=='pointerup'||e.timeStamp-drag.at>80)vx=vy=0
      drag=null
      wake()
    }
    function leave(){over=false;mx=my=0;wake()}
    function key(e:KeyboardEvent) {
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home',' ','Enter'].includes(e.key))return
      e.preventDefault()
      e.stopPropagation()
      if(e.repeat && [' ','Enter'].includes(e.key))return
      stop()
      if(e.key===' '||e.key==='Enter') {
        paused=!paused
        if(!paused) {
          phase=Math.acos(clamp(-y/.42,1))
          y=clamp(y,.42)
        }
        over=false
      } else {
        paused=true
        if(e.key==='Home') {x=y=0}
        if(e.key==='ArrowLeft')y-=Math.PI/12
        if(e.key==='ArrowRight')y+=Math.PI/12
        if(e.key==='ArrowUp')x=clamp(x-.14,.97)
        if(e.key==='ArrowDown')x=clamp(x+.14,.97)
      }
      wake()
    }
    const motion=()=>{stop();wake()}
    const view=new IntersectionObserver(entries=>{shown=entries[entries.length-1].isIntersecting;visibility()})
    view.observe(host)
    const resize=new ResizeObserver(wake)
    resize.observe(host)
    document.addEventListener('visibilitychange',visibility)
    media.addEventListener('change',motion)
    canvas.addEventListener('webglcontextlost',lost)
    host.addEventListener('pointerdown',down)
    host.addEventListener('pointermove',move)
    host.addEventListener('pointerup',up)
    host.addEventListener('lostpointercapture',up)
    host.addEventListener('pointercancel',up)
    host.addEventListener('pointerleave',leave)
    host.addEventListener('keydown',key)
    return ()=>{
      done=true
      view.disconnect()
      resize.disconnect()
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange',visibility)
      media.removeEventListener('change',motion)
      canvas.removeEventListener('webglcontextlost',lost)
      host.removeEventListener('pointerdown',down)
      host.removeEventListener('pointermove',move)
      host.removeEventListener('pointerup',up)
      host.removeEventListener('lostpointercapture',up)
      host.removeEventListener('pointercancel',up)
      host.removeEventListener('pointerleave',leave)
      host.removeEventListener('keydown',key)
      renderer?.dispose()
    }
  },[])
  return <div ref={ref} className="forge-lexmark" role="group" tabIndex={0} data-testid="lex-logo"
    aria-label="Lex Laboratory. Arrastra o usa las flechas para girar. Inicio centra. Espacio pausa o reanuda."
    aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home Space">
    <canvas aria-hidden="true"/>
    <svg viewBox="143 79 644 282" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={paint} x1=".22" y1="0" x2=".8" y2="1">
          <stop stopColor="#97f2ff"/><stop offset=".12" stopColor="#1685ff"/>
          <stop offset=".37" stopColor="#092cef"/><stop offset=".52" stopColor="#56b4ff"/>
          <stop offset=".535" stopColor="#115bff"/><stop offset=".78" stopColor="#07169d"/>
          <stop offset="1" stopColor="#388aff"/>
        </linearGradient>
      </defs>
      <path d={mark} fill="#02147c" stroke="#3675ff" strokeWidth="4" transform="translate(2 8)"/>
      <path d={mark} fill={'url(#'+paint+')'} stroke="#9ee9ff" strokeWidth="3" strokeLinejoin="round"/>
    </svg>
  </div>
}
