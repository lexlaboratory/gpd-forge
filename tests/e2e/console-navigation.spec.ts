import {test,expect} from './fixtures'
import {openSection} from './pages/navigation'

test.beforeEach(async ({page})=>{
  await page.addInitScript(()=>localStorage.setItem('forge-setup-done','1'))
  await page.goto('/')
  await expect(page.getByTestId('page-dashboard')).toBeVisible()
})

test('compact directory and favorites persist across reload and honor the four-place limit',async({page})=>{
  await page.setViewportSize({width:360,height:740})
  const edit = page.getByRole('button',{name:'Editar',exact:true})
  await edit.click()
  await expect(page.getByTestId('jump-dna')).toBeDisabled()
  await page.getByTestId('jump-lab').click()
  await page.getByTestId('jump-dna').click()
  await expect(page.getByTestId('jump-lab')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(edit).toBeFocused()
  await page.reload()
  await expect(page.getByTestId('favorite-lab')).toHaveCount(0)
  await page.getByTestId('favorite-dna').click()
  await expect(page.getByTestId('page-dna')).toBeVisible()
  await openSection(page,'dashboard')
  await expect(page.getByTestId('page-dashboard')).toBeVisible()
})

test('tools and ordinary routes share browser history and keep existing URL options',async({page})=>{
  await page.goto('/?keep=yes#power')
  await page.getByTestId('sub-lab').click()
  await expect(page.getByTestId('page-lab')).toBeVisible()
  await openSection(page,'motion')
  await expect(page).toHaveURL(/\?keep=yes#motion$/)
  await page.goBack()
  await expect(page.getByTestId('page-lab')).toBeVisible()
  await page.goBack()
  await expect(page.getByTestId('page-power')).toBeVisible()
  await page.goForward()
  await expect(page.getByTestId('page-lab')).toBeVisible()
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('forge-next',{detail:'fan'})))
  await expect(page.getByTestId('page-fan')).toBeVisible()
  await expect(page).toHaveURL(/\?keep=yes#fan$/)
})
