import { test, expect, type Page } from './fixtures'
import { estimate, best, minutesUntil, type Run } from '../../ui/src/next/lab/math'

test('reserve excludes whole battery percentage points and the board budget before proposing TDP',()=>{
  expect(estimate(24,60,10,60,5)).toEqual({ usable:20, watts:15 })
  expect(estimate(24,60,10,120,6)).toEqual({ usable:20, watts:null })
  expect(estimate(24,60,60,30,0)).toBeNull()
  expect(estimate(0,60,10,60,0)).toBeNull()
  expect(estimate(30,75,10,0,0)).toBeNull()
  expect(minutesUntil('00:30',new Date(2026,1,1,23,30))).toBe(60)
  expect(minutesUntil('',new Date())).toBeNull()
})

test('performance comparisons use measured package power, and never substitute missing fan or battery readings',()=>{
  const run:Run={app:'rally', scene:'Costa', at:1, w:15, fps:45, low:34, cpu:75, rpm:3000, pkg:12, drain:19, ac:false, mode:'gaming', fan:'Balanced', cap:null}
  const b={...run,w:20,pkg:19,drain:null,rpm:null,cpu:71,fps:57}
  const c={...run,w:18,pkg:16,rpm:4100,drain:20,cpu:81,fps:52}
  expect(best([run,b,c],'speed')?.w).toBe(20)
  expect(best([run,b,c],'cool')?.w).toBe(20)
  expect(best([run,b,c],'efficient')?.w).toBe(15)
  expect(best([run,b,c],'battery')?.w).toBe(15)
  expect(best([run,b,c],'silent',4000)?.w).toBe(15)
  expect(best([run,b,c],'silent',2400)).toBeUndefined()
  expect(best([b],'battery')).toBeUndefined()
})

async function game(page:Page){
  await page.addInitScript(()=>localStorage.setItem('forge-setup-done','1'))
  const app='Rally.exe'
  const session={id:'race',app,startedUtc:'2026-01-01T08:00:00Z',endedUtc:'2026-01-01T08:35:00Z',durationSeconds:2100,
    samples:2090,samplesWithoutFps:10,fpsAvg:51,fps1PctLow:38,fpsMax:61,cpuTempMaxC:78,cpuTempAvgC:74,packageAvgW:15,
    mode:'gaming',onBattery:true,energyWh:11,energySource:'battery',fpsTrend:[40,60,50]}
  await page.route('**/sessions?*',r=>r.fulfill({json:{current:app,fpsAvailable:true,sessions:[session]}}))
  await page.route('**/sessions/games',r=>r.fulfill({json:{games:[{app,totalSeconds:2100,sessions:1,lastPlayedUtc:session.endedUtc,
    fpsAvg:51,fpsBest:61,fps1PctLow:38,cpuTempMaxC:78,packageAvgW:15}],fpsAvailable:true}}))
  await page.route('**/battery/budget*',r=>r.fulfill({json:{remainingWh:32,dischargeW:19,game:{app,whPerHour:19}}}))
  await page.route('**/telemetry',r=>r.fulfill({json:{sampleAgeMs:20,sampledAtMs:Date.now(),cpuTempC:64,fanRpm:2718,
    batteryPct:80,acKnown:true,acConnected:false,dischargeW:19,packageW:14,fps:51,tdpVerified:true}}))
}

test('game passport, cinematic recap and challenges use the recorded game',async({page})=>{
  await game(page)
  for(const f of ['passport','recap','challenges']){
    await page.goto('/?forge='+f)
    const root=page.getByTestId('lab-'+f)
    await expect(root).toContainText('Rally')
    await expect(root).toContainText(f==='challenges'?'35 min':'51')
  }
})
test('mission and lab ask before writing, recheck thermal protection and never bypass the guard',async({page})=>{
  await game(page)
  const writes:string[]=[]
  await page.route('**/guardian',r=>r.fulfill({json:{enabled:true,autoThrottle:true,tempThrottleC:80,throttling:true}}))
  await page.route('**/tdp',r=>{
    if(r.request().method()==='POST')writes.push('tdp')
    return r.fulfill({json:{observedStapmW:15,verified:true,stale:false,writing:false}})
  })
  for(const f of ['mission','lab']){
    await page.goto('/?forge='+f)
    const root=page.getByTestId('lab-'+f)
    await root.getByTestId('lab-review').first().click()
    await root.getByTestId('lab-confirm').click()
    await expect(root).toContainText('protección')
  }
  expect(writes).toEqual([])
  await page.goto('/?forge=silent')
  await expect(page.getByTestId('lab-silent')).toContainText('RPM')
})

test('two full measurement windows produce a persistent comparison without touching hardware',async({page})=>{
  test.setTimeout(75000)
  await game(page)
  const writes:string[]=[]
  await page.route('**/guardian',r=>r.fulfill({json:{enabled:true,autoThrottle:true,tempThrottleC:80,throttling:false}}))
  await page.route('**/tdp',r=>{
    if(r.request().method()==='POST')writes.push('tdp')
    return r.fulfill({json:{observedStapmW:15,verified:true,stale:false,writing:false}})
  })
  await page.route('**/frames',r=>r.fulfill({json:{available:true,process:'Rally.exe',frametimesMs:[],
    metrics:{spanSeconds:9.9,fpsAvg:51,fps1PctLow:38,frames:510}}}))
  await page.goto('/?forge=lab')
  await page.getByRole('button',{name:'Medir sin cambiar ajustes'}).click()
  await expect(page.getByTestId('lab-lab')).toContainText('Medición guardada',{timeout:59000})
  await page.goto('/?forge=silent')
  const root=page.getByTestId('lab-silent')
  await expect(root).toContainText('51.0 FPS')
  await root.locator('input[type=range]').focus()
  await page.keyboard.press('Home')
  await expect(root).toContainText('Ninguna prueba')
  expect(writes).toEqual([])
})

test('a reviewed mission writes once, reports verification and keeps unsupported controls untouched',async({page})=>{
  await game(page)
  const writes:number[]=[]
  await page.route('**/guardian',r=>r.fulfill({json:{enabled:true,autoThrottle:true,tempThrottleC:80,throttling:false}}))
  await page.route('**/tdp',r=>{
    if(r.request().method()==='POST'){
      const {stapmW}=r.request().postDataJSON()
      writes.push(stapmW)
      return r.fulfill({json:{requested:stapmW,observed:stapmW,verified:true}})
    }
    return r.fulfill({json:{observedStapmW:15,verified:true,stale:false,writing:false}})
  })
  await page.goto('/?forge=mission')
  const root=page.getByTestId('lab-mission')
  await root.getByTestId('lab-review').click()
  expect(writes).toEqual([])
  await root.getByTestId('lab-confirm').click()
  await expect(root).toContainText('19 W verificados.')
  expect(writes).toEqual([19])
})

test('an empty session history can recover through the recap without reloading the app',async({page})=>{
  await game(page)
  let empty=true
  await page.route('**/sessions?*',r=>empty?r.fulfill({json:{current:null,sessions:[],fpsAvailable:true}}):
    r.fulfill({json:{sessions:[{id:'a',app:'Rally.exe',durationSeconds:60,fpsAvg:35,fpsTrend:[]}],fpsAvailable:true}}))
  await page.goto('/?forge=recap')
  const root=page.getByTestId('lab-recap')
  await expect(root).toContainText('Todavía no hay partidas')
  empty=false
  await root.getByRole('button',{name:'Actualizar'}).click()
  await expect(root).toContainText('35.0')
})
