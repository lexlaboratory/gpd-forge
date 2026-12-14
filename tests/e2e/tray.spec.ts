import { test, expect, type Page } from './fixtures'

test.use({ viewport: { width: 336, height: 430 } })

async function mockTray(page: Page, theme = 'light') {
  const state = {
    telemetry: { cpuTempC: 70, fanRpm: 2420, packageW: 13.4, sampleAgeMs: 250, tdpVerified: true },
    mode: { active: 'windows' },
    tdp: { stapmW: 18, observedStapmW: 18, verified: true },
    guardian: { tempThrottleC: 80, tempCriticalC: 92 },
  }
  const posts: unknown[] = []
  let polls = 0
  await page.addInitScript(theme => {
    localStorage.setItem('forge-theme', theme)
    Object.assign(window, { __forgeTray: { action: (name: unknown) => document.title = typeof name==='string' ? name : JSON.stringify(name) } })
  }, theme)
  await page.route(/\/(telemetry|mode|tdp|guardian)$/, async route => {
    const request = route.request()
    const key = new URL(request.url()).pathname.slice(1) as keyof typeof state
    if (request.method() === 'POST') {
      const data = request.postDataJSON()
      posts.push(data)
      if (key === 'mode') state.mode.active = data.name
      if (key === 'tdp') {
        const requested = data.stapmW
        state.tdp.stapmW = state.tdp.observedStapmW = requested
        return route.fulfill({ json: { requested, observed: requested, verified: true } })
      }
    }
    if (key === 'telemetry') polls++
    await route.fulfill({ json: state[key] })
  })
  return { state, posts, polls: () => polls }
}

for (const theme of ['light', 'dark']) {
  test(`tray reads current values and stops polling when hidden · ${theme}`, async ({ page }, info) => {
    const mock = await mockTray(page, theme)
    await page.goto('/tray.html')
    await expect(page.getByText('Tibia')).toBeVisible()
    for (const value of ['70 °C', '13.4 W', '2420 RPM', '18 W']) await expect(page.locator('main')).toContainText(value)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await page.screenshot({ path: info.outputPath('tray.png'), animations: 'disabled', omitBackground: true })
    await page.locator('.mini-power').click()
    await expect(page.locator('.mini-power')).toContainText('Media')
    await expect(page.locator('.mini-power')).toContainText('13.4 W')
    await page.keyboard.press('Escape')
    await expect(page).toHaveTitle('hide')
    await page.evaluate(() => window.dispatchEvent(new Event('forge-tray-hide')))
    const count = mock.polls()
    await page.waitForTimeout(1800)
    expect(mock.polls()).toBe(count)
    mock.state.telemetry.cpuTempC = 94
    await page.evaluate(() => window.dispatchEvent(new Event('forge-tray-show')))
    await expect(page.getByText('Crítica')).toBeVisible()
    expect(mock.posts).toEqual([])
  })
}

test('tray verifies steps and mode, handles native actions', async ({ page }) => {
  const { posts } = await mockTray(page)
  await page.goto('/tray.html')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Subir TDP 1 W').click({ timeout: 4000 })
  await expect(page.locator('main')).toContainText('19 W')
  await button('Bajar TDP 1 W').click()
  await button('Turbo').click()
  await expect(button('Turbo')).toHaveAttribute('aria-pressed', 'true')
  expect(posts).toEqual([{ stapmW: 19 }, { stapmW: 18 }, { name: 'gaming' }])
  for (const [label, action] of [['Configurar icono de bandeja', 'settings'], ['Abrir consola', 'open'], ['Panel rápido', 'quick'], ['Salir', 'quit']]) {
    await button(label).click()
    await expect(page).toHaveTitle(action)
  }
})

test('tray locks controls with stale or offline readings', async ({ page }, info) => {
  const { state } = await mockTray(page)
  state.telemetry.sampleAgeMs = 6000
  await page.goto('/tray.html')
  await expect(page.getByText('Sin actualizar')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Turbo' })).toBeDisabled()
  await page.route('**/telemetry', route => route.abort())
  await expect(page.getByText('Sin conexión')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Subir TDP 1 W' })).toBeDisabled()
  await page.screenshot({ path: info.outputPath('offline.png'), animations: 'disabled' })
})

test('tray prevents writes under thermal protection or outside shell', async ({ page }) => {
  const { state, posts } = await mockTray(page)
  Object.assign(state.guardian, { throttling: true })
  await page.goto('/tray.html')
  await expect(page.getByText('Protección activa')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Turbo' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Subir TDP 1 W' })).toBeDisabled()
  Object.assign(state.guardian, { throttling: false })
  await page.evaluate(() => {
    Reflect.deleteProperty(window, '__forgeTray')
    window.dispatchEvent(new Event('forge-tray-show'))
  })
  await expect(page.getByText('Solo lectura')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Turbo' })).toBeDisabled()
  expect(posts).toEqual([])
})

test('tray rejects unverified TDP, blocks during POST and recovers after refusal', async ({ page }) => {
  const { state } = await mockTray(page)
  state.tdp.verified = false
  await page.goto('/tray.html')
  const plus = page.getByRole('button', { name: 'Subir TDP 1 W' })
  await expect(page.getByText('Tibia')).toBeVisible()
  await expect(plus).toBeDisabled()
  state.tdp.verified = true
  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  await page.route('**/tdp', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    await hold
    await route.fulfill({ status: 409, json: { error: 'rejected' } })
  })
  await plus.click()
  await expect(page.getByText('Aplicando…')).toBeVisible()
  await expect(plus).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Turbo' })).toBeDisabled()
  release()
  await expect(page.getByText('No se pudo aplicar')).toBeVisible()
  await expect(plus).toBeEnabled()
  await expect(page.locator('main')).toContainText('18 W')
})

test('tray shortcuts swap without duplicates, persist and recover from invalid preferences', async ({page}) => {
  await page.setViewportSize({width:296, height:430})
  const mock = await mockTray(page)
  await page.goto('/tray.html')
  const button = (name:string) => page.getByRole('button',{name,exact:true})
  await button('Editar accesos de Estudio').click()
  const selectors = page.locator('select')
  await selectors.first().selectOption('link')
  await expect(selectors.last()).toHaveValue('lab')
  await selectors.nth(1).selectOption('widgets')
  await button('Guardar').click()
  await page.reload()
  await button('Widgets').click()
  await expect(page).toHaveTitle('{"shortcut":"widgets"}')
  await page.evaluate(()=>localStorage.setItem('forge.tray.shortcuts.v1','["constructor","__proto__","x"]'))
  await page.reload()
  await expect(button('Forge Lab')).toBeVisible()
  expect(mock.posts).toEqual([])
})
