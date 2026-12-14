// Shared order for navigation, controller traversal, favorites and Ctrl+K.
export const groups:{id:string;label:string;icon:string;pages:string[]}[]=[
  {id:'home',label:'Inicio',icon:'home',pages:['dashboard']},
  {id:'games',label:'Juegos',icon:'games',pages:['games','passport','sessions','recap','challenges']},
  {id:'performance',label:'Rendimiento',icon:'speed',pages:['power','profiles','display','lab']},
  {id:'cooling',label:'Refrigeración',icon:'temp',pages:['fan','thermal','sense','silent']},
  {id:'energy',label:'Energía',icon:'battery',pages:['mission','dna']},
  {id:'controls',label:'Controles',icon:'console',pages:['motion','input','compass']},
  {id:'diagnostic',label:'Diagnóstico',icon:'chart',pages:['monitor','box','replay','alerts','time','hardware','system']},
  {id:'settings',label:'Ajustes',icon:'settings',pages:['settings','ghost','widgets','pet','dock','link','nilo','studio','credits']},
]

export const ALL_IDS:string[]=groups.flatMap(g=>g.pages)
export function sectionOf(id:string):number{
  return Math.max(0,groups.findIndex(g=>g.pages.includes(id)))
}

const entries:Record<string,[string,string]>={
  dashboard:['Inicio','home'],
  games:['Biblioteca','games'], passport:['Passport','profiles'], sessions:['Sesiones','sessions'],
  recap:['Session Recap','chart'], challenges:['Retos','rocket'],
  power:['Potencia','bolt'], profiles:['Perfiles','profiles'], display:['Pantalla','display'], lab:['Forge Lab','speed'],
  fan:['Ventilador','fan'], thermal:['Thermal Vision','hardware'], sense:['Forge Sense','temp'], silent:['Silent Gaming','moon'],
  mission:['Battery Mission','battery'], dna:['Battery DNA','leaf'],
  motion:['Giroscopio','motion'], input:['Input Studio','console'], compass:['Compass','sliders'],
  monitor:['Monitor','chart'], box:['Black Box','shield'], replay:['Replay','sessions'], alerts:['Alertas','alerts'],
  time:['Time Machine','profiles'], hardware:['Hardware','hardware'], system:['Sistema','system'],
  settings:['Preferencias','settings'], ghost:['Ghost Overlay','display'], widgets:['Widgets','sliders'],
  pet:['Nilo Desktop','bolt'], dock:['Forge Dock','system'], link:['Forge Link','plug'], nilo:['Nilo AI','cpu'],
  studio:['Estudio','rocket'], credits:['Créditos','balance'],
}
export const labels:Record<string,string>=Object.fromEntries(ALL_IDS.map(id=>[id,entries[id][0]]))
export const icons:Record<string,string>=Object.fromEntries(ALL_IDS.map(id=>[id,entries[id][1]]))
