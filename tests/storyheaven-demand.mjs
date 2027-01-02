import {createTrial} from '../tools/story/demand-trial.mjs'
import {choiceStatsService,loadChoiceCatalog} from '../workers/webtoon-oracle-api/src/choice-stats.mjs'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {interactiveBooks,prepareChapter,submitChapter} from '../workers/storyheaven-codex-review-worker/src/interactive.mjs'
import {chromium} from 'playwright'
import {stageBatch} from '../tools/story/stage-batch.mjs'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
const {db,service,transaction}=createTrial()
const choices=choiceStatsService({
  books:await loadChoiceCatalog(JSON.parse(readFileSync('storyheaven/play/catalog.json')),new URL('../storyheaven/play/',import.meta.url)),
  secret:'trial',publishedEpisode:service.publishedEpisode,withConnection:transaction,withTransaction:transaction
})
const id='hunter',released=15
assert.equal((await interactiveBooks('storyheaven/play')).filter(b=>b.released===5).length,2)
let reports=0
await submitChapter(async()=>{if(!reports++)throw Error('fetch failed')},new AbortController().signal)
assert.equal(reports,2)
const manage=(action,target)=>service.manage(id,{action,target,released})
const vote=(name,requested=true,notify=true)=>service.request(id,name,{released,requested,notify})
assert.equal((await manage('register')).goal,15)
await assert.rejects(manage('goal',0),/invalid_goal/)
await assert.rejects(vote(null),/invalid_request/)
await manage('goal',3)
await Promise.all(Array.from({length:12},()=>vote('a')))
assert.equal((await service.list('a'))[0].count,1)
assert.equal((await vote('a',false)).count,0)
await vote('a',true,false)
await vote('b')
await service.record(id,'b',{episode:15,event:'start'})
await service.record(id,'b',{episode:15,event:'finish',seconds:82})
await service.record(id,'b',{episode:15,event:'replay'})
const [stats]=await service.metrics(id,released)
assert.equal(stats.READERS,1)
assert.equal(stats.FINISHED,1)
assert.equal(stats.SUPPORTERS,1)
assert.equal(stats.REPLAYS,1)
assert.equal(stats.SECONDS,82)
const last=await Promise.allSettled([vote('c'),vote('d')])
assert.equal(last.filter(x=>x.status==='fulfilled').length,1)
assert.equal((await service.list())[0].phase,'queued')
assert.equal((await vote('c')).count,3)
await assert.rejects(vote('a',false),/round_closed/)
await manage('pause')
assert.equal(await service.claim(),null)
await manage('resume')
const [job,duplicate]=await Promise.all([service.claim(),service.claim()])
assert.equal((await service.heartbeat(job)).renewed,true)
assert.equal(duplicate,null)
await manage('pause')
await assert.rejects(service.heartbeat(job),/lease_mismatch/)
await assert.rejects(service.finish({...job,reason:'stopped'}),/claim_expired/)
await manage('resume')
db.exec("update storyheaven_serial_runtime set paused='Y'")
await assert.rejects(service.claim(),/serial_system_paused/)
db.exec("update storyheaven_serial_runtime set paused='N'")
const expired=await service.claim()
await service.interrupt()
await assert.rejects(service.finish({...expired,reason:'stale'}),/claim_expired/)
const timedOut=await service.claim()
db.exec("update sh_story_rounds set lease_until=1")
const renewed=await service.claim()
await assert.rejects(service.finish({...timedOut,reason:'stale'}),/claim_expired/)
await service.finish({...renewed,reason:'connection failed'})
assert.equal((await service.list(null,true))[0].reason,'connection failed')
await manage('resume')
for(let n=16;n<=20;n++){
  const next=await service.claim()
  assert.equal(next.parts,n-16)
  const part=JSON.parse(readFileSync('storyheaven/play/hunter/v1/episode-13.json'))
  const parts=await service.drafts(id,released)
  const model=await prepareChapter('storyheaven/play',{job:next,parts})
  await assert.rejects(service.finish({...next,part}),/invalid_title/)
  part.title=n+'화. 테스트'
  assert.throws(()=>model.validate(part))
  const get=no=>no>released?parts[no-released-1]:JSON.parse(readFileSync('storyheaven/play/hunter/v1/episode-'+no+'.json'))
  const link=(prior,value)=>Object.fromEntries(Object.keys(get(prior).routes).map((key,i)=>[key,Object.values(value)[i]]))
  part.previous=link(n-1,part.previous)
  part.clueFrom=n-3
  part.clue=link(n-3,part.clue)
  assert.throws(()=>model.validate(part),/invalid_route_teaser/)
  const [a,b]=Object.values(part.routes)
  a.teaser='기관실 문 안쪽에 누군가 내 이름을 새겼다.'
  b.teaser='빨간 실을 당겼더니 반대쪽에서 대답이 왔다.'
  if(n===17||n===20){
    const prior=n===17?12:11
    assert.equal(model.schema.properties.payoffFrom.enum[0],prior)
    assert.throws(()=>model.validate(part),/invalid_payoff/)
    part.payoffFrom=prior
    for(const [key,route] of Object.entries(part.routes)){
      route.payoffAfter=1
      route.payoff=Object.fromEntries(Object.keys(get(prior).routes).map(k=>[k,[prior+'화 단서 '+k,'현재 행동 '+key]]))
    }
    const same=structuredClone(part)
    Object.values(same.routes)[1].payoff=a.payoff
    assert.throws(()=>model.validate(same),/repeated_payoff/)
    const missing=structuredClone(part)
    delete Object.values(missing.routes)[0].payoff[Object.keys(a.payoff)[0]]
    assert.throws(()=>model.validate(missing),/invalid_payoff/)
    await assert.rejects(service.finish({...next,part:missing}),/invalid_payoff/)
  }else assert.equal(model.schema.properties.payoffFrom,undefined)
  if(n===19){
    const input=JSON.parse(model.prompt.split('\n').at(-1))
    assert.equal(input.shape.relationship.firstFrom,15)
    assert.equal(input.shape.relationship.secondFrom,17)
    assert.ok(input.firstSource.ticket.label&&input.secondSource.cab.label)
    assert.throws(()=>model.validate(part),/invalid_relationship/)
    const bond=part.relationship=input.shape.relationship
    bond.actor='찬우'
    for(const [first,row] of Object.entries(bond.scenes))for(const second of Object.keys(row))
      row[second]=['첫 번째 선택 '+first,'찬우의 반응 '+second]
    for(const [change,reason] of [
      [r=>delete r.scenes.ticket.line,/invalid_relationship/],
      [r=>{r.scenes.ticket.line=r.scenes.family.line},/repeated_relationship/],
      [r=>{r.after=999},/invalid_relationship/]
    ]){
      const bad=structuredClone(part)
      change(bad.relationship)
      assert.throws(()=>model.validate(bad),reason)
      await assert.rejects(service.finish({...next,part:bad}),reason)
    }
  }else assert.equal(model.schema.properties.relationship,undefined)
  if(n===20){
    const s=model.schema.properties.special.properties
    assert.deepEqual(s.requires.items.properties.episode.enum,[16,17,19])
    assert.throws(()=>model.validate(part),/invalid_special/)
    part.special={
      label:'기관실 열쇠를 돌려준다',title:'마지막 손님',lead:'차장이 손바닥을 내밀었다.',
      requires:[16,17,19].map((episode,i)=>({episode,choice:i?'line':'cab',hint:'당시의 열쇠 '+episode})),
      continuesAs:'line',text:['첫 문단','다음 문단','반전','대가','마지막 문단']
    }
    for(const change of [s=>s.requires.pop(),s=>s.continuesAs='other',s=>s.requires[0].episode=14]){
      const bad=structuredClone(part)
      change(bad.special)
      assert.throws(()=>model.validate(bad),/invalid_special/)
      await assert.rejects(service.finish({...next,part:bad}),/invalid_special/)
    }
    assert.throws(()=>model.validate({...part,special:{...part.special,text:a.text}}),/duplicate_special/)
  }else assert.equal(model.schema.properties.special,undefined)
  const repeated=structuredClone(part)
  Object.values(repeated.routes)[1].text.push(...a.text.slice(-2))
  assert.throws(()=>model.validate(repeated),/repeated_route_ending/)
  assert.deepEqual(model.schema.properties.previous.required,Object.keys(part.previous))
  assert.throws(()=>model.validate({...part,time:'  '}),/invalid_continuity/)
  assert.throws(()=>model.validate({...part,routes:{}}),/invalid_routes/)
  await service.finish({...next,part:model.validate(part)})
}
const reviewed=await service.drafts(id,released)
assert.equal(reviewed.length,5)
const dest=path.join(mkdtempSync(path.join(tmpdir(),'sh-stage-')),'play')
assert.throws(()=>stageBatch('storyheaven/play',id,reviewed.slice(1),dest),/five_parts_required/)
assert.equal(stageBatch('storyheaven/play',id,reviewed,dest).episodeCount,20)
assert.equal(JSON.parse(readFileSync(path.join(dest,'hunter/v1/episode-20.json'))).title,'20화. 테스트')
assert.equal(JSON.parse(readFileSync(path.join(dest,'hunter/v1/episode-20.json'))).payoffFrom,11)
assert.deepEqual(JSON.parse(readFileSync(path.join(dest,'hunter/v1/episode-20.json'))).special,reviewed[4].special)
assert.deepEqual(JSON.parse(readFileSync(path.join(dest,'hunter/v1/episode-19.json'))).relationship,reviewed[3].relationship)
assert.equal((await service.list())[0].phase,'review')
assert.deepEqual(await service.publications(),[])
await assert.rejects(service.publishedEpisode(id,16),/unknown_episode/)
const future={id,episode:16,version:1,fork:'bus',size:2}
await assert.rejects(choices.summary(future),/unknown_episode/)
await assert.rejects(choices.record(future,'early',{consent:true,choice:'take_cab'}),/unknown_episode/)
assert.deepEqual((await choices.report(id,1,20)).groups,[])
const beforeRevision=await service.review(id,released)
await assert.rejects(manage('published'),/review_changed/)
assert.equal(await service.claim(),null)
await assert.rejects(service.manage(id,{released,action:'revise',from:15}),/invalid_episode/)
const redo=await service.manage(id,{released,action:'revise',from:20})
assert.equal(redo.parts,4)
assert.equal(db.prepare('select count(*) n from sh_story_revisions').get().n,1)
const revision={...reviewed[4],title:'20화. 다시 쓴 원고'}
await service.finish({...await service.claim(),part:revision})
const approve=reviewKey=>service.manage(id,{released,action:'published',target:7,reviewKey})
await assert.rejects(approve(beforeRevision.reviewKey),/review_changed/)
const {reviewKey}=await service.review(id,released)
const replaceLast=part=>db.prepare('update sh_story_parts set manuscript=? where episode_no=20').run(JSON.stringify(part))
replaceLast({...revision,previous:{wrong:['앞'],key:['뒤']}})
await assert.rejects(approve((await service.review(id,released)).reviewKey),e=>e.details?.[0].episode===20)
replaceLast({...revision,payoffFrom:10})
await assert.rejects(approve((await service.review(id,released)).reviewKey),e=>e.details?.[0].episode===20)
const badSpecial=structuredClone(revision)
badSpecial.special.requires[1].choice='unknown'
replaceLast(badSpecial)
await assert.rejects(approve((await service.review(id,released)).reviewKey),e=>e.details?.[0].episode===20)
replaceLast(revision)
const replaceBond=part=>db.prepare('update sh_story_parts set manuscript=? where episode_no=19').run(JSON.stringify(part))
const wrongSource=structuredClone(reviewed[3])
wrongSource.relationship.firstFrom=12
replaceBond(wrongSource)
await assert.rejects(approve((await service.review(id,released)).reviewKey),e=>e.details?.[0].episode===19)
replaceBond(reviewed[3])
db.exec("update storyheaven_serial_runtime set paused='Y'")
await assert.rejects(approve(reviewKey),/serial_system_paused/)
db.exec("update storyheaven_serial_runtime set paused='N'")
assert.deepEqual(await service.publications(),[])
const attempts=await Promise.allSettled([approve(reviewKey),approve(reviewKey)])
assert.equal(attempts.filter(a=>a.status==='fulfilled').length,1)
const opened=attempts.find(a=>a.status==='fulfilled').value
assert.equal(opened.goal,7)
const publications=await service.publications()
assert.equal(publications[0].chapters.length,5)
assert.ok(!JSON.stringify(publications).includes('opening'))
const publicEpisode=await service.publishedEpisode(id,16)
assert.deepEqual(await choices.summary(future),{ready:false,minimum:5})
assert.equal((await choices.record(future,'member',{consent:true,choice:'take_cab'})).accepted,true)
assert.equal((await choices.record({...future,episode:20,size:3},'member',{consent:true,choice:'take_hidden'})).accepted,true)
for(let i=0;i<4;i++)await choices.record(future,'test'+i,{consent:true,choice:'take_line'})
assert.deepEqual((await choices.report(id,1,15)).groups,[])
const [newGroup]=(await choices.report(id,1,20)).groups
assert.equal(newGroup.episode,16)
assert.deepEqual(newGroup.counts,{take_cab:1,take_line:4})
assert.equal(publicEpisode.title,reviewed[0].title)
assert.equal(Object.values(publicEpisode.routes)[0].teaser,Object.values(reviewed[0].routes)[0].teaser)
assert.equal((await service.publishedEpisode(id,20)).title,revision.title)
const lastPart=await service.publishedEpisode(id,20)
assert.equal(lastPart.payoffFrom,11)
assert.deepEqual((await service.publishedEpisode(id,19)).relationship,reviewed[3].relationship)
assert.deepEqual(lastPart.routes,revision.routes)
assert.deepEqual(lastPart.special,revision.special)
await assert.rejects(service.publishedEpisode(id,21),/unknown_episode/)
assert.equal(opened.released,20)
assert.equal(opened.count,0)
assert.equal((await service.list('a')).length,1)
assert.equal((await service.list('b')).length,2)
await vote('b',true,false)
assert.equal((await service.list('b')).length,1)
await service.request(id,'b',{released:20,requested:true})
assert.equal((await service.manage(id,{released:20,action:'goal',target:1})).phase,'queued')
const nextBatch=await service.claim()
const previous=await service.previousBatch(id,20)
const nextPrompt=await prepareChapter('storyheaven/play',{job:nextBatch,previous,parts:[]})
assert.ok(nextPrompt.prompt.includes(revision.title))
assert.equal(nextPrompt.schema.properties.clueFrom.enum[0],18)
const afterRestart=await prepareChapter('storyheaven/play',{job:{...nextBatch,parts:3},previous,parts:reviewed.slice(0,3)})
const bondInput=JSON.parse(afterRestart.prompt.split('\n').at(-1))
assert.equal(bondInput.shape.relationship.firstFrom,20)
assert.equal(bondInput.shape.relationship.secondFrom,22)
assert.deepEqual(bondInput.firstSource.cab.text,revision.routes.cab.text)
for(const size of [1,4]){
  const later=await prepareChapter('storyheaven/play',{job:{...nextBatch,parts:size},previous,parts:reviewed.slice(0,size)})
  const data=JSON.parse(later.prompt.split('\n').at(-1))
  assert.equal(data.shape.payoffFrom,size===1?17:16)
  assert.deepEqual(data.historySource.cab.text,reviewed[size===1?1:0].routes.cab.text)
}
await service.manage(id,{released:20,action:'end'})
assert.equal(await service.claim(),null)
console.log('Demand transactions, duplicate requests, queue, pause, lease, review and rollover passed')

db.exec('delete from sh_story_parts;delete from sh_story_requests;delete from sh_story_rounds')
await manage('register',2)
const browser=await chromium.launch()
try{
  const p=await browser.newPage({viewport:{width:390,height:844}})
  p.setDefaultTimeout(4000)
  const root='http://127.0.0.1:4173/storyheaven/play/?id=hunter&episode=15'
  await p.addInitScript(()=>{
    const session={user:{id:'reader'},access_token:'test-only'}
    window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session}}),onAuthStateChange(){}}})}
  })
  const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'POST,GET,OPTIONS'}
  let offline=false
  await p.route('https://**/*',async route=>{
    const req=route.request()
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204})
    if(req.url().endsWith('/profile'))return route.fulfill({headers,json:{profile:{}}})
    if(offline)return route.abort()
    const user=req.headers().authorization==='Bearer test-only'?'reader':null
    const json=req.method()==='POST'?await service.request(id,user,req.postDataJSON()):await service.list(user)
    await route.fulfill({headers,json})
  })
  await p.goto(root)
  await p.getByText('15화 바로 읽기 · 추천 경로').click()
  assert.equal(await p.locator('#text img').count(),0)
  await p.locator('#actions>button').first().click()
  const request=p.getByText('다음 5화 연재 요청하기',{exact:true})
  await request.click()
  await p.getByText('1명 / 목표 2명').waitFor()
  await p.getByText('서재 알림 끄기').click()
  await p.getByText('서재 알림 받기').waitFor()
  await p.reload()
  await p.getByText('연재 요청 취소').click()
  await p.getByText('0명 / 목표 2명').waitFor()
  offline=true
  await request.click()
  await p.getByRole('button',{name:'다시 확인'}).click({trial:true})
  offline=false
  await vote('second')
  await p.getByRole('button',{name:'다시 확인'}).click()
  await request.click()
  await p.getByText('16~20화 · 연재 확정 · 제작 대기').waitFor()
  assert.equal(await p.getByText('연재 요청 취소').count(),0)
  await p.locator('.request-panel').scrollIntoViewIfNeeded()
  await p.screenshot({path:'test-results/reader-demand.png'})
  await p.evaluate(async rows=>{
    const {showOperator}=await import('./demand.mjs')
    await showOperator(document.querySelector('#actions'),async()=>rows)
  },await service.list(null,true))
  await p.getByText('제작 중지').waitFor()
  await p.unroute('https://**/*')
  await p.route('https://**/*',route=>{
    const path=new URL(route.request().url()).pathname
    if(path.endsWith('.js'))return route.abort()
    const json=path.endsWith('/profile')?{profile:{nickname:'Neo'}}:
      path.endsWith('/schedules')?{enabled:true,schedules:[],queue:{}}:
      path.endsWith('/status')?{enabled:true,secondsSincePoll:5,books:[{id,released}]}:
      path.endsWith('/interactive')?[{id,released,count:3,goal:3,phase:'review',parts:5}]:
      path.endsWith('/publications')?[]:
      path.endsWith('/hunter/15')?{parts:reviewed,reviewKey:'preview-only'}:null
    return json?route.fulfill({headers,json}):route.abort()
  })
  await p.goto('http://127.0.0.1:4173/storyheaven/operator/serial/')
  await p.locator('[data-demand]>summary').click()
  await p.getByText(/집필 서버 연결됨/).waitFor()
  const publish=p.getByRole('button',{name:'16~20화 승인 및 공개'})
  assert.ok(await publish.isDisabled())
  await p.locator('.draft-preview summary').click()
  const selects=p.locator('.draft-preview select')
  const article=p.locator('.draft-preview article')
  await article.waitFor()
  assert.ok(await publish.isEnabled())
  await selects.first().selectOption('3')
  assert.equal(await selects.count(),6)
  for(const first of ['ticket','family'])for(const second of ['cab','line']){
    await selects.nth(3).selectOption(first)
    await selects.nth(4).selectOption(second)
    const content=await article.innerText()
    assert.ok(content.includes('첫 번째 선택 '+first)&&content.includes('찬우의 반응 '+second))
    assert.ok(!content.includes('찬우의 반응 '+(second==='cab'?'line':'cab')))
  }
  await selects.first().selectOption('4')
  assert.equal(await selects.count(),5)
  for(const i of [1,2,3,4])await selects.nth(i).selectOption({index:1})
  const shown=await article.innerText()
  assert.ok(shown.includes('11화 단서 tools'))
  await selects.nth(3).selectOption({index:0})
  assert.ok((await article.innerText()).includes('11화 단서 blade'))
  assert.ok(!(await article.innerText()).includes('11화 단서 tools'))
  for(const lines of [Object.values(reviewed[4].previous)[1],Object.values(reviewed[4].clue)[1],Object.values(reviewed[4].routes)[1].text])
    assert.ok(shown.includes(lines[0]))
  assert.ok(await article.evaluate(el=>el.getBoundingClientRect().right<=innerWidth))
  await selects.last().selectOption('hidden')
  assert.match(await article.innerText(),/특별 결말 · 개방 조건/)
  assert.match(await article.innerText(),/마지막 문단/)
  assert.equal(await selects.nth(1).inputValue(),'line')
  assert.ok(await selects.nth(1).isDisabled())
  await selects.last().selectOption('cab')
  assert.ok(await selects.nth(1).isEnabled())
  await selects.first().scrollIntoViewIfNeeded()
  await p.screenshot({path:'test-results/demand-preview.png'})
  let decision
  await p.route('**/operator/interactive/hunter',route=>{
    if(route.request().method()==='OPTIONS')return route.fulfill({headers,status:204})
    decision=route.request().postDataJSON()
    return route.fulfill({headers,json:opened})
  })
  p.once('dialog',d=>d.accept())
  await p.getByLabel('다음 모집 목표').fill('7')
  await publish.click()
  await p.getByText(/집필 서버 연결됨/).waitFor()
  assert.deepEqual(decision,{released:15,action:'published',target:7,reviewKey:'preview-only'})
  await p.unroute('https://**/*')
  await p.route('https://**/*',route=>{
    const path=new URL(route.request().url()).pathname
    if(path.endsWith('/publications'))return route.fulfill({headers,json:publications})
    if(path.endsWith('/episodes/16'))return route.fulfill({headers,json:publicEpisode})
    return route.abort()
  })
  await p.goto('http://127.0.0.1:4173/storyheaven/play/hunter/v1/')
  await p.getByText('20화 · 다시 쓴 원고').waitFor()
  await p.goto(root)
  await p.getByText('16화 읽기 · 테스트').click()
  await p.getByRole('heading',{name:publicEpisode.title}).waitFor()
  const params=new URL(p.url()).searchParams
  for(const [key,index] of [['fifteenth','previous'],['thirteenth','clue']])
    assert.ok((await p.locator('article').innerText()).includes(publicEpisode[index][params.get(key)][0]))
  await p.reload()
  await p.getByRole('heading',{name:publicEpisode.title}).waitFor()
  await p.route('**/interactive/publications',r=>r.abort())
  await p.reload()
  await p.getByText(/추가 연재 목록에 연결하지/).waitFor()
  await p.goto(root)
  await p.getByText('15화 끝').waitFor()
  console.log('Reader and operator browser flows passed with mock login and transaction service')
}finally{await browser.close()}
