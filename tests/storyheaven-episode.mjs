import assert from 'node:assert/strict'
import fs from 'node:fs'
import {chromium} from 'playwright'
import {parseData,validate,initial,advance} from '../storyheaven/play/engine.mjs'
import {slot} from '../storyheaven/play/storage.mjs'
import {randomUUID} from 'node:crypto'

const load=name=>parseData(fs.readFileSync('storyheaven/play/hunter/v1/'+name+'.json','utf8'))
const book=load('story'),episode=load('episode-1'),key=slot(book.meta)
const second=load('episode-2')
const third=load('episode-3')
assert.ok(third.opening.bell.includes('“나 코로는 밥 못 먹어.”'))
assert.ok(third.opening.bell.includes('“그럼 입 좀 벌려 봐요.”'))
const root='http://127.0.0.1:4173/storyheaven/play/?id=hunter'
const browser=await chromium.launch()
try{
  const page=await browser.newPage({viewport:{width:360,height:820}})
  page.setDefaultTimeout(4000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.goto(root+'&episode=3')
  await page.getByText('요금통을 뜯은 도윤').click()
  await page.getByText('운전대를 잡은 도윤').click()
  await page.getByText(third.approach.new[0],{exact:true}).waitFor()
  await page.goto(root+'&episode=2')
  await page.getByText(second.opening.fare[0],{exact:true}).waitFor()
  await page.goto(root+'&episode=2&from=wheel-test&via=invalid')
  await page.getByText('정류장을 옮긴 도윤').waitFor()
  await page.goto(root+'&episode=1')
  await page.getByText(episode.approach.new[0],{exact:true}).waitFor()
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),null)
  for(const route of validate(book)){
    let state=initial(book.graph,randomUUID())
    for(const choiceId of route.choices)state=advance(book,state,{choiceId,from:state.nodeId,seq:state.seq})
    const snapshot=JSON.stringify(state)
    await page.evaluate(([k,v])=>localStorage.setItem(k,v),[key,snapshot])
    await page.goto(root)
    await page.locator('.episode-link').click()
    await page.getByText(episode.approach[route.ending][0],{exact:true}).waitFor()
    assert.equal(await page.locator('h1').textContent(),episode.title)
    for(const [via,outcome] of Object.entries(episode.routes)){
      await page.getByText(outcome.label).click()
      await page.getByRole('heading',{name:outcome.title,exact:true}).waitFor()
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      await page.reload()
      await page.getByRole('heading',{name:outcome.title,exact:true}).waitFor()
      const firstUrl=page.url()
      await page.locator('.episode-link').click()
      for(const line of [second.opening[via][0],second.approach[route.ending][0],second.clue[via][0]])
        await page.getByText(line,{exact:true}).waitFor()
      for(const [branch,ending] of Object.entries(second.routes)){
        await page.getByText(ending.label).click()
        await page.getByRole('heading',{name:ending.title,exact:true}).waitFor()
        await page.reload()
        await page.getByRole('heading',{name:ending.title,exact:true}).waitFor()
        const secondUrl=page.url()
        await page.locator('.episode-link').click()
        for(const line of [third.opening[branch][0],third.approach[route.ending][0],third.clue[via][0]])
          await page.getByText(line,{exact:true}).waitFor()
        const img=page.locator('#text img')
        await img.evaluate(el=>el.decode())
        assert.ok((await img.getAttribute('src')).endsWith(third.illustrations[branch].src))
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
        if(route.ending==='pillar'&&via==='stop')await page.screenshot({path:'test-results/episode3-'+branch+'.png'})
        for(const final of Object.values(third.routes)){
          await page.getByText(final.label).click()
          await page.getByRole('heading',{name:final.title,exact:true}).waitFor()
          await page.reload()
          await page.getByRole('heading',{name:final.title,exact:true}).waitFor()
        }
        await page.goto(secondUrl)
        await page.getByRole('heading',{name:ending.title,exact:true}).waitFor()
      }
      await page.goto(firstUrl)
      await page.getByRole('heading',{name:outcome.title,exact:true}).waitFor()
    }
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),snapshot)
  }
  assert.deepEqual(errors,[])
  console.log('64 paths, branch illustrations, direct entry, reload and save isolation passed')
}finally{await browser.close()}
