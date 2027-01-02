// Loopback only. No real user, API, worker credentials, or persistent data.
import http from 'node:http'
import {randomUUID} from 'node:crypto'
import {readFileSync,existsSync} from 'node:fs'
import {createTrial} from './demand-trial.mjs'
import {choiceStatsService,loadChoiceCatalog} from '../../workers/webtoon-oracle-api/src/choice-stats.mjs'
const trial=createTrial(),{service}=trial
const port=Number(process.argv[2]||4191),host='127.0.0.1:'+port,nonce=randomUUID()
const books=JSON.parse(readFileSync('storyheaven/play/catalog.json','utf8'))
const catalog=books.filter(b=>b.requests)
const stats=choiceStatsService({books:await loadChoiceCatalog(books,new URL('../../storyheaven/play/',import.meta.url)),
  secret:nonce,publishedEpisode:service.publishedEpisode,withConnection:trial.transaction,withTransaction:trial.transaction})
const readers=Array.from({length:5},(_,i)=>'독자 '+(i+1))
async function register(){
  for(const b of catalog)await service.manage(b.storyId,{released:b.episodeCount,action:'register',target:b.storyId==='hunter'?3:5})
}
await register()
const client=`
window.supabase={}
const member=sessionStorage.getItem('trial-member')||'독자 1'
const storyId=new URLSearchParams(location.search).get('id')
if(${JSON.stringify(catalog.map(b=>b.storyId))}.includes(storyId))sessionStorage.setItem('trial-book',storyId)
window.StoryHeavenCommon={init(){},state:{session:{user:{id:member}}},async api(path,options={}){
  const res=await fetch('/trial',{method:'POST',headers:{'X-Trial':'${nonce}'},body:JSON.stringify({path,body:options.body,member})})
  if(!res.ok)throw Object.assign(Error('trial'),{status:res.status})
  return res.json()
}}
document.getElementById('warning').textContent='연재 요청 체험 · '+member+' · 실제 집필 없음'
`
const html=`<!doctype html><html lang="ko"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>연재 요청 체험</title><link rel="stylesheet" href="/case.css">
<body class="case"><main><small>로컬 체험 · 임시 회원 5명 · 실제 집필 없음</small>
<h1>독자 연재 요청</h1>
<label>체험 계정 <select id="reader">${readers.map(name=>'<option>'+name+'</option>').join('')}</select></label>
<label>작품 <select id="book"></select></label>
<a id="open">프롤로그 읽기</a>
<section><div id="vote"></div></section><h2>운영자 화면</h2><section id="ops"></section><button id="reset">체험 초기화</button></main>
<script type="module">
import {showRequest,showOperator} from './demand.mjs'
const reader=document.querySelector('#reader')
const select=document.querySelector('#book')
const catalog=(await (await fetch('/storyheaven/play/catalog.json')).json()).filter(b=>b.requests)
for(const item of catalog)select.add(new Option(item.title,item.storyId))
select.value=sessionStorage.getItem('trial-book')||catalog[0].storyId
reader.value=sessionStorage.getItem('trial-member')||reader.value
async function api(path,options={}){
  const res=await fetch('/trial',{method:'POST',headers:{'X-Trial':'${nonce}'},body:JSON.stringify({path,body:options.body,member:reader.value})})
  if(!res.ok)throw Object.assign(Error('trial'),{status:res.status})
  if(options.body)setTimeout(refresh,100)
  return res.json()
}
window.supabase={}
window.StoryHeavenCommon={init(){},api,state:{session:{user:{id:reader.value}}}}
function refresh(){
  const item=catalog.find(b=>b.storyId===select.value)
  sessionStorage.setItem('trial-member',reader.value)
  sessionStorage.setItem('trial-book',item.storyId)
  document.querySelector('#open').href='/storyheaven/play/?id='+item.storyId
  window.StoryHeavenCommon.state.session.user.id=reader.value
  const panel=document.createElement('div')
  document.querySelector('#vote').replaceChildren(panel)
  showRequest(panel,item)
  showOperator(document.querySelector('#ops'),api)
}
reader.onchange=refresh
select.onchange=refresh
document.querySelector('#reset').onclick=async()=>{await api('reset');refresh()}
refresh()
</script></body></html>`
const files={'/case.css':'case.css','/publications.mjs':'publications.mjs','/demand.mjs':'demand.mjs','/reader-response.mjs':'reader-response.mjs','/storage.mjs':'storage.mjs','/engine.mjs':'engine.mjs','/branches.mjs':'branches.mjs','/storyheaven/play/catalog.json':'catalog.json'}
http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  if(req.headers.host!==host)return res.writeHead(403).end()
  if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html)
  if(req.url==='/storyheaven/')return res.writeHead(302,{Location:'/'}).end()
  if(req.url==='/storyheaven/common.js')return res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}).end(client)
  if(req.url.startsWith('/storyheaven/play/')){
    const name=req.url.split('?')[0].slice(1)
    const file=name.endsWith('/')?name+'index.html':name
    const mime={html:'text/html',css:'text/css',js:'text/javascript',mjs:'text/javascript',png:'image/png',json:'application/json',webp:'image/webp'}
    if(!/^storyheaven\/play\/(?:[\w-]+\/v\d+\/)?[\w-]+\.(html|css|js|mjs|png|webp|json)$/.test(file)||!existsSync(file))return res.writeHead(404).end()
    return res.writeHead(200,{'Content-Type':mime[file.split('.').at(-1)]}).end(readFileSync(file))
  }
  if(Object.hasOwn(files,req.url))return res.writeHead(200,{'Content-Type':req.url.endsWith('css')?'text/css':req.url.endsWith('mjs')?'text/javascript':'application/json'}).end(readFileSync('storyheaven/play/'+files[req.url]))
  if(req.url!=='/trial'||req.headers['x-trial']!==nonce||req.method!=='POST')return res.writeHead(404).end()
  try{
    let raw=''
    for await(const data of req){raw+=data;if(raw.length>4096)throw Error()}
    const {path,member,body}=JSON.parse(raw)
    if(!readers.includes(member))throw Error()
    const admin=path.includes('/operator/')
    const id=path.split('/').at(-1)
    let data
    if(path==='reset'){
      trial.db.exec('delete from sh_story_requests;delete from sh_story_rounds;delete from sh_choice_votes')
      await register()
      data={ok:true}
    }else if(admin&&path.includes('/choices/')){
      const [book,base,,version]=path.split('/').slice(-4)
      data=await stats.report(book,Number(version),Number(base))
    }else if(path.includes('/choices/')){
      const [id,,version,episode,fork,size]=path.split('/').slice(-6)
      const point={id,version:Number(version),episode:Number(episode),fork,size:Number(size)}
      data=body?await stats.record(point,member,body):await stats.summary(point)
    }else if(path.endsWith('/publications'))data=await service.publications()
    else if(path.endsWith('/metrics'))data=await service.metrics(path.split('/').at(-3),Number(path.split('/').at(-2)))
    else if(!body)data=await service.list(member,admin)
    else if(path.endsWith('/read'))data={ok:true}
    else if(catalog.some(b=>b.storyId===id))data=admin?await service.manage(id,body):await service.request(id,member,body)
    else throw Error()
    res.end(JSON.stringify(data))
  }catch(e){res.writeHead(e.status||400).end()}
}).listen(port,'127.0.0.1',()=>console.log('http://'+host))
