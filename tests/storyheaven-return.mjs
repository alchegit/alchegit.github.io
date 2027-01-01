import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {readFileSync} from 'node:fs'

const root='http://127.0.0.1:4173/storyheaven/'
const read=name=>JSON.parse(readFileSync('storyheaven/play/market/v1/'+name+'.json','utf8'))
const fifth=read('episode-5')
const released=[{storyId:'market',base:5,chapters:Array.from({length:5},(_,i)=>({
  title:'다음 장터 '+(i+1),param:'e'+(i+6),choices:{first:'첫 번째',second:'두 번째'}
}))}]
const sixth={...fifth,title:'6화. 다음 장터 1',previous:{travel:['수레를 끌었다.'],stay:['가게에 남았다.']},
  clueFrom:3,clue:{father:['아버지와 함께.'],raft:['형제와 함께.']},
  routes:{first:fifth.routes.travel,second:fifth.routes.stay}}
const browser=await chromium.launch()
try{
  for(const width of [360,1280]){
    const p=await browser.newPage({viewport:{width,height:790}})
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.setDefaultTimeout(4500)
    let extended=false
    await p.route('https://**/*',r=>{
      const path=new URL(r.request().url()).pathname
      const data=path.endsWith('/publications')?(extended?released:[]):
        path.endsWith('/episodes/6')?sixth:
        path.endsWith('/interactive')?[{id:'market',phase:'open',goal:5,released:extended?10:5,count:0}]:null
      return data?r.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:data}):r.abort()
    })
    const row=p.locator('.reading-list a').filter({hasText:'고수님'})
    const mark='storyheaven:interactive:market:v1:reading'
    const address=root+'play/?id=market&episode=5&from=knife&e1=rope&e2=ledger&e3=raft&e4=crowd'
    await p.goto(address)
    const middle=p.locator('#text .paragraph').nth(13)
    await middle.evaluate(el=>el.scrollIntoView())
    await p.waitForFunction(()=>scrollY>100)
    const anchor=(await middle.boundingBox()).y
    assert.ok(anchor>=(await p.locator('header').boundingBox()).height)
    await p.getByRole('link',{name:'서재',exact:true}).click()
    await row.waitFor()
    await p.waitForFunction(()=>{
      const shelf=document.querySelector('#cases').getBoundingClientRect()
      const header=document.querySelector('.site-header').getBoundingClientRect()
      return shelf.top>=header.bottom-1&&shelf.top<header.bottom+55
    })
    assert.match(await row.innerText(),/5화 이어 읽기/)
    await row.click()
    await p.waitForFunction(()=>scrollY>100)
    assert.ok(Math.abs((await middle.boundingBox()).y-anchor)<5)
    assert.equal(new URL(p.url()).searchParams.get('from'),'knife')
    assert.equal(new URL(p.url()).searchParams.get('e4'),'crowd')
    await p.goto(root+'play/market/v1/')
    await p.locator('.resume-book').click()
    await p.getByText(fifth.routes.stay.label).click()
    const title=p.getByRole('heading',{name:fifth.routes.stay.title})
    await title.waitFor()
    assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).finished,mark),false)
    await p.goto(root)
    await row.click()
    await title.waitFor()
    await p.locator('.reading-end').scrollIntoViewIfNeeded()
    await p.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).finished,mark)
    await p.goto(root+'#cases')
    await row.waitFor()
    assert.match(await row.innerText(),/연재 요청 보기/)
    await row.click()
    await p.locator('.request-panel button').waitFor()
    await p.waitForFunction(()=>document.querySelector('.request-panel button').getBoundingClientRect().bottom<=innerHeight)
    extended=true
    await p.goto(root+'play/?id=beacon&episode=1')
    await p.locator('#actions>button').first().waitFor()
    await p.goto(root+'#cases')
    await row.getByText(/6화 읽기/).waitFor()
    assert.match(await p.locator('.reading-list a').first().innerText(),/등대/)
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    await p.locator('.reading-list').evaluate(el=>el.scrollIntoView({block:'center'}))
    await p.screenshot({path:'test-results/reading-list-'+width+'.png'})
    await row.click()
    await p.getByText('가게에 남았다.',{exact:true}).waitFor()
    await p.getByText('형제와 함께.',{exact:true}).waitFor()
    assert.equal(new URL(p.url()).searchParams.get('e5'),'stay')
    await p.evaluate(k=>localStorage.removeItem(k),mark)
    await p.goto(root)
    await row.getByText(/6화 이어 읽기/).waitFor()
    await row.click()
    await p.getByText('가게에 남았다.',{exact:true}).waitFor()
    await p.goto(address)
    await p.getByText('다른 선택 · '+fifth.routes.travel.label).click()
    await p.getByRole('button',{name:'이 길로 이어 읽기'}).click()
    await p.getByRole('heading',{name:fifth.routes.travel.title}).waitFor()
    await p.locator('.reading-end').scrollIntoViewIfNeeded()
    await p.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).finished,mark)
    await p.goto(root)
    await row.getByText(/6화 읽기/).click()
    await p.getByText('수레를 끌었다.',{exact:true}).waitFor()
    assert.deepEqual(errors,[])
    await p.close()
  }
  console.log('Reading position, endings, next publication, legacy trails and route switching passed')
}finally{await browser.close()}
