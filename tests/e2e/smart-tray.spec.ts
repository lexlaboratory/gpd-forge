import { test, expect, type Page } from './fixtures'

async function setup(page:Page) {
  await page.addInitScript(()=>{
    localStorage.setItem('forge-setup-done','1')
    Object.assign(window,{__TAURI_INTERNALS__:{invoke:async(name:string,args:{rgba:number[],hover:boolean})=>{
      if(name==='smart_icon'){
        const root=document.documentElement
        root.dataset.icon=String(args.rgba.length)
        root.dataset.hover=String(args.hover)
      }
    }}})
  })
}

test('preferences change the native icon and survive reopening',async({page})=>{
  await setup(page)
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-icon','4096')
  await page.evaluate(()=>{window.dispatchEvent(new Event('forge-icon-settings'))})
  await page.getByTestId('tray-style-pulse').click()
  await page.getByTestId('tray-metric').selectOption('watts')
  await page.getByTestId('tray-hover').click()
  await expect(page.locator('html')).toHaveAttribute('data-hover','false')
  await page.reload()
  await expect(page.getByTestId('tray-metric')).toHaveValue('watts')
  await page.getByTestId('tray-style-core').click()
  await page.getByTestId('tray-style-nilo').click()
  await page.getByTestId('tray-style-auto').click()
})

test('peek follows actual measurements, verified limits, heat and missing data',async({page,context})=>{
  await setup(page)
  let stale=false,heat=71,guard=false
  await page.route('**/telemetry',r=>r.fulfill({json:{cpuTempC:heat,packageW:16.4,fanRpm:3111,tdpVerified:true,
    sampledAtMs:Date.now(),sampleAgeMs:stale?7000:5,acConnected:true}}))
  await page.route('**/guardian',r=>r.fulfill({json:{tempThrottleC:80,tempCriticalC:90,throttling:guard}}))
  await page.route('**/tdp',r=>r.fulfill({json:{observedStapmW:18,verified:true}}))
  await page.goto('/')
  const peek=await context.newPage()
  await peek.setViewportSize({width:288,height:276})
  await peek.goto('/peek.html')
  await expect(peek.getByTestId('peek-watts')).toContainText('16.4')
  await expect(peek.getByTestId('peek-tdp')).toContainText('18')
  await expect(peek.getByTestId('peek-temp')).toContainText('71')
  heat=82
  await expect(peek.getByTestId('peek-status')).toContainText('Alta')
  guard=true
  await expect(peek.getByTestId('peek-status')).toContainText('Protección')
  stale=true
  await expect(peek.getByTestId('peek-temp')).toContainText('--')
  await expect(peek.getByTestId('peek-watts')).toContainText('--')
  await peek.close()
})

test('contextual uses the ring briefly, prioritises heat, supports explicit metrics and never writes',async({page,context})=>{
  await setup(page)
  let tdp=15,hot=false,guard=false,game=false
  const writes:string[]=[]
  page.on('request',r=>{if(r.method()==='POST')writes.push(r.url())})
  await page.route('**/mode',r=>r.fulfill({json:{active:game?'gaming':'windows',auto:false}}))
  await page.route('**/telemetry',r=>r.fulfill({json:{cpuTempC:hot?93:62,packageW:14.3,tdpVerified:true,
    sampledAtMs:Date.now(),sampleAgeMs:0,acConnected:true}}))
  await page.route('**/guardian',r=>r.fulfill({json:{tempThrottleC:90,tempCriticalC:96,throttling:guard}}))
  await page.route('**/tdp',r=>r.fulfill({json:{observedStapmW:tdp,verified:true}}))
  await page.goto('/#settings')
  const peek=await context.newPage()
  await peek.goto('/peek.html')
  const metric=peek.getByTestId('peek-metric')
  await expect(peek.getByTestId('peek-tdp')).toContainText('15')
  await expect(metric).toHaveText('Nilo')
  tdp=22
  await expect(metric).toHaveText('TDP')
  await expect(metric).toHaveText('Nilo',{timeout:6500})
  game=true
  await expect(metric).toHaveText('CPU °C')
  hot=true
  guard=true
  await expect(peek.getByTestId('peek-status')).toHaveText('Protección')
  await expect(metric).toHaveText('Nilo')
  await page.getByTestId('tray-style-pulse').click()
  await page.getByTestId('tray-metric').selectOption('watts')
  await expect(metric).toHaveText('APU W')
  await page.getByTestId('tray-rotate').click()
  await expect(metric).toHaveText('TDP W',{timeout:8000})
  expect(writes).toEqual([])
  await peek.close()
})
