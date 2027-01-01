import assert from 'node:assert/strict'
import fs from 'node:fs'
import {chromium} from 'playwright'
import {parseData,validate} from '../storyheaven/play/engine.mjs'
import {episodeId} from '../storyheaven/play/storage.mjs'
import {routeText} from '../storyheaven/play/branches.mjs'
import {createTrial} from '../tools/story/demand-trial.mjs'
import {prepareChapter} from '../workers/storyheaven-codex-review-worker/src/interactive.mjs'

const root='storyheaven/play'
const read=file=>parseData(fs.readFileSync(root+'/'+file+'.json','utf8'))
const books=['market','beacon'].map(id=>read('catalog').find(b=>b.storyId===id))
const {service}=createTrial()
for(const book of books){
  const id=book.storyId,dir=id+'/v1/'
  assert.deepEqual(book,read(dir+'manifest'))
  assert.ok(book.requests)
  assert.equal(book.episodeCount,5)
  assert.equal(book.chapters.length,5)
  const prologue=read(dir+'story')
  let paths=validate(prologue).map(p=>[p.ending])
  for(const [i,ch] of book.chapters.entries()){
    const ep=read(dir+'episode-'+(i+1))
    assert.equal(ep.title,(i+1)+'화. '+ch.title)
    assert.equal(Object.keys(ep.routes).length,2)
    assert.deepEqual(Object.fromEntries(Object.entries(ep.routes).map(([key,r])=>[key,r.title])),ch.choices)
    if(!i)assert.ok(ep.previous.new.length)
    const slots=new Set()
    paths=paths.flatMap(path=>{
      slots.add(episodeId(id,i+1,path[0],path.slice(1),book.chapters))
      const text=[...ep.opening,...ep.previous[path.at(-1)],...ep.turn]
      if(ep.clue)text.push(...ep.clue[path[ep.clueFrom]],...ep.bridge,...ep.decision)
      return Object.entries(ep.routes).map(([key,r])=>{
        const lines=[...text,...routeText(r,path[ep.payoffFrom])]
        assert.ok(lines.every(line=>typeof line==='string'&&line.trim()))
        assert.ok(lines.join('').length>750)
        return [...path,key]
      })
    })
    assert.equal(slots.size,paths.length/2)
  }
  assert.equal(paths.length,64)
  const worker=await prepareChapter(root,{job:{id,released:5,parts:0},parts:[]})
  for(const n of [3,5])for(const k of Object.keys(book.chapters[n-1].choices))assert.ok(worker.prompt.includes('"'+k+'"'))
  await service.manage(id,{released:5,action:'register',target:5})
  console.log(id,paths.length,'paths and next batch prompt OK')
}
const browser=await chromium.launch()
const base='http://127.0.0.1:4173/storyheaven/'
try{
  for(const width of [390,1280]){
    const p=await browser.newPage({viewport:{width,height:850}})
    p.setDefaultTimeout(5000)
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    await p.route('https://**/*',route=>route.abort())
    await p.goto(base)
    const grid=p.locator('.choice-library')
    await grid.scrollIntoViewIfNeeded()
    await grid.locator('img').evaluateAll(images=>Promise.all(images.map(img=>img.decode())))
    await grid.screenshot({path:'test-results/choice-library-'+width+'.png'})
    const user='reader'+width
    await p.route('**/storyheaven/common.js',route=>route.fulfill({contentType:'text/javascript',body:`
      window.supabase={}
      window.StoryHeavenCommon={init(){},state:{session:{user:{id:'trial'}}},api:(path,opts)=>window.trial(path,opts?.body)}
    `}))
    await p.exposeFunction('trial',(path,body)=>body?service.request(path.split('/').at(-1),user,body):service.list(user))
    for(const book of books){
      const id=book.storyId
      await p.goto(base+'play/'+id+'/v1/')
      await p.locator('.episode-link').first().click()
      await p.locator('article img').evaluate(img=>img.decode())
      await p.screenshot({path:'test-results/'+id+'-'+width+'.png'})
      const index=width===390?0:1
      for(let n=0;n<=5;n++){
        await p.locator('#actions>button').nth(index).click()
        assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
        if(n<5){
          await p.locator('#actions .episode-link').click()
          const next=read(id+'/v1/episode-'+(n+1))
          await p.getByRole('heading',{name:next.title}).waitFor()
          const last=n?new URL(p.url()).searchParams.get('e'+n):new URL(p.url()).searchParams.get('from')
          assert.ok((await p.locator('article').innerText()).includes(next.previous[last][0]))
        }
      }
      await p.getByText('다음 5화 연재 요청하기',{exact:true}).click()
      await p.getByText('내 요청이 반영됐습니다.').waitFor()
      await p.reload()
      await p.getByText('연재 요청 취소',{exact:true}).waitFor()
      await p.getByText('다른 선택 · ',{exact:false}).first().click()
      await p.getByRole('button',{name:'원래 장면으로 돌아가기'}).click()
      await p.getByText('내 요청이 반영됐습니다.').waitFor()
      await p.getByText('프롤로그로 돌아가기').click()
      await p.locator('#actions .episode-link').waitFor()
      assert.equal(new URL(p.url()).searchParams.get('id'),id)
    }
    assert.deepEqual(errors,[])
    await p.close()
  }
  for(const row of await service.list()){
    assert.equal(row.count,2)
    for(const name of ['a','b','c'])await service.request(row.id,name,{released:5,requested:true})
  }
  const jobs=await service.list()
  assert.ok(jobs.length===2&&jobs.every(row=>row.phase==='queued'&&row.count===5))
  console.log('Independent pilot requests, repeat reading and mobile/desktop flows OK')
}finally{await browser.close()}
