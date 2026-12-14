import {test,expect,type Page} from './fixtures'
import {phonePose} from '../../ui/src/motion/useMotion'

async function open(page:Page,feature:string){
  await page.addInitScript(()=>localStorage.setItem('forge-setup-done','1'))
  await page.goto('/?forge='+feature,{waitUntil:'domcontentloaded'})
  await expect(page.getByTestId('twin-model')).toBeVisible({timeout:15000})
}

test('la vista térmica permite elegir componentes y capas sin escribir en el servicio',async({page})=>{
  const writes:string[]=[]
  page.on('request',req=>{if(req.method()==='POST')writes.push(new URL(req.url()).pathname)})
  await page.route('**/telemetry',route=>route.fulfill({json:{
    sampledAtMs:Date.now(),sampleAgeMs:10,cpuTempC:79,gpuTempC:null,packageW:14.6,
    batteryPct:64,acConnected:true,fanRpm:4100,fanDutyPct:55,cpuClockMhz:3400,
  }}))
  await page.route('**/battery/health',route=>route.fulfill({json:{healthPercent:89.7,cellTemperatureC:null}}))
  await open(page,'thermal')
  await expect(page.getByTestId('tw-cpu')).toHaveText('79 °C')
  await expect(page.getByTestId('tw-gpu')).toHaveText('—')
  await expect(page.getByTestId('tw-details')).toContainText('3400 MHz')
  await page.getByRole('button',{name:'Inspeccionar Batería'}).click()
  await expect(page.getByTestId('tw-details')).toContainText('89.7 %')
  const modes=page.getByRole('group',{name:'Capa del modelo'})
  for(const name of ['Energía','Refrigeración','Batería','Hardware','Movimiento','Térmica']) {
    const button=modes.getByRole('button',{name,exact:true})
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed','true')
    await expect(page.locator('.tw-map')).toHaveCount(name==='Movimiento'?0:1)
  }
  await page.getByTestId('twin-model').press('ArrowRight')
  await expect.poll(()=>page.locator('.twin-art').evaluate(el=>!!el.getAttribute('data-render') || !!(el as HTMLElement).style.transform)).toBe(true)
  await page.getByRole('button',{name:'Centrar',exact:true}).click()
  expect(writes).toEqual([])
})

test('no usa temperaturas caducadas para dibujar el mapa',async({page})=>{
  await page.route('**/telemetry',r=>r.fulfill({json:{cpuTempC:99,sampledAtMs:Date.now()-15000,sampleAgeMs:15000}}))
  await open(page,'thermal')
  await expect(page.getByText('Lectura caducada',{exact:true})).toBeVisible()
  await expect(page.getByTestId('tw-cpu')).toHaveText('—')
  await expect(page.getByTestId('thermal-vision')).not.toContainText('99 °C')
  await expect(page.locator('.tw-map ellipse')).toHaveCount(0)
})

test('el mando distingue recorrido, botones, deriva, liberación y desconexión',async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'getGamepads',{value:()=>{
      const state=document.documentElement.dataset
      const down=state.testpad==='down'
      return state.testpad==='none'?[]:[{id:'Pad Forge',index:0,connected:true,mapping:state.testpad==='other'?'':'standard',
        axes:[.14,0,.02,0],buttons:Array.from({length:17},(_,i)=>({pressed:down && [0,4,6].includes(i),value:down && i===6?.76:0}))}]
    }})
  })
  await open(page,'input')
  await page.getByRole('button',{name:'Probar mando'}).click()
  const state=(s:string)=>page.evaluate(v=>{document.documentElement.dataset.testpad=v},s)
  await state('down')
  await expect(page.getByTestId('tw-L2')).toContainText('76 %')
  await expect(page.getByTestId('tw-buttons').getByText('A',{exact:true})).toHaveAttribute('data-down','true')
  await state('up')
  await expect(page.getByTestId('tw-L2')).toContainText('Máx. 76 %')
  await page.getByRole('button',{name:'Medir reposo'}).click()
  await expect(page.getByText(/Fuera de zona/)).toBeVisible({timeout:8500})
  await page.getByLabel('Zona muerta visual').fill('18')
  await expect(page.getByText(/Dentro de zona/)).toBeVisible()
  await page.getByRole('button',{name:'Terminar prueba'}).click()
  await expect(page.locator('[data-pad-testing]')).toHaveCount(0)
  await expect(page.getByTestId('tw-L2')).toContainText('Máx. 76 %')
  await state('none')
  await expect(page.getByTestId('tw-L2')).not.toContainText('76 %')
  await state('other')
  await expect(page.getByText(/Se necesita un mando estándar/)).toBeVisible()
})

test('la vista remota limita el giro y rechaza muestras sin gravedad fiable',()=>{
  const sample={timestampMs:Date.now(),ax:0,ay:0,az:-1}
  expect(phonePose(sample)).toHaveLength(3)
  expect(phonePose({...sample,az:0,ax:1})).toEqual([-0,.78,0])
  expect(phonePose({...sample,ay:2})).toEqual([])
  expect(phonePose({...sample,timestampMs:Date.now()-2000})).toEqual([])
  expect(phonePose({})).toEqual([])
})
