const {chromium}=require('playwright'),path=require('path'),fs=require('fs'),{pathToFileURL}=require('url')
const dir='docs/ux/r0-r1/'
fs.mkdirSync('artifacts',{recursive:true})
;(async()=>{const b=await chromium.launch();try{
const p=await b.newPage({reducedMotion:'reduce'});p.setDefaultTimeout(3000)
p.on('pageerror',e=>{console.log('error',e.message);process.exitCode=1})
await p.goto(pathToFileURL(path.resolve(dir,'Forge.html')).href)
for(const width of [1120,1280,360,320,430,431,480,640,695,696,768,820,821,900,970,971,1024,1049,1050,1179,1180,1440,1920]){
 await p.setViewportSize({width,height:width<600?760:width===1120?804:width===1280?864:width===1920?1080:800})
 for(let i=0;i<3;i++){
 await p.locator('[data-choice]').nth(i).click()
 const k='ABC'[i]
 const issues=await p.evaluate(()=>[document.body,...document.querySelectorAll('main,button,.numbers,.sectionhead,.profiles,.power,nav,.adjust,.slider,.corebox,.metric')].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+3).map(e=>[e.className,e.scrollWidth-e.clientWidth]))
 if(issues.length)console.log(width,k,JSON.stringify(issues))
 if([1120,1280,360,768,1920].includes(width))await p.locator('#app').screenshot({path:(width===1120?dir:'artifacts/')+k+'-'+width+'.png'})
 }}
for(const width of [360,768,1120]){
 await p.setViewportSize({width,height:804})
 for(let i=0;i<3;i++){
 await p.locator('[data-choice]').nth(i).click()
 await p.locator('[data-preset="2"]').click()
 await p.locator('[data-step="1"]').click()
 if(!/19/.test(await p.locator('output').innerText()))throw Error('tdp')
 await p.keyboard.press('Control+k')
 await p.locator('input[type=search]').fill('temperatura')
 await p.locator('dialog [data-tool="12"]').waitFor()
 if(width===1120)await p.screenshot({path:'artifacts/r1-search-'+i+'.png'})
 await p.keyboard.press('Escape')
 for(let g=1;g<=7;g++){
 if(width<=820)await p.locator('.burger').click()
 await p.locator((width<=820?'dialog ':'nav ')+'[data-group="'+g+'"]').click()
 if(!await p.locator('.collection').isVisible())throw Error('section')
 if(width===1120&&g===3)await p.screenshot({path:'artifacts/r1-group-'+i+'.png'})
 }
 await p.keyboard.press('Escape')
 await p.locator('[data-panel=stars]').click()
 await p.locator('[data-star="9"]').click()
 await p.locator('[data-star="10"]').click()
 await p.keyboard.press('Escape')
 await p.locator('.favs [data-tool="10"]').waitFor()
 await p.locator('[data-panel=stars]').click()
 await p.locator('[data-star="10"]').click()
 await p.locator('[data-star="9"]').click()
 await p.keyboard.press('Escape')
 }}
await p.locator('[data-choice="2"]').click()
const r=await p.locator('.dial').boundingBox()
await p.mouse.click(r.x+r.width*.5,r.y+r.height*.07)
if(!/23/.test(await p.locator('output').innerText()))throw Error('dial')
console.log('done')
}finally{await b.close()}})()