import {mkdtempSync,rmSync,readdirSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {setTimeout as wait} from 'node:timers/promises'
import {monitorEventLoopDelay} from 'node:perf_hooks'
import {dispatch} from '../src/feed.mjs'
import {Prints} from '../src/prints.mjs'
import {Tape} from '../src/tape.mjs'
import {Monitor} from '../src/signals.mjs'
import {store} from '../src/store.mjs'
import {calculate,price,YEAR} from '../src/model.mjs'

const options=Array.from({length:1799},(_,i)=>{
 const k=740+((Math.floor(i/2)+46)%125)-61,c=i%2?1:-1
 const symbol='SPY'+['261228','261229','261230','261231','270101','270102','270103','270104'][Math.floor(i/250)]+(c===1?'C':'P')+'00'+k+'000'
 return {symbol,k,c,oi:3000}
})
const core=new Set(['SPY',...options.slice(0,62).map(x=>x.symbol)])
function metrics(values){
 const a=values.sort((x,y)=>x-y)
 return [0.5,.95,1].map(p=>+a[Math.ceil(a.length*p)-1].toFixed(3))
}
async function bench(wide){
 const dir=mkdtempSync(join(tmpdir(),'kairos-bench-'))
 const out=store(dir),tape=new Tape(),monitor=new Monitor(),cache=new Map()
 const prints=wide?new Prints(dir,out.log):null
 prints?.update([...core],options,740)
 if(prints){
  const selected=prints.subscription()
  if(selected.length!==1800)throw Error('Incomplete benchmark universe')
  prints.sent(selected)
 }
 const stamp=Date.now(),T=3600/YEAR
 const lines=options.map(({symbol,k,c},i)=>{
  const mid=i<62?price(740,k,T,.25,c):2.3
  return JSON.stringify({type:'quote',symbol,bid:mid-.005,ask:mid+.005,bidsz:30,asksz:30,biddate:stamp,askdate:stamp})
 })
 const sales=options.map(({symbol},i)=>JSON.stringify({type:'timesale',symbol,exch:'C',last:'2.31',size:'4',bid:'2.30',ask:'2.31',date:stamp,seq:i,flag:'',cancel:false,correction:false,session:'normal'}))
 const stock=JSON.stringify({type:'quote',symbol:'SPY',bid:739.99,ask:740.01,bidsz:55,asksz:45,biddate:stamp,askdate:stamp})
 const start=performance.now(),cpu=process.cpuUsage(),delay=monitorEventLoopDelay({resolution:10})
 delay.enable()
 let last=start,prev,peak=0,skips=0
 const costs=[],intervals=[]
 let next=1000
 function tick(){
  const begin=performance.now()
  intervals.push(begin-last);last=begin
  const now=Date.now(),trades=tape.flush(now,prev)
  const rows=options.slice(0,62).map(x=>{
   const q={...x,...cache.get(x.symbol),biddate:now,askdate:now}
   return {...q,...calculate(740,T,q,now)}
  })
  prev={t:now,rows:new Map(rows.map(x=>[x.symbol,x]))}
  const f=monitor.tick(now,740,rows,.1,trades)
  out.save(now,'fixture','WS',740,f,{rows,trades,spy:cache.get('SPY')})
  costs.push(performance.now()-begin)
  peak=Math.max(peak,process.memoryUsage().rss)
  if(begin-start-next>100)skips++
  next+=1000
 }
 for(let i=0;i<6000;i++){
  dispatch(stock,core,cache,tape,prints)
  for(let j=0;j<62;j++)dispatch(lines[j],core,cache,tape,prints)
  dispatch(sales[i%62],core,cache,tape,prints)
  if(wide){
   for(let j=0;j<50;j++)dispatch(sales[62+(i*50+j)%1737],core,cache,tape,prints)
   for(let j=0;j<250;j++)dispatch(lines[62+(i*250+j)%1737],core,cache,tape,prints)
  }
  const left=start+(i+1)*10-performance.now()
  if(left>0)await wait(Math.ceil(left))
  if(performance.now()-start>=next)tick()
 }
 while(costs.length<60){await wait(Math.max(0,start+next-performance.now()));tick()}
 const seconds=(performance.now()-start)/1000
 delay.disable()
 const used=process.cpuUsage(cpu)
 await prints?.stop()
 let count=0,bytes=0
 for(const name of readdirSync(dir).filter(n=>n.endsWith('.gz'))){
  const buf=readFileSync(join(dir,name));bytes+=buf.length
  count+=gunzipSync(buf).toString().trim().split('\n').length
 }
 console.log(JSON.stringify({wide,seconds,cpuSeconds:(used.user+used.system)/1e6,rssPeakMiB:Math.round(peak/1048576),
  intervalMs:metrics(intervals),workMs:metrics(costs),late100ms:skips,eventLoopP99ms:delay.percentile(99)/1e6,
  frames:out.db.prepare('SELECT count(*) AS n FROM frames').get().n,bytes,count,summary:prints?.stats()}))
 if(wide&&(prints.peak!==1799||prints.received!==306000||count!==prints.written||seconds>61.2))process.exitCode=1
 out.db.close()
 rmSync(dir,{recursive:true,force:true})
}
await bench(false)
await bench(true)
