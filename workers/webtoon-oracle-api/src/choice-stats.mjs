import {createHmac} from 'node:crypto'
import {readFile} from 'node:fs/promises'

const minimum=5
const validId=s=>typeof s==='string'&&/^[A-Za-z][\w-]{0,63}$/.test(s)
function requireValid(ok,message='unknown_choice',status=404){
  if(!ok)throw Object.assign(Error(message),{status})
}

// The API needs only the public choice IDs. Do not trust labels or options sent by readers.
export async function loadChoiceCatalog(catalog,root){
  const read=async name=>JSON.parse(await readFile(new URL(name,root),'utf8'))
  const books=new Map()
  for(const item of catalog){
    const {storyId,version}=item
    requireValid(validId(storyId)&&Number.isSafeInteger(version))
    const path=storyId+'/v'+version+'/'
    const {graph}=await read(path+'story.json')
    requireValid(graph.storyId===storyId&&graph.version===version)
    const nodes=new Map()
    for(const [key,node] of Object.entries(graph.nodes)){
      if(node.choices)nodes.set(key,node.choices.map(choice=>choice.id))
    }
    const episodes=[]
    for(const [i,chapter] of (item.chapters||[]).entries()){
      const data=await read(path+'episode-'+(i+1)+'.json')
      requireValid(Object.keys(data.routes).join('/')===Object.keys(chapter.choices).join('/'))
      episodes.push(episodeOptions(data))
    }
    books.set(storyId+':'+version,{nodes,episodes,serial:item.requests===true})
  }
  return books
}

function episodeOptions(data){
  return {ids:Object.keys(data.routes).map(k=>'take_'+k),special:Boolean(data.special)}
}

function percentages(counts,total){
  const values=counts.map(n=>Math.floor(n*100/total))
  const ranked=counts.map((n,i)=>({i,remainder:(n*100)%total})).sort((a,b)=>b.remainder-a.remainder)
  const missing=100-values.reduce((a,b)=>a+b,0)
  for(const {i} of ranked.slice(0,missing))values[i]++
  return values
}

export function choiceStatsService({books,publishedEpisode,withConnection,withTransaction,secret}){
  async function resolve({id,version,episode,fork,size}){
    const item=books.get(id+':'+version)
    requireValid(item&&validId(id)&&validId(fork)&&Number.isSafeInteger(version)&&
      Number.isSafeInteger(episode)&&episode>=0&&episode<=999999&&Number.isSafeInteger(size)&&size>=2&&size<=999)
    let ids
    if(episode===0)ids=item.nodes.get(fork)
    else{
      requireValid(item.serial&&fork==='bus')
      const options=item.episodes[episode-1]??episodeOptions(await publishedEpisode(id,episode))
      ids=options.special&&size===options.ids.length+1?[...options.ids,'take_hidden']:options.ids
    }
    requireValid(ids?.length===size)
    return {ids,binds:{id,edition:version,ep:episode,fork,amount:size}}
  }
  async function aggregate(c,{ids,binds}){
    const {rows}=await c.execute(
      'select choice_id,count(*) as votes from sh_choice_votes where story_id=:id and edition_no=:edition '+
      'and episode_no=:ep and fork_id=:fork and option_count=:amount group by choice_id',binds)
    const counts=ids.map(id=>Number(rows.find(r=>r.CHOICE_ID===id)?.VOTES||0))
    const total=counts.reduce((sum,n)=>sum+n,0)
    if(total<minimum)return {ready:false,minimum}
    const rates=percentages(counts,total)
    return {ready:true,total,percentages:Object.fromEntries(ids.map((id,i)=>[id,rates[i]]))}
  }
  return {
    async summary(point){
      const fork=await resolve(point)
      return withConnection(c=>aggregate(c,fork))
    },
    async record(point,user,body){
      requireValid(user,'google_login_required',401)
      requireValid(body?.consent===true&&validId(body.choice),'invalid_choice_submission',400)
      const fork=await resolve(point)
      requireValid(fork.ids.includes(body.choice),'invalid_choice_submission',400)
      // Use the same tag across option counts but not across forks or editions.
      const {id,edition,ep}=fork.binds
      const tag=createHmac('sha256',secret).update(JSON.stringify(['story-choice',id,edition,ep,point.fork,user])).digest('hex')
      return withTransaction(async c=>{
        let accepted=true
        try{
          await c.execute('insert into sh_choice_votes(story_id,edition_no,episode_no,fork_id,option_count,reader_tag,choice_id) '+
            'values(:id,:edition,:ep,:fork,:amount,:tag,:picked)',{...fork.binds,tag,picked:body.choice})
        }catch(error){
          if(error.errorNum!==1)throw error
          accepted=false
        }
        return {...await aggregate(c,fork),accepted}
      })
    }
  }
}
