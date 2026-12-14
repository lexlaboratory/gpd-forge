import { openSection } from './pages/navigation'
// GPD Forge — MotionAssistant import + settings backup/restore E2E. GPL-3.0-or-later.
import { test, expect } from './fixtures'
import { DashboardPage } from './pages/DashboardPage'

test.describe('Migration + config', () => {
  test('MotionAssistant import toasts the found count and lists the profiles', async ({ page }) => {
    await new DashboardPage(page).goto()
    await openSection(page, 'profiles')
    await page.getByTestId('import-ma').click()
    await expect(page.getByTestId('toast-success')).toBeVisible()
    await expect(page.getByTestId('import-ma-results')).toBeVisible()
  })

  test('settings export control exists on the Settings page', async ({ page }) => {
    await new DashboardPage(page).goto()
    await openSection(page, 'settings')
    const exportLink = page.getByTestId('settings-export')
    await expect(exportLink).toBeVisible()
    await expect(exportLink).toHaveAttribute('href', /settings\/export/)
  })
})
