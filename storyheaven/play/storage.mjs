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
export function book(story,preview=false){
  const {meta,graph}=story, key=slot(meta)
  let last=null, memory=false, found=new Set()
  const create=(log=[],parentRunId=null)=>({...replay(story,crypto.randomUUID(),log),parentRunId})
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
      if(next.completed)localStorage.setItem(key+':ending:'+next.endingId,'1')
    }catch{memory=true}
    if(next.completed)found.add(next.endingId)
    return true
  }
  return {state,create,damaged,older,save,found,resumed:last!==null,get memory(){return memory}}
}
