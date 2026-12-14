const $=s=>document.querySelector(s),app=$('#app')
const names=['Crystal OS','Phantom Command','Liquid Core']
const paths=[
'M3 10 12 3 21 10V21H15V14H9V21H3Z',
'M7 6H17Q20 6 21 12L22 17Q22 22 17 18L15 16H9L7 18Q2 22 2 17L3 12Q4 6 7 6ZM6 11H10M8 9V13M15 12h.1M18 10h.1',
'M3 18a10 10 0 1 1 18 0M12 14l5-6M11 15a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
'M10 10C3 6 11 0 15 3L13 10M14 11C19 5 25 13 20 16L14 14M12 14C16 22 6 23 6 18L10 13M10 12C3 16 0 6 6 7L10 10M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
'M3 6H18V18H3Q2 18 2 17V7ZM21 10V14M6 10V14M10 10V14M14 10V14',
'M12 2V8M12 16V22M2 12H8M16 12H22M4 12a8 8 0 1 1 16 0a8 8 0 1 1-16 0M12 12h.1',
'M2 12H6L9 4L14 20L17 12H22',
'M3 6H13M17 6H21M3 12H6M10 12H21M3 18H14M18 18H21M13 4v4h4V4zM6 10v4h4v-4zM14 16v4h4v-4z',
'M2 5H22V18H2ZM8 21H16M12 18V21M10 8 6 12 10 15M14 8 18 12 14 15',
'M11 7L14 4A4 4 0 1 1 20 10L16 14M13 17L10 20A4 4 0 1 1 4 14L8 10M8 16L16 8',
'M16 16L21 21M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0',
'M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0M12 9V17',
'M13 2 4 14H11L10 22 20 9H13Z',
'M12 3 21 6V12Q20 18 12 22Q4 18 3 12V6ZM8 12 11 15 16 9',
'M12 2L15 9L22 10L17 15L18 22L12 18L6 22L7 15L2 10L9 9Z',
'M4 7H20M4 12H20M4 17H20',
'M6 4L18 20M18 4L6 20',
'M9 5L16 12 9 19',
'M5 15C1 6 12 6 20 3Q22 20 9 19M3 21L15 10',
'M8 3H16M10 3V10L4 19Q4 21 6 21H18Q20 21 20 19L14 10V3M7 14H17',
'M4 18V10A8 8 0 0 1 20 10V15L22 18H4ZM10 21H14',
'M5 12H19M12 5V19',
'M4 12H20',
'M4 6L12 2 20 6V17L12 22 4 17ZM4 6L12 11 20 6M12 11V22',
'M12 2V6M12 18V22M2 12H6M18 12H22M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0'
]
const icon=(i,size=21)=>'<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[i]+'"/></svg>'
const groups=['Inicio','Juegos','Rendimiento','Refrigeración','Energía','Controles','Diagnóstico','Ajustes']
const items=[
 ['Inicio','Control manual','dashboard'],
 ['Biblioteca','Juegos y perfiles individuales','games'],
 ['Ficha de juego','Passport · marcas y configuración','passport'],
 ['Sesiones','Historial de partidas','sessions'],
 ['Última partida','Session Recap · resumen','recap'],
 ['Retos','Marcas de eficiencia','challenges'],
 ['Potencia','TDP · límites de CPU y GPU','power'],
 ['Perfiles','Eco, Juego eco, Equilibrado y Turbo','profiles'],
 ['Pantalla','Brillo, frecuencia y resolución','display'],
 ['Forge Lab','Comparar FPS por vatio','lab'],
 ['Ventilador','Curvas y velocidad en RPM','fan'],
 ['Protección térmica','Temperatura, guardián y límites','guardian'],
 ['Thermal Vision','Mapa de temperatura en 3D','thermal'],
 ['Forge Sense','Previsión de temperatura','sense'],
 ['Silent Gaming','Comparar revoluciones del ventilador','silent'],
 ['Battery Mission','Planificar autonomía en batería','mission'],
 ['Battery DNA','Salud y desgaste de batería','dna'],
 ['Alimentación','Perfiles de batería y corriente','source'],
 ['Giroscopio','Movimiento e inclinación en 3D','motion'],
 ['Input Studio','Comprobar mando, sticks y gatillos','input'],
 ['Compass','Menú radial y atajos de mando','compass'],
 ['Monitor','Telemetría, FPS y rendimiento','monitor'],
 ['Black Box','Guardar el último minuto','box'],
 ['Replay','Reproducir incidentes y sesiones','replay'],
 ['Alertas','Revisar avisos y protección','alerts'],
 ['Time Machine','Restaurar la configuración','time'],
 ['Hardware','Componentes de la GPD','hardware'],
 ['Sistema','Estado del servicio','system'],
 ['Preferencias','Apariencia, bandeja y notificaciones','settings'],
 ['Ghost Overlay','Métricas durante la partida','ghost'],
 ['Widgets','Indicadores de escritorio','widgets'],
 ['Nilo Desktop','Mascota en el escritorio','pet'],
 ['Forge Dock','Distribución de pantallas','dock'],
 ['Forge Link','Conectar el móvil','link'],
 ['Nilo AI','Asistente y recomendaciones','nilo'],
 ['Créditos','Lex Laboratory · versión 0.4.0','credits']
]
const section=i=>[0,1,6,10,15,18,21,28].filter(x=>x<=i).length-1
const glyph=i=>({9:19,11:13,12:23,18:5,22:13,33:9,34:8,35:12})[i]??section(i)
const hot=[['Eco',10,18],['Juego eco',15,1],['Equilibrado',18,7],['Turbo',25,12]]
let variant=Math.max(0,['A','B','C'].indexOf(location.hash.slice(1))),profile=2,w=18,view=0,stars=[9,18,22,33]
const nilo=document.createElement('canvas')
nilo.width=nilo.height=120
exports.drawIcon(nilo,{style:'nilo',mood:'idle',accent:'#44ffeb',value:'',fraction:0})
const cat='<img alt="" width="34" src="'+nilo.toDataURL()+'">'
const brandmark='<div class="brand"><img alt="" width="32" src="'+brand+'"><b>GPD FORGE</b></div>'
function nav(){
 return groups.map((g,i)=>'<button aria-label="'+g+'" title="'+g+'" data-group="'+i+'" '+(view===i?'aria-current="page"':'')+'>'+icon(i)+'<span>'+g+'</span></button>').join('')
}
function chart(){
 const series=[12,14,13,16,14,15,14,16,15,14,18,16,19,18,17,16,17,16,19,17,18,20,19,20,17,16,17,16,18,16,15,16,15,13,17,16,18,16,15,16,15,17,16,18,17,16,19,18,20,18,21,19,17,18,17,19,17,16,18,17,18.4]
 const points=series.map((v,i)=>[i*10,100-(v-10)*7])
 const line=points.map(([x,y],i)=>i?' L'+x+' '+y:'M0 '+y).join('')
 return '<svg class="chart" viewBox="0 0 605 108" preserveAspectRatio="none" aria-label="Consumo simulado, últimos 60 segundos"><defs><linearGradient id="glow" x1="0" x2="0" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".42"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path d="M0 25H600M0 55H600M0 85H600" stroke="currentColor" opacity=".22" stroke-dasharray="4 6"/><path fill="url(#glow)" d="'+line+'V108H0Z"/><path fill="none" stroke="currentColor" vector-effect="non-scaling-stroke" stroke-width="2.5" d="'+line+'"/><circle cx="600" cy="41.2" r="5" fill="currentColor"/></svg>'
}
const model='<button class="device" data-tool="12" title="Ver Thermal Vision"><img src="'+device+'" alt="GPD WIN 4 · abrir Thermal Vision"></button>'
function metrics(){
 return [[11,'CPU','68','°C',12],[3,'Ventilador','4 200','RPM',10],[4,'Batería','87','%',16]].map(([i,l,v,u,k])=>'<button class="metric" data-tool="'+k+'"><i>'+icon(i,24)+'</i><div><small>'+l+'</small><strong>'+v+' <em>'+u+'</em></strong></div>'+icon(17,15)+'</button>').join('')
}
function dial(){
 const point=(v,r)=>[160+Math.cos((145+250*v)*Math.PI/180)*r,160+Math.sin((145+250*v)*Math.PI/180)*r]
 return '<svg viewBox="0 0 320 278" class="dial" aria-hidden="true">'+Array.from({length:81},(_,i)=>'<path d="M'+point(i/80,i%8?132:122)+'L'+point(i/80,142)+'" stroke-width="'+(i%8?2:3)+'" stroke-linecap="round"/>').join('')+'</svg>'
}
const consumption='<div class="reading"><small>Consumo de la APU</small><div>18,4 <em>W</em></div></div>'
const adjust='<div class="adjust"><button aria-label="Reducir TDP" data-step="-1">'+icon(22)+'</button><output></output><button aria-label="Aumentar TDP" data-step="1">'+icon(21)+'</button></div>'
const slider='<div class="slider"><span>5 W</span><input type="range" min="5" max="40" aria-label="Límite de TDP"><span>40 W</span></div>'
const protect='<button class="protect" data-tool="11">'+icon(13,18)+'Protección activa</button>'
const profiles='<div class="profiles">'+hot.map(([l,n,i],k)=>'<button data-preset="'+k+'">'+icon(i,19)+l+'</button>').join('')+'</div>'
const hardware='<div class="model"><b>GPD WIN 4</b><small>AMD Ryzen AI 9 HX 370</small></div>'
const search='<button class="search" data-panel="search" aria-label="Buscar funciones">'+icon(10,18)+'<span>Buscar función</span><kbd>Ctrl K</kbd></button>'
const status='<div class="source">'+icon(12,17)+'Conectado</div><button data-tool="24" aria-label="Alertas">'+icon(20)+'</button>'
const favorites=()=>'<div class="fav-head"><b>Favoritos</b><button data-panel="stars">Editar '+icon(7,16)+'</button></div><div class="favs">'+(stars.map(i=>'<button data-tool="'+i+'"><i>'+icon(glyph(i))+'</i>'+items[i][0]+icon(17,15)+'</button>').join('')||'<button data-panel="stars">Añadir favorito</button>')+'</div>'
function home(){
 const title='<div class="sectionhead"><h2>Potencia manual</h2>'+protect+'</div>'
 const line='<div class="sectionhead"><span>Límite de TDP</span>'+adjust+'</div>'
 const a='<div class="glass showcase"><div>'+hardware+model+'</div><div class="power">'+title+line+slider+profiles+'</div></div><div class="numbers glass"><div>'+consumption+chart()+'</div>'+metrics()+'</div>'
 const b='<div class="instruments"><div class="scope glass"><div class="sectionhead">'+consumption+'<small class="stream">Últimos 60 s</small></div>'+chart()+'<div class="axis"><span>−60 s</span><span>−30 s</span><span>Ahora</span></div></div><div class="rig glass">'+hardware+model+'</div></div><div class="lower"><div class="glass power">'+title+line+slider+profiles+'</div><div class="numbers glass">'+metrics()+'</div></div>'
 const c='<div class="corebox glass"><div class="orbit"><div class="disc">'+dial()+'<div class="dialtext"><small>Límite de TDP</small>'+adjust+'</div></div>'+slider+'</div><div class="summary"><div class="sectionhead">'+consumption+protect+'</div>'+chart()+'<div class="numbers">'+metrics()+'</div></div><div class="modes">'+profiles+'</div></div>'
 return '<div class="enter">'+[a,b,c][variant]+favorites()+'</div>'
}
function rows(indices,edit=false){
 return indices.map(i=>'<div class="row"><button data-tool="'+i+'"><i>'+icon(glyph(i))+'</i><span>'+items[i][0]+'<small>'+items[i][1]+'</small></span></button><button aria-label="Favorito · '+items[i][0]+'" aria-pressed="'+stars.includes(i)+'" data-star="'+i+'">'+icon(14)+'</button></div>').join('')
}
function render(){
 $('#versions').innerHTML=names.map((v,i)=>'<button data-choice="'+i+'" aria-pressed="'+(i===variant)+'">'+ 'ABC'[i]+'<span> · '+v+'</span></button>').join('')
 app.className='v'+variant
 const menu='<nav aria-label="Menú principal">'+nav()+'</nav>'
 const assistant='<button data-tool="34" class="nilo">'+cat+'<span>Nilo AI</span></button>'
 const title=view?groups[view]:['Inicio','Control manual','Inicio'][variant]
 const heading='<h1>'+title+'</h1>'
 const aside=variant===2?'':'<aside>'+brandmark+'<label>CONSOLA</label>'+menu+assistant+'</aside>'
 const topbar='<header><button class="burger" data-panel="menu" aria-label="Abrir menú">'+icon(15)+'</button>'+(variant===2?brandmark:heading)+search+status+(variant===2?assistant:'')+'</header>'
 const list=view?'<div class="enter catalogue"><h2 class="repeat">'+groups[view]+'</h2><div class="collection">'+rows(items.map((_,i)=>i).filter(i=>section(i)===view))+'</div></div>':home()
 app.innerHTML=aside+'<main>'+topbar+list+'</main>'+(variant===2?menu:'')+'<dialog aria-labelledby="title"></dialog>'
 sync()
}
function turn(e){
 const svg=e.target.closest('.dial')
 if(!svg)return
 const r=svg.getBoundingClientRect()
 const x=e.clientX-r.left-r.width/2,y=e.clientY-r.top-r.width/2
 const turn=(Math.atan2(y,x)*180/Math.PI+215)%360
 if(turn<=250){w=Math.round(5+turn*35/250);profile=-1;sync()}
}
app.addEventListener('pointerdown',e=>{const d=e.target.closest('.dial');if(d){d.setPointerCapture(e.pointerId);turn(e)}})
app.addEventListener('pointermove',e=>{if(e.buttons===1)turn(e)})
function sync(){
 if(view)return
 app.querySelector('output').innerHTML=w+' <em>W</em>'
 const range=$('input[type=range]')
 range.value=w
 range.style.setProperty('--p',(w-5)/35*100+'%')
 app.querySelectorAll('[data-preset]').forEach((b,i)=>b.setAttribute('aria-pressed',profile===i))
 app.querySelectorAll('.dial path').forEach((e,i)=>e.classList.toggle('lit',i/80<=(w-5)/35))
}
const normalize=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
function results(q=''){
 const synonyms={fan:'ventilador',gyro:'giroscopio',gamepad:'mando',power:'potencia',temp:'temperatura',heat:'temperatura',battery:'batería',cooling:'refrigeracion',brightness:'brillo',settings:'preferencias'}
 const term=normalize(Object.prototype.hasOwnProperty.call(synonyms,normalize(q))?synonyms[normalize(q)]:q)
 return rows(items.map((_,i)=>i).filter(i=>i&&normalize(items[i].join(' ')+' '+groups[section(i)]).includes(term)))||'<p>Sin resultados. Prueba «temperatura» o «mando».</p>'
}
function panel(name,i){
 const d=$('dialog')
 const detail=typeof i==='number'
 const title=detail?items[i][0]:({search:'Buscar función',stars:'Editar favoritos',menu:'Secciones'})[name]
 const info=detail?'<p>'+groups[section(i)]+'　/　'+items[i][1]+'</p>'+(i===12?model:'')+([10,11,12,13,16,21,22].includes(i)?'<div class="sample">'+(i===16?'87 % · Conectado':i===10?'4 200 RPM · Equilibrado':'68 °C · Protección activa')+'</div>':'')+'<p class="caption">Vista de navegación. El control completo se abriría aquí.</p><button class="action" data-group="'+section(i)+'">Ir a '+groups[section(i)]+' '+icon(17)+'</button>':''
 d.innerHTML='<div class="sectionhead"><h2 id="title">'+title+'</h2><button data-close aria-label="Cerrar">'+icon(16)+'</button></div>'+info+(name==='menu'?'<div class="choices">'+nav()+'</div>'+cat+'<button data-tool="34">Nilo AI</button>':name==='search'||name==='stars'?'<p>Marca hasta cuatro favoritos con la estrella.</p><input type="search" aria-label="Buscar" placeholder="Temperatura, mando, batería…"><div class="matches">'+results()+'</div>':'')
 if(!d.open)d.showModal()
 d.scrollTop=0
 const field=d.querySelector('input')
 if(field){field.focus();field.oninput=()=>d.querySelector('.matches').innerHTML=results(field.value.trim())}
 d.onclick=e=>{if(e.target===d)d.close()}
 d.onclose=()=>{if(!view){const el=$('.favs');if(el)el.outerHTML=favorites().slice(favorites().indexOf('<div class="favs">'))}}
}
window.addEventListener('hashchange',()=>{const k='ABC'.indexOf(location.hash.slice(1));if(k>=0&&k!==variant){variant=k;render()}})
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return
 const d=b.dataset
 if('choice'in d){variant=+d.choice;location.hash='ABC'[variant];render()}
 else if('group'in d){view=+d.group;render();window.scrollTo(0,0)}
 else if('preset'in d){profile=+d.preset;w=hot[profile][1];sync()}
 else if('step'in d){w=Math.max(5,Math.min(40,w+Number(d.step)));profile=-1;sync()}
 else if('panel'in d)panel(d.panel)
 else if('close'in d)$('dialog').close()
 else if('tool'in d){if(+d.tool===0){view=0;render()}else panel('',+d.tool)}
 else if('star'in d){
 const i=+d.star
 if(stars.includes(i))stars=stars.filter(x=>x!==i)
 else if(stars.length<4)stars.push(i)
 else {panel('stars');$('dialog p').textContent='Ya tienes cuatro favoritos. Desmarca uno para añadir otro.';return}
 b.setAttribute('aria-pressed',stars.includes(i))
 }
})
document.addEventListener('input',e=>{if(e.target.type==='range'){w=Number(e.target.value);profile=-1;sync()}})
document.addEventListener('keydown',e=>{
 if(e.ctrlKey&&e.key.toLowerCase()==='k'){e.preventDefault();panel('search')}
 if(e.key==='Escape'){
  e.preventDefault()
  if($('dialog').open)$('dialog').close()
  else if(view){view=0;render()}
 }
})
render()
