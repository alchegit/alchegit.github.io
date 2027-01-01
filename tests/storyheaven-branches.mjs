import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {initial,replay,validate} from '../storyheaven/play/engine.mjs'
import {alternative,take,unseenChoices} from '../storyheaven/play/branches.mjs'
import {extras,hints} from '../storyheaven/play/afterwords.mjs'

const read=path=>JSON.parse(readFileSync('storyheaven/play/'+path+'.json','utf8'))
const catalog=read('catalog')
for(const item of catalog){
  const id=item.storyId,dir=id+'/v1/',story=read(dir+'story')
  const paths=validate(story),all=new Set(paths.map(p=>p.ending))
  const extra=extras[id]
  assert.ok(extra.text.length>=12)
  for(let n=1;n<=item.episodeCount;n++){
    const chapter=read(dir+'episode-'+n)
    assert.deepEqual(Object.keys(hints[id][n]).sort(),Object.keys(chapter.routes).sort())
    const endings=new Set()
    for(const [k,r] of Object.entries(chapter.routes)){
      assert.ok(hints[id][n][k].length>12)
      endings.add(r.text.at(-1))
    }
    assert.equal(endings.size,2)
  }
  for(const path of paths){
    let state=initial(story.graph,'test')
    for(const node of path.nodes.slice(0,-1)){
      const choices=story.graph.nodes[node].choices
      const action=choices?path.choices[state.log.filter(a=>a.choiceId!=='continue').length]:'continue'
      state=take(story,state,action)
    }
    assert.equal(state.endingId,path.ending)
    for(const unseen of all){
      if(unseen===path.ending)continue
      const seen=new Set([...all].filter(k=>k!==unseen))
      const fork=alternative(story,paths,state,seen,log=>replay(story,'fork',log))
      assert.ok(fork.choice.teaser||hints[id][0][fork.choice.id])
      let alt=take(story,fork.fork,fork.choice.id)
      while(!alt.completed){
        const next=unseenChoices(story,paths,alt,seen)[0]
        if(!next)assert.ok(story.graph.nodes[alt.nodeId].next)
        alt=take(story,alt,next?.id??'continue')
      }
      assert.equal(alt.endingId,unseen)
    }
    assert.equal(alternative(story,paths,state,all,log=>replay(story,'fork',log)),undefined)
  }
}

const browser=await chromium.launch()
try{
  for(const width of [360,1280]){
    const p=await browser.newPage({viewport:{width,height:740}})
    p.setDefaultTimeout(4000)
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    await p.route('https://**/*',r=>r.abort())
    for(const [id,extra] of Object.entries(extras)){
      const ep=extra.episode,base='storyheaven:interactive:'+id+':v1'
      const key=base+':reading'
      const readCount=()=>p.evaluate(prefix=>Object.keys(localStorage).filter(k=>k.startsWith(prefix)).length,base+':read:'+ep+':')
      const saved=()=>p.evaluate(key=>JSON.parse(localStorage.getItem(key)),key)
      await p.goto('http://127.0.0.1:4173/storyheaven/play/?id='+id+'&episode='+ep)
      if(ep)await p.getByText(ep+'화 바로 읽기 · 추천 경로').click()
      for(let i=0;i<(ep?1:6);i++){
        if(i)await p.waitForTimeout(280)
        await p.locator('#actions>button').first().click()
      }
      const end=p.locator('#text .reading-end')
      await end.scrollIntoViewIfNeeded()
      await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).finished,key)
      assert.equal(await readCount(),1)
      await p.reload()
      await end.scrollIntoViewIfNeeded()
      assert.equal(await readCount(),1)
      assert.equal(await p.locator('.bonus-link').count(),0)
      const before=await saved()
      const heading=await p.locator('#text h1').innerText()
      const tryOther=p.locator('.paths button').first()
      await tryOther.scrollIntoViewIfNeeded()
      const y=await p.evaluate(()=>scrollY)
      await tryOther.click()
      await p.locator('.side-reader article').waitFor()
      await p.keyboard.press('Escape')
      await p.locator('dialog').waitFor({state:'hidden'})
      assert.equal(await p.evaluate(()=>scrollY),y)
      assert.deepEqual(await saved(),before)
      await tryOther.click()
      if(!ep){
        await p.locator('#panel>button').first().click()
        await p.getByRole('button',{name:'이전 장면'}).click()
        assert.equal(await p.locator('#panel h2').innerText(),'스페이스 바')
        for(let i=0;i<4;i++)await p.locator('#panel>button').first().click()
      }
      await p.locator('#panel .reading-end').scrollIntoViewIfNeeded()
      await p.locator('#panel .bonus-link').waitFor()
      assert.equal(await readCount(),2)
      await p.locator('#panel .bonus-link').click()
      await p.getByRole('heading',{name:extra.title,exact:true}).waitFor()
      assert.equal(await p.locator('#panel article .paragraph').last().innerText(),extra.text.at(-1))
      assert.equal(await p.locator('dialog').evaluate(el=>el.scrollWidth>el.clientWidth),false)
      if(width===360)await p.screenshot({path:'test-results/extra-'+id+'.png'})
      await p.getByText('본편으로 돌아가기',{exact:true}).click()
      assert.equal(await p.locator('#text h1').innerText(),heading)
      assert.deepEqual(await saved(),before)
      await p.reload()
      await p.locator('.paths .bonus-link').waitFor()
      assert.equal(await p.locator('#text h1').innerText(),heading)
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      const resumed=await saved()
      assert.deepEqual({...resumed,at:before.at},before)
      await p.goto('http://127.0.0.1:4173/storyheaven/play/'+id+'/v1/')
      await p.locator('.extra-contents summary').click()
      assert.equal(await p.locator('.extra-contents p').last().innerText(),extra.text.at(-1))
      assert.deepEqual(await saved(),resumed)
    }
    assert.deepEqual(errors,[])
    await p.close()
  }
  console.log('All alternative endings reachable; four bonus stories, saved routes, reload and mobile/desktop passed')
}finally{await browser.close()}
