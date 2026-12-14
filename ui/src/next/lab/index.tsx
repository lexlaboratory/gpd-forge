import type { Telemetry } from '../../types'
import { Bench } from './Bench'
import Mission from './Mission'
import { RecordView } from './Record'
import './lab.css'

export default function Lab({tele,feature}:{tele:Telemetry|null,feature:string}){
  return <div className="forge-lab" data-testid={'lab-'+feature}>
    {feature==='mission'?<Mission tele={tele}/>:feature==='lab'||feature==='silent'?
      <Bench silent={feature==='silent'} tele={tele}/>:<RecordView feature={feature}/>}
  </div>
}
