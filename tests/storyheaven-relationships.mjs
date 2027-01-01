import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {parseData} from '../storyheaven/play/engine.mjs'
import {decisionText} from '../storyheaven/play/branches.mjs'
import {readingUrl,slot,episodeId} from '../storyheaven/play/storage.mjs'

const root='http://127.0.0.1:4173/storyheaven/play/'
const browser=await chromium.launch()
try{
  for(const [id,n,actor] of [['hunter',15,'찬우'],['market',5,'연백'],['beacon',5,'넬']]){
    const read=file=>parseData(readFileSync('storyheaven/play/'+id+'/v1/'+file+'.json','utf8'))
    const item=read('manifest'),chapter=read('episode-'+n)
    const {firstFrom,secondFrom,after,scenes,actor:name}=chapter.relationship
    assert.equal(name,actor)
    const first=Object.keys(item.chapters[firstFrom-1].choices)
    const second=Object.keys(item.chapters[secondFrom-1].choices)
    assert.deepEqual(Object.keys(scenes),first)
    const variants=Object.values(scenes).flatMap(row=>Object.values(row))
    assert.equal(new Set(variants.map(lines=>lines.join(''))).size,4)
    assert.throws(()=>decisionText(chapter,'invalid',second[0]),/invalid_relationship/)
    for(const a of first)for(const b of second){
      const lines=decisionText(chapter,a,b)
      assert.deepEqual(lines,[...chapter.decision.slice(0,after),...scenes[a][b],...chapter.decision.slice(after)])
      const width=a===first[0]?360:1280
      const p=await browser.newPage({viewport:{width,height:800}})
      const errors=[]
      p.on('pageerror',e=>errors.push(e.message))
      p.setDefaultTimeout(4000)
      await p.route('https://**/*',r=>r.abort())
      const keys=item.chapters.slice(0,n-1).map(ch=>Object.keys(ch.choices)[0])
      keys[firstFrom-1]=a
      keys[secondFrom-1]=b
      const stateKey=slot({...item,storyId:episodeId(id,n,'new',keys,item.chapters)})
      const snapshot=()=>p.evaluate(([key,base])=>[key,base+':reading',base+':trail:new'].map(k=>localStorage.getItem(k)),[stateKey,slot(item)])
      await p.goto(root+readingUrl(item,n,'new',keys))
      await p.locator('article h1').waitFor()
      const intro=await p.locator('#text').innerText()
      for(const text of variants)assert.equal(intro.includes(text.join('\n\n'))||text.every(t=>intro.includes(t)),text===scenes[a][b])
      assert.equal(await p.locator('.relationship-choice').count(),0)
      if(id==='hunter'&&a===first[0]&&b===second[0]){
        const index=await p.locator('#text>div').evaluateAll((nodes,line)=>nodes.findIndex(node=>node.textContent===line),chapter.decision[after])
        await p.addInitScript(([k,index])=>{
          const s=JSON.parse(localStorage.getItem(k))
          if(!s.completed)localStorage.setItem(k+':position',JSON.stringify({run:s.runId,node:s.nodeId,index,offset:120,payoff:1}))
        },[stateKey,index-scenes[a][b].length])
        await p.reload()
        await p.waitForFunction(()=>scrollY>100)
        assert.ok(Math.abs((await p.locator('#text>div').nth(index).boundingBox()).y-120)<3)
      }
      await p.locator('#actions>button').nth(second.indexOf(b)).click()
      const open=p.locator('.relationship-choice')
      await p.locator('#text .reading-end').scrollIntoViewIfNeeded()
      await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).finished,slot(item)+':reading')
      const saved=await snapshot()
      await open.click()
      const controls=p.locator('.relationship-options')
      const article=p.locator('#panel article')
      assert.equal(await controls.first().locator('[aria-pressed=true]').getAttribute('value'),a)
      assert.equal(await controls.last().locator('[aria-pressed=true]').getAttribute('value'),b)
      for(const x of first)for(const y of second){
        await controls.first().locator('button[value="'+x+'"]').click()
        await controls.last().locator('button[value="'+y+'"]').click()
        assert.deepEqual(await article.locator('.paragraph').allTextContents(),scenes[x][y])
      }
      if(width===360&&b===second[0])await p.screenshot({path:'test-results/bond-'+id+'.png'})
      assert.ok(await p.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth))
      const reset=p.getByRole('button',{name:'내 선택으로 보기'})
      if(await reset.isEnabled())await reset.click()
      assert.deepEqual(await article.locator('.paragraph').allTextContents(),scenes[a][b])
      await p.keyboard.press('Escape')
      assert.deepEqual(await snapshot(),saved)
      await p.reload()
      await open.waitFor()
      assert.deepEqual(errors,[])
      await p.close()
    }
    console.log(id,actor,'four histories and non-destructive comparison passed')
  }
}finally{await browser.close()}
