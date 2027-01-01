import {extendBooks} from './publications.mjs'
import {readingUrl,recentReading} from './storage.mjs'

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
