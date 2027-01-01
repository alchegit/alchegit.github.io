import {advance} from './engine.mjs'
import {episodeId,slot,specialProgress} from './storage.mjs'

export function episodeStory(entry,prologue,episode,origin,historyKeys,chapter){
  let special,insertedScene
  const scene=(title,lines)=>({title,time:chapter.time,blocks:lines.map(text=>({type:'paragraph',text}))})
  const routes=Object.entries(chapter.routes)
  const storyId=episodeId(entry.storyId,episode,origin,historyKeys,entry.chapters)
  const progress=specialProgress(entry,episode,origin,historyKeys,chapter.special)
  if(progress.length&&Object.hasOwn(chapter.routes,chapter.special.continuesAs)){
    const savedKey=slot({storyId,version:entry.version})
    let alreadyChosen=false
    try{alreadyChosen=JSON.parse(localStorage.getItem(savedKey))?.endingId==='hidden'}catch{}
    if(progress.every(r=>r.met)||alreadyChosen){
      special=chapter.special
      routes.push(['hidden',special])
    }
  }
  const choices=routes.map(([key,route])=>({id:'take_'+key,label:route.label,to:key,set:[],...(route.teaser?{teaser:route.teaser}:{})}))
  const [via,second]=historyKeys
  const clueKey=chapter.clueFrom===0?origin:historyKeys[chapter.clueFrom-1]
  const bond=chapter.relationship
  const decision=bond?decisionText(chapter,historyKeys[bond.firstFrom-1],historyKeys[bond.secondFrom-1]):chapter.decision
  const lines=chapter.previous&&!chapter.clue
    ?[...chapter.opening,...chapter.previous[historyKeys.at(-1)??origin],...chapter.turn]
    :episode>=4
    ?[...chapter.opening,...chapter.previous[historyKeys.at(-1)],...chapter.turn,...chapter.clue[clueKey],...chapter.bridge,...decision]
    :episode===3
    ?[...chapter.opening[second],...chapter.clue[via],...chapter.turn,...chapter.approach[origin],...chapter.bridge,...chapter.decision]
    :episode===2
    ?[...chapter.opening[via],...chapter.turn,...chapter.approach[origin],...chapter.bridge,...chapter.clue[via],...chapter.decision]
    :[...chapter.opening,...chapter.approach[origin],...chapter.turn]
  const nodes={bus:{choices}},pages={bus:scene(chapter.title,lines)}
  if(chapter.illustrations||(chapter.illustration&&!routes.some(([,route])=>route.pictureAfter))){
    const {src,alt}=chapter.illustration??chapter.illustrations[second]
    pages.bus.blocks.unshift({type:'image',src,text:alt})
  }
  if(bond)insertedScene={index:pages.bus.blocks.length-decision.length+bond.after,length:decision.length-chapter.decision.length}
  if(special)pages.bus.blocks.push({type:'paragraph',text:special.lead})
  for(const [key,route] of routes){
    nodes[key]={ending:route.title}
    const text=routeText(route,historyKeys[chapter.payoffFrom-1])
    pages[key]=scene(route.title,text)
    if(route.pictureAfter&&chapter.illustration){
      const i=text.indexOf(route.pictureAfter)
      if(i!==-1)pages[key].blocks.splice(i+1,0,{type:'image',src:chapter.illustration.src,text:chapter.illustration.alt})
    }
    if(chapter.rescue)pages[key].blocks.unshift(...chapter.rescue[historyKeys.at(-1)].map(text=>({type:'paragraph',text})))
  }
  const story={meta:{...prologue.meta,storyId,clues:{},required:{},exclusive:[]},
    graph:{schemaVersion:1,storyId,version:entry.version,start:'bus',flags:[],nodes},scenes:pages}
  return {story,special,progress,insertedScene}
}

// Resolve from the two witnessed choices, never from a mutable affinity counter.
export function decisionText(chapter,first,second){
  const {decision,relationship}=chapter
  if(!relationship)return decision
  const {after,scenes}=relationship
  const lines=scenes[first]?.[second]
  if(!Array.isArray(lines)||!lines.length||!Number.isInteger(after)||after<1||after>=decision.length)throw Error('invalid_relationship')
  return [...decision.slice(0,after),...lines,...decision.slice(after)]
}

// Insert the consequence into the chosen scene without changing its saved route ID.
export function routeText(route,prior){
  if(!route.payoff)return route.text
  const lines=route.payoff[prior]
  if(!Array.isArray(lines)||!lines.length)throw Error('missing_payoff')
  const at=route.payoffAfter
  if(!Number.isInteger(at)||at<1||at>=route.text.length)throw Error('invalid_payoff_position')
  return [...route.text.slice(0,at),...lines,...route.text.slice(at)]
}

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
