import test from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'
import { existsSync,mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {store} from '../src/store.mjs'
import {Monitor} from '../src/signals.mjs'
import {calculate,price,YEAR} from '../src/model.mjs'

export async function connect(env){
 const client=new Client({name:'kairos-check',version:'1'})
 await client.connect(new StdioClientTransport({command:process.execPath,
  args:[fileURLToPath(new URL('./server.mjs',import.meta.url))],env}))
 const tools=(await client.listTools()).tools
 assert.equal(tools.length,8)
 assert.ok(tools.every(x=>x.annotations.readOnlyHint))
 const call=(name,args={})=>client.callTool({name:'kairos_'+name,arguments:args})
 const read=async(...a)=>{
  const r=await call(...a)
  assert.ok(!r.isError,r.content[0].text)
  return r.structuredContent
 }
 return {client,call,read}
}
if(process.argv.includes('--local')){
 const {client,read}=await connect({LOCALAPPDATA:process.env.LOCALAPPDATA})
 try{console.log(await read('data_health'))}finally{await client.close()}
}else test('stdio integration with concurrent recorder and stale replay',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'kairos-test-'))
 const file=join(dir,'kairos.db')
 const {client,call,read}=await connect({KAIROS_DB:file})
 let db
 t.after(async()=>{await client.close();db?.close();rmSync(dir,{recursive:true,force:true})})
 assert.equal((await read('data_health')).reason,'database_missing')
 assert.ok(!existsSync(file))
 const recorder=store(dir)
 db=recorder.db
 assert.equal((await read('data_health')).reason,'no_frames')
 const monitor=new Monitor(),end=Date.now()
 for(let i=0;i<=30;i++){
  const ts=end+(i-30)*1000, rows=[]
  for(const c of [1,-1])for(const k of [739,740,741]){
   const mid=price(740,k,3600/YEAR,i<20?.3:.15,c)
   const q={k,c,oi:1000,symbol:'SPY261228'+(c===1?'C':'P')+'00'+k+'000',
    bid:mid-.005,ask:mid+.005,biddate:ts,askdate:ts}
   rows.push({...q,...calculate(740,3600/YEAR,q,ts)})
  }
  recorder.save(ts,'2026-12-28','WS',740,monitor.tick(ts,740,rows,.4),
   {version:1,close:end+3600000,rows,spy:{bid:739.99,ask:740.01}})
 }
 const before=db.prepare('PRAGMA data_version').get().data_version
 assert.ok((await read('data_health')).analytics_ready)
 assert.equal((await read('market_snapshot')).spot,740)
 const p={at_ms:end}
 const chain=await read('option_chain',{...p,right:'put',limit:1})
 assert.equal(chain.contracts[0].strike,740)
 const g=await read('contract_greeks',{...p,symbol:chain.contracts[0].symbol})
 assert.equal(Object.keys(g.greeks).length,13)
 assert.ok(g.greeks.delta<0)
 const hedge=await read('hedge_scenarios',p)
 assert.equal(hedge.short.spot_plus_025,-hedge.long.spot_plus_025)
 assert.ok((await read('active_signals',p)).candidates.length)
 assert.ok((await read('exposure_changes',p)).gamma_growth_fraction>.15)
 const history=await read('signal_history',{limit:1})
 assert.ok(history.events.some(x=>x.name==='quiet_gamma_build'))
 assert.deepEqual((await read('signal_history',{before_ms:end})).events,[])
 assert.equal((await read('active_signals',{at_ms:end-30000})).reason,'analytics_unavailable')
 assert.equal((await read('market_snapshot',{at_ms:end-1})).reason,'frame_not_found')
 assert.ok((await call('market_snapshot',{sql:'SELECT 1'})).isError)
 assert.ok((await call('signal_history',{limit:101})).isError)
 assert.equal(db.prepare('PRAGMA data_version').get().data_version,before)
 db.prepare('DELETE FROM frames WHERE t>?').run(end-5000)
 assert.equal((await read('market_snapshot')).reason,'stale_frame')
 assert.equal((await read('market_snapshot',{at_ms:end-5000})).mode,'historical')
})
