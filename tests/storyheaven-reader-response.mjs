import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {createTrial} from '../tools/story/demand-trial.mjs'
import {choiceStatsService,loadChoiceCatalog} from '../workers/webtoon-oracle-api/src/choice-stats.mjs'

const {db,service,transaction}=createTrial()
const catalog=JSON.parse(readFileSync('storyheaven/play/catalog.json'))
const books=await loadChoiceCatalog(catalog,new URL('../storyheaven/play/',import.meta.url))
const stats=choiceStatsService({books,secret:'trial',publishedEpisode:service.publishedEpisode,
  withConnection:transaction,withTransaction:transaction})
const id='hunter',released=15
await service.manage(id,{action:'register',released,target:15})
const vote=(number,episode,choice,fork='bus',size=2)=>stats.record({id,version:1,episode,fork,size},'trial-user-'+number,{consent:true,choice})
for(let i=0;i<20;i++){
  await vote(i,15,i<16?'take_ticket':'take_family')
  if(i<5)await vote(i,0,'go_gym','start')
  if(i<4)await vote(i,0,'go_lift','gym')
}
for(let i=20;i<26;i++)await vote(i,15,'take_hidden','bus',3)
const report=await stats.report(id,1,15)
assert.equal(report.minimum,5)
assert.deepEqual(report.groups.map(g=>[g.episode,g.fork,g.size,g.total]),[[0,'start',2,5],[15,'bus',2,20],[15,'bus',3,6]])
assert.deepEqual(report.groups[1].counts,{take_ticket:16,take_family:4})
assert.equal(report.groups[2].percentages.take_hidden,100)
assert.ok(!/reader_tag|trial-user|go_lift|go_band/.test(JSON.stringify(report)))
assert.deepEqual((await stats.summary({id,version:1,episode:15,fork:'bus',size:2})),{ready:true,total:20,percentages:{take_ticket:80,take_family:20}})
await assert.rejects(stats.report(id,2,15),/unknown_choice/)
await assert.rejects(stats.report(id,1,14),/invalid_round/)
await service.record(id,'a',{episode:0,event:'start'})
await service.record(id,'a',{episode:1,event:'replay'})
await service.record(id,'a',{episode:15,event:'finish',seconds:56})
await service.record(id,'b',{episode:15,event:'finish',seconds:64})
await service.request(id,'a',{requested:true,released})
await service.request(id,'c',{requested:true,released})
const metrics=await service.metrics(id,15)
assert.equal(metrics.at(-1).SUPPORTERS,1)
const rows=await service.list(null,true)
const browser=await chromium.launch()
try{
  for(const width of [320,360,1024,1280]){
    const p=await browser.newPage({viewport:{width,height:900}})
    p.setDefaultTimeout(5500)
    const errors=[],posts=[]
    let requests=0,mode='normal'
    p.on('pageerror',e=>errors.push(e.message))
    await p.addInitScript(()=>{
      const session={user:{id:'operator'},access_token:'test-only'}
      window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session}}),onAuthStateChange(){}}})}
    })
    const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'GET,OPTIONS'}
    await p.route('https://**/*',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname
      if(req.method()==='OPTIONS')return route.fulfill({headers,status:204})
      if(req.method()!=='GET'){posts.push(path);return route.abort()}
      if(path.endsWith('.js'))return route.abort()
      if(path.endsWith('/choices/1')){
        requests++
        assert.equal(req.headers().authorization,'Bearer test-only')
        if(mode==='offline')return route.fulfill({headers,status:503,json:{error:'unavailable'}})
        return route.fulfill({headers,json:mode==='empty'?{minimum:5,groups:[]}:report})
      }
      const json=path.endsWith('/profile')?{profile:{nickname:'Test'}}:
        path.endsWith('/schedules')?{enabled:true,schedules:[],queue:{}}:
        path.endsWith('/status')?{enabled:true,secondsSincePoll:5,books:[{id,released}]}:
        path.endsWith('/interactive')?rows:
        path.endsWith('/publications')?[]:
        path.endsWith('/metrics')?(mode==='empty'?[]:metrics):null
      return json?route.fulfill({headers,json}):route.abort()
    })
    await p.goto('http://127.0.0.1:4173/storyheaven/operator/serial/')
    await p.locator('[data-demand]>summary').click()
    const root=p.locator('.reader-response')
    const toggle=root.locator(':scope > summary')
    await toggle.waitFor()
    assert.equal(requests,0)
    await toggle.click()
    await root.getByText(/15화 끝에 도달한 2명 중 1명/).waitFor()
    await root.getByText(/한쪽에 선택이 모인 갈림길 1곳/).waitFor()
    await root.getByText('일반 선택 · 20명').waitFor()
    await root.getByText('숨은 선택이 열린 경우 · 6명').waitFor()
    assert.equal(await root.locator('progress').count(),5)
    assert.equal(await root.locator('progress').first().getAttribute('value'),'16')
    const picker=root.getByLabel('선택 장면')
    assert.equal(await picker.inputValue(),'15')
    await toggle.evaluate(el=>el.scrollIntoView({block:'start'}))
    await p.screenshot({path:'test-results/reader-response-'+width+'.png'})
    await root.getByText('회차별 독서 통계').click()
    assert.equal(await root.locator('tbody tr').count(),3)
    assert.match(await root.locator('tbody tr').first().innerText(),/60초/)
    await p.screenshot({path:'test-results/reader-response-table-'+width+'.png'})
    await root.locator('.response-scene summary').click()
    await root.getByText(/돈을 내고 가는 표엔/).waitFor()
    assert.ok(await root.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth))
    await picker.selectOption('0')
    await root.getByText('일반 선택 · 5명').waitFor()
    await root.getByLabel('프롤로그 갈림길').selectOption('gym')
    await root.getByText('일반 선택 · 집계 중').waitFor()
    assert.equal(await root.locator('progress').count(),0)
    await picker.selectOption('1')
    await root.getByText('버스보다 먼저 달려가 정류장을 뽑아 온다').waitFor()
    assert.equal(requests,1)
    await toggle.click()
    mode='offline'
    await toggle.click()
    await root.getByText(/갈림길별 첫 선택 정보를 불러오지/).waitFor()
    assert.ok(await root.getByText(/15화 끝에 도달한 2명/).isVisible())
    mode='normal'
    await root.getByText('다시 확인').click()
    await root.getByText('일반 선택 · 20명').waitFor()
    await toggle.click()
    mode='empty'
    await toggle.click()
    await root.getByText('아직 독서 통계에 참여한 회원이 없습니다.').waitFor()
    await root.getByText('숨은 선택이 열린 경우 · 집계 중').waitFor()
    assert.equal(await root.locator('progress').count(),0)
    assert.equal(requests,4)
    assert.deepEqual(posts,[])
    assert.deepEqual(errors,[])
    await p.close()
    console.log(width,'operator response, threshold, excerpt, cohort isolation, retry and reload passed')
  }
  const p=await browser.newPage()
  await p.route('https://**/*',r=>r.abort())
  await p.goto('http://127.0.0.1:4173/storyheaven/play/catalog.json')
  const events=await p.evaluate(async()=>{
    const {recordReading}=await import('./demand.mjs')
    const log=[]
    let hidden=true,now=1,onscreen=false,trigger
    Object.defineProperty(document,'hidden',{get:()=>hidden})
    Date.now=()=>now
    window.IntersectionObserver=class{
      constructor(callback){trigger=callback}
      observe(){}
      disconnect(){}
    }
    const last=document.body.appendChild(document.createElement('span'))
    last.getBoundingClientRect=()=>({top:onscreen?100:9999,bottom:onscreen?101:10000})
    const visibility=value=>{hidden=value;document.dispatchEvent(new Event('visibilitychange'))}
    let resolveAuth
    window.supabase={}
    window.StoryHeavenCommon={init:()=>new Promise(done=>resolveAuth=done),state:{session:{}},api:(path,opts)=>log.push(opts.body)}
    localStorage.setItem('storyheaven:reading-stats','yes')
    recordReading({storyId:'market'},5,true,true,last)
    now+=30000
    visibility(false)
    now+=3200
    visibility(true)
    now+=70000
    onscreen=true
    trigger()
    now+=5000
    onscreen=false
    visibility(false)
    now+=2100
    onscreen=true
    trigger()
    now+=10000
    trigger()
    resolveAuth()
    await new Promise(resolve=>setTimeout(resolve,0))
    return log
  })
  assert.deepEqual(events,[{episode:5,event:'replay',seconds:0},{episode:5,event:'finish',seconds:5}])
  console.log('Hidden tab, delayed auth and duplicate end marker passed')
}finally{
  await browser.close()
  db.close()
}
