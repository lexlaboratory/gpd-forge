// Local browser and deterministic bridge only. Never opens a hardware connection.
import { test, expect, type Page } from './fixtures'
import { DashboardPage } from './pages/DashboardPage'
import { openSection } from './pages/navigation'

async function openMotion(page: Page) {
  await new DashboardPage(page).goto()
  await openSection(page,'motion')
  await expect(page.getByTestId('motion-panel')).toBeVisible()
}

async function sensor(page: Page, gx: number) {
  await page.addInitScript(rate=>{
    Object.assign(window, { __TAURI_INTERNALS__: {invoke:async(name:string)=>{
      if(name!=='motion_sample') return null
      const state=document.documentElement.dataset
      state.reads=String(Number(state.reads||0)+1)
      return {gx:rate,gy:0,gz:0,ax:0,ay:0,az:1,timestampMs:Date.now()-(state.stale?5000:0)}
    }}})
  },gx)
}

test('sin sensor permite girar manualmente, centrar y guardar los ajustes locales',async({page})=>{
  await openMotion(page)
  await expect(page.getByTestId('motion-status')).toHaveText('Sin señal')
  await expect(page.getByTestId('motion-calibrate')).toBeDisabled()
  const stage=page.locator('.mv-stage')
  const art=stage.locator('.mv-art')
  await stage.press('ArrowRight')
  await expect.poll(()=>art.evaluate(el=>!!el.getAttribute('data-render') || !!(el as HTMLElement).style.transform)).toBe(true)
  await page.getByTestId('motion-center').click()
  await expect(art).toHaveCSS('transform','none')
  await page.getByTestId('motion-sensitivity').fill('28')
  await page.getByTestId('motion-smoothing').fill('48')
  await page.getByRole('button',{name:'Invertir eje X'}).click()
  await page.getByTestId('motion-enable').click()
  await page.getByTestId('motion-save').click()
  await expect(page.getByText('Ajustes guardados para este perfil.')).toBeVisible()
  await openSection(page,'dashboard')
  await expect(page.getByTestId('motion-status')).toContainText('Desactivado')
  await openSection(page,'motion')
  await expect(page.getByTestId('motion-sensitivity')).toHaveValue('28')
  await expect(page.getByTestId('motion-smoothing')).toHaveValue('48')
  await expect(page.getByRole('button',{name:'Invertir eje X'})).toHaveAttribute('aria-pressed','true')
})

test('calibra en reposo, guarda el sesgo y detiene el sondeo al desactivar',async({page})=>{
  await sensor(page,.16)
  await openMotion(page)
  await expect(page.getByTestId('motion-status')).toHaveText('En vivo')
  await page.getByTestId('motion-calibrate').click()
  await expect(page.getByText(/Calibración lista/)).toBeVisible({timeout:8000})
  await page.getByTestId('motion-save').click()
  const stored = await page.evaluate(()=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith('forge.motion.v1.'))!)!))
  expect(stored.bias[0]).toBeCloseTo(.16)
  await page.getByTestId('motion-enable').click()
  const reads=()=>page.locator('html').getAttribute('data-reads')
  const stopped=await reads()
  await page.waitForTimeout(250)
  expect(await reads()).toBe(stopped)
})

test('rechaza calibración con movimiento y pierde señal si los datos caducan',async({page})=>{
  await sensor(page,18)
  await openMotion(page)
  await page.getByTestId('motion-calibrate').click()
  await expect(page.getByText(/Se detectó movimiento/)).toBeVisible()
  await page.evaluate(()=>{document.documentElement.dataset.stale='yes'})
  await expect(page.getByTestId('motion-status')).toHaveText('Sin señal')
  await expect(page.getByTestId('motion-calibrate')).toBeDisabled()
})

test('movimiento reducido conserva una vista fija y la calibración disponible',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'})
  await sensor(page,30)
  await openMotion(page)
  await expect(page.getByTestId('motion-status')).toHaveText('Vista fija')
  await expect(page.getByTestId('motion-calibrate')).toBeEnabled()
  await expect(page.locator('.mv-art')).toHaveCSS('transform','none')
})

test('amplía la consola de forma independiente y vuelve al botón con Escape',async({page})=>{
  await new DashboardPage(page).goto()
  const open=page.getByRole('button',{name:'Ampliar GPD WIN 4'})
  await open.click()
  const modal=page.getByRole('dialog',{name:'GPD WIN 4'})
  await expect(modal).toBeVisible()
  const view=modal.locator('.mv-stage')
  await view.press('ArrowLeft')
  await expect.poll(()=>view.locator('.mv-art').evaluate(el=>el.getAttribute('data-render') || (el as HTMLElement).style.transform)).toBeTruthy()
  await modal.getByText('Centrar').click()
  await expect(view.locator('.mv-art')).toHaveCSS('transform','none')
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
  await expect(open).toBeFocused()
})
