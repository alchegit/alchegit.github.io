import {extendBooks,publicData} from './publications.mjs'
import {readingUrl,recentReading,hasSpecial} from './storage.mjs'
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
      text.textContent=place+'에서 '+(extra.episode?'일반 결말 두 개':'서로 다른 결말 두 개')+'를 끝까지 읽으면 외전이 열립니다.'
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

async function specialContents(section,book){
  for(const [i,chapter] of book.chapters.entries()){
    const n=i+1
    const link=section.querySelector('a[data-special="'+n+'"]')
    if(!hasSpecial(book,n)||link)continue
    const data=chapter.published?await publicData('/'+book.storyId+'/episodes/'+n):
      await (await fetch('episode-'+n+'.json')).json()
    if(!data.special||section.querySelector('a[data-special="'+n+'"]'))continue
    const note=document.createElement('details')
    note.className='extra-contents special-contents'
    const title=document.createElement('summary')
    title.textContent=n+'화 특별 결말 · '+data.special.title
    note.append(title)
    for(const line of data.special.text){
      const paragraph=document.createElement('p')
      paragraph.textContent=line
      note.append(paragraph)
    }
    const row=Array.from(section.querySelectorAll('a')).find(a=>Number(new URL(a.href).searchParams.get('episode'))===n)
    if(row){
      row.dataset.special=n
      row.after(note)
    }
  }
}

function resume(section,book){
  specialContents(section,book).catch(()=>{})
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
