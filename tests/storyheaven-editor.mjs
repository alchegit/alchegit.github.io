import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {parseData} from '../storyheaven/play/engine.mjs'
import {metrics} from '../storyheaven/play/metrics.mjs'
import {analyzeStoryHeavenSerialDraft} from '../workers/webtoon-oracle-api/src/serial-engine.mjs'
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'story-'))
const id='office-0900',work=path.join(tmp,id),out=path.join(tmp,'out')
function run(ok,cmd,...args){
  const r=spawnSync(process.execPath,['tools/story/editor.mjs',cmd,id,...args],{env:{...process.env,STORY_WORK:tmp},encoding:'utf8'})
  assert.equal(r.status===0,ok,r.stderr||cmd)
}
run(true,'fixture')
run(true,'validate')
run(true,'preview')
run(false,'export',out)
run(true,'approve','9','채택')
run(true,'export',out)
assert.ok(fs.existsSync(path.join(out,'publications.mjs')))
const book=JSON.parse(fs.readFileSync(path.join(out,id,'v1/story.json')))
assert.deepEqual(book,JSON.parse(fs.readFileSync('storyheaven/play/office-0900/v1/story.json')))
assert.equal(metrics([],id,1).completion.rate,'자료 없음')
const log=['story_view','story_start','ending_reached','replay_start'].map((event,i)=>({event,storyId:id,version:1,at:i,session:'s',runId:i===3?'b':'a',parentRunId:i===3?'a':null}))
assert.equal(metrics(log,id,1,100,50).replay.rate,1)
const draft=path.join(work,'draft.json')
const copy=JSON.parse(fs.readFileSync(draft))
copy.scenes.intro.blocks[1].text+=' 한 번 더 읽었다.'
copy.scenes.intro.blocks.push({type:'paragraph',text:'“아직 여기서 기다리고 있어요.”'})
const changed=path.join(tmp,'change.json')
fs.writeFileSync(changed,JSON.stringify(copy))
run(true,'run','draft','manual')
assert.equal(JSON.parse(fs.readFileSync(path.join(work,'graph.json'))).storyId,id)
assert.match(fs.readFileSync(path.join(work,'draft.prompt.txt'),'utf8'),/"level": "frequent"/)
assert.match(fs.readFileSync(path.join(work,'draft.prompt.txt'),'utf8'),/입에 붙는 한국어/)
run(true,'import','draft',changed)
run(false,'export',out)
run(false,'approve','10','채택')
run(true,'run','draft','manual','desk')
const context=JSON.parse(fs.readFileSync(path.join(work,'draft.prompt.txt'),'utf8').split('비우지 않는다.\n').at(-1)).input
assert.ok(context.openingVoice.includes('한 번 더 읽었다.'))
assert.equal(context.incoming[0].from,'intro')
assert.ok(context.incoming[0].previous.includes('아홉 시 잊지 말 것.'))
assert.deepEqual(context.sharedDialogue,[{id:'intro',lines:['“아직 여기서 기다리고 있어요.”']}])
const desk=structuredClone(copy.scenes.desk)
for(let i=0;i<101;i++)desk.blocks.push({type:'paragraph',text:'추가 문단 '+i})
fs.writeFileSync(changed,JSON.stringify({...copy,scenes:{desk}}))
run(true,'import','draft',changed,'desk')
const edited=JSON.parse(fs.readFileSync(draft))
assert.deepEqual(edited.scenes.intro,copy.scenes.intro)
assert.deepEqual(edited.scenes.desk,desk)
run(true,'run','draft','manual','final')
const merged=JSON.parse(fs.readFileSync(path.join(work,'draft.prompt.txt'),'utf8').split('비우지 않는다.\n').at(-1)).input
assert.deepEqual(merged.sharedDialogue,context.sharedDialogue)
run(true,'validate')
const promptInput=stage=>JSON.parse(fs.readFileSync(path.join(work,stage+'.prompt.txt'),'utf8').split('비우지 않는다.\n').at(-1)).input
run(false,'run','blind','manual','8')
run(false,'run','review','manual')
for(const index of ['1','6','1']){
  run(true,'run','blind','manual',index)
  const pages=promptInput('blind')
  assert.ok(pages.some(page=>page.previousChoice))
  const responses=pages.map(({nodeId})=>({nodeId,prediction:'예상',stopReason:'없음',desire:'목표',expected:'선택'}))
  fs.writeFileSync(changed,JSON.stringify({responses,surprise:'경로 '+index}))
  run(true,'import','blind',changed,index)
}
run(true,'run','review','manual')
const report=promptInput('review').reader
assert.deepEqual(Object.keys(report.byPath),['1','6'])
assert.deepEqual(report.missing,[0,2,3,4,5,7])
assert.equal(report.byPath[6].surprise,'경로 6')
run(true,'run','draft','manual')
fs.writeFileSync(changed,JSON.stringify(copy))
run(true,'import','draft',changed)
run(false,'run','review','manual')
assert.throws(()=>parseData('{"nodes":{"a":1,"a":2}}'))
const repeated='기숙사에서 정문까지 걸어서 5분. 오늘은 그 짧은 길에 발자국이 내 것밖에 없었다. 대한민국에서 나만 출근했나.'
assert.ok(analyzeStoryHeavenSerialDraft({body:repeated},{installments:[{episodeNo:1,endingExcerpt:repeated}]}).warnings.some(x=>x.code==='previous_episode_repeat'))
console.log('Offline generation, manual edit, approval invalidation, duplicate keys and repeated prose passed')
