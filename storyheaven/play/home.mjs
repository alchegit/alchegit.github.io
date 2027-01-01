import {slot} from './storage.mjs'
import {track} from './events.mjs'
import {extendBooks} from './publications.mjs'
async function home(){
  if(!window.storyFeatures?.home||!window.storyFeatures.reader)return
  const catalog=await (await fetch('./play/catalog.json')).json()
  const m=catalog[0]
  if(!catalog.every(x=>/^[a-z0-9-]+$/.test(x.storyId)&&Number.isInteger(x.version)&&/^[\w-]+\.(png|webp|jpg)$/i.test(x.cover)))return
  if(!m)return
  const link=item=>'./play/?id='+item.storyId+'&v='+item.version
  function saved(item){
    try{return JSON.parse(localStorage.getItem(slot(item)))}catch{return null}
  }
  document.documentElement.classList.add('renewed')
  document.title='스토리천국 · StoryHeaven'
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
  add(hero,'small','편집부 추천　 /　'+m.genre)
  add(hero,'p','만약에, 그 일이 현실이 된다면?')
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
  document.querySelector('main').prepend(hero)
  const shelf=document.createElement('section')
  shelf.id='cases'
  document.querySelector('#editorial').before(shelf)
  function update(){
    shelf.replaceChildren()
    if(catalog.some(item=>item.requests)){
      const requests=add(shelf,'div','')
      requests.className='requests'
      window.dispatchEvent(new CustomEvent('story-shelf',{detail:{requests,catalog}}))
    }
    const active=catalog.filter(i=>saved(i)&&!saved(i).completed)
    cta.textContent=active.some(i=>i.storyId===m.storyId)?'이어서 읽기':saved(m)?.completed?'내 결말 보기':m.episodeCount?'프롤로그 읽기':'사건 시작하기'
    if(active.length){
      add(shelf,'h2','이어서 읽기')
      for(const i of active)add(shelf,'a',i.title+' →').href=link(i)
    }
    add(shelf,'h2','선택형 이야기')
    const grid=add(shelf,'div','')
    grid.className='choice-library'
    for(const i of catalog.filter((v,index)=>catalog.findIndex(x=>x.storyId===v.storyId)===index)){
      const book=add(grid,'a','')
      book.href='./play/'+i.storyId+'/v'+i.version+'/'
      const cover=add(book,'img','')
      cover.alt=''
      cover.loading='lazy'
      cover.src=book.href+(i.portrait||i.cover)
      add(book,'small',i.genre)
      add(book,'strong',i.title)
      add(book,'span',i.episodeCount?'프롤로그 + '+i.episodeCount+'화':'단편 완결')
    }
  }
  update()
  extendBooks(catalog).then(()=>{
    if(!catalog.some(b=>b.chapters?.at(-1)?.published))return
    if(latestLink)refreshLatest()
    update()
  }).catch(()=>{})
  addEventListener('pageshow',update)
  addEventListener('storage',update)
  for(const [section,selector] of [['browse','[data-ranking-list] li'],['weekly','[data-weekly-list] .story-card'],['discover','[data-human-feed] .story-card']]){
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
