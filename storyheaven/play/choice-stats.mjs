import {initAuth} from './demand.mjs'

const preference='storyheaven:choice-stats:v1'
const member=()=>window.StoryHeavenCommon?.state.session?.user?.id
function consent(){
  try{return localStorage.getItem(preference)}catch{return null}
}
function syncControls(){
  const enabled=Boolean(member())&&consent()===member()
  for(const input of document.querySelectorAll('.choice-consent input'))input.checked=enabled
}
window.addEventListener('storage',event=>{
  if(event.key===preference||event.key===null)syncControls()
})
function append(root,tag,text,css){
  const el=document.createElement(tag)
  if(css)el.className=css
  el.textContent=text
  root.append(el)
  return el
}

// This is separate from reading-time analytics and scoped to the signed-in account.
export async function participation(root,onJoin){
  const group=append(root,'div','','choice-consent')
  const toggle=append(group,'button','선택 통계 참여 설정')
  toggle.type='button'
  const note=append(group,'small','')
  const policy=append(group,'a','선택 통계 안내')
  policy.href='/webtoon/privacy/#choice-stats'
  policy.target='_blank'
  policy.rel='noopener noreferrer'
  async function configure(){
    toggle.disabled=true
    try{
      await initAuth()
      const user=member()
      if(!group.isConnected)return
      if(!user){
        if(!window.StoryHeavenCommon.state.client){
          note.textContent='로그인 연결을 사용할 수 없습니다. 새로고침 후 다시 시도해 주세요.'
          return
        }
        toggle.textContent='Google 로그인'
        note.textContent='참여는 로그인한 회원만 가능합니다. 통계는 로그인 없이 볼 수 있습니다.'
        toggle.onclick=()=>window.StoryHeavenCommon.login()
        return
      }
      const label=append(group,'label','선택 통계 참여 (선택)')
      const input=append(label,'input','')
      input.type='checkbox'
      input.checked=consent()===user
      toggle.replaceWith(label)
      note.textContent=(onJoin?'이번 선택부터':'다음 선택부터')+' 이 계정으로 고른 갈림길별 첫 선택을 집계합니다. 참여를 꺼도 이전 집계는 남습니다.'
      input.onchange=()=>{
        if(member()!==user){input.disabled=true;note.textContent='계정이 변경됐습니다. 새로고침해 주세요.';return}
        try{
          if(input.checked)localStorage.setItem(preference,user)
          else if(consent()===user)localStorage.removeItem(preference)
        }catch{
          input.checked=false
          note.textContent='이 브라우저에서 참여 설정을 저장할 수 없습니다.'
          return
        }
        syncControls()
        if(input.checked)onJoin?.()
      }
    }catch{
      note.textContent='로그인 연결을 확인하지 못했습니다. 다시 시도해 주세요.'
    }finally{toggle.disabled=false}
  }
  toggle.onclick=configure
  if(!onJoin||member()||consent())await configure()
}

export function showChoiceStats(root,entry,episode,step,choices,direct){
  const common=window.StoryHeavenCommon
  if(!common?.api||!choices?.some(c=>c.id===step.choiceId))return root.remove()
  if(!root.isConnected&&(!direct||!consent()))return
  const url='/api/storyheaven/interactive/'+entry.storyId+'/choices/'+entry.version+'/'+episode+'/'+step.from+'/'+choices.length
  const details=append(root,'details','','choice-stats')
  const summary=append(details,'summary','')
  const status=append(summary,'span','독자 선택 확인 중…')
  status.setAttribute('aria-live','polite')
  const results=append(details,'div','','choice-results')
  const message=append(details,'small','','choice-message')
  const settings=append(details,'div','','choice-settings')
  let seq=0,submitted=false
  function render(data){
    results.replaceChildren()
    if(data.ready===false){
      status.textContent='독자 선택 집계 중'
      append(results,'p',data.minimum+'명부터 선택 비율이 공개됩니다.')
      return
    }
    if(!data.ready||!choices.every(c=>Number.isInteger(data.percentages?.[c.id])))throw Error('stats_unavailable')
    status.textContent='나와 같은 선택 '+data.percentages[step.choiceId]+'%'
    append(results,'small','같은 선택지를 본 참여 회원 '+data.total.toLocaleString('ko-KR')+'명 · 첫 선택 기준')
    for(const c of choices){
      const mine=c.id===step.choiceId
      const percent=data.percentages[c.id]
      const row=append(results,'div','',mine?'choice-row mine':'choice-row')
      append(row,'span',(mine?'내 선택 · ':'')+c.label)
      append(row,'b',percent+'%')
      const bar=append(row,'progress','')
      bar.max=100
      bar.value=percent
      bar.setAttribute('aria-label',c.label)
    }
  }
  async function load(mayVote){
    const request=++seq
    let sending=false
    try{
      const opted=mayVote&&consent()
      if(opted&&!submitted){
        await initAuth()
        if(request!==seq)return
        sending=member()===opted&&consent()===opted
      }
      const data=await common.api(url,sending?
        {method:'POST',body:{consent:true,choice:step.choiceId},timeoutMs:6000}:
        {auth:false,timeoutMs:5000})
      if(request!==seq||!root.isConnected)return
      if(sending)submitted=true
      render(data)
      if(sending)message.textContent=data.accepted?'첫 선택이 반영됐습니다.':'이미 참여한 갈림길입니다. 첫 선택은 바뀌지 않습니다.'
    }catch{
      if(request!==seq||!root.isConnected)return
      status.textContent='독자 선택 다시 확인'
      results.replaceChildren()
      const retry=append(results,'button','다시 확인')
      retry.type='button'
      message.textContent=sending?'참여 결과를 확인하지 못했습니다.':'통계를 불러오지 못했습니다.'
      retry.onclick=()=>{
        retry.disabled=true
        message.textContent=''
        load(sending)
      }
    }
  }
  details.ontoggle=()=>{
    if(details.open&&!settings.childElementCount)participation(settings,direct?()=>load(true):undefined)
  }
  load(direct)
}
