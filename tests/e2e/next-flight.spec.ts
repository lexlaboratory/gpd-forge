import {test,expect} from './fixtures'

test.beforeEach(async ({page})=>{
  await page.addInitScript(()=>localStorage.setItem('forge-setup-done','1'))
})

test('black box rejects stale telemetry, freezes a minute and replays the recording',async({page})=>{
  let stale=true
  const now=Date.now()
  await page.route('**/telemetry',r=>r.fulfill({json:{sampledAtMs:Date.now(),sampleAgeMs:stale?6000:0,cpuTempC:72,acConnected:true}}))
  await page.route('**/history?minutes=1',r=>r.fulfill({json:{samples:Array.from({length:61},(_,i)=>({unixMs:now-i*1000,snap:{cpuTempC:71,fps:55,acConnected:true}}))}}))
  await page.goto('/?forge=box')
  const capture=page.getByTestId('flight-freeze')
  await expect(capture).toBeDisabled()
  stale=false
  await expect(capture).toBeEnabled()
  await page.evaluate(()=>window.dispatchEvent(new Event('forge-capture')))
  await expect(page.getByTestId('flight-open')).toBeVisible()
  await page.getByTestId('flight-open').click()
  await page.getByTestId('flight-play').click()
  await expect(page.getByTestId('flight-seek')).not.toHaveValue('0')
  await page.goto('/?forge=replay')
  await expect(page.getByTestId('flight-seek')).toBeVisible()
})

test('time machine bookmarks and compares without applying settings',async({page})=>{
  let brightness=55,applied=false
  await page.route('**/settings/export',r=>r.fulfill({json:{brightness,fanMode:'Auto',modePresets:{},powerSource:{enabled:false},guardian:{enabled:true,autoThrottle:true},autoFps:{enabled:false}}}))
  await page.route('**/settings/import',r=>{applied=true;return r.abort()})
  await page.goto('/?forge=time')
  await page.getByTestId('flight-bookmark').click()
  await expect(page.getByTestId('flight-snapshot')).toBeVisible()
  brightness=85
  await page.getByTestId('flight-bookmark').click()
  await expect(page.getByTestId('flight-snapshot').locator('option')).toHaveCount(2)
  await page.getByTestId('flight-snapshot').selectOption({index:1})
  await expect(page.getByTestId('flight-diff')).toContainText('55')
  await expect(page.getByTestId('flight-diff')).toContainText('85')
  expect(applied).toBeFalsy()
})

test('battery history keeps unavailable cycle count distinct from zero',async({page})=>{
  await page.route('**/battery/health',r=>r.fulfill({json:{healthPercent:90.2,cycleCount:null,fullChargeMwh:38888,samples:[]}}))
  await page.goto('/?forge=dna')
  await expect(page.getByTestId('flight-dna')).toContainText('90.2')
  await expect(page.getByTestId('flight-dna')).toContainText('Sin lectura')
})

test('sense declines stale samples and Nilo works without a model',async({page})=>{
  let ollama=false
  await page.route('http://127.0.0.1:11434/**',r=>{ollama=true;return r.abort()})
  await page.route('**/telemetry',r=>r.fulfill({json:{cpuTempC:89,sampleAgeMs:6000,sampledAtMs:Date.now()-6000}}))
  await page.goto('/?forge=sense')
  await expect(page.getByTestId('flight-sense')).toContainText('Sin lectura reciente')
  await page.goto('/?forge=nilo')
  await page.getByTestId('flight-question').fill('¿Cómo está la temperatura?')
  await page.getByTestId('flight-ask').click()
  await expect(page.getByTestId('flight-answer')).toContainText('lectura reciente')
  expect(ollama).toBeFalsy()
})

test('restoring a verified snapshot requires confirmation and cannot replace protection',async({page})=>{
  let brightness=41
  let hot=true
  const applied:unknown[]=[]
  await page.route('**/settings/export',r=>r.fulfill({json:{brightness,fanMode:'Auto',modePresets:{},powerSource:{enabled:false},guardian:{enabled:false},autoFps:{enabled:true}}}))
  await page.route('**/settings/import',r=>{
    const data=r.request().postDataJSON()
    applied.push(data)
    brightness=data.brightness
    return r.fulfill({json:{applied:['brightness']}})
  })
  await page.route('**/telemetry',r=>r.fulfill({json:{sampledAtMs:Date.now(),sampleAgeMs:0,cpuTempC:hot?92:62}}))
  await page.route('**/guardian',r=>r.fulfill({json:{enabled:true,autoThrottle:true,tempThrottleC:85,throttling:hot}}))
  await page.route('**/mode',r=>r.fulfill({json:{active:'windows',auto:false,decidedBy:null}}))
  await page.route('**/tdp',r=>r.fulfill({json:{manualStapmW:null}}))
  await page.goto('/?forge=time')
  await page.getByTestId('flight-bookmark').click()
  await expect(page.getByTestId('flight-snapshot')).toBeVisible()
  brightness=76
  const ui=page.locator('.flight')
  await ui.getByRole('button',{name:'Actualizar'}).click()
  await ui.getByRole('button',{name:'Restaurar'}).click()
  expect(applied).toHaveLength(0)
  await ui.getByRole('button',{name:'Confirmar restauración'}).click()
  await expect(ui).toContainText('Cambio bloqueado')
  expect(applied).toHaveLength(0)
  hot=false
  await ui.getByRole('button',{name:'Restaurar'}).click()
  await ui.getByRole('button',{name:'Confirmar restauración'}).click()
  await expect(ui).toContainText('Ajustes restaurados y comprobados')
  expect(applied).toEqual([{brightness:41}])
})

test('an archived play session replays its stored FPS trend without inventing timestamps',async({page})=>{
  await page.route('**/sessions?*',r=>r.fulfill({json:{sessions:[{
    id:'a',app:'Test',startedUtc:'2025-10-11T10:00:00Z',endedUtc:'2025-10-11T10:05:00Z',fpsTrend:[60,44,58],
  }]}}))
  await page.goto('/?forge=replay')
  const ui=page.locator('.flight')
  await ui.getByRole('button',{name:'Reproducir tendencia'}).click()
  await expect(ui).toContainText('Bloque 3 de 3')
})
