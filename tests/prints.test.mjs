import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {Prints,select} from '../src/prints.mjs'
import {connectMarket,discover,dispatch} from '../src/feed.mjs'
import {Monitor} from '../src/signals.mjs'
import {Tape} from '../src/tape.mjs'
import {store} from '../src/store.mjs'
import {calculate,price,YEAR} from '../src/model.mjs'

function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'kairos-isolation-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 return dir
}
const more='SPY261229C00740000'
const sale={type:'timesale',symbol:more,seq:1,bid:'2.10',ask:'2.15',last:'2.15',size:40,
 date:'1798468200000',flag:'X',condition:null,cancel:true,correction:true,opaque:'unchanged'}
const core=['SPY','SPY261228C00740000']
const start=1798468200000
test('inclusive cap and recenter preserve priority, retained contracts and calendar boundaries',async()=>{
 const opts=Array.from({length:2000},(_,i)=>({symbol:String(i),k:700+i*.05}))
 const all=select(core,opts,740)
 assert.equal(all.length,1800)
 const next=select([...core,'1999'],opts,740,new Set(all))
 assert.equal(next.length,1800)
 assert.ok(next.includes('1999')&&next.includes('800')&&!next.includes('1900'))
 assert.ok(select(core,opts,900,new Set(all)).includes('800'))
 const gaps=[],prints={enabled:true,extra:[],gap:msg=>gaps.push(msg)}
 await discover('2026-12-28',prints,async(path,{expiration})=>{
  if(!expiration)return {expirations:{date:['2026-12-28','2026-12-29','2027-01-04','2027-01-05']}}
  if(expiration==='2026-12-29')throw Error()
  return {options:{option:{symbol:'SPY270104P00740000',contract_size:100,strike:740,expiration_date:expiration}}}
 })
 assert.equal(prints.extra.length,1)
 assert.deepEqual(gaps,['chain 2026-12-29'])
})

function replay(prints){
 const cache=new Map(),tape=new Tape(),monitor=new Monitor(),{db,save}=store(null)
 const defs=[]
 for(const k of [739,740,741])for(const c of [1,-1])
  defs.push({symbol:'SPY261228'+(c===1?'C':'P')+'00'+k+'000',k,c,oi:1500})
 const symbols=['SPY',...defs.map(x=>x.symbol)]
 const keep=new Set(symbols)
 prints?.update(symbols,[{symbol:more,k:740}],740)
 prints?.subscription()
 let previous
 for(let i=0;i<65;i++){
  const t=start+i*1000,T=3600/YEAR
  const send=x=>dispatch(JSON.stringify(x),keep,cache,tape,prints,t)
  send({type:'quote',symbol:'SPY',bid:739.99,ask:740.01,bidsz:20,asksz:30,biddate:t,askdate:t})
  send({...sale,symbol:'SPY',cancel:false,correction:false,date:t})
  if(prints){
   send({type:'quote',symbol:more,bid:4,ask:5})
   send(sale)
  }
  const rows=defs.map(d=>{
   const mid=price(740,d.k,T,i<20?.3:.15,d.c)
   send({type:'quote',symbol:d.symbol,bid:mid-.005,ask:mid+.005,biddate:t,askdate:t})
   send({...sale,symbol:d.symbol,cancel:false,correction:false,date:t})
   const q={...d,...cache.get(d.symbol)}
   return {...q,...calculate(740,T,q,t)}
  })
  assert.equal(cache.size,7)
  const trades=tape.flush(t,previous)
  assert.equal(trades.contracts,240)
  const f=monitor.tick(t,740,rows,-.2,trades)
  save(t,'2026-12-28','WS',740,f,{rows,trades,spy:cache.get('SPY')})
  previous={t,rows:new Map(rows.map(x=>[x.symbol,x]))}
 }
 const frames=db.prepare('SELECT * FROM frames ORDER BY t').all()
 const alerts=db.prepare('SELECT * FROM alerts ORDER BY t,name').all()
 db.close()
 return [frames,alerts]
}
test('identical frames, features, alerts and verbatim archived prints',async t=>{
 const dir=fixture(t),p=new Prints(dir,console.log)
 t.after(()=>p.stop())
 const a=replay(),b=replay(p)
 await p.stop()
 assert.deepEqual(a,b)
 assert.ok(a[1].length)
 const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
 console.log('equivalence frames='+a[0].length+' alerts='+a[1].length+' off='+hash(a)+' on='+hash(b))
 const events=readdirSync(dir).filter(x=>x.endsWith('.gz')).flatMap(n=>gunzipSync(readFileSync(join(dir,n))).toString().trim().split('\n').map(JSON.parse))
 assert.equal(events.length,455)
 assert.deepEqual(events.find(x=>x.symbol===more),{...sale,ts_recv:start})
})
test('bad path disables archive while SQLite keeps recording',async t=>{
 const dir=fixture(t),out=store(dir),bad=join(dir,'regular-file')
 writeFileSync(bad,'fixture')
 const p=new Prints(bad,out.log)
 await p.closed
 assert.equal(p.enabled,false)
 for(let i=0;i<4;i++)out.save(start+i*1000,'demo','WS',740,{state:'warming',signals:[]},{})
 assert.equal(out.db.prepare('SELECT count(*) AS n FROM frames').get().n,4)
 assert.match(out.db.prepare('SELECT detail FROM health LIMIT 1').get().detail,/GAP writer/)
 console.log('frames after writer failure=4')
 await p.stop()
 out.db.close()
})
test('same-socket union replacement, refusal and lag kill switch',async t=>{
 const dir=fixture(t)
 for(const why of ['refusal','lag','sustained']){
  const messages=[],p=new Prints(dir,console.log)
  t.after(()=>p.stop())
  const ws={readyState:1,send:x=>messages.push(JSON.parse(x).symbols),close(){}}
  p.update(core,[{symbol:more,k:740}],740)
  const connection=connectMarket(ws,'fake',core,new Map(),()=>{},new Tape(),p)
  ws.onopen()
  assert.deepEqual(messages[0],[...core,more])
  const newCore=['SPY','SPY261228P00741000']
  p.update(newCore,[{symbol:more,k:740},{symbol:core[1],k:740}],741)
  connection.subscribe(newCore)
  assert.equal(messages[1].length,4)
  if(why==='refusal')ws.onmessage({data:'{"error":"denied"}'})
  else if(why==='lag')p.lag(251)
  else for(let i=0;i<3;i++)p.lag(105)
  assert.deepEqual(messages[2],newCore)
  assert.equal(p.gaps,1)
  await p.stop()
 }
})
test('bounded outstanding batches drop rather than block',async t=>{
 const p=new Prints(fixture(t),console.log,{maxBatches:1})
 for(let i=0;i<600;i++)p.add(JSON.stringify(sale),start)
 await p.stop()
 assert.equal(p.dropped,88)
 assert.equal(p.written,512)
})
test('process kill during second part leaves only first finalized',async t=>{
 const dir=fixture(t)
 const script=`import {Prints} from ${JSON.stringify(new URL('../src/prints.mjs',import.meta.url).href)};
 const p=new Prints(${JSON.stringify(dir)},()=>{},{partBytes:10});
 p.add('{"type":"timesale"}',1);p.flush();p.add('{"type":"timesale"}',2);p.flush()`
 const child=spawn(process.execPath,['--input-type=module','-e',script],{windowsHide:true})
 const exit=once(child,'exit')
 t.after(()=>child.kill())
 for(let i=0;i<200;i++){
  const files=readdirSync(dir)
  if(files.length===2&&files.some(f=>f.endsWith('.tmp')))break
  await wait(25)
 }
 child.kill('SIGKILL')
 await exit
 const files=readdirSync(dir)
 console.log('after kill',files)
 assert.equal(files.filter(x=>x.endsWith('.tmp')).length,1)
 const done=files.filter(x=>x.endsWith('.gz'))
 assert.equal(done.length,1)
 assert.equal(JSON.parse(gunzipSync(readFileSync(join(dir,done[0])))).ts_recv,1)
})
