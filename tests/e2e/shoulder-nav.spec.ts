import { openSection } from './pages/navigation'
// GPD Forge — LB/RB switch pages from a gamepad. GPL-3.0-or-later.
//
// Shoulders follow the visible rail. Triggers follow the current section.
import { test, expect, type Page } from './fixtures'

/** A fake standard-mapping gamepad whose buttons the test can hold and release. */
async function installFakePad(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('forge-setup-done', '1')
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }))
    const pad = { id: 'fake', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons, timestamp: 0 }
    ;(window as unknown as { __pad: typeof pad }).__pad = pad
    Object.defineProperty(navigator, 'getGamepads', { value: () => [pad, null, null, null] })
  })
}

async function tap(page: Page, button: number) {
  await page.evaluate((i) => { (window as any).__pad.buttons[i].pressed = true }, button)
  await page.waitForTimeout(80)
  await page.evaluate((i) => { (window as any).__pad.buttons[i].pressed = false }, button)
  await page.waitForTimeout(80)
}

const LB = 4
const RB = 5

test.describe('Shoulder-button page switching', () => {
  test.beforeEach(async ({ page }) => {
    await installFakePad(page)
    await page.goto('/')
    await expect(page.getByTestId('page-dashboard')).toBeVisible()
  })

  test('RB goes to the next section, LB back', async ({ page }) => {
    await tap(page, RB)
    await expect(page.getByTestId('page-games')).toBeVisible()
    await tap(page, RB)
    await expect(page.getByTestId('page-power')).toBeVisible()
    await tap(page, LB)
    await expect(page.getByTestId('page-games')).toBeVisible()
  })

  test('triggers traverse the current section, shoulders change sections', async ({page}) => {
    await openSection(page, 'profiles')
    await tap(page, 7)
    await expect(page.getByTestId('page-display')).toBeVisible()
    await tap(page, 6)
    await expect(page.getByTestId('page-profiles')).toBeVisible()
    await tap(page, RB)
    await expect(page.getByTestId('page-fan')).toBeVisible()
    await tap(page, LB)
    await expect(page.getByTestId('page-power')).toBeVisible()
  })

  test('X and Y open the directory and favorites, B dismisses before navigating', async ({page})=>{
    await tap(page, RB)
    for (const i of [2,3]) {
      await tap(page,i)
      await expect(page.locator('#forge-more')).toBeVisible()
      await tap(page,1)
      await expect(page.locator('#forge-more')).not.toBeVisible()
      await expect(page.getByTestId('page-games')).toBeVisible()
    }
    await tap(page,1)
    await expect(page.getByTestId('page-dashboard')).toBeVisible()
  })

  test('LB on the first section wraps to the last', async ({ page }) => {
    await tap(page, LB)
    await expect(page.getByTestId('page-settings')).toBeVisible()
  })
})

test('pad adjusts a manual limit and keeps shoulders inside a dialog', async ({page}) => {
  await installFakePad(page)
  await page.goto('/')
  const plus = page.getByTestId('tdp-inc')
  await expect(plus).toBeEnabled()
  const slider = page.getByTestId('tdp-slider')
  await slider.focus()
  const initial = Number(await slider.inputValue())
  const written = page.waitForResponse(r => r.url().endsWith('/tdp') && r.request().method() === 'POST')
  await tap(page, 15)
  await written
  await expect(slider).toBeFocused()
  await expect(slider).toHaveValue(String(initial + 1))
  await expect(plus).toBeEnabled()
  await tap(page, 14)
  await expect(slider).toHaveValue(String(initial))
  await page.keyboard.press('Control+k')
  await expect(page.getByTestId('palette')).toBeVisible()
  await tap(page, RB)
  await expect(page.getByTestId('page-dashboard')).toBeVisible()
  await tap(page, 1)
  await expect(page.getByTestId('palette')).not.toBeVisible()
})
