import { test, expect } from './fixtures'
import { DashboardPage } from './pages/DashboardPage'

const base = { enabled: false, autoThrottle: false, tempThrottleC: 87, tempCriticalC: 94,
  throttleFloorW: 12, throttling: false, throttledToW: null }

test('dashboard arms both flags with one request, preserves thresholds and confirms before switching to alerts', async ({ page }) => {
  const posts: unknown[] = []
  let state = { ...base }
  await page.route('**/guardian', r => {
    if (r.request().method() === 'POST') {
      const patch = r.request().postDataJSON()
      posts.push(patch)
      state = { ...state, ...patch }
      return r.fulfill({ json: patch })
    }
    return r.fulfill({ json: state })
  })
  await new DashboardPage(page).goto()
  const card = page.getByTestId('thermal-guard')
  const button = page.getByTestId('thermal-toggle')
  await expect(card).toContainText('Desactivada')
  await expect(card).toContainText('87 °C')
  await button.click()
  await expect(button).toHaveAttribute('aria-checked', 'true')
  await expect(card).toContainText('94 °C')
  expect(posts).toEqual([{ enabled: true, autoThrottle: true }])
  await button.click()
  await card.getByRole('button', { name: 'Cancelar' }).click()
  expect(posts).toHaveLength(1)
  await button.click()
  await card.getByRole('button', { name: 'Solo avisos' }).click()
  await expect(button).toHaveAttribute('aria-checked', 'false')
  await expect(card).toContainText('Solo avisos')
  expect(posts[1]).toEqual({ autoThrottle: false })
})

test('dashboard distinguishes the guardian ceiling from the verified power limit', async ({ page }) => {
  await page.route('**/guardian', r => r.fulfill({ json: { ...base, enabled: true, autoThrottle: true, throttling: true, throttledToW: 22 } }))
  let verified = true
  await page.route('**/tdp', r => r.fulfill({ json: { owner: 'thermal-guardian', verified, stapmW: 18, observedStapmW: 18 } }))
  await new DashboardPage(page).goto()
  const card = page.getByTestId('thermal-guard')
  await expect(card).toContainText('18 W')
  await expect(card).not.toContainText('22 W')
  verified = false
  await expect(card).toContainText('Sin verificar', { timeout: 7000 })
})

test('a missing sensor is reported and a rejected activation stays off', async ({ page }) => {
  await page.route('**/guardian', r => r.request().method() === 'GET' ? r.fulfill({ json: base }) : r.fulfill({ status: 503, json: { error: 'Rechazado' } }))
  await page.route('**/telemetry', r => r.fulfill({ json: { cpuTempC: null, sampleAgeMs: 10, sampledAtMs: Date.now() } }))
  await new DashboardPage(page).goto()
  await expect(page.getByTestId('thermal-guard')).toContainText('Sin sensor')
  const button = page.getByTestId('thermal-toggle')
  await button.click()
  await expect(page.getByText(/No se pudo aplicar el cambio/)).toBeVisible()
  await expect(button).toHaveAttribute('aria-checked', 'false')
})

test('inactive service data never shows verified protection', async ({ page }) => {
  await page.route('**/guardian', r => r.fulfill({ status: 503, json: {} }))
  await new DashboardPage(page).goto()
  await expect(page.getByTestId('thermal-toggle')).toBeDisabled()
  await expect(page.getByTestId('thermal-guard')).toContainText('Sin conexión')
})
