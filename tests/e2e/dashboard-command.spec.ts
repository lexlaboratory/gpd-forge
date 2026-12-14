import {test,expect} from './fixtures'
import {DashboardPage} from './pages/DashboardPage'

test('el panel manual abre el detalle de cada lectura sin solicitar cambios',async({page})=>{
  const writes:string[]=[]
  page.on('request',r=>{
    const path=new URL(r.url()).pathname
    if(r.method()==='POST' && ['/mode','/tdp','/fan','/guardian','/power-source'].includes(path))writes.push(path)
  })
  const dash=new DashboardPage(page)
  await dash.goto()
  await expect(page.getByRole('region',{name:'Control manual',exact:true})).toBeVisible()
  await expect(dash.tdpSlider).toHaveAttribute('min','5')
  await expect(dash.tdpSlider).toHaveAttribute('max','40')
  for(const [button,route] of [['stat-cpu','thermal'],['stat-fan','fan'],['dc-battery','dna']]){
    await page.getByTestId(button).click()
    await expect(page.getByTestId('page-'+route)).toBeVisible()
    await page.goto('/')
  }
  expect(writes).toEqual([])
})

test('el guardián y los límites obsoletos bloquean todos los controles manuales de TDP',async({page})=>{
  const dash=new DashboardPage(page)
  const limit={verified:true,stapmW:18,observedStapmW:18,owner:'manual'}
  let stale=true,throttling=false
  await page.route('**/tdp',r=>r.fulfill({json:{...limit,stale}}))
  await page.route('**/guardian',r=>r.fulfill({json:{enabled:true,autoThrottle:true,
    tempThrottleC:88,tempCriticalC:95,throttling,throttledToW:18}}))
  await dash.goto()
  await expect(page.getByTestId('tdp-badge')).toHaveText('Lectura antigua')
  await expect(dash.tdpSlider).toBeDisabled()
  stale=false
  throttling=true
  await page.reload()
  await expect(page.getByTestId('thermal-guard')).toContainText('Sin verificar')
  await expect(dash.tdpValue).toHaveText('18 W')
  await expect(dash.tdpSlider).toBeDisabled()
  await expect(page.getByTestId('tdp-inc')).toBeDisabled()
  await expect(page.getByTestId('tdp-dec')).toBeDisabled()
  throttling=false
  await expect(dash.tdpSlider).toBeEnabled({timeout:7000})
})
