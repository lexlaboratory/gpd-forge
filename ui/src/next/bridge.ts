import type {Telemetry} from '../types'
type Bridge={invoke:<T>(op:string,args:unknown)=>Promise<T>}
export const native=(window as Window&{__TAURI_INTERNALS__?:Bridge}).__TAURI_INTERNALS__
export type Position={x:number;y:number}
export type Layout={items:Record<string,Position>;screens:string[];shortcut:boolean}
export const island=(op:string,id='',data:unknown=null)=>native?native.invoke<Layout>('island',{op,id,data}):Promise.reject(Error('Requiere el cliente para Windows'))
export const link=<T,>(op:string,data:unknown=null)=>native?native.invoke<T>('forge_link',{op,data}):Promise.reject(Error('Requiere el cliente para Windows'))
export const metrics:Record<string,[string,keyof Telemetry,string]>={
 cpu:['CPU','cpuTempC','°C'],watts:['APU','packageW','W'],fps:['Fluidez','fps','FPS'],battery:['Batería','batteryPct','%'],fan:['Ventilador','fanRpm','RPM']
}
export const actions:Record<string,string>={gaming:'Turbo',windows:'Equilibrado',battery:'Eco','gaming-battery':'Juego eco',Auto:'Ventilador BIOS',Balanced:'Ventilador equilibrado',Quiet:'Ventilador silencioso',Aggressive:'Ventilador rápido','+1':'TDP +1 W','-1':'TDP −1 W'}
export const wheel:Record<string,string>={power:'Potencia',fan:'Ventilador',profiles:'Perfiles',motion:'Giroscopio',capture:'Capturar',display:'Pantalla',ghost:'HUD',box:'Black Box',lab:'Lab',sense:'Sense',input:'Mando',sessions:'Sesiones',thermal:'Vista 3D',nilo:'Nilo',widgets:'Widgets',mission:'Batería',volume:'Volumen'}
export const shortcuts=Object.keys(wheel).slice(0,8)
export const config={chord:'lb',picks:shortcuts,pass:false,opacity:85,fields:['cpu','watts','fps'],vibrate:true}
export type Prefs=typeof config
export function readPrefs(){
 try{
 const x={...config,...JSON.parse(localStorage.getItem('forge.islands')||'{}')} as Prefs
 if(x.picks.length===8&&x.picks.every(k=>wheel[k])&&x.fields.length&&x.fields.every(k=>metrics[k]))return x
 }catch{/* defaults */}
 return config
}
export type Reading={cpu:number|null;watts:number|null;battery:number|null;fan:number|null;fps:number|null;mode:string;pose:number[];warning:string;tdp:number|null}
export type Session={url:string;fingerprint:string;control:boolean}
export type Tick={paired:boolean;left:number;request:string|null}
export type LinkState={session:Session|null;tick:Tick|null}
export const bus=new EventTarget()
export let state:LinkState={session:null,tick:null}
export function update(next:LinkState){state=next;bus.dispatchEvent(new Event('change'))}
