const endpoint='/api/storyheaven/interactive'

export async function publicData(path){
  const base=document.querySelector('meta[name="storyheaven-api-base"]')?.content
  if(!base)return []
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),4500)
  try{
    const res=await fetch(base+endpoint+path,{credentials:'omit',signal:controller.signal})
    if(!res.ok)throw Error('publication_unavailable')
    return await res.json()
  }finally{clearTimeout(timeout)}
}

// Static episodes and their choice order are immutable: saved routes depend on them.
export async function extendBooks(catalog,api){
  const batches=await (api?api(endpoint+'/publications',{auth:false,timeoutMs:4500}):publicData('/publications'))
  if(!Array.isArray(batches))throw Error('publication_unavailable')
  for(const book of catalog){
    if(!book.requests)continue
    for(const batch of batches){
      if(batch.storyId!==book.storyId||batch.base!==book.episodeCount)continue
      if(batch.chapters?.length!==5||!batch.chapters.every((c,i)=>c.param==='e'+(batch.base+i+1)&&
        typeof c.title==='string'&&Object.keys(c.choices||{}).length===2))break
      book.chapters.push(...batch.chapters.map(ch=>({...ch,published:true})))
      book.episodeCount=book.chapters.length
    }
  }
}
