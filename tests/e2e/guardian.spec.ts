import { openSection } from './pages/navigation'
// GPD Forge — thermal/battery guardian E2E. GPL-3.0-or-later.
import { test, expect } from './fixtures'
import { DashboardPage } from './pages/DashboardPage'

test.describe('Guardian', () => {
  test('settings shows the guardian and its toggles work', async ({ page, request }) => {
    const url = 'http://127.0.0.1:8799/guardian'
    const before = await (await request.get(url)).json()
    expect(typeof before.enabled).toBe('boolean')
    await new DashboardPage(page).goto()
    await openSection(page, 'settings')
    await expect(page.getByTestId('guardian-status')).toBeVisible()
    await expect(page.getByTestId('guardian-autothrottle')).toBeVisible()
    const en = page.getByTestId('guardian-enabled')
    await expect(en).toHaveAttribute('aria-pressed', String(before.enabled))
    try {
      await en.click()
      await expect(en).toHaveAttribute('aria-pressed', String(!before.enabled))
      await expect.poll(async () => (await (await request.get(url)).json()).enabled).toBe(!before.enabled)
      await en.click()
      await expect(en).toHaveAttribute('aria-pressed', String(before.enabled))
    } finally {
      await request.post(url, { data: { enabled: before.enabled } })
    }
  })
})
