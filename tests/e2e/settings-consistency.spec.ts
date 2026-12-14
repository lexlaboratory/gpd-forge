import { test, expect } from './fixtures'
import { DashboardPage } from './pages/DashboardPage'
import { openSection } from './pages/navigation'

for (const applied of [[], ['modePresets', 'powerSource']]) {
  test('a failed import reports ' + (applied.length ? 'the sections saved before the error' : 'that nothing changed'), async ({ page }) => {
    await new DashboardPage(page).goto()
    await openSection(page, 'settings')
    await page.route('**/settings/import', route => route.fulfill({
      status: 503, json: { error: 'Unable to save fanMode.', failed: 'fanMode', ...(applied.length ? { applied } : {}) },
    }))
    await page.getByTestId('settings-import-file').setInputFiles({
      name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from('{"fanMode":"Quiet"}'),
    })
    await page.getByTestId('settings-import-apply').click()
    await expect(page.getByTestId('toast-error')).toContainText(applied.length
      ? 'Se guardaron perfiles, alimentación' : 'No se guardó ningún cambio')
    await expect(page.getByTestId('settings-import-apply')).toBeEnabled()
    await expect(page.getByTestId('toast-success')).toHaveCount(0)
  })
}
