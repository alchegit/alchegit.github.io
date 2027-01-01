import {book,discoveredPaths,episodeId,slot,stateFor} from './storage.mjs'
import {initial,validate} from './engine.mjs'
import {take} from './branches.mjs'

function node(parent,tag,text,cls){
  const el=document.createElement(tag)
  if(cls)el.className=cls
  el.textContent=text
  parent.append(el)
  return el
}

function action(parent,text,fn,cls){
  const el=node(parent,'button',text,cls)
  el.type='button'
  el.onclick=fn
  return el
}

function drawFork(root,{heading,title,current,open,choices,sub}){
  const row=node(root,'li','','fork')
  if(current)row.setAttribute('aria-current','step')
  const label=action(row,'',()=>open(), 'fork-title')
  node(label,'small',heading)
  node(label,'strong',title)
  if(sub)node(label,'span',sub)
  else if(current)node(label,'span','현재 위치')
  if(!choices.length)return
  const group=node(row,'div','','fork-paths')
  for(const [index,c] of choices.entries()){
    const kind=c.active?'chosen':c.seen?'seen':'unknown'
    const branch=action(group,'',()=>open(c.key,kind==='unknown'),kind)
    const status=c.preview?'보는 경로':c.active?'내 선택':c.seen?'발견한 길':'미발견'
    if(c.preview)branch.classList.add('viewing')
    node(branch,'small',status)
    node(branch,'span',c.active||c.seen?c.label:'갈림길 '+(index+1))
    branch.setAttribute('aria-label',heading+' · '+status+' · '+branch.lastChild.textContent)
  }
}

// A shared graph node is not proof of taking the same route to that node.
export function graphSteps(story,log,discovered){
  const steps=[],prefix=[]
  let cursor=initial(story.graph,'map')
  for(let i=0;i<=log.length;i++){
    const {nodeId}=cursor
    const here=story.graph.nodes[nodeId]
    if(here.choices){
      const choices=here.choices.map(c=>({
        key:c.id,label:c.label,active:c.id===log[i]?.choiceId,
        seen:discovered.some(path=>prefix.every((id,j)=>path.choices[j]===id)&&path.choices[prefix.length]===c.id)
      }))
      steps.push({title:story.scenes[nodeId].title,choices,log:log.slice(0,i)})
    }
    if(!log[i])break
    if(here.choices)prefix.push(log[i].choiceId)
    cursor=take(story,cursor,log[i].choiceId)
  }
  return steps
}

function follow(story,path){
  let s=initial(story.graph,'map'),i=0
  for(const node of path.nodes.slice(0,-1)){
    s=take(story,s,story.graph.nodes[node].next?'continue':path.choices[i++])
  }
  return s
}

function openingMap(root,ctx){
  const {prologue,episode,origin,state,store,open}=ctx
  const {graph,scenes}=prologue
  const saved=episode?book(prologue):store
  const paths=validate(prologue)
  const known=discoveredPaths(prologue.meta,paths,saved.found)
  let route=episode?saved.state:state
  if(route.completed){
    const ids=route.log.filter(a=>a.choiceId!=='continue').map(a=>a.choiceId)
    const active=paths.find(path=>path.ending===route.endingId&&path.choices.length===ids.length&&path.choices.every((c,i)=>c===ids[i]))
    if(active&&!known.includes(active))known.push(active)
  }
  if(episode&&route.endingId!==origin){
    const match=known.find(p=>p.ending===origin)
    route=match?follow(prologue,match):initial(graph,'map')
  }
  const endings=new Set(paths.map(path=>path.ending))
  const summary=node(root,'div','','map-summary')
  node(summary,'strong','발견한 결말')
  node(summary,'b',saved.found.size+' / '+endings.size)
  const original=route
  const actions=original.log.filter(a=>a.choiceId!=='continue')
  const otherPaths=known.filter(path=>!original.completed||path.choices.some((id,i)=>id!==actions[i]?.choiceId))
  const selected=otherPaths.find(path=>JSON.stringify(path.choices)===ctx.previewPath)
  if(otherPaths.length){
    const label=node(root,'label','경로 보기','map-route')
    const select=node(label,'select','')
    select.add(new Option('지금 읽는 경로',''))
    for(const path of otherPaths){
      const text=scenes[path.ending].title
      const variants=known.filter(p=>p.ending===path.ending)
      const suffix=variants.length>1?' · 경로 '+(variants.indexOf(path)+1):''
      select.add(new Option(text+suffix,JSON.stringify(path.choices)))
    }
    select.value=selected?ctx.previewPath:''
    select.onchange=()=>{
      ctx.previewPath=select.value
      root.replaceChildren()
      openingMap(root,ctx)
      root.scrollTop=0
      root.querySelector('select')?.focus({preventScroll:true})
    }
  }
  if(selected)route=follow(prologue,selected)
  const list=node(root,'ol','','map-line')
  const steps=graphSteps(prologue,route.log,known)
  if(!steps.length||steps[0].log.length){
    drawFork(list,{heading:'시작',title:scenes[graph.start].title,current:!episode&&!route.seq,
      open:()=>open(0,[]),choices:[],sub:episode&&route.endingId!==origin?'현재 경로에 프롤로그 기록 없음':''})
  }
  for(const [i,step] of steps.entries()){
    if(selected)for(const c of step.choices){
      const main=original.log[step.log.length]?.choiceId===c.key&&step.log.every((a,i)=>original.log[i]?.choiceId===a.choiceId)
      c.preview=c.active&&!main
      c.active=main
    }
    drawFork(list,{...step,heading:'선택 '+(i+1),current:!episode&&!selected&&step.log.length===route.log.length,
      open:(key,unknown)=>open(0,step.log,key,[],unknown)})
  }
  if(route.completed){
    drawFork(list,{heading:'결말',title:scenes[route.nodeId].title,current:!episode&&!selected,sub:selected?'다른 경로':'',
      choices:[],open:()=>open(0,route.log)})
  }else if(route.seq&&graph.nodes[route.nodeId].next){
    drawFork(list,{heading:'읽는 중',title:scenes[route.nodeId].title,current:!episode,choices:[],open:()=>open(0,route.log)})
  }
  const collection=node(root,'div','','map-endings')
  node(collection,'strong','결말 모음')
  for(const ending of endings){
    const path=known.find(p=>p.ending===ending)
    if(!path){
      node(collection,'span',saved.found.has(ending)?scenes[ending].title:'미발견 결말','map-locked')
      continue
    }
    action(collection,scenes[ending].title,()=>open(0,ending===route.endingId?route.log:follow(prologue,path).log),'seen')
  }
}

function serialMap(root,ctx){
  const {entry,episode,origin,historyKeys,state,store,continuation,open}=ctx
  const {chapters}=entry
  ctx.size=chapters.length
  const summary=node(root,'div','','map-summary')
  node(summary,'strong','내가 고른 회차')
  const total=node(summary,'b','')
  const list=node(root,'ol','','map-line')
  let chosen=0
  const keys=[]
  for(const [i,ch] of chapters.entries()){
    const n=i+1
    const here=episode===n
    const saved=here?state:stateFor(entry,{episode:n,origin,keys})
    const valid=saved?.version===entry.version&&Array.isArray(saved.log)&&saved.seq===saved.log.length
    const step=valid?saved.log[0]:null
    const actual=saved?.completed&&step?.from==='bus'&&step.target===saved.endingId&&
      step.choiceId==='take_'+saved.endingId?saved.endingId:null
    const key=here?continuation(actual):saved?.continuation??actual
    const connected=i<historyKeys.length?historyKeys[i]:key
    const selected=actual&&key===connected?actual:null
    if(selected)chosen++
    const base=slot({...entry,storyId:episodeId(entry.storyId,n,origin,keys,chapters)})
    const seen=k=>{
      if(here)return store.found.has(k)
      try{return Boolean(localStorage.getItem(base+':ending:'+k))}catch{return false}
    }
    const options=Object.entries(ch.choices).map(([k,label])=>({key:'take_'+k,label,active:k===selected,seen:seen(k)}))
    if(selected==='hidden'||seen('hidden'))options.push({key:'take_hidden',label:'특별 결말',active:selected==='hidden',seen:true})
    const visited=here||valid||options.some(c=>c.seen)
    if(here&&ctx.special&&!options.some(c=>c.key==='take_hidden')){
      options.push({key:'take_hidden',label:'특별 결말',seen:false})
    }
    const history=keys.slice()
    drawFork(list,{heading:n+'화',title:visited?ch.title:'아직 읽지 않은 회차',
      sub:here?'현재 위치':!selected&&connected?'건너뛴 경로':!selected&&visited?'선택 전':'',
      current:here,choices:visited?options:[],open:(choice,unknown)=>open(n,[],choice,history,unknown)})
    if(!Object.hasOwn(ch.choices,connected))break
    keys.push(connected)
  }
  total.textContent=chosen+' / '+chapters.length
  if(list.children.length<chapters.length)node(root,'p','남은 회차 '+(chapters.length-list.children.length)+'편','map-tail')
}

export function drawMap(root,ctx){
  const {entry,episode}=ctx
  const tabs=node(root,'div','','map-tabs')
  const legend=node(root,'div','','map-legend')
  for(const [key,name] of [['chosen','내 선택'],['seen','발견한 길'],['unknown','미발견']])node(legend,'span',name,key)
  const canvas=node(root,'div','','map-canvas')
  function select(view){
    ctx.view=view
    ctx.revision=(ctx.revision||0)+1
    canvas.removeAttribute('aria-busy')
    for(const tab of tabs.children)tab.setAttribute('aria-pressed',String(tab.value===view))
    canvas.replaceChildren()
    if(view==='serial')serialMap(canvas,ctx)
    else openingMap(canvas,ctx)
    const current=canvas.querySelector('[aria-current=step]')
    canvas.scrollTop=0
    if(current&&current.offsetTop+current.offsetHeight>canvas.clientHeight){
      const rows=[...canvas.querySelectorAll('.fork')]
      const first=rows.find(row=>row.offsetTop>=current.offsetTop+current.offsetHeight-canvas.clientHeight+16)
      canvas.scrollTop=Math.max(0,(first??current).offsetTop-4)
    }
  }
  if(entry.episodeCount){
    action(tabs,'프롤로그',()=>select('opening')).value='opening'
    action(tabs,'본편',()=>select('serial')).value='serial'
  }
  select(ctx.view||(episode?'serial':'opening'))
  return canvas
}
