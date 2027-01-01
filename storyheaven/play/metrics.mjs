// Use the same observation window for each run in the cohort.
export function metrics(log,storyId,version,now=Date.now(),windowMs=86400000){
  const events=log.filter(e=>e.storyId===storyId&&e.version===version&&e.at<=now)
  const eligible=e=>e.at+windowMs<=now
  const ratio=(n,d)=>({numerator:n,denominator:d,rate:d?n/d:'자료 없음'})
  const sessions=new Map()
  for(const e of events)if(e.event==='story_view'&&eligible(e)&&!sessions.has(e.session))sessions.set(e.session,e.at)
  const starts=events.filter(e=>e.event==='story_start')
  const followed=([...sessions]).filter(([key,at])=>starts.some(e=>e.session===key&&e.source!=='direct'&&e.at>=at&&e.at<=at+windowMs))
  const first=starts.filter(eligible)
  const ends=events.filter(e=>e.event==='ending_reached')
  const completed=first.filter(e=>ends.some(x=>x.runId===e.runId&&x.at>=e.at&&x.at<=e.at+windowMs))
  const cohort=ends.filter(eligible)
  const retry=cohort.filter(e=>events.some(x=>x.event==='replay_start'&&x.parentRunId===e.runId&&x.at>=e.at&&x.at<=e.at+windowMs))
  return {storyId,version,start:ratio(followed.length,sessions.size),direct:starts.filter(e=>e.source==='direct').length,completion:ratio(completed.length,first.length),replay:ratio(retry.length,cohort.length)}
}
