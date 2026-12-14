import type { Page } from '@playwright/test'

// Compact layouts and secondary routes share the full directory.
export async function openSection(page: Page, id: string) {
  const button = page.getByTestId('nav-' + id)
  if (await button.isVisible()) return button.click()
  await page.locator('[aria-controls="forge-more"]').click()
  await page.getByTestId(['studio','credits'].includes(id) ? id : 'jump-' + id).click()
}
