import { openSection } from './pages/navigation'
// GPD Forge — thermal/battery guardian E2E. GPL-3.0-or-later.
import { test, expect } from './fixtures'
import { DashboardPage } from './pages/DashboardPage'

test.describe('Guardian', () => {
  test('settings shows the guardian and its toggles work', async ({ page }) => {
    await new DashboardPage(page).goto()
    await openSection(page, 'settings')
    await expect(page.getByTestId('guardian-status')).toBeVisible()
    await expect(page.getByTestId('guardian-autothrottle')).toBeVisible()
    const en = page.getByTestId('guardian-enabled')
    await expect(en).toHaveAttribute('aria-pressed', 'true')
    await en.click()
    await expect(en).toHaveAttribute('aria-pressed', 'false')
  })
})
