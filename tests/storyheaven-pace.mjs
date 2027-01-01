import assert from 'node:assert/strict'
import fs from 'node:fs'
import {chromium} from 'playwright'
import {validate} from '../storyheaven/play/engine.mjs'

const read=name=>JSON.parse(fs.readFileSync('storyheaven/play/hunter/v1/'+name+'.json'))
const draft=read('story'),source=structuredClone(draft),original=read('original')
const variants={}
for(const [key,paragraphs] of Object.entries(original)){
  variants[key]=draft.scenes[key].blocks.map(b=>b.text)
  source.scenes[key].blocks=paragraphs.map(text=>({type:'paragraph',text}))
}
assert.deepEqual(Object.keys(variants),['gym','sky'])
for(const [key,paragraphs] of Object.entries(variants)){
  assert.ok(paragraphs.join('').length<source.scenes[key].blocks.map(b=>b.text).join('').length)
}
const routes=s=>validate(s).map(p=>[p.choices,p.ending])
assert.deepEqual(routes(draft),routes(source))
const url='http://127.0.0.1:4173/storyheaven/play/?id=hunter&compare='
const browser=await chromium.launch()
try{
  for(const width of [320,390,1280]){
    const page=await browser.newPage({viewport:{width,height:810}})
    page.setDefaultTimeout(4000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto(url+'gym')
    const storage=()=>page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))
    await page.evaluate(()=>localStorage.setItem('storyheaven:interactive:hunter:v1','original-save'))
    const before=await storage()
    const tab=name=>page.locator('.comparison').getByText(name,{exact:true}).click()
    const first=page.locator('#text .paragraph').first()
    for(const key of ['gym','sky']){
      await page.goto(url+key)
      assert.equal(await first.innerText(),variants[key][0])
      await page.evaluate(()=>scrollTo(0,850))
      await tab('원본')
      assert.equal(await first.innerText(),source.scenes[key].blocks[0].text)
      await tab('개선본')
      assert.equal(await page.evaluate(()=>scrollY),850)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      if(width===390)await page.screenshot({path:'test-results/pace-'+key+'.png'})
      for(const i of [0,0]){
        await page.waitForTimeout(320)
        await page.locator('#actions>button').nth(i).click()
      }
      await page.locator('#actions h2').waitFor()
      await page.waitForTimeout(320)
      await tab(key==='gym'?'옥상':'체육관')
      assert.equal(await first.innerText(),variants[key==='gym'?'sky':'gym'][0])
      await tab('처음')
      assert.equal(await first.innerText(),source.scenes.start.blocks[0].text)
    }
    assert.equal(await storage(),before)
    assert.deepEqual(errors,[])
    await page.close()
  }
}finally{await browser.close()}
console.log('Preview routes, editions, scroll and storage isolation passed')
