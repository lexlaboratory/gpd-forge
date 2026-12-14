import { test, expect } from './fixtures'
import { ALL_IDS, groups, labels, sectionOf } from '../../ui/src/sections'

test('keyboard and search event respect existing dialogs',async ({page})=>{
  await page.goto('/')
  await expect(page.getByTestId('wizard')).toBeVisible()
  await page.keyboard.press('Control+k')
  await expect(page.getByTestId('palette')).toHaveCount(0)
  await page.getByTestId('wizard-skip').click()
  await page.getByRole('button',{name:'Todas las funciones'}).click()
  await page.keyboard.press('Control+k')
  await page.evaluate(()=>window.dispatchEvent(new Event('forge-search')))
  await expect(page.getByTestId('palette')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button',{name:'Buscar función'}).click()
  await expect(page.getByTestId('palette-input')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button',{name:'Buscar función'})).toBeFocused()
})

test('the same 35 unique destinations are exposed in the section map and search', async ({page}) => {
  expect(groups.map(g=>g.id)).toEqual(['home','games','performance','cooling','energy','controls','diagnostic','settings'])
  expect(new Set(ALL_IDS).size).toBe(35)
  expect(ALL_IDS.length).toBe(35)
  await page.addInitScript(()=>localStorage.setItem('forge-setup-done','1'))
  await page.goto('/')
  await expect(page.getByTestId('device')).toBeVisible()
  await page.evaluate(()=>window.dispatchEvent(new Event('forge-search')))
  const input=page.getByTestId('palette-input')
  await expect(input).toBeFocused()
  await expect(page.locator('[data-testid^="palette-go-"]')).toHaveCount(35)
  for (const id of ALL_IDS) {
    expect(groups[sectionOf(id)].pages).toContain(id)
    await input.fill('go '+id)
    await expect(page.getByTestId('palette-list').getByRole('option').first()).toHaveAttribute('data-testid','palette-go-'+id)
    await expect(page.getByTestId('palette-go-'+id)).toContainText(labels[id])
  }
})

test('Spanish aliases, accents, menu titles and ordinary names navigate without posting', async ({page})=>{
  const sent:string[]=[]
  await page.addInitScript(()=>localStorage.setItem('forge-setup-done','1'))
  await page.goto('/')
  await expect(page.getByTestId('device')).toBeVisible()
  page.on('request',r=>{if(r.method()==='POST')sent.push(r.url())})
  await page.keyboard.press('Control+k')
  const input=page.getByTestId('palette-input')
  for(const [q,id] of Object.entries({
    fan:'fan',ventilador:'fan',tdp:'power',brillo:'display',bateria:'mission',movimiento:'motion',
    GYRO:'motion', 'proteccion termica':'dashboard', 'caja negra':'box','salud bateria':'dna',
    'lex laboratory':'credits', 'ir a creditos':'credits','historial ajustes':'time','enlace movil':'link',
    'abrir mando':'input','estudio':'studio',rendimiento:'power',energia:'mission',diagnostico:'monitor','nilo escritorio':'pet','juegos':'games','3d':'thermal',
  })){
    await input.fill(q)
    await expect(page.getByTestId('palette-list').getByRole('option').first(),q).toHaveAttribute('data-testid','palette-go-'+id)
  }
  await input.fill('caja negra')
  await input.press('Enter')
  await expect(page).toHaveURL(/[?&]forge=box/)
  await expect(page.getByTestId('flight-freeze')).toBeVisible()
  await page.keyboard.press('Control+k')
  await input.fill('ir a ventilador')
  await input.press('Enter')
  await expect(page.getByTestId('page-fan')).toBeVisible()
  expect(sent).toEqual([])
})

test('arrow selection follows the visible item and empty results recover', async ({page})=>{
  await page.addInitScript(()=>localStorage.setItem('forge-setup-done','1'))
  await page.goto('/')
  await expect(page.getByTestId('device')).toBeVisible()
  await page.keyboard.press('Control+k')
  const input=page.getByTestId('palette-input')
  await input.fill('zzz-no-existe')
  await input.press('ArrowDown')
  await expect(page.getByTestId('palette-list')).toContainText('Sin resultados')
  await input.fill('')
  await input.press('ArrowUp')
  await expect(page.getByTestId('palette-go-credits')).toBeInViewport()
  await expect(page.getByTestId('palette-go-credits')).toHaveAttribute('aria-selected','true')
  await input.press('Enter')
  await expect(page).toHaveURL(/[?&]forge=credits/)
})

test('partially typed commands never write and a thermal intervention blocks the exact command', async ({page})=>{
  let writes=0
  await page.addInitScript(()=>localStorage.setItem('forge-setup-done','1'))
  await page.route('**/guardian',r=>r.fulfill({json:{throttling:true,tempThrottleC:84}}))
  await page.route('**/mode',r=>{
    if(r.request().method()==='POST')writes++
    return r.fulfill({json:{active:'windows',auto:false}})
  })
  await page.goto('/')
  await expect(page.getByTestId('device')).toBeVisible()
  await page.keyboard.press('Control+k')
  const input=page.getByTestId('palette-input')
  for(const bad of ['tdp 18%','brillo 25W']){
    await input.fill(bad)
    await expect(page.getByTestId('palette-list')).toContainText('Sin resultados')
  }
  await input.fill('mode ga')
  await input.press('Enter')
  await expect(input).toHaveValue('mode gaming')
  await input.press('Enter')
  await expect(page.getByTestId('palette')).toContainText('protección')
  expect(writes).toBe(0)
})
