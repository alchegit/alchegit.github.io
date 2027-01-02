// Read-only operator view. Never open a reader session or attach a vote to a reading record.
const label=n=>n?n+'화':'프롤로그'
const ratio=(count,total)=>total?Math.round(count/total*100)+'%':'자료 없음'
const inspect=g=>g.total>=20&&Math.max(...Object.values(g.counts))*5>=4*g.total

function add(root,tag,text='',cls=''){
  const el=document.createElement(tag)
  el.textContent=text
  if(cls)el.className=cls
  root.append(el)
  return el
}

function reading(root,rows,released){
  if(!Array.isArray(rows))throw Error('invalid_metrics')
  if(!rows.length){
    add(root,'p','아직 독서 통계에 참여한 회원이 없습니다.')
    return
  }
  const latest=rows.find(d=>d.EPISODE===released)
  if(latest?.FINISHED){
    add(root,'p',released+'화 끝에 도달한 '+latest.FINISHED+'명 중 '+latest.SUPPORTERS+'명('+
      ratio(latest.SUPPORTERS,latest.FINISHED)+')이 다음 연재를 요청했습니다.','response-lead')
  }else add(root,'p',released+'화 끝에 도달한 기록이 없어 요청 비율을 계산할 수 없습니다.')
  const panel=add(root,'details')
  add(panel,'summary','회차별 독서 통계')
  const table=add(panel,'table')
  add(table,'caption','독서 통계 참여 회원 기준 · 단위: 명')
  const head=add(add(table,'thead'),'tr')
  for(const text of ['회차','열람','끝 도달','재독','표시 시간'])add(head,'th',text).scope='col'
  const body=add(table,'tbody')
  for(const d of [...rows].reverse()){
    const row=add(body,'tr')
    add(row,'th',label(d.EPISODE)).scope='row'
    add(row,'td',d.READERS)
    const finished=add(row,'td',d.FINISHED)
    add(finished,'span',ratio(d.FINISHED,d.READERS))
    add(row,'td',d.REPLAYS)
    add(row,'td',d.SECONDS?d.SECONDS+'초':'-')
  }
  add(panel,'p','기록이 있는 회차만 표시합니다. 표시 시간은 결말을 연 뒤 본문 끝에 도달하기까지 화면이 보인 시간입니다. 회원별 최장 기록을 평균하고 0초는 제외합니다.')
}

async function manuscript(item,episode,api){
  if(episode&&item.chapters[episode-1]?.published)
    return api('/api/storyheaven/interactive/'+item.storyId+'/episodes/'+episode,{auth:false,timeoutMs:8000})
  const file=episode?'episode-'+episode+'.json':'story.json'
  const res=await fetch('/storyheaven/play/'+item.storyId+'/v'+item.version+'/'+file,{signal:AbortSignal.timeout(8000)})
  if(!res.ok)throw Error('unavailable')
  return res.json()
}

function preview(root,lines){
  const scene=add(root,'details','','response-scene')
  add(scene,'summary','선택 직전 공통 문단')
  for(const line of lines.slice(-8))add(scene,'p',line)
}

function split(root,groups,fork,options,extra){
  const g=groups.find(d=>d.fork===fork&&d.size===options.length)
  const title=extra?'숨은 선택이 열린 경우':'일반 선택'
  const section=add(root,'div','','response-split')
  add(section,'strong',title+' · '+(g?g.total+'명':'집계 중'))
  if(g&&inspect(g))add(section,'span','한쪽에 집중','response-flag')
  if(extra)add(section,'p',extra)
  for(const {id,label} of options){
    const line=add(section,'div','','response-choice')
    add(line,'span',label)
    if(!g)continue
    add(line,'b',g.counts[id]+'명 · '+g.percentages[id]+'%')
    const bar=add(line,'progress')
    bar.max=g.total
    bar.value=g.counts[id]
    bar.setAttribute('aria-label',label)
  }
}

function choices(root,item,released,data,api){
  const {groups,minimum}=data
  if(!Array.isArray(groups)||!Number.isInteger(minimum))throw Error('invalid_report')
  const flagged=groups.filter(inspect)
  const first=flagged.at(-1)??groups.at(-1)
  if(flagged.length)add(root,'p','한쪽에 선택이 모인 갈림길 '+flagged.length+'곳 · 20명 이상 참여, 한 선택에 80% 이상','response-lead')
  add(root,'p','같은 선택지를 본 회원 '+minimum+'명부터 첫 선택 비율을 표시합니다. 독서 통계와 참여자가 다를 수 있습니다.')
  const picker=add(add(root,'label','선택 장면'),'select')
  for(let n=Math.min(released,item.chapters.length);n>=0;n--){
    const title=n?' · '+item.chapters[n-1].title:''
    const suffix=flagged.some(g=>g.episode===n)?' · 한쪽에 집중':groups.some(g=>g.episode===n)?' · 집계됨':''
    picker.add(new Option(label(n)+title+suffix,n))
  }
  if(first&&first.episode<=item.chapters.length)picker.value=String(first.episode)
  const panel=add(root,'div')
  async function view(){
    const episode=Number(picker.value)
    const group=groups.filter(g=>g.episode===episode)
    const content=document.createElement('div')
    content.textContent='선택 장면 확인 중…'
    panel.replaceChildren(content)
    try{
      const part=await manuscript(item,episode,api)
      if(!content.isConnected)return
      content.replaceChildren()
      if(episode){
        const options=Object.entries(part.routes).map(([key,r])=>({id:'take_'+key,label:r.label}))
        preview(content,part.decision?[...(part.bridge||[]),...part.decision]:part.turn)
        split(content,group,'bus',options)
        if(part.special)split(content,group,'bus',[...options,{id:'take_hidden',label:part.special.label}],part.special.lead)
      }else{
        const forks=Object.keys(part.graph.nodes).filter(k=>part.graph.nodes[k].choices)
        const node=add(add(content,'label','프롤로그 갈림길'),'select')
        for(const key of forks){
          const g=group.find(g=>g.fork===key)
          node.add(new Option(part.scenes[key].title+(g?(inspect(g)?' · 한쪽에 집중':' · 집계됨'):''),key))
        }
        node.value=group.find(inspect)?.fork??group[0]?.fork??forks[0]
        const scene=add(content,'div')
        node.onchange=()=>{
          scene.replaceChildren()
          const blocks=part.scenes[node.value].blocks
          preview(scene,blocks.filter(b=>b.type==='paragraph'&&!b.whenAll&&!b.whenNone).map(b=>b.text))
          split(scene,group,node.value,part.graph.nodes[node.value].choices)
        }
        node.onchange()
      }
    }catch{
      content.textContent='이 장면의 원고를 읽지 못했습니다. '
      const retry=add(content,'button','장면 다시 확인','button')
      retry.type='button'
      retry.onclick=view
    }
  }
  picker.onchange=view
  view()
}

export function showResponse(root,item,round,api){
  const path='/api/storyheaven/operator/interactive/'+round.id+'/'+round.released
  root.replaceChildren()
  function section(name,suffix,render){
    const column=add(root,'div')
    add(column,'h3',name)
    const box=add(column,'div')
    async function load(){
      box.textContent='확인 중…'
      try{
        const data=await api(path+suffix,{timeoutMs:8000})
        if(!box.isConnected)return
        box.replaceChildren()
        render(box,data)
      }catch(e){
        box.textContent=e.status===401?'로그인이 만료됐습니다. ':e.status===403?'운영자 권한을 확인해 주세요. ':name+' 정보를 불러오지 못했습니다. '
        const retry=add(box,'button','다시 확인','button')
        retry.type='button'
        retry.onclick=load
      }
    }
    load()
  }
  section('독서와 연재 요청','/metrics',(box,rows)=>reading(box,rows,round.released))
  section('갈림길별 첫 선택','/choices/'+item.version,(box,data)=>choices(box,item,round.released,data,api))
}
