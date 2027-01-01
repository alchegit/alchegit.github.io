import {advance} from './engine.mjs'
import {slot} from './storage.mjs'

// Only the shared prefix is fixed. A final choice may lead to different endings
// depending on evidence collected much earlier in the story.
export function unseenChoices(story,paths,state,seen){
  const prefix=state.log.filter(a=>a.choiceId!=='continue').map(a=>a.choiceId)
  return (story.graph.nodes[state.nodeId].choices||[]).filter(choice=>paths.some(path=>
    !seen.has(path.ending)&&prefix.every((id,i)=>path.choices[i]===id)&&path.choices[prefix.length]===choice.id))
}

export function alternative(story,paths,state,seen,create){
  for(const step of state.log){
    if(step.choiceId==='continue')continue
    const fork=create(state.log.slice(0,step.seq),state.runId)
    const choice=unseenChoices(story,paths,fork,seen).find(c=>c.id!==step.choiceId)
    if(choice)return {fork,choice}
  }
}

export function take(story,state,choiceId){
  return advance(story,state,{from:state.nodeId,seq:state.seq,choiceId})
}

export function completedRoutes(entry,episode,allowed){
  const prefix=slot(entry)+':read:'+episode+':'
  const finished=new Set()
  for(const ending of allowed){
    try{if(localStorage.getItem(prefix+ending)==='1')finished.add(ending)}catch{}
  }
  function mark(ending){
    if(!allowed.has(ending)||finished.has(ending))return
    finished.add(ending)
    try{localStorage.setItem(prefix+ending,'1')}catch{}
  }
  return {finished,mark}
}
