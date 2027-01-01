import {createHash,randomUUID} from 'node:crypto'

function check(ok,message,status=409){
  if(!ok)throw Object.assign(new Error(message),{status})
}
function roundKey(id,released){
  check(typeof id==='string'&&/^[a-z][a-z0-9-]{0,63}$/.test(id)&&Number.isInteger(released)&&released>=5&&released<=999990&&released%5===0,'invalid_round',400)
  return {id,base:released}
}
function goal(n){
  check(Number.isInteger(n)&&n>=1&&n<=100000,'invalid_goal',400)
  return n
}
const condition='story_id=:id and released=:base'
const readSql="select r.story_id,r.released,r.goal,r.phase,r.reason,"+
  "(select count(*) from sh_story_requests v where v.story_id=r.story_id and v.released=r.released) as votes,"+
  "(select count(*) from sh_story_parts d where d.story_id=r.story_id and d.released=r.released) as parts,"+
  "(select max(v.notify) from sh_story_requests v where v.story_id=r.story_id and v.released=r.released and v.user_id=:member) as mine "+
  "from sh_story_rounds r"
function summary(r){
  return {id:r.STORY_ID,released:r.RELEASED,goal:r.GOAL,phase:r.PHASE,count:r.VOTES,parts:r.PARTS,
    requested:r.MINE!=null,notify:r.MINE===1}
}
async function read(c,k,member=null){
  const r=(await c.execute(readSql+' where r.story_id=:id and r.released=:base',{...k,member})).rows[0]
  check(r,'unknown_round',404)
  return summary(r)
}
// Lock the round before counting, voting, changing goals or advancing the job.
async function lock(c,k){
  const r=(await c.execute('select phase,claim_id,lease_until from sh_story_rounds where '+condition+' for update',k)).rows[0]
  check(r,'unknown_round',404)
  return r
}
async function setPhase(c,k,phase,reason=null){
  await c.execute("update sh_story_rounds set phase=:phase,claim_id=null,lease_until=null,reason=:reason,"+
    "queued_at=case when :phase='queued' then :stamp else queued_at end where "+condition,{...k,phase,reason,stamp:Date.now()})
}
async function decide(c,k,member){
  const r=await read(c,k,member)
  if(r.phase==='open'&&r.count>=r.goal){
    await setPhase(c,k,'queued')
    r.phase='queued'
  }
  return r
}
export function checkPart(part,n){
  check(part&&typeof part.title==='string'&&part.title.startsWith(n+'화. ')&&part.title.slice((n+'화. ').length).trim()&&part.title.length<100,'invalid_title',400)
  check(typeof part.time==='string'&&part.time.trim(),'invalid_time',400)
  const paragraphs=arr=>Array.isArray(arr)&&arr.length&&arr.every(t=>typeof t==='string'&&t.trim())
  check(paragraphs(part.opening)&&paragraphs(part.turn)&&paragraphs(part.bridge)&&paragraphs(part.decision),'invalid_chapter',400)
  check(part.previous&&Object.keys(part.previous).length===2&&Object.values(part.previous).every(paragraphs),'invalid_previous',400)
  check(Number.isInteger(part.clueFrom)&&part.clueFrom>0&&part.clueFrom<n&&part.clue&&Object.keys(part.clue).length===2&&Object.values(part.clue).every(paragraphs),'invalid_clue',400)
  const routes=Object.entries(part.routes||{})
  check(!Object.hasOwn(part.routes||{},'bus')&&!(part.special&&Object.hasOwn(part.routes||{},'hidden')),'reserved_route',400)
  check(routes.length===2&&routes.every(([id,r])=>/^[a-z][a-z0-9_]{1,24}$/.test(id)&&r&&typeof r.title==='string'&&r.title.trim()&&typeof r.label==='string'&&r.label.trim()&&paragraphs(r.text)),'invalid_routes',400)
  check(routes[0][1].label!==routes[1][1].label&&JSON.stringify(routes[0][1].text)!==JSON.stringify(routes[1][1].text),'duplicate_routes',400)
  for(const [,r] of routes)if(r.teaser!==undefined)check(typeof r.teaser==='string'&&r.teaser.trim()&&r.teaser.trim().length<=100,'invalid_route_teaser',400)
  if(part.special!==undefined){
    const s=part.special
    const short=x=>typeof x==='string'&&x.trim()&&x.length<=200
    check(n%5===0&&short(s?.label)&&short(s.title)&&short(s.lead)&&paragraphs(s.text)&&s.text.length>=3&&
      typeof s.continuesAs==='string'&&Object.hasOwn(part.routes,s.continuesAs)&&
      Array.isArray(s.requires)&&s.requires.length===3&&s.requires.every((step,i)=>
        step?.episode===n-[4,3,1][i]&&short(step.choice)&&short(step.hint)),'invalid_special',400)
    check(routes.every(([,r])=>r.label!==s.label&&r.title!==s.title&&r.text.join('').trim()!==s.text.join('').trim()),'duplicate_special',400)
  }
  if(part.relationship!==undefined){
    const bond=part.relationship
    check(typeof bond?.actor==='string'&&bond.actor.trim()&&bond.actor.length<=40&&
      Number.isInteger(bond.firstFrom)&&Number.isInteger(bond.secondFrom)&&
      bond.firstFrom>0&&bond.firstFrom<bond.secondFrom&&bond.secondFrom<n&&
      Number.isInteger(bond.after)&&bond.after>0&&bond.after<part.decision.length,'invalid_relationship',400)
    const pair=obj=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===2
    check(pair(bond.scenes)&&Object.values(bond.scenes).every(pair),'invalid_relationship',400)
    const [first,second]=Object.values(bond.scenes)
    const scenes=[...Object.values(first),...Object.values(second)]
    check(Object.keys(first).every(k=>Object.hasOwn(second,k))&&
      scenes.every(lines=>paragraphs(lines)&&lines.length>=2),'invalid_relationship',400)
    check(new Set(scenes.map(lines=>lines.join('').replace(/\s/g,''))).size===4,'repeated_relationship',400)
  }
  if(part.payoffFrom!==undefined||routes.some(([,r])=>r.payoff!==undefined||r.payoffAfter!==undefined)){
    check(Number.isInteger(part.payoffFrom)&&part.payoffFrom>0&&part.payoffFrom<n-3,'invalid_payoff',400)
    const variants=new Set()
    const sourceKeys=Object.keys(routes[0][1].payoff||{})
    for(const [,r] of routes){
      check(Number.isInteger(r.payoffAfter)&&r.payoffAfter>=1&&r.payoffAfter<r.text.length&&
        sourceKeys.length===2&&r.payoff&&Object.keys(r.payoff).length===2&&
        sourceKeys.every(key=>Object.hasOwn(r.payoff,key)&&paragraphs(r.payoff[key])),'invalid_payoff',400)
      for(const lines of Object.values(r.payoff))variants.add(lines.join('').replace(/\s/g,''))
    }
    check(variants.size===4,'repeated_payoff',400)
  }
  check(JSON.stringify(part).length<100000,'part_too_large',400)
}

function publicPart(part){
  const {title,time,clueFrom,opening,previous,turn,clue,bridge,decision}=part
  const routes=Object.fromEntries(Object.entries(part.routes).map(([key,{label,title,text,teaser,payoffAfter,payoff}])=>
    [key,{label,title,text,...(teaser?{teaser}:{}),...(payoff?{payoffAfter,payoff}:{})}]))
  const result={title,time,clueFrom,opening,previous,turn,clue,bridge,decision,routes,...(part.payoffFrom?{payoffFrom:part.payoffFrom}:{})}
  if(part.special){
    const {label,title,lead,text,continuesAs,requires}=part.special
    result.special={label,title,lead,text,continuesAs,requires:requires.map(({episode,choice,hint})=>({episode,choice,hint}))}
  }
  if(part.relationship){
    const {actor,firstFrom,secondFrom,after,scenes}=part.relationship
    result.relationship={actor,firstFrom,secondFrom,after,scenes}
  }
  return result
}
function chapterSummary(part,n){
  return {title:part.title.slice((n+'화. ').length).trim(),param:'e'+n,
    choices:Object.fromEntries(Object.entries(part.routes).map(([k,r])=>[k,r.label]))}
}
async function parseManuscript(value){
  return JSON.parse(typeof value==='string'?value:await value.getData())
}
async function readParts(c,k){
  const result=await c.execute('select manuscript from sh_story_parts where '+condition+' order by episode_no',k)
  const parts=[]
  for(const {MANUSCRIPT:value} of result.rows)parts.push(await parseManuscript(value))
  return parts
}
function reviewKey(k,parts){
  return createHash('sha256').update(JSON.stringify([k.id,k.base,parts])).digest('hex')
}

export function demandService({withConnection,withTransaction,clob=x=>x,paused=()=>false,catalog=[]}){
  // Published batches cannot be edited. Cache their short titles, never private manuscripts.
  const publishedTitles=new Map()
  async function extensions(c,id){
    const {rows}=await c.execute("select story_id,released from sh_story_rounds where phase='published'"+
      (id?' and story_id=:id':'')+' order by story_id,released',id?{id}:{})
    const batches=[]
    for(const {STORY_ID:storyId,RELEASED:base} of rows){
      const key=storyId+':'+base
      if(!publishedTitles.has(key)){
        const parts=await readParts(c,{id:storyId,base})
        check(parts.length===5,'incomplete_publication')
        publishedTitles.set(key,parts.map((p,i)=>chapterSummary(p,base+i+1)))
      }
      batches.push({storyId,base,chapters:publishedTitles.get(key)})
    }
    return batches
  }
  async function verifyBatch(c,k,expected){
    const parts=await readParts(c,k)
    check(parts.length===5,'incomplete_batch')
    check(expected&&expected===reviewKey(k,parts),'review_changed')
    const item=catalog.find(b=>b.storyId===k.id&&b.requests)
    check(item&&item.chapters.length===item.episodeCount,'catalog_mismatch')
    const chapters=[...item.chapters]
    for(const batch of await extensions(c,k.id)){
      if(batch.base<item.episodeCount)continue
      check(batch.base===chapters.length,'catalog_mismatch')
      chapters.push(...batch.chapters)
    }
    check(chapters.length===k.base,'catalog_mismatch')
    for(const part of parts){
      const n=chapters.length+1
      const matches=(map,no)=>{
        const choices=chapters[no-1]?.choices
        return choices&&Object.keys(map).every(key=>Object.hasOwn(choices,key))
      }
      try{
        checkPart(part,n)
        check(part.clueFrom===n-3&&matches(part.previous,n-1)&&matches(part.clue,n-3),'broken_chapter_links')
        if(part.payoffFrom)check(Object.values(part.routes).every(route=>matches(route.payoff,part.payoffFrom)),'broken_chapter_links')
        if(part.special)check(part.special.requires.every(step=>Object.hasOwn(chapters[step.episode-1].choices,step.choice)),'broken_chapter_links')
        if(part.relationship){
          const {firstFrom,secondFrom,scenes}=part.relationship
          check(matches(scenes,firstFrom)&&Object.values(scenes).every(row=>matches(row,secondFrom)),'broken_chapter_links')
        }
      }catch(error){
        error.details=[{episode:n}]
        throw error
      }
      chapters.push(chapterSummary(part,n))
    }
  }
  async function running(c){
    const runtime=(await c.execute('select paused from storyheaven_serial_runtime where id = 1 for update')).rows[0]
    check(!paused()&&runtime?.PAUSED==='N','serial_system_paused')
  }
  return {
    publications:()=>withConnection(c=>extensions(c)),
    publishedEpisode:(id,num)=>withConnection(async c=>{
      check(/^[a-z][a-z0-9-]{0,63}$/.test(id)&&Number.isSafeInteger(num)&&num>0&&num<=999999,'unknown_episode',404)
      const result=await c.execute("select p.manuscript from sh_story_parts p join sh_story_rounds r "+
        "on p.story_id=r.story_id and p.released=r.released where p.story_id=:id and p.episode_no=:num and r.phase='published'",{id,num})
      check(result.rows.length===1,'unknown_episode',404)
      return publicPart(await parseManuscript(result.rows[0].MANUSCRIPT))
    }),
    review:(id,released)=>withConnection(async c=>{
      const k=roundKey(id,released)
      const parts=await readParts(c,k)
      return {parts,reviewKey:reviewKey(k,parts)}
    }),
    previousBatch:(id,released)=>withConnection(async c=>{
      const k=roundKey(id,released-5)
      const list=await extensions(c,id)
      if(!list.some(b=>b.base===k.base))return null
      return {list,parts:await readParts(c,k)}
    }),
    interrupt:()=>withTransaction(async c=>{
      // Invalidate even a very brief global pause between two heartbeats.
      await c.execute("select paused from storyheaven_serial_runtime where id = 1 for update")
      await c.execute("update sh_story_rounds set phase='queued',claim_id=null,lease_until=null where phase='writing'")
    }),
    record:(id,member,{episode,event,seconds=0})=>withTransaction(async c=>{
      check(member&&Number.isInteger(episode)&&episode>=0&&['view','start','finish','replay'].includes(event)&&
        Number.isInteger(seconds)&&seconds>=0&&seconds<=14400,'invalid_read',400)
      const {rows}=await c.execute("select max(released) as latest from sh_story_rounds where story_id=:id",{id})
      check(rows[0]?.LATEST&&episode<=rows[0].LATEST,'unknown_round',404)
      const bind={id,member,num:episode,done:Number(event==='finish'),again:Number(event==='replay'),seconds}
      const update=()=>c.execute('update sh_story_reads set started=1,reached_end=greatest(reached_end,:done),replayed=greatest(replayed,:again),active_seconds=greatest(active_seconds,:seconds) where story_id=:id and user_id=:member and episode_no=:num',bind)
      if(!(await update()).rowsAffected){
        try{await c.execute('insert into sh_story_reads(story_id,user_id,episode_no,started,reached_end,replayed,active_seconds) values(:id,:member,:num,1,:done,:again,:seconds)',bind)}
        catch(e){if(e.errorNum!==1)throw e;await update()}
      }
      return {ok:true}
    }),
    metrics:(id,released)=>withConnection(async c=>{
      const k=roundKey(id,released)
      return (await c.execute("select d.episode_no as episode,count(*) as readers,sum(d.reached_end) as finished,sum(d.replayed) as replays,"+
        "round(avg(nullif(d.active_seconds,0))) as seconds,count(case when d.reached_end=1 then v.user_id end) as supporters "+
        "from sh_story_reads d left join sh_story_requests v on v.story_id=d.story_id and v.user_id=d.user_id and v.released=:base "+
        "where d.story_id=:id and d.episode_no<=:base group by d.episode_no order by d.episode_no",k)).rows
    }),
    list:(member=null,admin=false)=>withConnection(async c=>{
      const sql=readSql+(admin?'':" where r.phase<>'published' or exists (select 1 from sh_story_requests v where v.story_id=r.story_id and v.released=r.released and v.user_id=:member and v.notify=1)")+' order by r.story_id,r.released desc'
      return (await c.execute(sql,{member})).rows.map(r=>admin?{...summary(r),reason:r.REASON}:summary(r))
    }),
    request:(id,member,{released,requested,notify=true})=>withTransaction(async c=>{
      const k=roundKey(id,released)
      check(member&&typeof requested==='boolean'&&typeof notify==='boolean','invalid_request',400)
      const row=await lock(c,k)
      const before=await read(c,k,member)
      if(requested&&before.requested){
        await c.execute('update sh_story_requests set notify=:notice where '+condition+' and user_id=:member',{...k,member,notice:Number(notify)})
      }else if(requested!==before.requested){
        check(row.PHASE==='open','round_closed')
        if(requested)await c.execute('insert into sh_story_requests(story_id,released,user_id,notify) values(:id,:base,:member,:notice)',{...k,member,notice:Number(notify)})
        else await c.execute('delete from sh_story_requests where '+condition+' and user_id=:member',{...k,member})
      }
      return decide(c,k,member)
    }),
    manage:(id,{released,action,target,from,reviewKey:expected})=>withTransaction(async c=>{
      const k=roundKey(id,released)
      if(action==='register'){
        check(!(await c.execute('select released from sh_story_rounds where story_id=:id',{id})).rows.length,'already_registered')
        await c.execute("insert into sh_story_rounds(story_id,released,goal,phase) values(:id,:base,:target,'open')",{...k,target:goal(target??Math.min(20,released))})
        return read(c,k)
      }
      if(action==='published')await running(c)
      const {PHASE:phase}=await lock(c,k)
      if(action==='goal'&&phase==='open'){
        await c.execute('update sh_story_rounds set goal=:target where '+condition,{...k,target:goal(target)})
      }else if(action==='queue'&&phase==='open')await setPhase(c,k,'queued')
      else if(action==='pause'&&['queued','writing'].includes(phase))await setPhase(c,k,'paused')
      else if(action==='resume'&&['paused','failed'].includes(phase))await setPhase(c,k,'queued')
      else if(action==='end'&&!['published','ended'].includes(phase))await setPhase(c,k,'ended')
      else if(action==='revise'&&phase==='review'){
        check(Number.isInteger(from)&&from>released&&from<=released+5,'invalid_episode',400)
        const selection=' from sh_story_parts where '+condition+' and episode_no>=:first_no'
        const params={...k,first_no:from}
        await c.execute('insert into sh_story_revisions(revision_id,story_id,episode_no,manuscript) select :revision,story_id,episode_no,manuscript'+selection,{...params,revision:randomUUID()})
        await c.execute('delete'+selection,params)
        await setPhase(c,k,'queued')
      }else if(action==='published'&&phase==='review'){
        await verifyBatch(c,k,expected)
        await setPhase(c,k,'published')
        const next=roundKey(id,released+5)
        await c.execute("insert into sh_story_rounds(story_id,released,goal,phase) values(:id,:base,:target,'open')",{...next,target:goal(target??Math.min(20,next.base))})
        return read(c,next)
      }else check(false,'invalid_transition')
      return decide(c,k,null)
    }),
    drafts:(id,released)=>withConnection(c=>readParts(c,roundKey(id,released))),
    claim:()=>withTransaction(async c=>{
      await running(c)
      const now=Date.now()
      if((await c.execute("select 1 from sh_story_rounds where phase='writing' and lease_until>:stamp",{stamp:now})).rows.length)return null
      const candidate=(await c.execute("select story_id,released from sh_story_rounds where phase='queued' or (phase='writing' and lease_until<=:stamp) order by queued_at,story_id",{stamp:now})).rows[0]
      if(!candidate)return null
      const k=roundKey(candidate.STORY_ID,candidate.RELEASED)
      const row=await lock(c,k)
      if(row.PHASE!=='queued'&&!(row.PHASE==='writing'&&row.LEASE_UNTIL<=now))return null
      const claim=randomUUID()
      await c.execute("update sh_story_rounds set phase='writing',claim_id=:claim,lease_until=:until_ms where "+condition,{...k,claim,until_ms:now+15*60000})
      return {...await read(c,k),claim}
    }),
    heartbeat:({id,released,claim})=>withTransaction(async c=>{
      await running(c)
      const k=roundKey(id,released),row=await lock(c,k)
      check(row.PHASE==='writing'&&row.CLAIM_ID===claim&&row.LEASE_UNTIL>Date.now(),'serial_job_lease_mismatch')
      await c.execute('update sh_story_rounds set lease_until=:until_ms where '+condition,{...k,until_ms:Date.now()+900000})
      return {renewed:true,leaseSeconds:900}
    }),
    finish:({id,released,claim,part,reason})=>withTransaction(async c=>{
      await running(c)
      const k=roundKey(id,released),row=await lock(c,k)
      check(row.PHASE==='writing'&&row.CLAIM_ID===claim&&row.LEASE_UNTIL>Date.now(),'claim_expired')
      if(reason)await setPhase(c,k,'failed',String(reason).slice(0,300))
      else{
        const {parts}=await read(c,k)
        check(parts<5,'batch_complete')
        const n=released+parts+1
        checkPart(part,n)
        await c.execute('insert into sh_story_parts(story_id,released,episode_no,manuscript) values(:id,:base,:num,:draft)',{...k,num:n,draft:clob(JSON.stringify(part))})
        await setPhase(c,k,parts===4?'review':'queued')
      }
      return read(c,k)
    })
  }
}
