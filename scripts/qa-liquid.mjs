// Local-only visual review. Requires the Vite server on 5196 built against the mock on 8798.
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
const out = 'artifacts/liquid-review'
mkdirSync(out, { recursive: true })
const pages = ['dashboard','power','fan','hardware','display','profiles','games','monitor','sessions','system','settings','alerts']
const browser = await chromium.launch()
const errors = [], results = []
async function scan(width, height, theme, scale = 'normal', routes=pages, extra=false) {
  const tag = [width,theme,scale].join('-')
  const p = await browser.newPage({viewport:{width,height},locale:'es-MX',reducedMotion:'reduce',hasTouch:width<768})
  await p.route('**/*', r=>['127.0.0.1:5196','127.0.0.1:8798'].includes(new URL(r.request().url()).host) ? r.continue() : r.abort())
  p.setDefaultTimeout(6000)
  p.on('pageerror',e=>errors.push([tag,e.message]))
  await p.addInitScript(([theme,scale])=>{
    localStorage.setItem('forge-setup-done','1')
    localStorage.setItem('forge-theme',theme)
    localStorage.setItem('forge-textscale',scale)
  },[theme,scale])
  const capture=async(id,save=true)=>{
    await p.waitForTimeout(save ? 210 : 70)
    const state=await p.evaluate(()=>{
      const w=document.documentElement.clientWidth
      const outside=[...document.querySelectorAll('button,select,input,summary,a:not(.skip-link),.card')].filter(e=>{
        const r=e.getBoundingClientRect()
        return r.width>1 && (r.left < -1 || r.right > w+1)
      }).map(e=>e.dataset.testid||e.innerText?.slice(0,25)||e.tagName)
      return {overflow:document.documentElement.scrollWidth-w,outside,height:document.documentElement.scrollHeight,
        error:!!document.querySelector('[data-testid=panel-error]')}
    })
    if(state.overflow>1 || state.outside.length || state.error) errors.push([tag,id,state])
    results.push({width,height,theme,scale,id,state,save})
    if(save) await p.screenshot({path:out+'/'+tag+'-'+id+'.jpg',type:'jpeg',quality:84,fullPage:true,animations:'disabled'})
  }
  try {
    await p.goto('http://127.0.0.1:5196/',{waitUntil:'domcontentloaded'})
    await p.waitForSelector('.dc')
    await p.waitForResponse(r=>r.url().endsWith(':8798/telemetry'),{timeout:4000})
    for(const id of routes){
      await p.evaluate(id=>location.hash=id,id)
      await p.getByTestId('page-'+id).waitFor()
      await capture(id)
      if(extra && id==='dashboard'){
        await p.locator('[aria-controls=forge-more]').click()
        await capture('more')
        await p.keyboard.press('Escape')
        await p.keyboard.press('Control+k')
        await capture('palette')
        await p.keyboard.press('Escape')
        await p.locator('.dc-more summary').click()
        await capture('advanced')
      }
      if(extra && id==='games'){
        await p.locator('[data-testid^=games-card-]').first().click()
        await capture('game-editor')
      }
      if(extra && id==='sessions'){
        await p.locator('[data-testid^=session-open-]').first().click()
        await capture('detail')
      }
    }
    if(extra){
      await p.goto('http://127.0.0.1:5196/overlay.html')
      await p.waitForSelector('.qam')
      await capture('overlay')
    }
  } catch(e){errors.push([tag,e.message])} finally {await p.close()}
}
try {
 const pairs=process.argv.includes('--quick') ? [[360,460],[480,620]] : [[320,640],[360,460],[390,844],[480,620],[720,600],[768,1024],[1280,800],[1920,1080]]
 for (const [w,h] of pairs){
  await Promise.all(['light','dark'].map(theme=>scan(w,h,theme,'normal',pages,true)))
  console.log(w,results.length,errors.length)
 }
 if(!process.argv.includes('--quick')) {
  for(const w of [360,480,768])await scan(w,700,'light','large',pages,true)
  for(const w of [337,338,409,410,420,421,438,440,479,481,640,641,679,680,760,761,1099,1100]){
    await scan(w,720,'light','normal',['dashboard','power','games'])
  }
 }
} finally {
 await browser.close()
 writeFileSync(out+'/results.json',JSON.stringify({results,errors},null,2))
 console.log(JSON.stringify(errors.slice(0,8)))
 process.exitCode=errors.length ? 1:0
}
