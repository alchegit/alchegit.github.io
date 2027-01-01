const sent=new Set()
export function track(event,meta,s={},extra={}){
  try{
    const key=[event,meta.storyId,meta.version,s.runId,s.seq,extra.clue].join('/')
    let session
    try{
      session=sessionStorage.getItem('storyheaven:case-session')||crypto.randomUUID()
      sessionStorage.setItem('storyheaven:case-session',session)
      if(sessionStorage.getItem('storyheaven:event:'+key))return
      sessionStorage.setItem('storyheaven:event:'+key,'1')
    }catch{}
    if(sent.has(key))return
    sent.add(key)
    const data={event,storyId:meta.storyId,version:meta.version,runId:s.runId,parentRunId:s.parentRunId,nodeId:s.nodeId,seq:s.seq,endingId:s.endingId,...extra}
    data.session=session
    data.at=Date.now()
    ;(window.storyEvents??=[]).push(data)
    try{
      const log=JSON.parse(sessionStorage.getItem('storyheaven:case-log')||'[]')
      sessionStorage.setItem('storyheaven:case-log',JSON.stringify([...log,data].slice(-500)))
    }catch{}
    window.onStoryEvent?.(data)
  }catch{}
}
