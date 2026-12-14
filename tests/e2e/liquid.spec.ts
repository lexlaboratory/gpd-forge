import { test, expect } from './fixtures'

test('decimal power opens a keyboard accessible measurement history', async ({page}) => {
  await page.addInitScript(()=>localStorage.setItem('forge-setup-done','1'))
  await page.goto('/')
  const power = page.getByTestId('stat-pkg')
  await expect(power).toContainText(/\d+\.\d W/)
  await power.press('Enter')
  await expect(page.getByTestId('power-history')).toContainText('Media')
  await power.press('Space')
  await expect(page.getByTestId('power-history')).toHaveCount(0)
})

test('the switch offers profiles without writing on arrival or dismissal', async ({page}) => {
  let writes = 0
  await page.route('**/mode', r => {
    if (r.request().method() === 'POST') writes++
    return r.fulfill({json:{active:'battery'}})
  })
  await page.route('**/telemetry', r => r.fulfill({json:{acKnown:true,acConnected:false,sampleAgeMs:0,sampledAtMs:Date.now()}}))
  await page.addInitScript(()=>localStorage.setItem('forge-setup-done','1'))
  await page.goto('/')
  await page.getByTestId('stat-pkg').waitFor()
  const emit = (mode:string) => page.evaluate(mode => { window.dispatchEvent(new CustomEvent('forge-input-mode',{detail:{mode}})) },mode)
  await emit('gamepad')
  const notice = page.getByTestId('switch-notice')
  await expect(notice).toContainText('Gaming de batería')
  await notice.getByLabel('Cerrar').click()
  await emit('mouse')
  await expect(notice).toContainText('Equilibrado')
  expect(writes).toBe(0)
  await notice.getByRole('button',{name:/Equilibrado/}).click()
  await expect(notice).toContainText('confirmar')
  expect(writes).toBe(1)
})

test('external notice rechecks AC before consent, respects guardian and closes', async ({page},info) => {
  let ac = true, held = false
  const writes:string[] = []
  await page.setViewportSize({width:396,height:116})
  await page.addInitScript(() => {
    Object.assign(window, {__forgeNotice:{mode:'gamepad',close:()=>{document.title='closed'}}})
  })
  await page.route('**/telemetry', r => r.fulfill({json:{acKnown:true,acConnected:ac,sampleAgeMs:0,sampledAtMs:Date.now()}}))
  await page.route('**/guardian',r => r.fulfill({json:{throttling:held}}))
  await page.route('**/mode', r => {
    if (r.request().method()==='POST') writes.push(r.request().postDataJSON().name)
    return r.fulfill({json:{active:writes.at(-1) ?? 'battery'}})
  })
  await page.goto('/notice.html')
  const notice = page.getByTestId('switch-notice')
  await expect(notice).toContainText('Aplicar Gaming')
  await page.screenshot({path:info.outputPath('gamepad.png'),animations:'disabled'})
  ac=false
  await notice.getByText('Aplicar Gaming',{exact:true}).click()
  await expect(notice).toContainText('Gaming de batería')
  expect(writes).toEqual([])
  await notice.getByText('Aplicar Gaming de batería').click()
  await expect(notice).toContainText('Gaming de batería activo')
  await page.evaluate(()=>{window.dispatchEvent(new CustomEvent('forge-input-mode',{detail:{mode:'mouse'}}))})
  await expect(notice).toContainText('Aplicar Equilibrado')
  await page.screenshot({path:info.outputPath('mouse.png'),animations:'disabled'})
  held=true
  await notice.getByText('Aplicar Equilibrado').click()
  await expect(notice).toContainText('Estado actualizado')
  await notice.getByLabel('Cerrar').click()
  await expect(page).toHaveTitle('closed')
  expect(writes).toEqual(['gaming-battery'])
})

test('Inicio reconstruye la curva con muestras reales, sin duplicados ni puntos caducados', async ({page}) => {
  const now = Date.now()
  await page.route('**/telemetry',r=>r.fulfill({json:{sampledAtMs:now,sampleAgeMs:0,packageW:16.5}}))
  await page.route('**/history?minutes=1',r=>r.fulfill({json:{samples:[
    {unixMs:now-65000,snap:{packageW:40}},
    {unixMs:now-3000,snap:{packageW:null}},
    {unixMs:now-2000,snap:{packageW:18}},
    {unixMs:now-1000,snap:{packageW:13.5}},
    {unixMs:now,snap:{packageW:16.5}},
  ]}}))
  await page.addInitScript(()=>localStorage.setItem('forge-setup-done','1'))
  await page.goto('/')
  const button=page.getByTestId('stat-pkg')
  await expect(button.locator('.meter-trace')).toHaveAttribute('data-count','3')
  await button.click()
  const history=page.getByTestId('power-history')
  await expect(history).toContainText('Media 16.0 W')
  await expect(history).toContainText('Pico 18.0 W')
  await history.getByRole('slider').press('Home')
  await expect(history).toContainText('Hace 2 s · 18.0 W')
})
