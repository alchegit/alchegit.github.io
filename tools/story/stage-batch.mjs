import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {parseData} from '../../storyheaven/play/engine.mjs'
import {checkPart} from '../../workers/webtoon-oracle-api/src/interactive-demand.mjs'

const read=f=>parseData(fs.readFileSync(f,'utf8'))
const requireValid=(ok,msg)=>{if(!ok)throw Error(msg)}
const escape=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')

// Stage a complete copy outside the live reader. Deployment remains an editorial decision.
export function stageBatch(root,id,parts,dest){
  const catalog=read(path.join(root,'catalog.json'))
  const item=catalog.find(c=>c.storyId===id)
  requireValid(item?.requests&&/^[a-z][a-z0-9-]*$/.test(id)&&item.chapters.length===item.episodeCount,'invalid_story')
  requireValid(parts?.length===5&&item.episodeCount%5===0,'five_parts_required')
  const relative=path.join(id,'v'+item.version)
  const write=(name,obj)=>fs.writeFileSync(path.join(dest,name),JSON.stringify(obj,null,2)+'\n')
  const html=fs.readFileSync(path.join(root,relative,'index.html'),'utf8')
  const links=[]
  const keys=(obj,n)=>Object.keys(obj).sort().join('/')===Object.keys(item.chapters[n-1].choices).sort().join('/')
  const staged=parts.map(part=>{
    const n=item.chapters.length+1
    checkPart(part,n)
    requireValid(typeof part.time==='string'&&part.time.trim()&&keys(part.previous,n-1)&&keys(part.clue,part.clueFrom),'broken_chapter_links')
    if(part.payoffFrom)requireValid(Object.values(part.routes).every(route=>keys(route.payoff,part.payoffFrom)),'broken_chapter_links')
    if(part.special)requireValid(part.special.requires.every(step=>Object.hasOwn(item.chapters[step.episode-1].choices,step.choice)),'broken_chapter_links')
    if(part.relationship){
      const {firstFrom,secondFrom,scenes}=part.relationship
      requireValid(keys(scenes,firstFrom)&&Object.values(scenes).every(row=>keys(row,secondFrom)),'broken_chapter_links')
    }
    const title=part.title.slice((n+'화. ').length).trim()
    const choices=Object.fromEntries(Object.entries(part.routes).map(([key,r])=>[key,r.label]))
    requireValid(title&&!Object.hasOwn(choices,'bus')&&!fs.existsSync(path.join(root,relative,'episode-'+n+'.json')),'unsafe_episode')
    item.chapters.push({param:'e'+n,title,choices})
    links.unshift('<a class="episode-link" href="../../?id='+id+'&amp;v='+item.version+'&amp;episode='+n+'">'+n+'화 · '+escape(title)+'</a>')
    const {time,clueFrom,opening,previous,turn,clue,bridge,decision,routes}=part
    return {title:part.title,time,clueFrom,opening,previous,turn,clue,bridge,decision,routes,payoffFrom:part.payoffFrom,relationship:part.relationship,special:part.special}
  })
  requireValid(html.includes('<section>')&&!fs.existsSync(dest)&&!path.resolve(dest).startsWith(path.resolve(root)+path.sep),'choose_new_preview_directory')
  fs.cpSync(root,dest,{recursive:true})
  staged.forEach((part,i)=>write(path.join(relative,'episode-'+(item.episodeCount+i+1)+'.json'),part))
  item.episodeCount=item.chapters.length
  write(path.join(relative,'manifest.json'),item)
  write('catalog.json',catalog)
  fs.writeFileSync(path.join(dest,relative,'index.html'),html.replaceAll('class="episode-link"','').replace('<section>',()=>'<section>\n'+links.join('\n')))
  return item
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [, ,id,filename,dest]=process.argv
  requireValid(id&&filename&&dest,'node tools/story/stage-batch.mjs storyId drafts.json new-preview-folder')
  const book=stageBatch('storyheaven/play',id,read(filename),dest)
  console.log(book.title,book.episodeCount+'화까지 검수본 준비:',dest)
}
