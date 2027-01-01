import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {createTrial} from '../tools/story/demand-trial.mjs'
import {choiceStatsService,loadChoiceCatalog} from '../workers/webtoon-oracle-api/src/choice-stats.mjs'

const {db,service,transaction}=createTrial()
const catalog=JSON.parse(readFileSync('storyheaven/play/catalog.json'))
const books=await loadChoiceCatalog(catalog,new URL('../storyheaven/play/',import.meta.url))
const stats=choiceStatsService({books,secret:'trial',publishedEpisode:service.publishedEpisode,
  withConnection:transaction,withTransaction:transaction})
const point={id:'hunter',version:1,episode:0,fork:'start',size:2}
const vote=(user,choice='go_gym',where=point)=>stats.record(where,user,{consent:true,choice})
const pending={ready:false,minimum:5}
for(const change of [{id:'missing'},{version:2},{size:3},{episode:-1},{fork:'gate'},{episode:1},{episode:1,fork:'bus',size:3}]){
  await assert.rejects(stats.summary({...point,...change}),/unknown_choice/)
}
await assert.rejects(vote(null),/google_login_required/)
await assert.rejects(stats.record(point,'x',{choice:'go_gym'}),/invalid_choice_submission/)
await assert.rejects(vote('x','go_band'),/invalid_choice_submission/)
const repeated=await Promise.all(Array.from({length:8},()=>vote('r1')))
assert.equal(repeated.filter(r=>r.accepted).length,1)
assert.equal((await vote('r1','go_sky')).accepted,false)
await vote('r2')
await vote('r3')
await vote('r4','go_sky')
assert.deepEqual(await stats.summary(point),pending)
await vote('r5','go_sky')
assert.deepEqual(await stats.summary(point),{ready:true,total:5,percentages:{go_gym:60,go_sky:40}})
const special={...point,id:'market',episode:5,fork:'bus',size:3}
const regular={...special,size:2}
await assert.rejects(vote('r1','take_hidden',regular),/invalid_choice_submission/)
for(const [i,choice] of ['travel','stay','hidden','hidden','stay','travel'].entries())await vote('r'+(i+1),'take_'+choice,special)
assert.equal((await vote('r1','take_stay',regular)).accepted,false)
assert.deepEqual(await stats.summary(regular),pending)
assert.deepEqual(await stats.summary(special),{ready:true,total:6,percentages:{take_travel:34,take_stay:33,take_hidden:33}})
for(let i=0;i<5;i++)await vote('regular'+i,'take_stay',regular)
assert.deepEqual((await stats.summary(regular)).percentages,{take_travel:0,take_stay:100})
assert.equal(db.prepare('select count(distinct reader_tag) as n from sh_choice_votes').get().n,16)
console.log('Choice validation, privacy threshold, deduplication and special cohorts passed')

const browser=await chromium.launch()
try{
  const base='http://127.0.0.1:4173/storyheaven/play/?id='
  const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
  const page=await browser.newPage({viewport:{width:360,height:800}})
  page.setDefaultTimeout(4500)
  const events=[],errors=[]
  let offline=false
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(()=>{
    const session={user:{id:'member'},access_token:'test-only'}
    window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session}}),onAuthStateChange(){}}})}
  })
  await page.route('https://**/*',async route=>{
    const req=route.request(),method=req.method(),url=req.url()
    if(method==='OPTIONS')return route.fulfill({headers,status:204})
    if(!url.includes('/choices/'))return route.fulfill({headers,json:url.endsWith('/profile')?{profile:{}}:[]})
    const [id,,version,episode,fork,size]=new URL(url).pathname.split('/').slice(-6)
    const where={id,version:+version,episode:+episode,fork,size:+size}
    events.push([method,fork])
    if(offline)return route.abort()
    const token=req.headers().authorization
    assert.equal(token,method==='POST'?'Bearer test-only':undefined)
    const json=method==='POST'?await stats.record(where,'member',req.postDataJSON()):await stats.summary(where)
    await route.fulfill({headers,json})
  })
  const choose=()=>page.locator('#actions>button').first().click()
  await page.goto(base+'hunter')
  await page.locator('#actions>button').first().waitFor()
  assert.equal(await page.locator('.choice-stats').count(),0)
  await choose()
  await page.getByText('나와 같은 선택 60%').click()
  assert.deepEqual(events,[['GET','start']])
  assert.equal(await page.locator('.choice-row progress').count(),2)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.screenshot({path:'test-results/choice-stats.png'})
  await page.getByText('선택 통계 참여 설정').click()
  const check=page.locator('.choice-stats input')
  assert.equal(await check.isChecked(),false)
  await check.check()
  await page.getByText('첫 선택이 반영됐습니다.').waitFor()
  assert.equal(await page.locator('.choice-stats summary').innerText(),'나와 같은 선택 67%')
  await page.reload()
  await page.getByText('나와 같은 선택 67%').waitFor()
  await page.locator('#map').click()
  await page.keyboard.press('Escape')
  assert.deepEqual(events,[['GET','start'],['POST','start'],['GET','start']])
  offline=true
  await choose()
  await page.getByText('독자 선택 다시 확인').click()
  offline=false
  await page.locator('.choice-results button').click()
  await page.getByText('5명부터 선택 비율이 공개됩니다.').waitFor()
  assert.deepEqual(events.slice(-2),[['POST','gym'],['POST','gym']])
  await page.locator('#prefs').click()
  const pref=page.locator('#panel .choice-consent input')
  assert.ok(await pref.isChecked())
  await pref.uncheck()
  await page.keyboard.press('Escape')
  assert.equal(await check.isChecked(),false)
  await choose()
  await page.locator('.choice-stats summary').click()
  await page.getByText('5명부터 선택 비율이 공개됩니다.').waitFor()
  assert.deepEqual(events.at(-1),['GET','lift'])
  const before=events.length
  await page.goto(base+'office-0900')
  await choose()
  assert.equal(events.length,before)
  await choose()
  await page.locator('.choice-stats summary').click()
  await page.getByText('5명부터 선택 비율이 공개됩니다.').waitFor()
  assert.deepEqual(events.slice(before),[['GET','desk']])
  await page.goto(base+'hunter&compare=gym')
  await choose()
  await page.locator('#actions>button').first().waitFor()
  assert.equal(await page.locator('.choice-stats').count(),0)
  assert.deepEqual(events.slice(before),[['GET','desk']])

  // Hold the first result until after a second choice is already on screen.
  await page.evaluate(()=>localStorage.clear())
  await page.setViewportSize({width:1280,height:800})
  let release
  const hold=new Promise(resolve=>{release=resolve})
  await page.route('**/choices/1/0/start/2',async route=>{
    await hold
    await route.fulfill({headers,json:await stats.summary(point)})
  })
  await page.goto(base+'hunter')
  const first=page.waitForRequest('**/choices/1/0/start/2')
  await choose()
  await first
  await choose()
  await page.getByText('독자 선택 집계 중').click()
  const response=page.waitForResponse('**/choices/1/0/start/2')
  release()
  await (await response).finished()
  assert.equal(await page.locator('.choice-stats summary').innerText(),'독자 선택 집계 중')
  assert.equal(await page.locator('.choice-row').count(),0)
  assert.equal(events.at(-1)[1],'gym')
  assert.deepEqual(errors,[])
  console.log('Mobile reader, opt-in, reload, retry, withdrawal, standalone, preview and stale response passed')
}finally{
  await browser.close()
  db.close()
}
