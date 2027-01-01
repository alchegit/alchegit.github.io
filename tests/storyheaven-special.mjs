import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {parseData} from '../storyheaven/play/engine.mjs'
import {slot,readingUrl,specialKey} from '../storyheaven/play/storage.mjs'

const base='http://127.0.0.1:4173/storyheaven/play/'
const browser=await chromium.launch()
try{
  for(const [id,n] of [['beacon',5],['market',5],['hunter',15]]){
    const read=name=>parseData(readFileSync('storyheaven/play/'+id+'/v1/'+name+'.json','utf8'))
    const book=read('manifest'),chapter=read('episode-'+n)
    const s=chapter.special
    assert.equal(new Set(s.requires.map(r=>r.episode)).size,3)
    assert.ok(chapter.routes[s.continuesAs])
    const choices=book.chapters.map(item=>Object.keys(item.choices)[0])
    for(const r of s.requires){
      assert.ok(r.episode<n&&Object.hasOwn(book.chapters[r.episode-1].choices,r.choice))
      choices[r.episode-1]=r.choice
    }
    const url=num=>base+readingUrl(book,num,'new',choices)
    const p=await browser.newPage({viewport:{width:id==='market'?1280:360,height:790}})
    p.setDefaultTimeout(5000)
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    let extended=false
    const batch={storyId:id,base:n,chapters:Array.from({length:5},(_,i)=>({title:'다음 장 '+i,param:'e'+(n+i+1),choices:{first:'하나',second:'둘'}}))}
    await p.route('https://**/*',r=>{
      const path=new URL(r.request().url()).pathname
      const headers={'Access-Control-Allow-Origin':'*'}
      if(path.endsWith('/publications'))return r.fulfill({headers,json:extended?[batch]:[]})
      if(path.endsWith('/interactive'))return r.fulfill({headers,json:[{id,released:n,count:0,goal:5,phase:'open'}]})
      if(path.endsWith('/episodes/'+(n+1))){
        const next={...chapter,title:(n+1)+'화. 다음 장 0',previous:Object.fromEntries(Object.keys(chapter.routes).map(k=>[k,['연결 '+k]]))}
        delete next.special
        return r.fulfill({headers,json:next})
      }
      return r.abort()
    })
    const special=p.locator('.special-choice')
    const choose=async num=>{
      const part=read('episode-'+num)
      await p.getByRole('button',{name:part.routes[choices[num-1]].label,exact:true}).click()
      await p.locator('#text h1').getByText(part.routes[choices[num-1]].title,{exact:true}).waitFor()
    }
    await p.goto(url(n))
    await p.locator('#actions>button').first().waitFor()
    assert.equal(await special.count(),0)
    await p.locator('#map').click()
    assert.equal(await p.locator('.fork[aria-current] .fork-paths button').count(),2)
    assert.ok(!(await p.locator('#panel').innerText()).includes(s.title))
    await p.keyboard.press('Escape')
    assert.ok(!(await p.locator('#text').innerText()).includes(s.lead))
    await choose(n)
    await p.getByText('숨은 길의 단서 · 0 / 3').waitFor()
    await p.locator('.special-clues summary').click()
    assert.equal(await p.locator('.special-clues a').count(),3)
    await p.locator('.special-clues a').first().click()
    assert.equal(Number(new URL(p.url()).searchParams.get('episode')),s.requires[0].episode)
    for(const [i,r] of s.requires.entries()){
      await p.goto(url(r.episode))
      await choose(r.episode)
      await p.goto(url(n))
      if(i<2){
        await p.getByText('숨은 길의 단서 · '+(i+1)+' / 3').waitFor()
        assert.equal(await special.count(),0)
      }
    }
    await special.click()
    await p.locator('#panel h2').getByText(s.title,{exact:true}).waitFor()
    await p.keyboard.press('Escape')
    await p.getByText(n+'화 다시 읽기',{exact:true}).click()
    await p.locator('#text').getByText(s.lead,{exact:true}).waitFor()
    assert.equal(await p.locator('#actions>button').count(),3)
    await special.scrollIntoViewIfNeeded()
    await p.screenshot({path:'test-results/special-'+id+'.png'})
    await special.click()
    await p.locator('#text h1').getByText(s.title,{exact:true}).waitFor()
    await p.locator('.reading-end').scrollIntoViewIfNeeded()
    await p.waitForFunction(k=>localStorage.getItem(k)==='1',specialKey(book,n))
    await p.locator('#map').click()
    await p.locator('.fork[aria-current] .chosen').getByText('특별 결말').click()
    await p.locator('#panel h2').getByText(s.title,{exact:true}).waitFor()
    await p.keyboard.press('Escape')
    await p.locator('.request-panel').waitFor()
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    assert.equal(await p.locator('.bonus-link').count(),0)
    await p.reload()
    await p.locator('#text h1').getByText(s.title,{exact:true}).waitFor()
    assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).at(-1),slot(book)+':trail:new'),s.continuesAs)
    await p.goto(base+id+'/v1/')
    await p.locator('.special-contents summary').click()
    assert.equal(await p.locator('.special-contents p').last().innerText(),s.text.at(-1))
    extended=true
    await p.reload()
    await p.locator('.resume-book').getByText((n+1)+'화 읽기 →',{exact:true}).click()
    await p.getByText('연결 '+s.continuesAs,{exact:true}).waitFor()
    const changed=choices.slice()
    const r=s.requires.at(-1)
    changed[r.episode-1]=Object.keys(book.chapters[r.episode-1].choices).find(k=>k!==r.choice)
    await p.goto(base+readingUrl(book,n,'new',changed))
    await p.locator('#actions>button').first().waitFor()
    assert.equal(await special.count(),0)
    assert.equal(await p.evaluate(k=>localStorage.getItem(k),specialKey(book,n)),'1')
    assert.deepEqual(errors,[])
    await p.close()
    console.log(id,'locked, partial, unlocked, replay, bookmark and continuation OK')
  }
}finally{await browser.close()}
