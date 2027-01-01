import {replay} from './engine.mjs'
export const slot=m=>'storyheaven:interactive:'+m.storyId+':v'+m.version
// Preserve published slots. Pack subsequent binary choices in release order.
export function episodeId(id,number,origin,history,chapters){
  const prefix=id+'-ep'+number+'-'+origin
  const keys=history.slice(0,number-1)
  if(number<=8)return [prefix,...keys].join('-')
  let path=0n
  for(const [i,key] of keys.entries()){
    const options=Object.keys(chapters[i].choices)
    if(options.length!==2||!options.includes(key))throw Error('선택 경로 확인')
    path=path*2n+BigInt(options.indexOf(key))
  }
  return prefix+'-b'+path.toString(36)
}

export function readingUrl(item,number,origin,keys=[]){
  const params=new URLSearchParams({id:item.storyId,v:item.version})
  if(number){
    params.set('episode',number)
    params.set('from',origin)
    keys.slice(0,number-1).forEach((key,i)=>params.set(item.chapters[i].param,key))
  }
  return '?'+params
}

function stored(key){
  try{return JSON.parse(localStorage.getItem(key))}catch{return null}
}
const readingKey=item=>slot(item)+':reading'
const validOrigin=value=>typeof value==='string'&&/^[a-zA-Z][\w-]{0,63}$/.test(value)

// Choosing an ending opens another scene; only reaching its end advances the shelf.
export function rememberReading(item,episode,origin,keys,state,continuation=state.endingId){
  const record={episode,origin,keys,run:state.runId,node:state.nodeId,at:Date.now(),finished:false}
  if(episode&&state.completed&&continuation!==state.endingId)record.continuation=continuation
  const key=readingKey(item)
  const current=stored(key)
  if(current?.run===record.run&&current.node===record.node)record.finished=current.finished===true
  try{localStorage.setItem(key,JSON.stringify(record))}catch{return}
  return ()=>{
    const latest=stored(key)
    if(record.finished||latest?.run!==record.run||latest.node!==record.node||latest.at!==record.at)return
    record.finished=true
    try{localStorage.setItem(key,JSON.stringify(record))}catch{}
  }
}

export function stateFor(item,{episode,origin,keys}){
  if(!Number.isInteger(episode)||episode<0||episode>(item.episodeCount||0))return
  if(!episode)return stored(slot(item))
  if(!validOrigin(origin)||!Array.isArray(keys)||keys.length!==episode-1||
    !keys.every((key,i)=>typeof key==='string'&&Object.hasOwn(item.chapters[i].choices,key)))return
  return stored(slot({...item,storyId:episodeId(item.storyId,episode,origin,keys,item.chapters)}))
}

// Conditional endings can be reached by several different choice sequences.
// Only record choices, not manuscript text, and never overwrite the active run.
export function rememberPath(meta,state){
  if(!state.completed)return
  const path=state.log.filter(a=>a.choiceId!=='continue').map(a=>a.choiceId)
  try{localStorage.setItem(slot(meta)+':path:'+JSON.stringify(path),'1')}catch{}
}
export function discoveredPaths(meta,paths,found){
  const counts=new Map()
  for(const {ending} of paths)counts.set(ending,(counts.get(ending)||0)+1)
  return paths.filter(({ending,choices})=>{
    if(!found.has(ending))return false
    if(counts.get(ending)===1)return true
    try{return localStorage.getItem(slot(meta)+':path:'+JSON.stringify(choices))==='1'}catch{return false}
  })
}

// A path in a shared URL isn't evidence that a reader made those choices.
export function specialProgress(item,episode,origin,keys,special){
  if(!special||!Array.isArray(special.requires)||special.requires.length!==3)return []
  return special.requires.map(({episode:n,choice,hint})=>{
    const saved=stateFor(item,{episode:n,origin,keys:keys.slice(0,n-1)})
    const action=saved?.log?.[0]
    const met=n>0&&n<episode&&keys[n-1]===choice&&saved?.version===item.version&&
      saved.completed===true&&saved.endingId===choice&&saved.nodeId===choice&&saved.seq===1&&
      Array.isArray(saved.log)&&saved.log.length===1&&action?.from==='bus'&&action.target===choice&&action.choiceId==='take_'+choice
    return {episode:n,hint,met:Boolean(met)}
  })
}

export const specialKey=(item,n)=>slot(item)+':special:'+n
export function hasSpecial(item,n){
  try{return localStorage.getItem(specialKey(item,n))==='1'}catch{return false}
}

// Earlier readers stored a trail per prologue ending, but no book-level pointer.
function oldReading(item){
  const base=slot(item),prefix=base+':trail:'
  const first=stored(base)
  let recent=first?{episode:0,keys:[],at:Date.parse(first.savedAt)||0}:null
  if(!item.episodeCount)return recent
  for(const name of Object.keys(localStorage)){
    if(!name.startsWith(prefix))continue
    const origin=name.slice(prefix.length),trail=stored(name)
    if(!validOrigin(origin)||!Array.isArray(trail)||trail.length>item.episodeCount)continue
    // Before a choice the trail excludes this episode; afterwards it includes it.
    for(const episode of [trail.length,trail.length+1]){
      if(!episode||episode>item.episodeCount)continue
      const entry={episode,origin,keys:trail.slice(0,episode-1)}
      const state=stateFor(item,entry)
      if(!state||state.completed!==(episode===trail.length))continue
      const at=Date.parse(state.savedAt)||0
      if(!recent||at>=recent.at)recent={...entry,at}
    }
  }
  return recent
}

export function recentReading(item){
  try{
    const current=stored(readingKey(item))
    const record=current??oldReading(item)
    if(!record)return
    const state=stateFor(item,record)
    if(!state||state.version!==item.version||!Array.isArray(state.log)||!state.runId)return
    if(current&&(current.run!==state.runId||current.node!==state.nodeId))return
    const {episode,origin,keys,at}=record
    const finished=record.finished===true&&state.completed&&validOrigin(state.endingId)
    const next=finished&&episode<item.episodeCount
    const number=next?episode+1:episode
    const outcome=record.continuation??state.endingId
    if(next&&episode&&!Object.hasOwn(item.chapters[episode-1].choices,outcome))return
    const trail=next?[...keys,outcome]:keys
    const from=episode?origin:state.endingId
    const label=number?number+'화':item.episodeCount?'프롤로그':'단편'
    const request=finished&&!next&&episode>0&&item.requests
    const action=next?label+' 읽기':request?'연재 요청 보기':finished?'내 결말 보기':label+' 이어 읽기'
    return {episode,number,at,finished,action,origin:from,keys:trail,
      url:readingUrl(item,number,from,trail)+(request?'&at=request':''),
      title:number?(request?label+' · ':'')+item.chapters[number-1].title:label}
  }catch{return}
}

export function book(story,preview=false){
  const {meta,graph}=story, key=slot(meta)
  let last=null, memory=false, found=new Set()
  const create=(log=[],parentRunId=null)=>({...replay(story,crypto.randomUUID(),log),parentRunId})
  function discover(ending){
    if(!graph.nodes[ending]?.ending)return
    found.add(ending)
    if(!memory&&!preview)try{localStorage.setItem(key+':ending:'+ending,'1')}catch{}
  }
  if(preview)return {state:create(),create,found,memory:true,save(next){
    if(next.completed)found.add(next.endingId)
    return true
  }}
  let state=create(),damaged=false,older=false
  try{
    last=localStorage.getItem(key)
    for(const id of Object.keys(graph.nodes))if(graph.nodes[id].ending&&localStorage.getItem(key+':ending:'+id))found.add(id)
    older=last===null&&Object.keys(localStorage).some(k=>k.startsWith(key.slice(0,key.lastIndexOf(':v'))+':v')&&/:v\d+$/.test(k))
  }catch{memory=true}
  if(last!==null){
    try{
      const data=JSON.parse(last)
      if(data.version!==meta.version||!Array.isArray(data.log)||!/^[-\da-f]{36}$/.test(data.runId))throw Error()
      state={...replay(story,data.runId,data.log),parentRunId:/^[-\da-f]{36}$/.test(data.parentRunId)?data.parentRunId:null}
      damaged=state.seq!==data.log.length||state.seq!==data.seq||state.nodeId!==data.nodeId
    }catch{damaged=true}
  }
  function save(next){
    if(!memory)try{
      if(localStorage.getItem(key)!==last)return false
      if(damaged&&last!==null){
        localStorage.setItem(key+':backup:'+crypto.randomUUID(),last)
        damaged=false
      }
      const value=JSON.stringify({...next,savedAt:new Date().toISOString()})
      localStorage.setItem(key,value)
      last=value
    }catch{memory=true}
    if(next.completed){
      discover(next.endingId)
      if(!memory)rememberPath(meta,next)
    }
    return true
  }
  return {state,create,damaged,older,save,found,discover,resumed:last!==null,get memory(){return memory}}
}
