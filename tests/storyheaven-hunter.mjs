import assert from 'node:assert/strict'
import fs from 'node:fs'
import {chromium} from 'playwright'
import {validate} from '../storyheaven/play/engine.mjs'
const story=JSON.parse(fs.readFileSync('storyheaven/play/hunter/v1/story.json'))
const paths=validate(story)
for(const [id,scene] of Object.entries(story.scenes)){
  const paragraphs=scene.blocks.map(b=>b.text)
  const opening=paragraphs.join('').slice(0,300)
  const result={gym:'피아노',sky:'쇠사슬',lift:'무대',band:'북',ride:'사슬',duel:'사부'}[id]
  if(result)assert.ok(opening.includes(result),id+' 선택 직후 장면 확인')
  const distinctive=paragraphs.filter(t=>t.length>20)
  assert.equal(new Set(distinctive).size,distinctive.length,id+' 중복 문단')
}
const catalog=JSON.parse(fs.readFileSync('storyheaven/play/catalog.json'))
const manifest=JSON.parse(fs.readFileSync('storyheaven/play/hunter/v1/manifest.json'))
assert.deepEqual(manifest,catalog.find(b=>b.storyId==='hunter'))
assert.equal(manifest.estimatedMinutes,story.meta.estimatedMinutes)
assert.equal(paths.length,8)
assert.equal(new Set(paths.map(p=>p.ending)).size,8)
for(const path of paths){
  assert.equal(path.choices.length,3)
  for(const other of paths.filter(q=>q.choices[0]!==path.choices[0])){
    assert.deepEqual(path.nodes.filter(n=>other.nodes.includes(n)),['start'])
  }
}
console.table(paths.map(p=>({path:p.nodes.join('/'),characters:p.length})))
const browser=await chromium.launch()
const root='http://127.0.0.1:4173/storyheaven/'
try{
  for(const width of [360,390,768,1440]){
    const p=await browser.newPage({viewport:{width,height:850}})
    p.setDefaultTimeout(4000)
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    await p.route('https://**/*',r=>r.abort())
    await p.goto(root)
    await p.locator('.spot .start').waitFor()
    await p.locator('.spot a[href$="episode=1"]').waitFor()
    await p.locator('.spot a[href$="episode='+manifest.episodeCount+'"]').waitFor()
    const fullImage=async selector=>assert.ok(await p.locator(selector).evaluate(async img=>{
      await img.decode()
      const box=img.getBoundingClientRect()
      const portrait=innerWidth<=600&&innerHeight>=innerWidth
      const aspect=box.width/box.height,source=img.naturalWidth/img.naturalHeight
      return img.currentSrc.endsWith(portrait?'hunter-mobile.png':'hunter.png')&&
        box.left>=-1&&box.right<=innerWidth+1&&box.height>0&&
        (getComputedStyle(img).objectFit==='contain'||Math.min(aspect/source,source/aspect)>.88)
    }))
    await fullImage('.spot-art')
    await p.screenshot({path:'test-results/hunter-home-'+width+'.png'})
    await p.locator('.spot .start').click()
    await fullImage('article img')
    await p.screenshot({path:'test-results/hunter-read-'+width+'.png'})
    const middle=p.locator('#text .paragraph').nth(36)
    await middle.evaluate(el=>el.scrollIntoView())
    const anchor=(await middle.boundingBox()).y
    assert.ok(anchor>=(await p.locator('header').boundingBox()).height)
    await p.reload()
    await p.waitForFunction(()=>window.scrollY>100)
    assert.ok(Math.abs((await middle.boundingBox()).y-anchor)<3)
    const choose=async n=>{
      await p.waitForTimeout(300)
      await p.locator('#actions>button').nth(n).click()
      await p.waitForTimeout(80)
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    }
    for(const index of [0,0,0]){
      await choose(index)
      assert.equal(await p.evaluate(()=>scrollY),0)
    }
    assert.equal(await p.locator('h1').textContent(),story.scenes.pillar.title)
    await p.reload()
    await p.locator('.unread').waitFor()
    await p.locator('.paths button').first().click()
    assert.equal(await p.locator('#panel h2').textContent(),story.scenes.sky.title)
    assert.match(await p.locator('#panel article').innerText(),/오른쪽 날개에 구멍이 세 개/u)
    await p.screenshot({path:'test-results/hunter-choice-'+width+'.png'})
    await p.locator('#panel>button').nth(1).click()
    assert.match(await p.locator('#panel article').innerText(),/철근이 한 뼘/)
    await p.locator('#panel>button').nth(1).click()
    await p.getByRole('button',{name:'이 길로 이어 읽기'}).click()
    await p.getByRole('heading',{name:story.scenes.team.title,exact:true}).waitFor()
    assert.match(await p.locator('#actions h2').innerText(),/2 \/ 8/)
    if(width===390){
      for(const path of paths.filter(p=>!['pillar','team'].includes(p.ending))){
        await p.waitForTimeout(300)
        await p.getByRole('button',{name:'처음부터 다시',exact:true}).click()
        for(const [i,id] of path.choices.entries()){
          const from=path.nodes[i]
          await choose(story.graph.nodes[from].choices.findIndex(c=>c.id===id))
          assert.equal(await p.locator('h1').textContent(),story.scenes[path.nodes[i+1]].title)
        }
      }
      assert.match(await p.locator('#actions h2').innerText(),/8 \/ 8/)
    }
    assert.deepEqual(errors,[])
    await p.close()
  }
}finally{await browser.close()}
