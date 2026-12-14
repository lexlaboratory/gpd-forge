import { test, expect } from './fixtures'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('forge-setup-done', '1'))
})

test('Doctor reports incidents with no fabricated cause and exports a local snapshot', async ({ page }) => {
  await page.route('**/doctor', r => r.fulfill({ json: {
    state: 'stale', eventsReadable: true, samples: [],
    incidents: [{ id: 41, recordId: 20, at: new Date().toISOString(), before: [] }],
  }}))
  await page.goto('/#system')
  const doctor = page.getByTestId('doctor')
  await expect(doctor).toContainText('Sin actualizar')
  await doctor.getByText('Incidentes', { exact: false }).first().click()
  await expect(doctor.getByText(/Apagado inesperado/)).toBeVisible()
  await expect(doctor).toContainText('Sin muestras anteriores')
  const pending = page.waitForEvent('download')
  await doctor.getByText('Exportar informe').click()
  const download = await pending
  expect(download.suggestedFilename()).toMatch(/^forge-doctor-\d+\.json$/)
  const stream = await download.createReadStream()
  let text = ''
  for await (const chunk of stream) text += chunk.toString()
  expect(JSON.parse(text).recorder.incidents[0].recordId).toBe(20)
})

test('Doctor tolerates an offline recorder and can retry without changing hardware', async ({ page }) => {
  await page.route('**/doctor', r => r.abort(), { times: 1 })
  await page.goto('/#system')
  const doctor = page.getByTestId('doctor')
  await expect(doctor).toContainText('Sin conexión')
  await doctor.getByText('Centro de reparaciones').click()
  await expect(doctor.getByText(/GPDForge-PowerDiagnostics/)).toBeVisible()
  await doctor.getByText('Revisar').click()
  await expect(doctor).toContainText('Grabando')
  await expect(doctor).toContainText('11.94 V')
  await doctor.getByText('Historial de hardware').click()
  await expect(doctor.locator('.doctor-write').first()).toBeVisible()
})
