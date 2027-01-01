import assert from 'node:assert/strict'
import fs from 'node:fs'
import {chromium} from 'playwright'
import {parseData,validate} from '../storyheaven/play/engine.mjs'
import {episodeId} from '../storyheaven/play/storage.mjs'
const read=name=>parseData(fs.readFileSync('storyheaven/play/hunter/v1/'+name+'.json','utf8'))
const manifest=read('manifest'),chapters=manifest.chapters
assert.equal(chapters.length,manifest.episodeCount)
assert.deepEqual(manifest,parseData(fs.readFileSync('storyheaven/play/catalog.json','utf8'))[0])
assert.equal(new Set(chapters.map(c=>c.param)).size,chapters.length)
const episodes=chapters.map((meta,i)=>{
  const ep=read('episode-'+(i+1))
  assert.equal(ep.title,(i+1)+'화. '+meta.title)
  assert.deepEqual(Object.keys(ep.routes),Object.keys(meta.choices))
  if(i>=3){
    assert.ok(ep.clueFrom>=0&&ep.clueFrom<=i)
    if(ep.illustration)assert.ok(fs.existsSync('storyheaven/play/hunter/v1/'+ep.illustration.src))
    for(const lines of [ep.opening,ep.turn,ep.bridge,ep.decision,...Object.values(ep.previous),...Object.values(ep.clue),...Object.values(ep.routes).map(r=>r.text)]){
      assert.ok(lines.length&&lines.every(line=>typeof line==='string'&&line.trim()),ep.title)
    }
  }
  return ep
})
const [,,,four,five]=episodes
const root='http://127.0.0.1:4173/storyheaven/play/?id=hunter'
let total=0
const slots=new Set()
function checkPath(keys){
  const n=keys.length,ep=episodes[n-1]
  if(!ep){total++;return}
  const slot=episodeId('hunter',n,keys[0],keys.slice(1),chapters)
  assert.ok(slot.length<=64&&!slots.has(slot),slot)
  slots.add(slot)
  if(n<=3)assert.ok(ep.approach[keys[0]].length)
  if(n>1&&n<=3)assert.ok(ep.opening[keys[n-1]].length)
  if(n===2||n===3)assert.ok(ep.clue[keys[1]].length)
  if(n>=4){
    assert.ok(ep.previous[keys[n-1]].length)
    assert.ok(ep.clue[keys[ep.clueFrom]].length)
    if(ep.rescue)assert.ok(ep.rescue[keys[n-1]].length)
  }
  for(const outcome of Object.keys(ep.routes))checkPath([...keys,outcome])
}
const paths=validate(read('story'))
for(const path of paths)checkPath([path.ending])
assert.equal(total,paths.length*2**episodes.length)
const browser=await chromium.launch()
try{
  for(const [width,via,second,third] of [[390,'fare','bell','walk'],[1280,'stop','wheel','roll']]){
    const p=await browser.newPage({viewport:{width,height:844}})
    await p.route('https://**/*',r=>r.abort())
    p.setDefaultTimeout(4000)
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    const line=t=>p.locator('#text').getByText(t,{exact:true}).first().waitFor()
    const link=()=>p.locator('.episode-link').click()
    const choose=async route=>{
      await p.getByText(route.label).click()
      if(await p.locator('dialog').isVisible())await p.getByText('이 길로 이어 읽기',{exact:true}).click()
      await p.locator('#text h1').getByText(route.title,{exact:true}).waitFor()
    }
    async function art(n){
      const img=p.locator('#text img')
      await img.evaluate(el=>el.decode())
      assert.ok((await img.getAttribute('src')).endsWith(episodes[n-1].illustration.src))
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      await p.screenshot({path:'test-results/hunter-'+n+'-'+width+'.png'})
    }
    await p.goto(root+'&episode=5')
    await p.getByText('5화 바로 읽기 · 추천 경로').click()
    await line(five.previous.gate[0])
    await p.goto(root+'&episode=3&from=river&via='+via+'&second='+second)
    await choose(episodes[2].routes[third])
    await link()
    await art(4)
    await line(four.previous[third][0])
    await line(four.clue[via][0])
    for(const [fourth,outcome] of Object.entries(four.routes)){
      await choose(outcome)
      const url=p.url()
      await link()
      await art(5)
      await line(five.previous[fourth][0])
      await line(five.clue[second][0])
      for(const finale of Object.values(five.routes)){
        await choose(finale)
        await line(five.rescue[fourth][0])
        await p.reload()
        await line(finale.text.at(-1))
      }
      await p.goto(root+'&episode=5&from=river')
      await line(five.routes.window.text.at(-1))
      assert.equal(new URL(p.url()).searchParams.get('fourth'),fourth)
      await p.goto(url)
      await line(outcome.text.at(-1))
    }
    const keys=['river',via,second,third,...chapters.slice(3).map(c=>Object.keys(c.choices)[width===390?0:1])]
    await p.goto(root+'&episode=6&from=river&via='+via+'&second='+second+'&third='+third+'&fourth='+keys[4]+'&fifth='+keys[5])
    for(let n=6;n<=episodes.length;n++){
      const ep=episodes[n-1],outcome=ep.routes[keys[n]]
      await line(ep.previous[keys[n-1]][0])
      await line(ep.clue[keys[ep.clueFrom]][0])
      if(ep.illustration&&!outcome.pictureAfter)await art(n)
      await choose(outcome)
      if(outcome.pictureAfter)await art(n)
      await p.reload()
      await line(outcome.text.at(-1))
      if(n<episodes.length)await link()
    }
    await p.goto(root+'&episode='+episodes.length+'&from=river')
    await line(episodes.at(-1).routes[keys.at(-1)].text.at(-1))
    await p.locator('#clues').click()
    await p.locator('#panel a').getByText(episodes[8].title,{exact:true}).click()
    await line(episodes[8].routes[keys[9]].text.at(-1))
    assert.deepEqual(errors,[])
    await p.close()
  }
}finally{await browser.close()}
console.log(total,'path combinations checked; desktop/mobile continuation and saves passed')
