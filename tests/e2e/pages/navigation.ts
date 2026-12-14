import type { Page } from '@playwright/test'

// Secondary routes live under Ajustes in the main window.
export async function openSection(page: Page, id: string) {
  const button = page.getByTestId('nav-' + id)
  if (!await button.isVisible()) await page.locator('[aria-controls="forge-more"]').click()
  await button.click()
}
