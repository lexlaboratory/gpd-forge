import type { ModeId } from '../../types'

export interface Run {
  app:string
  scene:string
  at:number
  w:number
  fps:number
  low:number|null
  cpu:number
  rpm:number|null
  pkg:number
  drain:number|null
  ac:boolean
  mode:ModeId
  fan:string
  cap:number|null
}

// Never rank an AC run on battery consumption or infer sound pressure from RPM.
export type Goal='battery'|'cool'|'efficient'|'speed'|'silent'
export function best(runs:Run[], goal:Goal, ceiling=0){
  const score=(r:Run)=>{
    if(goal==='battery') return !r.ac && r.drain!=null && r.drain>0 ? -r.drain : null
    if(goal==='silent') return r.rpm!=null && r.rpm<=ceiling ? r.fps : null
    if(goal==='cool') return -r.cpu
    if(goal==='speed') return r.fps
    return r.pkg>0 ? r.fps/r.pkg : null
  }
  let pick:Run|undefined, high=-Infinity
  for(const r of runs){
    const value=score(r)
    if(value!=null && (value>high || (value===high && pick && r.w<pick.w))){
      pick=r
      high=value
    }
  }
  return pick
}

export function estimate(wh:number, percent:number, reserve:number, minutes:number, overhead:number){
  if(![wh,percent,reserve,minutes,overhead].every(Number.isFinite) || wh<=0 || percent<=reserve ||
    percent>100 || reserve<0 || minutes<=0 || overhead<0) return null
  const usable=wh*(percent-reserve)/percent
  const max=Math.floor(usable*60/minutes-overhead)
  // Stay inside the battery estimator's default 8–25 W envelope.
  return {usable,watts:max>=8?Math.min(25,max):null}
}

export function minutesUntil(clock:string,now:Date){
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock))return null
  const [h,m]=clock.split(':').map(Number)
  const end=new Date(now)
  end.setHours(h,m,0,0)
  if(end<=now)end.setDate(end.getDate()+1)
  return Math.ceil((end.getTime()-now.getTime())/60000)
}
