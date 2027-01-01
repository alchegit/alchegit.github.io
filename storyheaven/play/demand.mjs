import {extendBooks} from './publications.mjs'
import {readingUrl,recentReading} from './storage.mjs'
import {decisionText,routeText} from './branches.mjs'

const url='/api/storyheaven/interactive'
const states={open:'요청 모집 중',queued:'연재 확정 · 제작 대기',writing:'연재 확정 · 집필 중',review:'공개 전 검수 중',paused:'제작 일시 정지',failed:'제작 재개 준비 중',ended:'완결',published:'공개 완료'}
function add(parent,tag,text){
  const el=document.createElement(tag)
  el.textContent=text
  parent.append(el)
  return el
}
function action(root,name,fn){
  const button=add(root,'button',name)
  button.type='button'
  button.className='button'
  button.onclick=fn
  return button
}
const range=r=>(r.released+1)+'~'+(r.released+5)+'화'
let auth
export function initAuth(){
  if(!auth)auth=(async()=>{
    if(!window.supabase){
      const script=document.createElement('script')
      script.src='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.110.7'
      await new Promise(resolve=>{
        script.onload=script.onerror=resolve
        setTimeout(resolve,4000)
        document.head.append(script)
      })
    }
    await window.StoryHeavenCommon.init()
  })()
  return auth
}

export async function showRequest(root,entry){
  const common=window.StoryHeavenCommon
  root.setAttribute('aria-live','polite')
  root.className='request-panel'
  root.textContent='연재 요청 확인 중…'
  async function load(){
    try{
      const rounds=await common.api(url,{timeoutMs:6000})
      if(rounds.some(r=>r.id===entry.storyId&&r.released>entry.episodeCount)){
        root.replaceChildren()
        add(root,'strong','다음 이야기가 공개됐습니다.')
        action(root,'새 회차 불러오기',()=>location.reload())
        return
      }
      const row=rounds.find(r=>r.id===entry.storyId&&r.released===entry.episodeCount)
      if(!row)throw Error('unknown_round')
      render(row)
    }catch(e){
      root.replaceChildren()
      add(root,'strong',e.message==='unknown_round'?'다음 연재 요청을 준비 중입니다.':'연재 요청 현황을 불러오지 못했습니다.')
      action(root,'다시 확인',load)
    }
  }
  function render(r){
    root.replaceChildren()
    if(r.phase==='ended'){add(root,'strong','완결 · 함께해 주셔서 감사합니다.');return}
    const open=r.phase==='open'
    add(root,'strong',range(r)+' · '+states[r.phase])
    add(root,'div',r.count+'명 / 목표 '+r.goal+'명')
    const progress=add(root,'progress','')
    progress.max=r.goal
    progress.value=r.count
    progress.setAttribute('aria-label','연재 요청 달성률')
    if(open)add(root,'div',(r.goal-r.count)+'명이 더 모이면 다음 다섯 편을 준비합니다.')
    else if(r.phase!=='published')add(root,'div','집필 완료 '+r.parts+' / 5편')
    if(r.requested)add(root,'small','내 요청이 반영됐습니다.')
    const message=add(root,'div','')
    const signed=common.state.session?.user?.id
    const change=async(requested,notify)=>{
      if(!signed){
        if(!common.state.client){message.textContent='로그인 연결을 확인한 뒤 새로고침해 주세요.';return}
        await common.login()
        return
      }
      if(signed!==common.state.session?.user?.id)return load()
      root.querySelectorAll('button').forEach(b=>b.disabled=true)
      message.textContent='저장 중…'
      try{
        render(await common.api(url+'/'+entry.storyId,{method:'POST',body:{released:r.released,requested,notify},timeoutMs:8000}))
      }catch(e){
        if(e.status===409)return load()
        message.textContent=e.status===401?'로그인이 만료됐습니다. 다시 로그인해 주세요.':'저장 결과를 확인하지 못했습니다. 다시 확인해 주세요.'
        action(root,'다시 확인',load)
      }
    }
    if(open)action(root,r.requested?'연재 요청 취소':signed?'다음 5화 연재 요청하기':'Google 로그인 후 연재 요청',()=>change(!r.requested,true))
    if(r.requested)action(root,r.notify?'서재 알림 끄기':'서재 알림 받기',()=>change(true,!r.notify))
  }
  await initAuth()
  await load()
}

// Keep ordinary reading independent of analytics; only opt-in member events leave the device.
export function recordReading(entry,episode,completed,replayed,last){
  if(localStorage.getItem('storyheaven:reading-stats')!=='yes')return
  const started=Date.now()
  let seconds=0,visibleAt=document.hidden?null:started,finished=false
  function tally(){
    if(visibleAt)seconds+=Math.max(0,Date.now()-visibleAt)
    visibleAt=document.hidden?null:Date.now()
  }
  async function report(event){
    tally()
    await initAuth()
    const common=window.StoryHeavenCommon
    if(common?.state.session&&localStorage.getItem('storyheaven:reading-stats')==='yes')
      await common.api(url+'/'+entry.storyId+'/read',{method:'POST',timeoutMs:6000,body:{episode,event,seconds:Math.min(14400,Math.floor(seconds/1000))}})
  }
  const observer=new IntersectionObserver(entries=>{
    if(!last.isConnected){cleanup();return}
    if(entries.some(e=>e.isIntersecting)&&completed&&!finished){
      finished=true
      report('finish').catch(()=>{})
      cleanup()
    }
  })
  function cleanup(){
    observer.disconnect()
    document.removeEventListener('visibilitychange',tally)
  }
  document.addEventListener('visibilitychange',tally)
  observer.observe(last)
  report(replayed?'replay':'start').catch(()=>{})
  return cleanup
}

export async function showShelf(root,catalog,api){
  const indicators=root.closest('#cases')?.querySelectorAll('[data-demand-for]')??[]
  for(const indicator of indicators)indicator.replaceChildren()
  const rows=await api(url)
  if(!root.isConnected)return
  const books=new Map(catalog.map(item=>[item.storyId,item]))
  const visible=rows.filter(r=>books.has(r.id)&&r.phase!=='ended'&&
    (r.phase==='published'?r.requested&&r.notify&&r.released+5<=books.get(r.id).episodeCount:r.released===books.get(r.id).episodeCount))
  root.replaceChildren()
  if(!visible.length)return
  for(const indicator of indicators){
    const r=visible.find(row=>row.id===indicator.dataset.demandFor&&row.phase!=='published')
    if(!r)continue
    const item=books.get(r.id),last=recentReading(item)
    const link=add(indicator,'a','')
    link.href='./play/'+(last?.number===r.released?last.url:readingUrl(item,r.released,last?.origin||'new',last?.keys))
    link.setAttribute('aria-label',item.title+' · '+range(r)+' '+states[r.phase]+' · '+r.count+'명 / 목표 '+r.goal+'명')
    if(r.phase==='open'){
      add(link,'b',r.requested?'요청 완료':'연재 요청')
      add(link,'span',r.count+' / '+r.goal+'명')
      const bar=add(link,'progress','')
      bar.max=r.goal
      bar.value=r.count
      bar.setAttribute('aria-label',range(r)+' 연재 요청')
    }else add(link,'b',r.phase==='queued'?'제작 대기':r.phase==='writing'?'집필 중 · '+r.parts+'/5편':states[r.phase])
  }
  for(const [title,group] of [
    ['새 연재 알림',visible.filter(r=>r.phase==='published')],
    ['내가 응원한 작품',visible.filter(r=>r.requested&&r.phase!=='published')]
  ]){
    if(!group.length)continue
    add(root,'h2',title)
    for(const r of group){
      const current=r.phase==='published'?r.released+1:r.released
      const info=r.phase==='open'?r.count+' / '+r.goal+'명 · '+(r.goal-r.count)+'명 남음':states[r.phase]
      const book=books.get(r.id)
      const recent=recentReading(book)
      const path=recent?.number===current?recent.url:recent?.origin?readingUrl(book,current,recent.origin,recent.keys):'?id='+r.id+'&episode='+current
      add(root,'a',book.title+' · '+range(r)+' '+info).href='./play/'+path
      if(r.phase==='published')action(root,'알림 확인',async e=>{
        e.target.disabled=true
        try{
          await api(url+'/'+r.id,{method:'POST',body:{released:r.released,requested:true,notify:false}})
          await showShelf(root,catalog,api)
        }catch{e.target.disabled=false;e.target.textContent='다시 시도'}
      })
    }
  }
}

function writerStatus(s){
  if(!s||!Array.isArray(s.books))return '집필 서버 연결 상태를 확인하지 못했습니다.'
  if(!s.enabled)return '자동 집필 꺼짐 · 연재 서버 설정을 확인하세요.'
  if(s.paused)return '전체 중지 중 · 전체 시스템에서 시작하면 대기 순서대로 이어집니다.'
  if(s.issue)return '집필 서버가 작품 목록을 읽지 못했습니다. 작품 폴더를 확인하세요.'
  if(s.secondsSincePoll==null)return '집필 서버 연결 기록 없음 · 집필 프로그램과 작품 폴더 설정을 확인하세요.'
  const seconds=s.secondsSincePoll
  if(seconds>90)return '집필 서버 마지막 확인 '+Math.floor(seconds/60)+'분 전 · 일반 원고 작업 중이거나 연결이 늦어지고 있습니다.'
  return '집필 서버 연결됨 · '+s.books.length+'작품 등록 · '+seconds+'초 전 확인'
}

function previewDrafts(panel,item,round,parts){
  const label=(parent,name,choices)=>{
    const select=add(add(parent,'label',name),'select','')
    for(const [key,text] of Object.entries(choices))select.add(new Option(text,key))
    return select
  }
  const episodes=label(panel,'회차',Object.fromEntries(parts.map((part,i)=>[i,part.title])))
  const selection=add(panel,'div','')
  function chooseEpisode(){
    const i=Number(episodes.value),part=parts[i],number=round.released+i+1
    selection.replaceChildren()
    const from=(n,paragraphs)=>{
      const source=n>round.released?parts[n-round.released-1]:null
      const options=Object.fromEntries(Object.keys(paragraphs).map(key=>[key,
        source?.routes[key]?.label||item?.chapters[n-1]?.choices[key]||key]))
      return label(selection,n+'화에서 한 선택',options)
    }
    const prior=from(number-1,part.previous),clue=from(part.clueFrom,part.clue)
    const past=part.payoffFrom?from(part.payoffFrom,Object.values(part.routes)[0].payoff):null
    const bond=part.relationship
    let first,second
    if(bond){
      add(selection,'strong','인물의 선택 · '+bond.actor)
      first=from(bond.firstFrom,bond.scenes)
      second=from(bond.secondFrom,Object.values(bond.scenes)[0])
    }
    const options=Object.fromEntries(Object.entries(part.routes).map(([id,r])=>[id,r.label]))
    if(part.special)options.hidden='숨은 선택 · '+part.special.label
    const choice=label(selection,'이번 화의 선택',options)
    const article=add(selection,'article','')
    function read(){
      article.replaceChildren()
      const decision=decisionText(part,first?.value,second?.value)
      const before=[...part.opening,...part.previous[prior.value],...part.turn,...part.clue[clue.value],...part.bridge,...decision]
      const secret=part.special&&choice.value==='hidden'
      const route=secret?part.special:part.routes[choice.value]
      if(secret){
        add(article,'strong','특별 결말 · 개방 조건')
        for(const {episode,choice:key,hint} of route.requires){
          const step=parts[episode-round.released-1]
          add(article,'p',episode+'화 · '+step.routes[key].label+'\n단서: '+hint)
        }
        add(article,'small','다음 화 연결 · '+part.routes[route.continuesAs].title)
        before.push(route.lead)
      }
      const result=routeText(route,past?.value)
      add(article,'small',part.time+' · 공백 포함 '+[...before,...result].join('').length.toLocaleString('ko-KR')+'자')
      if(route.teaser)add(article,'p','이 길의 힌트 · '+route.teaser)
      for(const text of before)add(article,'p',text)
      add(article,'strong',route.label+' → '+route.title)
      for(const text of result)add(article,'p',text)
    }
    if(past)past.onchange=read
    if(bond)first.onchange=second.onchange=read
    prior.onchange=clue.onchange=read
    choice.onchange=()=>{
      const secret=part.special&&choice.value==='hidden'
      prior.disabled=clue.disabled=Boolean(secret)
      if(past)past.disabled=Boolean(secret)
      if(secret)for(const step of part.special.requires){
        if(step.episode===number-1)prior.value=step.choice
        if(step.episode===part.clueFrom)clue.value=step.choice
      }
      read()
    }
    read()
  }
  episodes.onchange=chooseEpisode
  chooseEpisode()
}

export async function showOperator(root,api){
  const endpoint='/api/storyheaven/operator/interactive'
  const version=Symbol()
  root.requestVersion=version
  root.textContent='조회 중…'
  try{
    const [catalog,rows,status]=await Promise.all([
      fetch('/storyheaven/play/catalog.json',{cache:'no-store'}).then(res=>res.json()),
      api(endpoint,{timeoutMs:8000}),
      api(endpoint+'/status',{timeoutMs:5000}).catch(()=>null)
    ])
    const staticCounts=new Map(catalog.map(b=>[b.storyId,b.episodeCount]))
    const synced=await extendBooks(catalog,api).then(()=>true,()=>false)
    if(root.requestVersion!==version)return
    root.replaceChildren()
    add(root,'p',writerStatus(status))
    if(!synced)add(root,'p','추가 연재 목록을 읽지 못했습니다. 새로고침 후 다시 확인하세요.')
    action(root,'새로고침',()=>showOperator(root,api))
    for(const item of catalog.filter(c=>c.requests&&c.episodeCount>0&&c.episodeCount%5===0&&!rows.some(row=>row.id===c.storyId))){
      action(root,item.title+' · 요청 모집 시작',async e=>{
        e.target.disabled=true
        try{
          await api(endpoint+'/'+item.storyId,{method:'POST',body:{action:'register',released:item.episodeCount},timeoutMs:8000})
          await showOperator(root,api)
        }catch{e.target.disabled=false;add(root,'p','등록하지 못했습니다. 새로고침한 뒤 다시 확인하세요.')}
      })
    }
    for(const r of rows){
      const item=catalog.find(b=>b.storyId===r.id)
      let reviewKey,publish
      const row=add(root,'div','')
      row.className='demand-row'
      add(row,'strong',(item?.title||r.id)+' · '+range(r)+' · '+(r.phase==='failed'?'집필 중단':states[r.phase]))
      add(row,'div','요청 '+r.count+' / '+r.goal+'명 · 집필 완료 '+r.parts+' / 5편')
      if(status?.books?.length&&!['ended','published'].includes(r.phase)&&!status.books.some(b=>b.id===r.id&&b.released===staticCounts.get(r.id)))
        add(row,'p','집필 서버에 현재 공개 회차가 없습니다. 작품 폴더를 갱신하세요.')
      if(r.parts){
        const preview=add(row,'details','')
        preview.className='draft-preview'
        add(preview,'summary',(r.phase==='published'?'공개 원고 보기':'비공개 원고 미리보기')+' · '+r.parts+'편')
        const content=add(preview,'div','')
        preview.ontoggle=async()=>{
          if(!preview.open||content.querySelector('article'))return
          content.textContent='원고 확인 중…'
          try{
            const data=await api(endpoint+'/'+r.id+'/'+r.released+'?review=1',{timeoutMs:15000})
            const parts=data.parts??data
            if(!content.isConnected)return
            if(!parts.length)throw Error()
            content.replaceChildren()
            previewDrafts(content,item,r,parts)
            if(publish&&parts.length===5&&data.reviewKey){
              reviewKey=data.reviewKey
              publish.disabled=false
            }
          }catch{content.textContent='원고를 읽지 못했습니다. 닫았다가 다시 열어 주세요.'}
        }
      }
      action(row,'독서 통계',async e=>{
        const button=e.target
        button.disabled=true
        try{
          const data=await api(endpoint+'/'+r.id+'/'+r.released+'/metrics',{timeoutMs:8000})
          const details=add(row,'div','통계에 동의한 회원 기준 · 끝 도달 / 열람 · 재독 · 평균 화면 표시 시간')
          if(!data.length)add(details,'p','아직 집계된 기록이 없습니다.')
          for(const d of data){
            const ratio=(n,m)=>m?Math.round(100*n/m)+'%':'자료 없음'
            add(details,'p',(d.EPISODE?d.EPISODE+'화':'프롤로그')+' · '+d.FINISHED+' / '+d.READERS+'명 ('+ratio(d.FINISHED,d.READERS)+') · 재독 '+d.REPLAYS+'명 · '+(d.SECONDS?d.SECONDS+'초':'시간 자료 없음')+(d.EPISODE===r.released?' · 끝 도달 후 요청 비율 '+ratio(d.SUPPORTERS,d.FINISHED):''))
          }
        }catch{button.disabled=false;button.textContent='통계 다시 확인'}
      })
      if(r.reason)add(row,'p',r.reason)
      if(r.phase==='published'||r.phase==='ended')continue
      const send=async(action,target,from)=>{
        row.querySelectorAll('button').forEach(b=>b.disabled=true)
        const note=add(row,'p','처리 중…')
        try{
          await api(endpoint+'/'+r.id,{method:'POST',body:{action,target,from,released:r.released,reviewKey:action==='published'?reviewKey:undefined},timeoutMs:15000})
          await showOperator(root,api)
        }catch(e){
          row.querySelectorAll('button').forEach(b=>b.disabled=false)
          if(publish)publish.disabled=!reviewKey||e.message==='review_changed'
          note.textContent=e.details?.[0]?.episode?e.details[0].episode+'화의 원고 형식이나 선택 연결을 확인하세요. 공개하지 않았습니다.':
            e.message==='review_changed'?'미리 본 뒤 원고가 바뀌었습니다. 새로고침 후 다시 검수하세요.':
            e.message==='catalog_mismatch'?'공개 회차와 서버의 작품 목록이 다릅니다. 이전 회차를 확인하세요.':
            e.message==='serial_system_paused'?'전체 중지 중입니다. 시스템을 시작한 후 공개하세요.':
            e.status===409?'작업 상태가 바뀌었습니다. 새로고침해 현재 단계를 확인하세요.':'처리 결과를 확인하지 못했습니다. 새로고침 후 다시 시도하세요.'
        }
      }
      if(r.phase==='open'){
        const input=add(add(row,'label','목표 인원 '),'input','')
        input.type='number';input.min=1;input.max=100000;input.step=1;input.required=true;input.value=r.goal
        action(row,'목표 변경',()=>{
          if(input.reportValidity()&&(input.valueAsNumber>r.count||confirm('목표에 도달해 바로 제작이 확정됩니다. 계속할까요?')))send('goal',input.valueAsNumber)
        })
        action(row,'지금 제작',()=>{if(confirm(range(r)+'를 제작 대기열에 올릴까요?'))send('queue')})
      }
      if(['queued','writing'].includes(r.phase))action(row,'제작 중지',()=>send('pause'))
      if(['paused','failed'].includes(r.phase))action(row,'이어서 제작',()=>send('resume'))
      if(r.parts)action(row,'원고 내려받기',async()=>{
        try{
          const parts=await api(endpoint+'/'+r.id+'/'+r.released,{timeoutMs:15000})
          const a=document.createElement('a')
          a.href=URL.createObjectURL(new Blob([JSON.stringify(parts,null,2)],{type:'application/json'}))
          a.download=r.id+'-'+(r.released+1)+'-drafts.json'
          a.click()
          setTimeout(()=>URL.revokeObjectURL(a.href),1000)
        }catch{add(row,'p','원고를 가져오지 못했습니다.')}
      })
      if(r.phase==='review'){
        if(synced&&item?.episodeCount===r.released&&!status?.paused){
          const goal=add(add(row,'label','다음 모집 목표 '),'input','')
          goal.type='number';goal.min=1;goal.max=100000;goal.step=1;goal.required=true;goal.value=r.goal
          publish=action(row,range(r)+' 승인 및 공개',()=>{
            if(reviewKey&&goal.reportValidity()&&confirm(item.title+' '+range(r)+'를 모두 공개하고, 다음 다섯 편의 연재 요청을 '+goal.value+'명 목표로 받습니다. 공개할까요?'))send('published',goal.valueAsNumber)
          })
          publish.disabled=true
          add(row,'p','미리보기에서 원고를 확인한 뒤 공개할 수 있습니다.')
        }else if(status?.paused)add(row,'p','전체 중지 중입니다. 시스템을 시작한 후 공개하세요.')
        else add(row,'p','공개 회차를 확인할 수 없습니다. 새로고침 후 다시 확인하세요.')
        if(item?.episodeCount===r.released){
          const select=add(row,'select','')
          select.setAttribute('aria-label','다시 쓸 첫 회차')
          for(let i=1;i<=5;i++)select.add(new Option((r.released+i)+'화부터',r.released+i))
          action(row,'다시 집필',()=>{
            if(confirm(select.value+'화부터 뒤의 원고를 보관하고 다시 제작할까요?'))send('revise',undefined,Number(select.value))
          })
        }
      }
      action(row,'완결 처리',()=>{if(confirm('추가 제작과 요청 모집을 종료합니다. 기록은 보존됩니다.'))send('end')})
    }
  }catch(e){
    if(root.requestVersion!==version)return
    root.textContent=e.status===404?'연재 요청 API가 아직 설치되지 않았습니다.':e.status===401?'로그인이 만료되었습니다. 다시 로그인하세요.':e.status===403?'운영 권한이 있는 계정으로 로그인하세요.':'요청 현황을 불러올 수 없습니다. 서버 연결 및 DB 설정을 확인하세요.'
    action(root,'다시 확인',()=>showOperator(root,api))
  }
}
