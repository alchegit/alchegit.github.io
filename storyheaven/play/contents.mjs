import {extendBooks} from './publications.mjs'
import {readingUrl,recentReading} from './storage.mjs'
import {extras} from './afterwords.mjs'
import {completedRoutes} from './branches.mjs'

async function extraContents(section,book){
  const extra=extras[book.storyId]
  if(!extra||book.version!==1)return
  const endings=new Set(extra.episode?Object.keys(book.chapters[extra.episode-1].choices):
    Object.entries((await (await fetch('story.json')).json()).graph.nodes).filter(([,node])=>node.ending).map(([key])=>key))
  const note=document.createElement('details')
  note.className='extra-contents'
  const title=document.createElement('summary')
  note.append(title)
  function refresh(){
    const total=completedRoutes(book,extra.episode,endings).finished.size
    const unlocked=total>=2
    const place=extra.episode?extra.episode+'화':'단편'
    title.textContent=unlocked?'외전 · '+extra.title:place+' 외전 · 결말 '+total+' / 2'
    note.replaceChildren(title)
    if(!unlocked){
      const text=document.createElement('p')
      text.textContent=place+'에서 서로 다른 결말 두 개를 끝까지 읽으면 외전이 열립니다.'
      note.append(text)
      return
    }
    const by=document.createElement('small')
    by.textContent=extra.by
    note.append(by)
    for(const line of extra.text){
      const p=document.createElement('p')
      p.textContent=line
      note.append(p)
    }
  }
  refresh()
  section.after(note)
  addEventListener('pageshow',event=>{if(event.persisted)refresh()})
  addEventListener('storage',e=>{if(!e.key||e.key.includes(':read:'))refresh()})
}

function resume(section,book){
  const last=recentReading(book)
  section.parentElement.querySelector('.resume-book')?.remove()
  for(const link of section.querySelectorAll('a')){
    const n=Number(new URL(link.href).searchParams.get('episode'))
    link.removeAttribute('aria-current')
    if(!n)continue
    link.href=last?.episode?'../../'+readingUrl(book,n,last.origin,last.keys):
      '../../?'+new URLSearchParams({id:book.storyId,v:book.version,episode:n})
    if(last?.episode===n)link.setAttribute('aria-current','location')
  }
  if(!last)return
  const primary=document.createElement('a')
  primary.className='resume-book'
  primary.textContent=last.action+' →'
  primary.href='../../'+last.url
  section.before(primary)
}

async function loadContents(){
  const book=await (await fetch('manifest.json')).json()
  const firstNew=book.episodeCount
  const section=document.querySelector('main section')
  extraContents(section,book).catch(()=>{})
  if(!book.episodeCount)return
  resume(section,book)
  addEventListener('pageshow',event=>{if(event.persisted)resume(section,book)})
  await extendBooks([book])
  if(book.episodeCount===firstNew)return
  const descending=section.firstElementChild.href.includes('episode='+firstNew)
  const added=document.createDocumentFragment()
  for(const [index,chapter] of book.chapters.slice(firstNew).entries()){
    const n=firstNew+index+1
    const link=document.createElement('a')
    link.href='../../?'+new URLSearchParams({id:book.storyId,v:book.version,episode:n})
    link.textContent=n+'화 · '+chapter.title
    if(n===book.episodeCount)link.className='episode-link'
    if(descending)added.prepend(link)
    else added.append(link)
  }
  if(descending){
    section.firstElementChild.classList.remove('episode-link')
    section.prepend(added)
  }else section.append(added)
  resume(section,book)
}
loadContents().catch(()=>{
  const message=document.createElement('small')
  message.textContent='추가 연재 목록을 확인하지 못했습니다. 기존 회차는 읽을 수 있습니다.'
  document.querySelector('main section')?.before(message)
})
