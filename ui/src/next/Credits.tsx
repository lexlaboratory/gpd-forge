import LexLogo3D from './brand/LexLogo3D'
import './credits.css'

declare const __FORGE_RELEASE__:string
const release=__FORGE_RELEASE__
const year=release.slice(0,4)
const date=release?new Intl.DateTimeFormat('es-MX',{dateStyle:'long',timeZone:'UTC'}).format(new Date(release)):'En desarrollo'
const contributors=[
 ['Plataforma','Tauri · Rust · .NET · React · Three.js · qrcode.react'],
 ['Potencia y sensores','RyzenAdj · PawnIO · LibreHardwareMonitor · gpd-fan-driver'],
 ['Juego y controles','PresentMon · RTSSSharedMemoryNET · ViGEmBus · ViGEm.NET · HidHide'],
 ['Referencias técnicas','HandheldCompanion · UXTU · FanControl.GPDPlugin · GPD-LinuxControls · pyWinControls']
]
export default function Credits({close}:{close:()=>void}){
 return <section className="lex" aria-labelledby="lex-title">
 <div className="lex-hero">
 <header><div><img src="/logo.svg" width="25" height="25" alt=""/> GPD FORGE</div><button onClick={close} aria-label="Cerrar créditos">Cerrar　×</button></header>
 <div className="lex-stage"><div className="lex-copy">
 <p className="lex-kicker">CRÉDITOS　 /　{year||'DEV'}</p>
 <h1 id="lex-title">GPD Forge</h1>
 <p className="lex-by">Diseño y desarrollo de<br/><strong>Lex Laboratory</strong></p>
 <dl><div><dt>Versión</dt><dd>{__APP_VERSION__}</dd></div><div><dt>Lanzamiento</dt><dd>{date}</dd></div></dl>
 </div>
 <div className="lex-sculpture">
 <div className="lex-rings" aria-hidden="true"><i/><i/><i/></div>
 <div className="lex-object"><LexLogo3D/></div>
 <div className="lex-inscription" aria-hidden="true">LABORATORY</div>
 <small>Arrastra para girar · Usa las flechas</small>
 </div></div>
 <footer><span>© {year} Lex Laboratory</span><span>GPL-3.0 o posterior</span></footer>
 </div>
 <details><summary>Tecnologías y agradecimientos</summary>
 <p>Gracias a quienes prueban Forge en sus consolas y a las comunidades que documentan el hardware de GPD.</p>
 {contributors.map(([k,v])=><div key={k}><b>{k}</b><span>{v}</span></div>)}
 <p>Proyecto independiente de Lex Laboratory. GPD es una marca de su respectivo titular.</p>
 <a href="https://github.com/lexlaboratory/gpd-forge/blob/main/NOTICE" target="_blank" rel="noreferrer">Consultar atribuciones y licencias ↗</a>
 </details>
 </section>
}
