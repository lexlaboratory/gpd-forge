import { test, expect } from './fixtures'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('forge-setup-done', '1'))
})

test('a game draft applies only on request, then stops after a refused TDP', async ({ page }) => {
  const writes: string[] = []
  await page.route('**/*', async route => {
    const request = route.request()
    if (request.method() !== 'POST') return route.continue()
    const path = new URL(request.url()).pathname
    writes.push(path)
    if (path === '/mode') return route.fulfill({ json: { active: request.postDataJSON().name } })
    return route.fulfill({ status: 409, json: { error: { code: 'tdp_protected' } } })
  })
  await page.goto('/#games')
  await page.getByTestId('games-card-cyberpunk2077').click()
  await page.getByTestId('game-tdp-toggle').click()
  await page.getByTestId('game-cap-45').click()
  expect(writes).toEqual([])
  await page.getByTestId('game-apply').click()
  await expect(page.getByTestId('game-apply-result')).toContainText('protegido')
  expect(writes).toEqual(['/mode','/tdp'])
})

test('button and stick diagnostics isolate input and clear on disconnect', async ({ page }) => {
  await page.addInitScript(() => {
    const pad = { mapping: 'standard', axes: [0.35, -0.2, 0.1, 0.3],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }
    Object.defineProperty(navigator, 'getGamepads', { value: () => {
      pad.buttons[5].pressed = document.body?.dataset.input === 'down'
      return document.body?.dataset.input === 'gone' ? [] : [pad]
    } })
  })
  await page.goto('/#hardware')
  await page.getByTestId('pad-test').click()
  await page.evaluate(() => { document.body.dataset.input = 'down' })
  await expect(page.getByTestId('pad-buttons')).toContainText('RB')
  await expect(page.getByTestId('pad-axes')).toContainText('35%')
  await page.evaluate(() => { document.body.dataset.input = 'gone' })
  await expect(page.getByTestId('pad-axes')).not.toContainText('35%')
  await expect(page.getByTestId('page-hardware')).toBeVisible()
})

test('native overlay routes B to the panel and can return to the full window', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { isTauri: true, __TAURI_INTERNALS__: {
      invoke: async (command: string, args: { showMain: boolean }) => {
        document.body.dataset.called = command + ':' + args.showMain
      },
    } })
    Object.defineProperty(navigator, 'getGamepads', { value: () => [{
      mapping: 'standard', axes: [0,0,0,0],
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: document.body?.dataset.button === String(i) })),
    }] })
  })
  await page.goto('/overlay.html')
  await expect(page.getByTestId('qam')).toBeVisible()
  await page.evaluate(() => { document.body.dataset.button = '13' })
  await expect(page.locator('.qam button:focus')).toHaveCount(1)
  await page.evaluate(() => { document.body.dataset.button = '1' })
  await expect(page.locator('body')).toHaveAttribute('data-called','close_quick_panel:false')
  await page.getByTestId('qam-full').click()
  await expect(page.locator('body')).toHaveAttribute('data-called','close_quick_panel:true')
})
