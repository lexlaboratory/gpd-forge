// GPD Forge — live CPU temperature. GPL-3.0-or-later.
import { expect, test } from './fixtures'
import { DashboardPage } from './pages/DashboardPage'

test('CPU bands track custom guardian thresholds without claiming an active alert', async ({ page }) => {
  let cpuTempC: number | null = 69
  let sampleAgeMs = 0
  await page.route('**/guardian', route => route.fulfill({
    json: { enabled: false, tempThrottleC: 80, tempCriticalC: 88, throttling: false },
  }))
  await page.route('**/telemetry', route => route.fulfill({
    json: { cpuTempC, sampleAgeMs, sampledAtMs: Date.now() - sampleAgeMs },
  }))
  await new DashboardPage(page).goto()
  const cpu = page.getByTestId('stat-cpu')
  const colors = new Set<string>()
  for (const [temperature, label] of [[69, 'Normal'], [70, 'Tibia'], [80, 'Alta'], [88, 'Crítica']] as const) {
    cpuTempC = temperature
    await expect(cpu).toContainText(label)
    await expect(cpu).toHaveAttribute('title', /70.*80.*88/)
    colors.add(await cpu.locator('strong').evaluate(node => getComputedStyle(node).color))
  }
  expect(colors.size).toBe(4)
  sampleAgeMs = 8000
  await expect(cpu).toContainText('--')
  await expect(cpu).toContainText('Sin datos')
  expect(colors.has(await cpu.locator('strong').evaluate(node => getComputedStyle(node).color))).toBe(false)
  cpuTempC = null
  sampleAgeMs = 0
  await expect(page.getByTestId('conn')).toContainText('En vivo')
  await expect(cpu).toContainText('Sin datos')
})
