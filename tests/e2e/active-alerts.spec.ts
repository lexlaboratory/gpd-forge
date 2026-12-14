import { test, expect } from './fixtures'

test('alarms reflect live episodes independently of history, acknowledgement and recovery', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('forge-setup-done', '1'))
  const time = '2026-12-14T04:00:00Z'
  const condition = { episodeId: 'episode1', key: 'thermal', severity: 'Aviso', sinceUtc: time, lastSeenUtc: time, count: 19 }
  let active = [condition]
  await page.route('**/alerts/summary', r => r.fulfill({ json: { unread: 62, monitoring: true, active } }))
  await page.route('**/alerts?*', r => r.fulfill({ json: { alerts: [] } }))
  await page.goto('/#alerts')
  await expect(page.locator('[data-testid="nav-alerts"] .forge-count')).toHaveText('1')
  await expect(page.getByTestId('live-conditions')).toContainText('Temperatura elevada')
  active = [{ ...condition, severity: 'Critica' }, { ...condition, episodeId: 'episode2', key: 'control' }]
  await expect(page.locator('[data-testid="nav-alerts"] .forge-count')).toHaveText('2', { timeout: 8000 })
  await expect(page.getByTestId('live-conditions')).toContainText('sin verificar')
  active = []
  await expect(page.getByTestId('live-conditions')).toContainText('Sin alertas activas', { timeout: 8000 })
  await expect(page.locator('[data-testid="nav-alerts"] .forge-count')).toHaveCount(0)
})

test('missing live state and history errors are never presented as all clear', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('forge-setup-done', '1'))
  await page.route('**/alerts/summary', r => r.fulfill({ json: { unread: 62 } }))
  await page.route('**/alerts?*', r => r.fulfill({ status: 503, json: {} }))
  await page.goto('/#alerts')
  await expect(page.getByTestId('live-conditions')).toContainText('Estado actual no disponible')
  await expect(page.locator('[data-testid="nav-alerts"] .forge-count')).toHaveCount(0)
  await expect(page.getByText('No se pudo cargar el historial.')).toBeVisible()
  await expect(page.getByTestId('alerts-empty')).toHaveCount(0)
})

test('a recovery and its warning share one history entry and keep both original records', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('forge-setup-done', '1'))
  const entry = { category: 'Thermal', title: 'Guardian', episodeId: 'thermal-1', acknowledged: false }
  const alerts = [
    { ...entry, id: 'end', severity: 'Info', timestampUtc: '2026-12-14T04:00:00Z', message: 'Recovered', dedupeKey: 'guardian:throttle-cleared' },
    { ...entry, id: 'start', severity: 'Aviso', timestampUtc: '2026-12-14T03:59:00Z', message: 'CPU 91°C', count: 19, dedupeKey: 'guardian:thermal-throttle' },
  ]
  await page.route('**/alerts?*', r => r.fulfill({ json: { alerts } }))
  await page.goto('/#alerts')
  await expect(page.locator('.alert-card')).toHaveCount(1)
  await expect(page.locator('.alert-card')).toContainText('Recuperada')
  await page.getByText('Ver registros').click()
  await expect(page.getByText('CPU 91°C')).toBeVisible()
  await expect(page.getByText('Recovered')).toBeVisible()
})
