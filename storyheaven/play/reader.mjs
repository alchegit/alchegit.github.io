import {advance,validate,visible,parseData} from './engine.mjs'
import {book,slot,episodeId,readingUrl,rememberPath,rememberReading,specialKey} from './storage.mjs'
import {track as logEvent} from './events.mjs'
import {extendBooks,publicData} from './publications.mjs'
import {alternative,completedRoutes,episodeStory,take,unseenChoices} from './branches.mjs'
import {extras,hints} from './afterwords.mjs'
import {drawMap} from './choice-map.mjs'
const $=id=>document.getElementById(id), body=$('text'), actions=$('actions'),dialog=document.querySelector('dialog')
function put(root,tag,text,cls=''){
  const node=document.createElement(tag)
  node.className=cls
  node.textContent=text
  root.append(node)
  return node
}
function button(label,fn,root=actions){
  const el=put(root,'button',label)
  el.onclick=fn
  return el
}
async function get(path){
  const r=await fetch(path)
  if(!r.ok)throw Error(path)
  return parseData(await r.text())
}
async function start(){
  if(!window.storyFeatures?.reader)throw Error()
  const catalog=await get('catalog.json'), query=new URLSearchParams(location.search)
  const id=query.get('id')||catalog[0].storyId
  const editions=catalog.filter(m=>m.storyId===id)
  let entry=editions.find(m=>!query.has('v')||String(m.version)===query.get('v'))
  if(!query.has('v'))try{
    entry=editions.find(m=>{
      const s=JSON.parse(localStorage.getItem('storyheaven:interactive:'+id+':v'+m.version))
      return s&&!s.completed
    })||entry
  }catch{}
  if(!entry||!/^[-\w]+$/.test(id))throw Error()
  const dir=id+'/v'+entry.version+'/'
  const number=Number(query.get('episode'))
  const originalCount=entry.episodeCount
  const update=entry.requests?extendBooks([entry]).catch(()=>false):null
  const prologue=await get(dir+'story.json')
  if(update&&number>originalCount){
    const loaded=await update
    if(number>entry.episodeCount){
      body.textContent=loaded===false?'추가 연재 목록에 연결하지 못했습니다. 잠시 후 다시 확인해 주세요.':number+'화는 아직 공개되지 않았습니다.'
      button('다시 확인',()=>location.reload())
      put(actions,'a','기존 회차 보기').href=dir
      return
    }
  }
  if(prologue.meta.storyId!==id||prologue.meta.version!==entry.version)throw Error()
  const serial=entry.episodeCount>0&&entry.chapters?.length===entry.episodeCount
  const chapters=entry.chapters??[]
  const episode=serial&&Number.isInteger(number)&&number>0&&number<=chapters.length?number:0
  const compare=serial&&id==='hunter'&&!episode&&query.has('compare')
  let story=prologue,origin,chapter,insertedScene
  let special,progress=[]
  const continuation=ending=>ending==='hidden'&&special?special.continuesAs:ending
  const historyKeys=[]
  const chapterUrl=(n,keys=historyKeys)=>readingUrl(entry,n,origin,keys)
  const chapterId=n=>episodeId(id,n,origin,historyKeys,chapters)
  const trailKey=()=>slot(prologue.meta)+':trail:'+origin
  async function loadChapter(n){
    if(!chapters[n-1].published)return get(dir+'episode-'+n+'.json')
    const data=await publicData('/'+id+'/episodes/'+n)
    if(!data?.title?.startsWith(n+'화. '))throw Error('invalid_episode')
    return data
  }
  if(episode){
    try{chapter=await loadChapter(episode)}
    catch{
      body.textContent=episode+'화 원고를 불러오지 못했습니다. 선택 기록은 유지됩니다.'
      button('다시 확인',()=>location.reload())
      put(actions,'a','회차 목록').href=dir
      return
    }
    const prior=book(prologue)
    const previous=query.get('from')||(!prior.damaged&&prior.state.endingId)
    origin=prologue.graph.nodes[previous]?.ending?previous:'new'
    let trail=[]
    try{
      const saved=JSON.parse(localStorage.getItem(trailKey()))
      if(Array.isArray(saved))trail=saved
    }catch{}
    for(let n=1;n<episode;n++){
      const {param,choices}=chapters[n-1]
      const samePath=historyKeys.every((key,i)=>trail[i]===key)
      let outcome=query.get(param)||(samePath&&trail[n-1])
      if(!outcome)try{
        const saved=JSON.parse(localStorage.getItem(slot({...prologue.meta,storyId:chapterId(n)})))
        outcome=saved?.continuation??saved?.endingId
      }catch{}
      if(!Object.hasOwn(choices,outcome)){
        body.replaceChildren()
        put(body,'h1',chapter.title)
        put(body,'p',n+'화의 어느 선택에서 이어 읽을까요?')
        for(const [key,label] of Object.entries(choices)){
          put(actions,'a',label,'episode-link').href=chapterUrl(episode,[...historyKeys,key])
        }
        if(episode>=4){
          const defaults=chapters.slice(historyKeys.length,episode-1).map(c=>Object.keys(c.choices)[0])
          put(actions,'a',episode+'화 바로 읽기 · 추천 경로').href=chapterUrl(episode,[...historyKeys,...defaults])
        }
        put(actions,'a',n+'화부터 읽기').href=chapterUrl(n)
        return
      }
      historyKeys.push(outcome)
    }
    const assembled=episodeStory(entry,prologue,episode,origin,historyKeys,chapter)
    story=assembled.story
    special=assembled.special
    progress=assembled.progress
    insertedScene=assembled.insertedScene
    // Preserve the OAuth callback until Supabase initializes.
    if(!location.hash&&!query.has('code'))history.replaceState(null,'',chapterUrl(episode))
  }
  const {graph:g,meta:m,scenes}=story
  const track=compare?()=>{}:logEvent
  const original=compare?await get(dir+'original.json'):null
  const currentScenes={gym:scenes.gym,sky:scenes.sky}
  let compact=query.get('edition')!=='original'
  function setEdition(){
    for(const key of ['gym','sky']){
      scenes[key]=compact?currentScenes[key]:{...currentScenes[key],blocks:original[key].map(text=>({type:'paragraph',text}))}
    }
  }
  if(compare)setEdition()
  const paths=validate(story),endings=new Set(paths.map(p=>p.ending)),count=endings.size
  const extra=!compare&&entry.version===1&&extras[id]?.episode===episode?extras[id]:null
  const hint=c=>c.teaser||(entry.version===1&&hints[id]?.[episode]?.[episode?c.to:c.id])
  const routesRead=completedRoutes(entry,episode,new Set([...endings].filter(key=>!special||key!=='hidden')))
  function finishEnding(ending){
    if(special&&ending==='hidden'){
      try{localStorage.setItem(specialKey(entry,episode),'1')}catch{}
    }else routesRead.mark(ending)
  }
  $('name').textContent=document.title=m.title
  const store=book(story,compare)
  if(!query.has('v')&&!compare&&!episode)history.replaceState(null,'','?id='+id+'&v='+m.version)
  let state=store.state,busy=false
  let stopReading,endObserver,markFinished
  const positions=new Map()
  let controls
  if(compare){
    controls=document.createElement('nav')
    controls.className='comparison'
    controls.setAttribute('aria-label','시독 원고 비교')
    $('warning').before(controls)
    const first=query.get('compare')
    if(first==='gym'||first==='sky')state=branch(first)
  }
  function branch(key){
    const fresh=store.create()
    return advance(story,fresh,{from:g.start,seq:0,choiceId:g.nodes[g.start].choices.find(c=>c.to===key).id})
  }
  function comparison(){
    controls.replaceChildren()
    const current=state.nodeId
    const positionKey=()=>state.nodeId+':'+compact
    function switchTo(key,edition){
      if(busy)return
      positions.set(positionKey(),scrollY)
      compact=edition
      setEdition()
      if(current!==key)state=key===g.start?store.create():branch(key)
      render()
      scrollTo(0,positions.get(positionKey())||0)
    }
    for(const [key,label] of [['start','처음'],['gym','체육관'],['sky','옥상']]){
      const el=button(label,()=>switchTo(key,compact),controls)
      el.setAttribute('aria-pressed',String(current===key))
    }
    if(current==='gym'||current==='sky'){
      for(const [label,value] of [['원본',false],['개선본',true]]){
        const el=button(label,()=>switchTo(current,value),controls)
        el.setAttribute('aria-pressed',String(compact===value))
      }
    }else put(controls,'small','비교 시독')
  }
  // Keep reading position separate from the versioned choice log.
  const bookmarkKey=slot(m)+':position'
  let timer
  function remember(){
    if(store.memory||!body.querySelector('h1'))return
    try{
      const saved=JSON.parse(localStorage.getItem(slot(m)))
      if(saved?.runId!==state.runId||saved.seq!==state.seq)return
      const blocks=body.querySelectorAll(':scope > div')
      const index=scrollY<20?-1:Array.from(blocks).findIndex(el=>el.getBoundingClientRect().bottom>90)
      if(index<0){localStorage.removeItem(bookmarkKey);return}
      localStorage.setItem(bookmarkKey,JSON.stringify({run:state.runId,node:state.nodeId,index,offset:blocks[index].getBoundingClientRect().top,
        payoff:chapter?.payoffFrom,relationship:Boolean(insertedScene)}))
    }catch{}
  }
  async function restore(){
    const current=state
    try{
      const mark=JSON.parse(localStorage.getItem(bookmarkKey))
      if(mark?.run!==current.runId||mark.node!==current.nodeId||!Number.isFinite(mark.offset))return
      let index=mark.index
      if(insertedScene&&!current.completed&&!mark.relationship&&index>=insertedScene.index)index+=insertedScene.length
      // Bookmarks from before this scene was added use the original paragraph order.
      const oldRoute=chapter?.routes[current.endingId]
      if(oldRoute?.payoff&&!mark.payoff&&index>=oldRoute.payoffAfter){
        index+=oldRoute.payoff[historyKeys[chapter.payoffFrom-1]].length
      }
      const block=body.querySelectorAll(':scope > div')[index]
      if(!block)return
      await Promise.allSettled([document.fonts.ready,...Array.from(body.querySelectorAll('img'),img=>img.decode())])
      if(current===state&&scrollY<20)scrollBy(0,block.getBoundingClientRect().top-mark.offset)
    }catch{}
  }
  history.scrollRestoration='manual'
  addEventListener('scroll',()=>{clearTimeout(timer);timer=setTimeout(remember,350)},{passive:true})
  addEventListener('pagehide',remember)
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)remember()
    else markFinished?.()
  })
  function panel(title){
    const p=$('panel')
    p.replaceChildren()
    put(p,'h2',title).id='panel-title'
    if(!dialog.open)dialog.showModal()
    dialog.scrollTop=0
    return p
  }
  let previewEnd
  dialog.addEventListener('close',()=>{
    previewEnd?.disconnect()
    dialog.classList.remove('side-reader','choice-map')
    $('panel').replaceChildren()
  })
  function sidePanel(label,title){
    dialog.classList.add('side-reader')
    const p=panel(title)
    const tag=document.createElement('small')
    tag.textContent=label
    p.prepend(tag)
    const article=put(p,'article','')
    article.style.cssText=body.style.cssText
    return {p,article}
  }
  function showExtra(){
    if(!extra||routesRead.finished.size<2)return
    const {p,article}=sidePanel('외전 · '+extra.by,extra.title)
    for(const text of extra.text)put(article,'div',text,'paragraph')
    button('본편으로 돌아가기',()=>dialog.close(),p)
    track('extra_open',m,state)
  }
  function bonus(root){
    if(!extra)return
    if(routesRead.finished.size>=2){
      button('외전 읽기 · '+extra.title,showExtra,root).className='bonus-link'
    }else put(root,'small','외전 · '+(episode?'일반 결말 두 개':'서로 다른 결말 두 개')+'를 끝까지 읽으면 열려요 ('+routesRead.finished.size+'/2)')
  }
  const showChapters=episode||(serial&&!g.flags.length)
  $('clues').onclick=()=>{
    if(showChapters){
      const p=panel('회차 목록')
      const title=prologue.scenes[prologue.graph.start].title
      if(episode)put(p,'a',title).href='?id='+id+'&v='+entry.version
      else button(title+' · 다시 읽기',()=>{dialog.close();restart()},p)
      for(const [i,item] of chapters.entries()){
        const title=(i+1)+'화. '+item.title
        if(episode===i+1)button(title+' · 다시 읽기',()=>{dialog.close();restart()},p)
        else {
          const link=put(p,'a','')
          put(link,'span',title)
          link.href=episode?chapterUrl(i+1,state.completed?[...historyKeys,continuation(state.endingId)]:historyKeys):'?id='+id+'&v='+entry.version+'&episode='+(i+1)
          const outcome=historyKeys[i]
          if(outcome)put(link,'small','내 선택 · '+item.choices[outcome])
        }
      }
      if(state.completed)put(p,'p','내 선택 · '+g.nodes[state.endingId].ending)
      if(extra&&routesRead.finished.size>=2)bonus(p)
      return
    }
    const p=panel('단서함')
    if(extra&&routesRead.finished.size>=2)bonus(p)
    if(!state.flags.length)put(p,'p','아직 모은 단서가 없습니다.')
    for(const f of state.flags){
      const d=put(p,'details','')
      put(d,'summary',m.clues[f])
      const origin=state.log.find(a=>g.nodes[a.from].choices?.find(c=>c.id===a.choiceId)?.set.includes(f))
      put(d,'p',visible(scenes[origin.target],state.flags).map(b=>b.text).join('\n'))
      d.ontoggle=()=>{if(d.open)track('clue_open',m,state,{clue:f})}
    }
  }
  const settingsKey='storyheaven.reader-settings.v1'
  let settings={}
  try{settings=JSON.parse(localStorage.getItem(settingsKey))||{}}catch{}
  function apply(){
    body.style.fontSize=Math.min(28,Math.max(16,Number(settings.size)||19))+'px'
    body.style.lineHeight=Math.min(2.5,Math.max(1.7,Number(settings.line)||1.9))
    body.style.fontFamily=settings.font==='sans'?'sans-serif':'Batang,serif'
    document.body.dataset.theme=settings.theme||'night'
  }
  apply()
  $('prefs').onclick=()=>{
    const p=panel('독서 설정')
    if(!compare){
      const group=put(p,'div','','choice-settings')
      import('./choice-stats.mjs').then(({participation})=>{
        if(group.isConnected)participation(group)
      }).catch(()=>{})
    }
    if(entry.requests&&!compare){
      const opt=put(put(p,'label','회원 독서 통계 전송 (선택)'),'input','')
      opt.type='checkbox'
      try{opt.checked=localStorage.getItem('storyheaven:reading-stats')==='yes'}catch{opt.disabled=true}
      opt.onchange=()=>{
        localStorage.setItem('storyheaven:reading-stats',opt.checked?'yes':'no')
        if(!opt.checked)stopReading?.()
      }
      put(p,'small','로그인 시 다음 장면부터 회차 열람, 끝 도달, 재독 여부와 화면 표시 시간을 집계합니다.')
    }
    for(const [k,title,list] of [['size','글자 크기',[16,18,19,20,22,24,26,28]],['line','줄 간격',[1.7,1.9,2.1,2.3,2.5]],['font','글꼴',['명조','고딕']],['theme','배경',['야간','종이','회색']]]){
      const select=put(put(p,'label',title),'select','')
      list.forEach((v,i)=>select.add(new Option(v,({font:['serif','sans'],theme:['night','paper','mist']})[k]?.[i]??v)))
      select.value=settings[k]??({size:19,line:1.9,font:'serif',theme:'night'})[k]
      select.onchange=()=>{
        settings[k]=select.value
        apply()
        if(!compare)try{localStorage.setItem(settingsKey,JSON.stringify(settings))}catch{}
      }
    }
  }
  const choices=s=>s.log.filter(a=>a.choiceId!=='continue').map(a=>({...a,label:g.nodes[a.from].choices.find(c=>c.id===a.choiceId).label}))
  function writeScene(article,scene,s){
    for(const block of visible(scene,s.flags)){
      const el=put(article,'div',block.type==='chat'?'작품 속 메신저\n'+block.text:block.type==='image'?'':block.text,block.type)
      if(block.type==='image'){const img=put(el,'img','');img.alt=block.text;img.src=dir+block.src}
      if(block.type==='audio'){const audio=put(el,'audio','');audio.controls=true;audio.src=dir+block.src;audio.preload='none'}
    }
  }
  function openMap(){
    if(busy||compare)return
    const from=episode?origin:state.endingId||'new'
    const ctx={prologue,entry,episode,origin:from,historyKeys,state,store,continuation,special,open:visit}
    let canvas
    function draw(top){
      previewEnd?.disconnect()
      dialog.classList.remove('side-reader')
      dialog.classList.add('choice-map')
      const p=panel('선택 지도')
      canvas=drawMap(p,ctx)
      if(top!==undefined)canvas.scrollTop=top
    }
    async function visit(n,log,choiceId,keys=[],unknown=false){
      const top=canvas.scrollTop
      const back=()=>draw(top)
      const current=n===episode
      const source=canvas
      const revision=ctx.revision
      if(source.getAttribute('aria-busy')==='true')return
      source.setAttribute('aria-busy','true')
      try{
        const assembled=current?{story,special}:!n?{story:prologue}:
          episodeStory(entry,prologue,n,from,keys,await loadChapter(n))
        if(!source.isConnected||!dialog.open||revision!==ctx.revision)return
        const target=assembled.story
        const history=current?store:book(target)
        const all=current?paths:validate(target)
        const fork=history.create(log,state.runId)
        const point=choiceId&&!unknown?take(target,fork,choiceId):fork
        if(history.damaged||fork.seq!==log.length||choiceId&&!unknown&&point===fork)throw Error('invalid_checkpoint')
        dialog.classList.remove('choice-map')
        const show=(s,previous)=>{
          previewEnd?.disconnect()
          const scene=target.scenes[s.nodeId]
          const {p,article}=sidePanel('선택 지도 · '+(n?n+'화':serial?'프롤로그':'단편'),scene.title)
          const returnButton=button('지도로 돌아가기',back,p)
          p.prepend(returnButton)
          returnButton.className='map-back'
          writeScene(article,scene,s)
          let focusChoice
          if(!s.completed){
            for(const c of target.graph.nodes[s.nodeId].choices||[{id:'continue',label:'계속'}]){
              const route=button(c.label,()=>{
                const scroll=dialog.scrollTop
                show(take(target,s,c.id),()=>{show(s,previous);dialog.scrollTop=scroll})
              },p)
              if(unknown&&s===fork&&c.id===choiceId){
                focusChoice=route
                route.className='map-suggested'
                route.textContent='미발견 · '+c.label
              }
            }
          }else{
            const end=put(article,'span','','reading-end')
            if(typeof IntersectionObserver==='function'){
              previewEnd=new IntersectionObserver(entries=>{
                if(!end.isConnected||!dialog.open||document.hidden||!entries.some(e=>e.isIntersecting))return
                previewEnd.disconnect()
                history.discover(s.endingId)
                if(!n&&!history.memory)rememberPath(target.meta,s)
                if(current){
                  finishEnding(s.endingId)
                  refreshPaths()
                }else if(assembled.special&&s.endingId==='hidden'){
                  try{localStorage.setItem(specialKey(entry,n),'1')}catch{}
                }else completedRoutes(entry,n,new Set(all.map(path=>path.ending))).mark(s.endingId)
              },{root:dialog})
              previewEnd.observe(end)
            }
          }
          const apply=button(s.completed?'이 길로 이어 읽기':'이 지점부터 다시 읽기',async()=>{
            if(busy||apply.disabled)return
            apply.disabled=true
            if(current){
              dialog.close()
              await commit(s,'replay_start',{mode:'branch'})
              return
            }
            if(history.memory){
              put(p,'small','이 기기에서는 저장할 수 없습니다. 이 창에서 계속 읽어 주세요.')
              return
            }
            const next=s.endingId==='hidden'&&assembled.special?{...s,continuation:assembled.special.continuesAs}:s
            const save=()=>apply.isConnected&&dialog.open&&history.save(next)
            let saved
            try{saved=navigator.locks?await navigator.locks.request('story-'+id,save):save()}
            catch{saved=save()}
            if(!saved||history.memory){
              put(p,'small',saved?'저장 공간이 부족합니다.':'다른 탭에서 진행 기록이 바뀌었습니다. 지도를 다시 열어 주세요.')
              return
            }
            location.assign(readingUrl(entry,n,from,keys))
          },p)
          apply.className='map-adopt'
          if(previous)button('이전 장면',previous,p)
          dialog.scrollTop=0
          if(focusChoice){
            focusChoice.focus({preventScroll:true})
            dialog.scrollTop=Math.max(0,focusChoice.getBoundingClientRect().top-dialog.getBoundingClientRect().top-dialog.clientHeight*.55)
          }else returnButton.focus({preventScroll:true})
        }
        show(point,point!==fork?()=>show(fork):null)
      }catch{
        if(!source.isConnected||!dialog.open||revision!==ctx.revision)return
        source.removeAttribute('aria-busy')
        const status=source.querySelector('.map-status')||put(source,'p','','map-status')
        status.textContent='이 장면을 열지 못했습니다. 원래 기록은 그대로입니다.'
        status.setAttribute('role','alert')
        source.prepend(status)
        source.scrollTop=0
      }
    }
    draw()
    if(update)update.then(()=>{
      if(canvas.isConnected&&dialog.open&&ctx.view==='serial'&&ctx.size!==chapters.length)draw(canvas.scrollTop)
    })
  }
  $('map').onclick=openMap
  function explore(fork,choice,back){
    previewEnd?.disconnect()
    const alt=take(story,fork,choice.id)
    const scene=scenes[alt.nodeId]
    const {p,article}=sidePanel('다른 길 · '+(episode?episode+'화':serial?'프롤로그':'단편'),scene.title)
    writeScene(article,scene,alt)
    if(!alt.completed){
      const next=g.nodes[alt.nodeId].choices
      const fresh=unseenChoices(story,paths,alt,store.found)
      for(const c of next||[{id:'continue',label:'계속'}]){
        const label=next&&!fresh.includes(c)?c.label+' · 이미 본 결말':c.label
        button(label,()=>{
          const top=dialog.scrollTop
          explore(alt,c,()=>{
            explore(fork,choice,back)
            dialog.scrollTop=top
          })
        },p)
      }
    }else{
      const end=put(article,'span','','reading-end')
      const unlock=put(p,'div','','extra-slot')
      const finish=()=>{
        if(document.hidden||!dialog.open||!end.isConnected)return
        previewEnd?.disconnect()
        store.discover(alt.endingId)
        if(!episode&&!store.memory)rememberPath(m,alt)
        finishEnding(alt.endingId)
        refreshPaths()
        if(extra&&routesRead.finished.size>=2)bonus(unlock)
      }
      if(typeof IntersectionObserver==='function'){
        previewEnd=new IntersectionObserver(entries=>{
          if(entries.some(e=>e.isIntersecting))finish()
        },{root:dialog})
        previewEnd.observe(end)
      }
      button(serial?'이 길로 이어 읽기':'이 결말로 저장',async()=>{
        if(busy)return
        dialog.close()
        await commit(alt,'replay_start',{mode:'branch'})
        if(state===alt)actions.scrollIntoView({block:'start'})
      },p)
    }
    if(back)button('이전 장면',back,p)
    button('원래 장면으로 돌아가기',()=>dialog.close(),p)
    dialog.scrollTop=0
  }
  function comparePast(route){
    const n=chapter.payoffFrom
    const past=chapters[n-1]
    const original=historyKeys[n-1]
    const other=Object.keys(past.choices).find(k=>k!==original)
    const labels={...past.choices}
    const {p,article}=sidePanel(n+'화 · '+past.title,'그때 다른 선택을 했다면')
    const tabs=document.createElement('div')
    tabs.className='past-tabs'
    tabs.setAttribute('role','group')
    tabs.setAttribute('aria-label',n+'화의 선택')
    article.before(tabs)
    const show=key=>{
      for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.value===key))
      article.replaceChildren()
      put(article,'small',labels[key])
      put(article,'p',route.text[route.payoffAfter-1],'past-context')
      for(const line of route.payoff[key])put(article,'div',line,'paragraph')
      put(article,'p',route.text[route.payoffAfter],'past-context')
      dialog.scrollTop=0
    }
    button('지금 경로',()=>show(original),tabs).value=original
    button('다른 경로',()=>show(other),tabs).value=other
    button('본편으로 돌아가기',()=>dialog.close(),p)
    show(other)
    // Older static manifests contain result titles, not the wording of the choice.
    if(!past.published)get(dir+'episode-'+n+'.json').then(source=>{
      if(!article.isConnected)return
      for(const key of [original,other])labels[key]=source.routes[key].label
      article.querySelector('small').textContent=labels[tabs.querySelector('[aria-pressed=true]').value]
    }).catch(()=>{})
  }
  function compareRelationship(){
    const {actor,firstFrom,secondFrom,scenes}=chapter.relationship
    const {p,article}=sidePanel(episode+'화 · 인물의 선택',actor+'의 다른 대답')
    const controls=put(p,'div','','relationship-controls')
    article.before(controls)
    const values=[historyKeys[firstFrom-1],historyKeys[secondFrom-1]]
    const selectors=[firstFrom,secondFrom].map((n,index)=>{
      const group=put(controls,'div','','relationship-options')
      group.setAttribute('role','group')
      group.setAttribute('aria-label',n+'화의 선택')
      put(group,'small',n+'화')
      const source=chapters[n-1]
      const chosen=historyKeys[n-1]
      for(const [key,text] of Object.entries(source.choices)){
        const option=button(text,()=>{values[index]=key;read()},group)
        option.value=key
        if(key===chosen)option.dataset.original='true'
      }
      if(!source.published)get(dir+'episode-'+n+'.json').then(data=>{
        for(const option of group.querySelectorAll('button'))option.textContent=data.routes[option.value].label
      }).catch(()=>{})
      return group
    })
    const reset=button('내 선택으로 보기',()=>{
      values[0]=historyKeys[firstFrom-1]
      values[1]=historyKeys[secondFrom-1]
      read()
    },controls)
    const read=()=>{
      selectors.forEach((group,i)=>{
        for(const option of group.querySelectorAll('button'))option.setAttribute('aria-pressed',String(option.value===values[i]))
      })
      const same=values[0]===historyKeys[firstFrom-1]&&values[1]===historyKeys[secondFrom-1]
      reset.disabled=same
      article.replaceChildren()
      put(article,'small',same?'내가 읽은 장면':'다른 가능성 · 저장 안 함')
      for(const line of scenes[values[0]][values[1]])put(article,'div',line,'paragraph')
      dialog.scrollTop=0
    }
    button('본편으로 돌아가기',()=>dialog.close(),p)
    read()
  }
  function refreshPaths(){
    const section=actions.querySelector('.paths')
    if(!section)return
    const heading=actions.querySelector('[data-found]')
    if(heading){
      heading.textContent=heading.dataset.found+store.found.size+' / '+count
      heading.nextElementSibling.textContent=[...store.found].map(k=>g.nodes[k].ending).join(' · ')
    }
    section.replaceChildren()
    const suggestion=alternative(story,paths,state,special?new Set([...store.found,'hidden']):store.found,store.create)
    const first=state.log.find(step=>step.choiceId!=='continue')
    const other=first&&g.nodes[first.from].choices.find(c=>c.id!==first.choiceId)
    const choice=suggestion?.choice||other
    if(choice){
      const lead=hint(choice)
      put(section,'small',(suggestion?'아직 보지 않은 길':'다시 만나는 길')+(episode?' · '+store.found.size+' / '+count:''))
      if(lead)put(section,'p',lead,'unread')
      button('다른 선택 · '+choice.label,()=>explore(suggestion?.fork||store.create(state.log.slice(0,first.seq),state.runId),choice),section)
    }
    if(special&&state.endingId!=='hidden'){
      const secret=g.nodes.bus.choices.find(c=>c.to==='hidden')
      put(section,'p',special.lead,'unread')
      button('숨은 선택 · '+special.label,()=>explore(store.create([],state.runId),secret),section).className='special-choice'
    }else if(!special&&progress.length){
      const clues=put(section,'details','','special-clues')
      put(clues,'summary','숨은 길의 단서 · '+progress.filter(r=>r.met).length+' / '+progress.length)
      for(const step of progress){
        const link=put(clues,'a','')
        link.href=chapterUrl(step.episode)
        put(link,'small',step.episode+'화 · '+(step.met?'발견':'다시 읽기 →'))
        put(link,'span',step.hint)
      }
    }
    const route=chapter?.routes[state.endingId]
    if(route?.payoff){
      button(chapter.payoffFrom+'화에서 다른 선택을 했다면',()=>comparePast(route),section).className='past-choice'
    }
    if(chapter?.relationship){
      button(chapter.relationship.actor+'의 다른 대답 보기',compareRelationship,section).className='relationship-choice'
    }
    bonus(put(section,'div','','extra-slot'))
  }
  async function restart(log=[],choiceId){
    const fork=store.create(log,state.runId)
    const next=choiceId?advance(story,fork,{from:fork.nodeId,seq:fork.seq,choiceId}):fork
    await commit(next,'replay_start',{mode:log.length||choiceId?'branch':'first'})
    if(choiceId&&state===next)track('choice_commit',m,next,{choiceId})
  }
  async function commit(next,event,extra={}){
    if(busy||next===state&&event==='choice_commit')return
    busy=true
    const save=()=>store.save(next.endingId==='hidden'&&special?{...next,continuation:special.continuesAs}:next)
    let ok
    try{ok=navigator.locks?await navigator.locks.request('story-'+id,save):save()}catch{ok=save()}
    if(!ok){
      actions.replaceChildren()
      put(actions,'p','다른 탭에서 진행 기록이 바뀌었습니다.')
      button('최신 기록 열기',()=>location.reload())
      return
    }
    const transitioned=state!==next
    state=next
    if(store.memory&&!compare)$('warning').textContent='이 기기에는 진행 상황이 저장되지 않습니다.'
    if(event==='choice_commit')track(event,m,state,extra)
    render(event)
    if(event&&event!=='choice_commit')track(event,m,state,extra)
    if(state.completed&&transitioned)track('ending_reached',m,state)
    // The old buttons are detached; the newly rendered choices are ready now.
    busy=false
  }
  function render(event){
    stopReading?.()
    endObserver?.disconnect()
    markFinished=null
    if(compare)comparison()
    const s=state,scene=scenes[s.nodeId],node=g.nodes[s.nodeId]
    if(episode&&!store.memory)try{
      const keys=s.completed?[...historyKeys,continuation(s.endingId)]:historyKeys
      localStorage.setItem(trailKey(),JSON.stringify(keys))
    }catch{}
    body.replaceChildren();actions.replaceChildren()
    $('map').hidden=compare
    $('clues').textContent=showChapters?'회차 목록':'단서함 '+s.flags.length
    put(body,'small',scene.time+'  /  '+(special&&s.endingId==='hidden'?'특별 결말':episode?'1부':m.genre))
    const heading=put(body,'h1',scene.title)
    heading.tabIndex=-1
    const lastStep=s.log.at(-1)
    if(!compare&&lastStep&&lastStep.choiceId!=='continue'&&(event==='choice_commit'||!event)){
      const area=put(body,'aside','','choice-summary')
      import('./choice-stats.mjs').then(({showChoiceStats})=>{
        showChoiceStats(area,entry,episode,lastStep,g.nodes[lastStep.from].choices,event==='choice_commit')
      }).catch(()=>area.remove())
    }
    if(!s.seq&&!episode){
      const picture=put(body,'picture','',entry.portrait?'dual-cover':'')
      if(entry.portrait){
        const source=put(picture,'source','')
        source.media='(max-width: 600px) and (orientation: portrait)'
        source.srcset=dir+entry.portrait
      }
      const cover=put(picture,'img','')
      if(!entry.portrait&&serial)cover.className='pilot-cover'
      else if(!entry.portrait)cover.style.aspectRatio='auto 16/9'
      cover.src=dir+m.cover
      cover.alt=m.title+' 표지'
      put(body,'small',m.contentNotice)
    }
    writeScene(body,scene,s)
    let last=body.lastElementChild
    if(s.completed){
      last=put(body,'span','','reading-end')
      last.setAttribute('aria-hidden','true')
    }
    if(!compare){
      const finish=!store.memory&&rememberReading(entry,episode,origin,historyKeys,s,continuation(s.endingId))
      if(s.completed&&typeof IntersectionObserver==='function'){
        markFinished=()=>{
          if(!last.isConnected||document.hidden)return
          const bounds=last.getBoundingClientRect()
          if(bounds.top>innerHeight||bounds.bottom<0)return
          if(finish)finish()
          if((extra||special)&&!routesRead.finished.has(s.endingId)){
            finishEnding(s.endingId)
            const extraSlot=actions.querySelector('.paths .extra-slot')
            if(extraSlot){
              extraSlot.replaceChildren()
              bonus(extraSlot)
            }
          }
          endObserver.disconnect()
          markFinished=null
        }
        endObserver=new IntersectionObserver(entries=>{
          if(last.isConnected&&entries.some(e=>e.isIntersecting))markFinished?.()
        })
        endObserver.observe(last)
      }
    }
    if(entry.requests&&!compare&&readingConsent()){
      import('./demand.mjs').then(({recordReading})=>{
        if(last.isConnected)stopReading=recordReading(entry,episode,s.completed,Boolean(s.parentRunId),last)
      }).catch(()=>{})
    }
    if(!s.completed){
      if(node.choices)put(actions,'small','선택 '+(choices(s).length+1))
      const fresh=!serial&&!compare&&store.found.size?unseenChoices(story,paths,s,store.found):null
      for(const c of node.choices||[{id:'continue',label:'계속'}]){
        const hidden=special&&c.to==='hidden'
        const label=hidden?'숨은 선택 · '+c.label:node.choices&&fresh&&!fresh.includes(c)?c.label+' · 이미 본 결말':c.label
        const option=button(label,event=>{
          if(busy||s!==state||event.detail>1)return
          const next=advance(story,s,{from:s.nodeId,seq:s.seq,choiceId:c.id})
          commit(next,node.choices?'choice_commit':null,{choiceId:c.id})
        })
        if(hidden)option.className='special-choice'
      }
    }else if(episode){
      put(actions,'h2',episode+'화 끝')
      if(chapters[episode])put(actions,'a',(episode+1)+'화 읽기 · '+chapters[episode].title,'episode-link').href=chapterUrl(episode+1,[...historyKeys,continuation(s.endingId)])
      else if(entry.requests&&episode%5===0){
        const panel=put(actions,'div','연재 요청 확인 중…')
        Promise.all([update,import('./demand.mjs')]).then(([, {showRequest}])=>{
          if(!panel.isConnected)return
          if(!chapters[episode]){
            const jump=query.get('at')==='request'
            query.delete('at')
            return showRequest(panel,entry).then(()=>{
              if(jump&&panel.isConnected)panel.scrollIntoView({block:'center'})
            })
          }
          const next=document.createElement('a')
          next.className='episode-link'
          next.textContent=(episode+1)+'화 읽기 · '+chapters[episode].title
          next.href=chapterUrl(episode+1,[...historyKeys,continuation(s.endingId)])
          panel.replaceWith(next)
        })
          .catch(()=>{panel.textContent='요청 현황을 불러오지 못했습니다. 새로고침해 주세요.'})
      }else put(actions,'small','다음 화 준비 중')
      put(actions,'div','','paths')
      refreshPaths()
      button(episode+'화 다시 읽기',()=>restart())
      if(episode>1)put(actions,'a',(episode-1)+'화로 돌아가기').href=chapterUrl(episode-1)
      put(actions,'a','프롤로그로 돌아가기').href='?id='+id+'&v='+entry.version
    }else{
      if(serial&&!compare){
        const next=put(actions,'a','1화 읽기 · '+chapters[0].title,'episode-link')
        next.href='?id='+id+'&v='+entry.version+'&episode=1&from='+s.endingId
      }
      const foundLabel=compare?'시독 중 발견한 결말 ':serial?'프롤로그에서 발견한 결말 ':'이 기기에서 발견한 결말 '
      put(actions,'h2',foundLabel+store.found.size+' / '+count).dataset.found=foundLabel
      put(actions,'small',[...store.found].map(k=>g.nodes[k].ending).join(' · '))
      const history=choices(s)
      if(!compare){
        put(actions,'div','','paths')
        refreshPaths()
      }
      put(actions,'p',s.flags.map(f=>m.clues[f]).join('\n'))
      const list=put(actions,'ol','')
      for(const a of history)put(list,'li',a.label)
      const d=put(actions,'details','')
      put(d,'summary','선택과 결과 해설')
      for(const a of choices(s))put(d,'p',a.label+' → '+scenes[a.target].title)
      put(d,'p',visible(scene,s.flags).filter(b=>b.type!=='paragraph').map(b=>b.text).join('\n'))
      button('처음부터 다시',()=>restart())
      button('선택 지점에서 다시',()=>{
        const p=panel('돌아갈 선택')
        for(const a of choices(s))button(scenes[a.from].title+' · '+a.label,()=>{dialog.close();restart(s.log.slice(0,a.seq))},p)
      })
    }
    if(s.completed&&!compare){
      const share=button('작품 공유',async()=>{
        const url=new URL(dir,location.href).href
        let result='cancel'
        try{
          if(navigator.share)await navigator.share({title:m.title,text:m.question,url})
          else{await navigator.clipboard.writeText(url);share.textContent='작품 주소 복사 완료'}
          result='success'
        }catch(e){if(e.name!=='AbortError')put(actions,'p',url)}
        track('share_action',m,state,{result})
      })
      put(actions,'a','다른 선택형 소설 보기').href='../#cases'
    }
    if(compare)put(actions,'a','본편으로 돌아가기').href='?id=hunter'
    put(actions,'small','스토리천국 · AI 집필 및 편집 · 허구의 사건입니다.')
    heading.focus({preventScroll:true});scrollTo(0,0)
  }
  if(compare)render()
  else if(store.damaged||store.older){
    body.textContent=store.damaged?'저장 기록 일부를 읽을 수 없습니다. 원래 기록을 보존합니다.':'이전 판의 기록이 있습니다. 이 판을 새로 시작할까요?'
    if(store.damaged)button('마지막 정상 지점에서 계속',()=>commit(state))
    button('새로 시작',()=>commit(store.create(),'story_start'))
  }else if(store.resumed){render();await restore()}
  else await commit(state,'story_start',{source:document.referrer.startsWith(location.origin+'/')?'shelf':'direct'})
}
function readingConsent(){
  try{return localStorage.getItem('storyheaven:reading-stats')==='yes'}catch{return false}
}
start().catch(()=>{body.textContent='이 판을 열 수 없습니다. 서재에서 이용 가능한 사건을 확인해주세요.';put(actions,'a','서재로').href='../'})
