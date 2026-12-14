import { useEffect, useRef, useState } from 'react'
import { getAppRules, getBrightness, getFan, getGpu, setBrightness, setFrameCap, setTdp } from '../../api'
import { exactRule, isNonGamePresenter } from '../../gameProfile'
import { saveGameProfile } from '../../gameProfileSave'
import { PRESET_LABEL } from '../../pages/shared'
import type { Run } from './math'
import { safeSnapshot } from './measure'

type Request={w:number, cap?:number, brightness?:number, save?:Run, silent?:Run, battery?:number}
let writing=false

async function apply({w,cap,brightness,save,silent,battery}:Request,alive:()=>boolean){
  if(!Number.isInteger(w) || w<5 || w>40)throw Error('Límite no válido.')
  const {tele}=await safeSnapshot()
  if(battery!=null && (tele.acConnected || tele.batteryPct==null || tele.batteryPct<battery))
    throw Error('Desconecta el cargador y vuelve a calcular la misión con la carga actual.')
  if(silent && ((await getFan())!==silent.fan || silent.ac!==tele.acConnected))throw Error('Repite la medición con la alimentación y el ventilador actuales.')
  if(save){
    if(isNonGamePresenter(save.app))throw Error('Selecciona un juego.')
    const old=exactRule((await getAppRules()).rules,save.app)
    if(!alive())return ''
    const result=await saveGameProfile(save.app,old?.mode??save.mode,{
      frameCapFps:null,fanMode:null,gpu:null,freeze:null,...old?.overrides,stapmW:w})
    return result.autoProfiles?'Perfil guardado.':'Guardado. El cambio por aplicación está en pausa.'
  }
  if(!alive())return ''
  const result=await setTdp(w)
  if(!result.verified || result.observed==null || Math.round(result.observed)!==w)
    throw Error('Cambio enviado sin confirmar el TDP. Comprueba Potencia antes de repetirlo.')
  const notes=[w+' W verificados.']
  if(cap && alive()){
    try{
      const sent=await setFrameCap(cap)
      notes.push(sent.applied?'Límite aplicado.':sent.pending?'Límite de FPS pendiente del controlador.':'Límite de FPS rechazado.')
    }catch{notes.push('No se pudo confirmar el límite de FPS.')}
  }
  if(brightness && alive()){
    try{
      await setBrightness(brightness)
      notes.push(await getBrightness()===brightness?'Brillo verificado.':'Brillo sin confirmar.')
    }catch{notes.push('No se pudo confirmar el brillo.')}
  }
  return notes.join(' ')
}

export function Action({request,label='Aplicar TDP',disabled=false}:{request:Request,label?:string,disabled?:boolean}){
  const [review,setReview]=useState('')
  const [busy,setBusy]=useState(false)
  const [note,setNote]=useState('')
  const alive=useRef(true)
  useEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[])
  const signature=JSON.stringify(request)
  const {w,cap,brightness,save}=request
  async function confirm(){
    if(writing){setNote('Espera a que termine el cambio anterior.');return}
    writing=true;setBusy(true);setReview('');setNote('')
    try{setNote(await apply(request,()=>alive.current))}
    catch(e){setNote(e instanceof Error ? e.message : 'Revisa la conexión y el estado del equipo.')}
    finally{writing=false;setBusy(false)}
  }
  return <div className="fgl-action">
    {review===signature && !disabled?<><p>{save?'Se habilitará y priorizará el perfil de '+save.app+' con '+w+' W. Conserva los demás ajustes existentes. Si es nuevo usará '+PRESET_LABEL[save.mode]+'.':
      'Se mantendrá un límite manual de '+w+' W'+(cap?' y se pedirán '+cap+' FPS':'')+(brightness?' y brillo al '+brightness+' %':'')+'. Puedes cambiarlo desde la consola.'}</p>
      <div className="fgl-row"><button className="fgl-cta" onClick={confirm} data-testid="lab-confirm">Confirmar</button>
      <button onClick={()=>setReview('')}>Cancelar</button></div></>:
      <button className="fgl-cta" data-testid="lab-review" disabled={busy||disabled} onClick={()=>{setReview(signature);setNote('')}}>
        {busy?'Comprobando…':label+' · '+w+' W'}</button>}
    {note && <p role="status">{note}</p>}
  </div>
}

export async function options(){
  const [gpu,level]=await Promise.all([getGpu().catch(()=>null),getBrightness().catch(()=>null)])
  const cap=gpu?.available && gpu.settings?.frameRateCap
  return {level,caps:cap && cap.supported?[30,45,60].filter(f=>f>=(cap.min??0)&&f<=(cap.max??Infinity)):[]}
}
