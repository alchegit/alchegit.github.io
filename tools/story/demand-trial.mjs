import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {demandService} from '../../workers/webtoon-oracle-api/src/interactive-demand.mjs'

export function createTrial(){
  const db=new DatabaseSync(':memory:')
  db.function('greatest',(a,b)=>Math.max(a,b))
  const migration=readFileSync('oracle/20270101-interactive-demand.sql','utf8')+
    readFileSync('oracle/20270102-choice-stats.sql','utf8')
  for(const [,ddl] of migration.matchAll(/create_once\(q'\[([\s\S]+?)\]'\)/g))
    db.exec(ddl.replace('1000 char','1000').replace('timestamp with time zone default systimestamp','text default CURRENT_TIMESTAMP'))
  db.exec("create table storyheaven_serial_runtime(id integer,paused text);insert into storyheaven_serial_runtime values(1,'N')")
  const connection={execute(sql,binds={}){
    const statement=db.prepare(sql.replace(/ for update$/,''))
    let rows
    try{rows=statement.all(binds).map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k.toUpperCase(),v])))}
    catch(error){
      if(error.errcode===1555||error.errcode===2067)error.errorNum=1
      throw error
    }
    return {rows,rowsAffected:db.prepare('select changes() as n').get().n}
  }}
  let tail=Promise.resolve()
  const transaction=fn=>{
    const p=tail.then(async()=>{
      db.exec('begin immediate')
      try{const data=await fn(connection);db.exec('commit');return data}
      catch(e){db.exec('rollback');throw e}
    })
    tail=p.catch(()=>{})
    return p
  }
  const catalog=JSON.parse(readFileSync('storyheaven/play/catalog.json','utf8'))
  const service=demandService({withConnection:transaction,withTransaction:transaction,catalog})
  return {service,db,transaction}
}
