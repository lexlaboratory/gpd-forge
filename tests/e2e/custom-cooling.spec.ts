import { test, expect } from './fixtures'
import { openSection } from './pages/navigation'

test('the curve editor only sends a validated draft on explicit activation', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('forge-setup-done', '1'))
  let writes = 0
  let mode = 'Balanced'
  let curve = null as Record<string, number> | null
  await page.route('**/fan', route => {
    if (route.request().method() === 'POST') {
      const data = route.request().postDataJSON()
      mode = data.mode
      curve = data.curve
      writes++
    }
    return route.fulfill({ json: { mode, manualDuty: 128, controllable: true, curve } })
  })
  await page.goto('/')
  await openSection(page, 'fan')
  await page.getByTestId('fan-curve').click()
  await page.getByTestId('curve-p70').fill('68')
  await expect(page.getByTestId('curve-p55')).toHaveAttribute('max', '68')
  await expect(page.getByTestId('curve-p85')).toHaveAttribute('min', '93')
  expect(writes).toBe(0)
  await page.getByTestId('curve-save').click()
  await expect(page.getByTestId('fan-curve')).toContainText('activa')
  expect(writes).toBe(1)
  expect(mode).toBe('Custom')
  expect(curve).toEqual({ p40: 20, p55: 40, p70: 68, p80: 85, p85: 95 })
})

test('power input shows conflicting controllers and keeps preset drafts local', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('forge-setup-done', '1'))
  await page.route('**/system/incumbents', r => r.fulfill({ json: { motionAssistant: true, gpdTool: false } }))
  await page.route('**/power-input', r => r.fulfill({ json: {
    charging: false, chargeW: null, remainingWh: 31, dockHint: true, typeCHint: false, sampledAt: new Date().toISOString(),
  } }))
  let writes = 0
  await page.route('**/profiles/gaming', r => { writes++; return r.abort() })
  await page.goto('/')
  await openSection(page, 'power')
  await expect(page.getByTestId('power-conflict')).toContainText('Motion Assistant')
  await expect(page.getByTestId('power-input')).toContainText('Detectado')
  await page.getByTestId('preset-conservative').click()
  expect(Number(await page.getByTestId('p-stapm').inputValue())).toBeLessThanOrEqual(20)
  expect(writes).toBe(0)
})
