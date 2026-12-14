// GPD Forge — dashboard smoke E2E. GPL-3.0-or-later.
import { test, expect } from './fixtures'
import { DashboardPage } from './pages/DashboardPage'

const API = 'http://127.0.0.1:8799'

test.describe('Dashboard', () => {
  let dash: DashboardPage

  test.beforeEach(async ({ page, request }) => {
    await request.post(API + '/mode', { data: { name: 'windows' } })
    dash = new DashboardPage(page)
    await dash.goto()
  })

  test('renders the shell, live metrics, four primary presets and two advanced modes', async ({ page }) => {
    await expect(page).toHaveTitle(/GPD Forge/)
    await expect(dash.device).toHaveAttribute('title', /GPD Win 4/)

    await expect(dash.stats).toHaveCount(3)

    // Every tile must carry a real reading. Asserting on the unit alone is not enough: when the
    // client cannot reach the daemon each tile renders the placeholder '--' next to its unit, so
    // `toContainText('°C')` passed happily while the dashboard showed nothing at all.
    for (const id of ['stat-cpu', 'stat-pkg', 'stat-fan']) {
      await expect(page.getByTestId(id), `${id} shows a number`).toContainText(/\d/)
      await expect(page.getByTestId(id), `${id} is not the placeholder`).not.toContainText('--')
    }
    await expect(page.getByTestId('stat-cpu')).toContainText('°C')

    // and the connection chip must say so, rather than silently sitting on stale nulls
    await expect(page.getByTestId('conn')).toContainText('En vivo')

    for (const id of ['gaming', 'gaming-battery', 'windows', 'battery']) {
      await expect(dash.mode(id)).toBeVisible()
    }
    await page.getByText('Más perfiles y diagnóstico').click()
    await expect(dash.mode('ai')).toBeVisible()
    await expect(dash.mode('standby')).toBeVisible()
  })

  test('the TDP stepper moves the value one watt at a time, within bounds', async ({ page, request }) => {
    // The d-pad path: a gamepad can press these, it cannot drag the slider beside them.
    // It starts from the value IN FORCE (GET /tdp) — here the `windows` preset — not from the 20 W
    // placeholder this test used to pin, which was the bug: a remembered 12 W opened as 20 W.
    await request.post('http://127.0.0.1:8799/mode', { data: { name: 'windows' } })
    await page.reload()
    await expect(dash.tdpValue).toHaveText('15 W')
    await page.getByTestId('tdp-inc').click()
    await expect(dash.tdpValue).toHaveText('16 W')
    await page.getByTestId('tdp-dec').click()
    await page.getByTestId('tdp-dec').click()
    await expect(dash.tdpValue).toHaveText('14 W')
    await dash.tdpSlider.fill('5')
    await expect(page.getByTestId('tdp-dec')).toBeDisabled()
    await expect.poll(async () => (await (await request.get(API + '/tdp')).json()).manualStapmW).toBe(5)
    // Leave no manual override behind for the next spec: picking a mode ends it.
    await request.post('http://127.0.0.1:8799/mode', { data: { name: 'windows' } })
  })

  test('selecting a mode marks it active', async () => {
    await dash.pickMode('ai')
    await expect(dash.mode('ai')).toHaveAttribute('aria-pressed', 'true')
    await expect(dash.mode('windows')).toHaveAttribute('aria-pressed', 'false')
    await expect(dash.activeMode).toContainText('Manual: IA')
  })

  test('a mode read that was in flight when you picked cannot undo the pick', async ({ page }) => {
    // Found by the full suite flaking ai.spec: picking a mode turns auto off, which re-runs the
    // shell's GET /mode, and that read raced the POST. When the GET was served first it answered
    // the OLD mode and flipped the card back. Holding the POST makes the race certain.
    let posted = false
    await page.route(/\/mode$/, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      await new Promise((r) => setTimeout(r, 600))
      posted = true
      return route.continue()
    })
    await dash.pickMode('ai')
    await expect.poll(() => posted).toBe(true)
    await page.waitForTimeout(300) // let the stale read land, if the shell still takes it
    await expect(dash.mode('ai')).toHaveAttribute('aria-pressed', 'true')
    await expect(dash.mode('windows')).toHaveAttribute('aria-pressed', 'false')
  })

  test('only manual presets and power-source changes are available', async ({ page, request }) => {
    await expect(page.getByTestId('auto-toggle')).toHaveCount(0)
    await expect(dash.activeMode).toContainText('Manual')
    await dash.pickMode('windows')
    const auto = await request.post(API + '/mode/auto', { data: { enabled: true } })
    expect(auto.status()).toBe(400)
    const foreground = await request.post(API + '/mode/_test-auto-switch', { data: { name: 'gaming' } })
    expect(foreground.status()).toBe(409)
    expect(await (await request.get(API + '/mode')).json()).toMatchObject({ active: 'windows', auto: false })
  })

  test('AC and battery presets persist independently without changing the current pick', async ({ page, request }) => {
    const endpoint = API + '/power-source'
    const previous = await (await request.get(endpoint)).json()
    try {
      await request.post(endpoint, { data: { enabled: false, onBatteryMode: 'battery', onAcMode: 'windows' } })
      await page.reload()
      await dash.pickMode('windows')
      await dash.batteryProfile.selectOption('gaming-battery')
      await expect(dash.batteryProfile).toHaveValue('gaming-battery')
      await expect(dash.acProfile).toHaveValue('windows')
      await dash.acProfile.selectOption('gaming')
      await expect(dash.acProfile).toHaveValue('gaming')
      await dash.sourceSwitch.click()
      await expect(dash.sourceSwitch).toBeChecked()
      await page.reload()
      await expect(dash.sourceSwitch).toBeChecked()
      await expect(dash.batteryProfile).toHaveValue('gaming-battery')
      await expect(dash.acProfile).toHaveValue('gaming')
      await expect(dash.mode('windows')).toHaveAttribute('aria-pressed', 'true')
      await dash.sourceSwitch.click()
      await expect(dash.sourceSwitch).not.toBeChecked()
      expect(await (await request.get(endpoint)).json()).toMatchObject({
        enabled: false, onBatteryMode: 'gaming-battery', onAcMode: 'gaming',
      })
    } finally {
      await request.post(endpoint, { data: previous })
    }
  })

  test('with Auto off the screen still follows a mode changed elsewhere', async ({ page, request }) => {
    await dash.pickMode('windows')
    await expect(dash.mode('windows')).toHaveAttribute('aria-pressed', 'true')

    // The overlay, the MCP server or an agent switches it; the dashboard must not keep showing Windows.
    await request.post(`${API}/mode`, { data: { name: 'battery' } })
    try {
      await expect(dash.mode('battery')).toHaveAttribute('aria-pressed', 'true', { timeout: 5000 })
      await expect(page.getByTestId('active-mode')).toContainText('Manual')
    } finally {
      await request.post(`${API}/mode`, { data: { name: 'windows' } })   // the mock is shared
    }
  })

  test('a pick the daemon refused shows what the daemon holds, not the pick', async ({ page, request }) => {
    await request.post(`${API}/mode`, { data: { name: 'windows' } })
    // The 2 s poll is frozen, so only an immediate re-read can put the screen right.
    await page.clock.install()
    await page.reload()
    await expect(dash.mode('windows')).toHaveAttribute('aria-pressed', 'true')
    await page.clock.pauseAt(Date.now() + 500)
    await page.route(/\/mode$/, (route) => route.request().method() === 'POST'
      ? route.fulfill({ status: 500, json: { error: 'simulated' } })
      : route.continue())

    await dash.mode('gaming').click()

    await expect(dash.mode('windows')).toHaveAttribute('aria-pressed', 'true')
    await expect(dash.mode('gaming')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByText(/Perfil rechazado/)).toBeVisible()
  })

  test('a rejected power-source change restores the previous setting', async ({ page }) => {
    await expect(dash.sourceSwitch).toBeEnabled()
    const wasChecked = await dash.sourceSwitch.getAttribute('aria-checked')
    await page.route('**/power-source', route => route.request().method() === 'POST'
      ? route.fulfill({ status: 503, json: { error: 'simulated' } })
      : route.continue())
    await dash.sourceSwitch.click()
    await expect(page.getByText(/No se pudo aplicar el cambio/)).toBeVisible()
    await expect(dash.sourceSwitch).toHaveAttribute('aria-checked', wasChecked!)
  })

  test('a legacy daemon warns about Auto without offering a new toggle', async ({ page }) => {
    await page.route('**/mode', route => route.request().method() === 'GET'
      ? route.fulfill({ json: { active: 'windows' } })
      : route.continue())
    await page.reload()
    await expect(page.getByTestId('auto-toggle')).toHaveCount(0)
    await expect(dash.activeMode).toContainText('Auto')
    await expect(page.getByText(/El servicio anterior/)).toBeVisible()
  })

  test('a single fan adjustment requests manual mode and duty together', async ({ page }) => {
    await page.route('**/fan', route => route.fulfill({
      json: { controllable: true, mode: 'Balanced', manualDuty: 128, status: null },
    }))
    await page.reload()
    await expect(page.getByTestId('fan-value')).toHaveText('50 %')
    const next = page.waitForRequest(req => req.url().endsWith('/fan') && req.method() === 'POST')
    await page.getByTestId('fan-inc').click()
    expect((await next).postDataJSON()).toEqual({ mode: 'Manual', manualDuty: 130 })
  })

  test('TDP slider updates its readout', async () => {
    await dash.tdpSlider.fill('28')
    await expect(dash.tdpValue).toHaveText('28 W')
  })

  test('no console errors on load', async ({ page }) => {
    const errors: string[] = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    await page.reload()
    await expect(dash.device).toBeVisible()
    expect(errors, errors.join('\n')).toHaveLength(0)
  })
})
