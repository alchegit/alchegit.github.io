import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {parseData} from '../storyheaven/play/engine.mjs'
import {routeText} from '../storyheaven/play/branches.mjs'
import {readingUrl,slot,episodeId} from '../storyheaven/play/storage.mjs'
import {prepareChapter} from '../workers/storyheaven-codex-review-worker/src/interactive.mjs'

const read=name=>parseData(readFileSync('storyheaven/play/'+name+'.json','utf8'))
const cases=[['market',4,1],['beacon',4,1],['hunter',11,7],['hunter',15,1]]
const browser=await chromium.launch()
try{
  for(const [id,n,prior] of cases){
    const dir=id+'/v1/'
    const item=read(dir+'manifest'),ep=read(dir+'episode-'+n)
    const previous=read(dir+'episode-'+prior)
    const past=Object.keys(previous.routes)
    assert.equal(ep.payoffFrom,prior)
    const endings=Object.values(ep.routes)
    assert.equal(new Set(endings.flatMap(r=>Object.values(r.payoff).map(lines=>lines.join('')))).size,4)
    for(const r of endings){
      assert.deepEqual(Object.keys(r.payoff),past)
      assert.throws(()=>routeText(r,'unknown'),/missing_payoff/)
      assert.throws(()=>routeText({...r,payoffAfter:0},past[0]),/invalid_payoff_position/)
      for(const key of past){
        const lines=routeText(r,key)
        assert.deepEqual(lines.slice(r.payoffAfter,r.payoffAfter+r.payoff[key].length),r.payoff[key])
        assert.equal(lines.at(-1),r.text.at(-1))
      }
    }
    for(const [i,width] of [360,1280].entries()){
      const p=await browser.newPage({viewport:{width,height:800}})
      p.setDefaultTimeout(5000)
      const errors=[]
      p.on('pageerror',e=>errors.push(e.message))
      await p.route('https://**/*',r=>r.abort())
      const keys=item.chapters.slice(0,n-1).map(c=>Object.keys(c.choices)[0])
      keys[prior-1]=past[i]
      const url=readingUrl(item,n,'new',keys)
      const stateKey=slot({...item,storyId:episodeId(id,n,'new',keys,item.chapters)})
      const snapshot=()=>p.evaluate(k=>localStorage.getItem(k),stateKey)
      await p.goto('http://127.0.0.1:4173/storyheaven/play/'+url)
      await p.locator('#actions>button').nth(i).click()
      const line=(r,k)=>r.payoff[k][0]
      await p.locator('#text').getByText(line(endings[i],past[i]),{exact:true}).waitFor()
      assert.ok(!(await p.locator('#text').innerText()).includes(line(endings[i],past[1-i])))
      const saved=await snapshot()
      await p.locator('.past-choice').click()
      const panel=p.locator('#panel article')
      assert.ok((await panel.innerText()).includes(line(endings[i],past[1-i])))
      assert.ok(!(await panel.innerText()).includes(line(endings[i],past[i])))
      await p.getByRole('button',{name:'지금 경로'}).click()
      await panel.getByText(previous.routes[past[i]].label,{exact:true}).waitFor()
      assert.ok((await panel.innerText()).includes(line(endings[i],past[i])))
      assert.ok(await p.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth))
      if(width===360)await p.screenshot({path:'test-results/payoff-'+id+'-'+n+'.png'})
      await p.keyboard.press('Escape')
      await p.locator('.paths button').first().click()
      await panel.getByText(line(endings[1-i],past[i]),{exact:true}).waitFor()
      await p.keyboard.press('Escape')
      assert.equal(await snapshot(),saved)
      await p.reload()
      await p.locator('#text').getByText(line(endings[i],past[i]),{exact:true}).waitFor()
      if(n===11){
        const route=endings[i],index=route.payoffAfter+2
        await p.addInitScript(([k,index])=>{
          const s=JSON.parse(localStorage.getItem(k))
          localStorage.setItem(k+':position',JSON.stringify({index,run:s.runId,node:s.nodeId,offset:99}))
        },[stateKey,index])
        await p.reload()
        await p.waitForFunction(()=>scrollY>100)
        const anchor=await p.locator('#text').getByText(route.text[index],{exact:true}).first().boundingBox()
        assert.ok(Math.abs(anchor.y-99)<3)
      }
      assert.deepEqual(errors,[])
      await p.close()
    }
    console.log(id,prior,'->',n,'all four paths, comparison and saved route OK')
  }
  for(const id of ['market','beacon']){
    const previous=read(id+'/v1/episode-5')
    const parts=Array(4).fill(previous)
    const model=await prepareChapter('storyheaven/play',{job:{id,released:5,parts:4},parts})
    assert.equal(model.schema.properties.payoffFrom.enum[0],1)
    assert.deepEqual(Object.keys(JSON.parse(model.prompt.split('\n').at(-1)).historySource),Object.keys(read(id+'/v1/episode-1').routes))
  }
}finally{await browser.close()}
