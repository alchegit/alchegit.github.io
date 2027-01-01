const check=(ok,message)=>{if(!ok) throw Error(message)}
// JSON.parse alone silently replaces duplicate node keys.
export function parseData(source){
  const value=JSON.parse(source),stack=[]
  for(const token of source.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)){
    const t=token[0]
    if(t==='{')stack.push(new Set())
    else if(t==='}')stack.pop()
    else if(t.endsWith(':')){
      const name=JSON.parse(t.slice(0,-1))
      check(!stack.at(-1).has(name),'중복 키 '+name)
      stack.at(-1).add(name)
    }
  }
  return value
}
const key=s=>typeof s==='string' && /^[A-Za-z][\w-]{0,63}$/.test(s)
const fields=(value,names)=>check(value && Object.keys(value).every(k=>names.split(' ').includes(k)),'허용되지 않은 필드')
const unique=a=>Array.isArray(a)&&a.every(key)&&new Set(a).size===a.length
export const initial=(graph,runId)=>({runId,version:graph.version,nodeId:graph.start,seq:0,log:[],flags:[],completed:false,endingId:null})
export const visible=(scene,flags)=>scene.blocks.filter(b=>(b.whenAll||[]).every(f=>flags.includes(f))&&!(b.whenNone||[]).some(f=>flags.includes(f)))
export function advance(story,s,a){
  const {graph:g,meta}=story, n=g.nodes[s.nodeId]
  if(a.from!==s.nodeId||a.seq!==s.seq||n.ending)return s
  const c=n.choices?.find(x=>x.id===a.choiceId)
  if(n.next?a.choiceId!=='continue':!c)return s
  const flags=[...new Set([...s.flags,...(c?.set||[])])]
  for(const pair of meta.exclusive||[])check(pair.filter(f=>flags.includes(f)).length<=1,'배타 단서 충돌')
  let target=n.next||c?.to
  if(c?.routes){
    const matches=c.routes.filter(r=>r.all?.every(f=>flags.includes(f)))
    check(matches.length<=1,'중복 참 조건')
    target=(matches[0]||c.routes.at(-1)).to
  }
  check(Object.hasOwn(g.nodes,target),'없는 목적지 '+target)
  const ending=!!g.nodes[target].ending
  return {...s,seq:s.seq+1,nodeId:target,flags,completed:ending,endingId:ending?target:null,
    log:[...s.log,{from:s.nodeId,seq:s.seq,choiceId:a.choiceId,target}]}
}
export function replay(story,runId,log){
  let state=initial(story.graph,runId)
  for(const action of log){
    const next=action&&advance(story,state,action)
    if(!next||next===state||next.nodeId!==action.target)break
    state=next
  }
  return state
}
export function validate(story){
  const {meta:m,graph:g,scenes}=story
  fields(story,'meta graph scenes')
  fields(g,'schemaVersion storyId version start flags nodes')
  fields(m,'storyId version title teaser cover language genre format estimatedMinutes contentNotice question exclusive required clues')
  check(key(g.storyId)&&g.storyId===m.storyId&&g.version===m.version&&Number.isSafeInteger(g.version)&&g.version>0&&g.schemaVersion===1&&m.format==='interactive','작품 정보')
  const string=x=>typeof x==='string'&&x.trim()
  check([m.title,m.teaser,m.question,m.genre,m.language,m.contentNotice].every(string)&&Number.isFinite(m.estimatedMinutes)&&m.estimatedMinutes>0,'메타데이터')
  const asset=s=>typeof s==='string'&&/^[\w-]+\.(png|webp|jpg|mp3|ogg)$/i.test(s)
  check(asset(m.cover)&&unique(g.flags)&&Object.hasOwn(g.nodes,g.start),'표지·단서·시작점')
  const flags=a=>check(unique(a)&&a.every(f=>g.flags.includes(f)),'미등록 또는 중복 단서')
  flags(Object.keys(m.clues))
  check(g.flags.every(f=>string(m.clues[f])),'단서 설명 누락')
  for(const pair of m.exclusive||[])flags(pair)
  for(const [id,required] of Object.entries(m.required||{})){check(g.nodes[id]?.ending,'결말 누락');flags(required)}
  const ids=new Set(), seen=new Set(), blocks=new Set(),routes=new Set(),paths=[]
  check(Object.keys(scenes).every(id=>Object.hasOwn(g.nodes,id)),'여분 장면')
  for(const [id,n] of Object.entries(g.nodes)){
    try{
      fields(n,'next choices ending')
      check(key(id)&&Object.keys(n).length===1,'노드 형식')
      if('ending' in n)check(string(n.ending),'결말 제목')
      else if('next' in n)check(key(n.next),'목적지')
      else{
        check(Array.isArray(n.choices)&&n.choices.length>=2,'선택지 누락')
        for(const c of n.choices){
          fields(c,'id label set to routes teaser')
          if('teaser' in c)check(string(c.teaser),'다른 길 소개 누락')
          check(key(c.id)&&!ids.has(c.id)&&c.id!=='continue'&&string(c.label),'선택 ID 또는 라벨')
          ids.add(c.id); flags(c.set)
          check(('to' in c)!==('routes' in c),'전이 중복')
          if('to' in c)check(key(c.to),'목적지')
          else{
            check(Array.isArray(c.routes)&&c.routes.length>=2,'조건 누락')
            c.routes.forEach((r,i)=>{
              const last=i===c.routes.length-1
              fields(r,last?'else to':'all to')
              check(key(r.to)&&Object.hasOwn(g.nodes,r.to),'없는 조건 목적지')
              if(last)check(r.else===true,'마지막 else 누락')
              else {flags(r.all);check(r.all.length,'빈 조건')}
            })
          }
        }
      }
      const scene=scenes[id]
      fields(scene,'title time blocks')
      check(string(scene.title)&&string(scene.time)&&Array.isArray(scene.blocks),'본문 누락')
      for(const b of scene.blocks){
        fields(b,'type text whenAll whenNone src')
        check(['paragraph','chat','notice','evidence','image','audio'].includes(b.type)&&string(b.text),'본문 종류 또는 대체 문장')
        if(['image','audio'].includes(b.type))check(asset(b.src),'잘못된 매체')
        else check(!('src' in b),'텍스트 외부 경로 금지')
        flags(b.whenAll??[]);flags(b.whenNone??[])
      }
    }catch(e){throw Error(id+' · '+e.message)}
  }
  let visits=0
  function walk(s,stack,length){
    const id=s.nodeId,n=g.nodes[id], path=[...stack,id]
    try{
      check(++visits<=20000&&path.length<=150,'검사 한도 초과')
      check(!stack.includes(id),'순환')
      seen.add(id)
      const shown=visible(scenes[id],s.flags)
      check(shown.length,'표시할 본문 없음')
      for(const b of shown){blocks.add(b);length+=[...b.text].length}
      if(n.ending){
        check(s.completed&&(m.required?.[id]||[]).every(f=>s.flags.includes(f)),'필수 단서 누락')
        paths.push({nodes:path,choices:s.log.map(a=>a.choiceId).filter(x=>x!=='continue'),ending:id,flags:s.flags,length})
        return
      }
      for(const c of n.choices||[{id:'continue'}]){
        const next=advance(story,s,{seq:s.seq,from:id,choiceId:c.id})
        check(next!==s,'막힌 경로')
        if(c.routes)routes.add(c.routes.find(r=>r.else||r.all.every(f=>next.flags.includes(f))))
        walk(next,path,length)
      }
    }catch(e){if(!e.path){e.path=path;e.message=path.join(' > ')+' · '+e.message}throw e}
  }
  walk(initial(g,'test'),[],0)
  for(const [id,n] of Object.entries(g.nodes)){
    check(seen.has(id),id+' · 미도달')
    check(scenes[id].blocks.every(b=>blocks.has(b)),id+' · 단락 미노출')
    for(const c of n.choices||[])check(!c.routes||c.routes.every(r=>routes.has(r)),id+' · 가려진 조건')
  }
  return paths
}
