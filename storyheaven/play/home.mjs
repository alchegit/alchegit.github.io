import {recentReading} from './storage.mjs'
import {track} from './events.mjs'
import {extendBooks} from './publications.mjs'
async function home(){
  if(!window.storyFeatures?.home||!window.storyFeatures.reader)return
  const catalog=await (await fetch('./play/catalog.json')).json()
  const m=catalog[0]
  if(!catalog.every(x=>/^[a-z0-9-]+$/.test(x.storyId)&&Number.isInteger(x.version)&&/^[\w-]+\.(png|webp|jpg)$/i.test(x.cover)))return
  if(!m)return
  const link=item=>'./play/?id='+item.storyId+'&v='+item.version
  document.documentElement.classList.add('renewed')
  document.title='스토리천국 | 선택형 소설'
  document.querySelectorAll('.brand').forEach(el=>{
    el.querySelector('strong').textContent='스토리천국'
    el.querySelector('small').textContent='StoryHeaven'
  })
  const hero=document.createElement('section')
  hero.className='spot'
  const art=document.createElement('img')
  art.className='spot-art'
  art.alt=m.title+' 표지'
  const folder='./play/'+m.storyId+'/v'+m.version+'/'
  const picture=document.createElement('picture')
  if(m.portrait){
    const source=document.createElement('source')
    source.media='(max-width: 600px) and (orientation: portrait)'
    source.srcset=folder+m.portrait
    picture.append(source)
    picture.className='dual-cover'
  }
  picture.append(art)
  art.src=folder+m.cover
  hero.append(picture)
  function add(parent,tag,text){
    const el=document.createElement(tag)
    el.textContent=text
    parent.append(el)
    return el
  }
  add(hero,'small','선택형 소설　 /　'+m.genre)
  add(hero,'h1',m.title)
  add(hero,'p',m.teaser)
  add(hero,'small',m.episodeCount?'무료 연재　·　프롤로그 + '+m.episodeCount+'화':'약 '+m.estimatedMinutes+'분　·　결말 '+m.endingCount+'개　·　무료 완결')
  const cta=add(hero,'a','사건 시작하기')
  cta.className='start'
  cta.href='./play/?id='+m.storyId
  let latestLink
  function refreshLatest(){
    const latest=m.chapters.length
    latestLink.textContent='최신 '+latest+'화 · '+m.chapters.at(-1).title+' →'
    latestLink.href=link(m)+'&episode='+latest
    hero.querySelector('small:last-of-type').textContent='무료 연재　·　프롤로그 + '+latest+'화'
  }
  if(m.chapters){
    latestLink=add(hero,'a','')
    refreshLatest()
    add(hero,'a','1화부터 읽기 →').href=link(m)+'&episode=1'
  }
  add(hero,'a','다른 작품 찾기 →').href='#cases'
  document.querySelector('main').prepend(hero)
  const shelf=document.createElement('section')
  shelf.id='cases'
  document.querySelector('#editorial').before(shelf)
  const recents=add(shelf,'div','')
  recents.className='reading-list'
  function updateReading(){
    recents.replaceChildren()
    const records=catalog.map(item=>({item,reading:recentReading(item)}))
    const featured=records[0].reading
    cta.href=featured?'./play/'+featured.url:link(m)
    cta.textContent=featured?.action||(m.episodeCount?'프롤로그 읽기':'사건 시작하기')
    const active=records.filter(({reading})=>reading).sort((a,b)=>b.reading.at-a.reading.at)
    recents.hidden=!active.length
    if(!active.length)return
    add(recents,'h2','최근 읽은 이야기')
    for(const {item,reading} of active){
      const row=add(recents,'a','')
      row.href='./play/'+reading.url
      const img=add(row,'img','')
      img.alt=''
      img.src='./play/'+item.storyId+'/v'+item.version+'/'+(item.portrait||item.cover)
      const copy=add(row,'span','')
      add(copy,'strong',item.title)
      add(copy,'small',reading.title)
      add(row,'b',reading.action+' →')
    }
  }
  const toolbar=add(shelf,'div','')
  toolbar.className='choice-tools'
  add(toolbar,'h2','선택형 소설')
  const search=add(toolbar,'input','')
  search.type='search'
  search.placeholder='작품명 또는 장르 검색'
  search.setAttribute('aria-label','선택형 소설 검색')
  const modes=add(toolbar,'div','')
  modes.setAttribute('role','group')
  modes.setAttribute('aria-label','연재 상태')
  const grid=add(shelf,'div','')
  grid.className='choice-library'
  const empty=add(shelf,'p','일치하는 작품이 없습니다.')
  empty.setAttribute('role','status')
  const books=catalog.filter((v,index)=>catalog.findIndex(x=>x.storyId===v.storyId)===index)
  let mode='all'
  const normalize=value=>value.normalize('NFC').toLowerCase().replace(/\s+/g,'')
  function filter(){
    let count=0
    const term=normalize(search.value)
    books.forEach((item,index)=>{
      const status=item.episodeCount?'serial':'complete'
      const visible=(mode==='all'||mode===status)&&normalize(item.title+' '+item.genre).includes(term)
      grid.children[index].hidden=!visible
      if(visible)count++
    })
    empty.hidden=count!==0
    for(const button of modes.children)button.setAttribute('aria-pressed',String(button.value===mode))
  }
  search.oninput=filter
  for(const [value,label] of [['all','전체'],['serial','연재 중'],['complete','단편 완결']]){
    const button=add(modes,'button',label)
    button.type='button'
    button.value=value
    button.onclick=()=>{mode=value;filter()}
  }
  function update(){
    shelf.replaceChildren(recents)
    updateReading()
    const requests=add(shelf,'div','')
    requests.className='requests'
    shelf.append(toolbar,grid,empty)
    grid.replaceChildren()
    for(const i of books){
      const column=add(grid,'div','')
      const book=add(column,'a','')
      book.href='./play/'+i.storyId+'/v'+i.version+'/'
      const cover=add(book,'img','')
      cover.alt=''
      cover.loading='lazy'
      cover.src=book.href+(i.portrait||i.cover)
      add(book,'small',i.genre)
      add(book,'strong',i.title)
      add(book,'span',i.episodeCount?'프롤로그 + '+i.episodeCount+'화':'단편 완결 · 결말 '+i.endingCount+'개')
      if(i.requests){
        const progress=add(column,'div','')
        progress.dataset.demandFor=i.storyId
      }
    }
    filter()
    if(catalog.some(item=>item.requests))window.dispatchEvent(new CustomEvent('story-shelf',{detail:{requests,catalog}}))
  }
  update()
  // The fragment target is inserted after the browser's initial anchor lookup.
  if(location.hash==='#editorial')history.replaceState(null,'','#cases')
  if(location.hash==='#cases'){
    const alignShelf=()=>{
      if(location.hash!=='#cases')return
      const top=document.querySelector('.site-header')?.getBoundingClientRect().height||0
      scrollBy({top:shelf.getBoundingClientRect().top-top,behavior:'instant'})
    }
    alignShelf()
    const initial=scrollY
    Promise.allSettled([art.decode(),document.fonts.ready]).then(()=>{
      if(Math.abs(scrollY-initial)<2)alignShelf()
    })
  }
  async function refreshBooks(){
    const count=catalog.reduce((n,b)=>n+(b.episodeCount||0),0)
    await extendBooks(catalog).catch(()=>{})
    if(count===catalog.reduce((n,b)=>n+(b.episodeCount||0),0))return
    if(latestLink)refreshLatest()
    update()
  }
  refreshBooks()
  addEventListener('pageshow',e=>{if(e.persisted){update();refreshBooks()}})
  addEventListener('storage',e=>{
    if(!e.key||e.key.startsWith('storyheaven:interactive:')&&e.key.endsWith(':reading'))updateReading()
  })
  for(const [section,selector] of [['browse','[data-ranking-list] .ranking-number'],['weekly','[data-weekly-list] .story-card'],['discover','[data-human-feed] .story-card']]){
    const el=document.getElementById(section)
    const sync=()=>{el.hidden=!el.querySelector(selector)}
    new MutationObserver(sync).observe(el,{childList:true,subtree:true});sync()
  }
  let timer
  new IntersectionObserver(([e])=>{
    clearTimeout(timer)
    if(e.intersectionRatio>=.5)timer=setTimeout(()=>track('story_view',m,{},{source:'home'}),1000)
  },{threshold:.5}).observe(hero)
}
home().catch(()=>document.documentElement.classList.remove('renewed'))
