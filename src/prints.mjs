import {Worker} from 'node:worker_threads'
import {join,isAbsolute} from 'node:path'

export const LIMIT=1800
export function select(core,options,spot,prior=new Set()){
 const result=new Set(core)
 const candidates=options.filter(x=>prior.has(x.symbol)||Math.abs(x.k-spot)<=spot*.10)
 candidates.sort((a,b)=>Math.abs(a.k-spot)-Math.abs(b.k-spot)||a.symbol.localeCompare(b.symbol))
 for(const x of candidates){
  if(result.size>=LIMIT)break
  result.add(x.symbol)
 }
 return [...result]
}
export function printDir(date){
 const base=process.env.LOCALAPPDATA
 if(!base||!isAbsolute(base)||base.startsWith('\\\\')||/onedrive/i.test(base))throw Error('Local disk required')
 return join(base,'KairosSPY','prints',date)
}

export class Prints {
 enabled=true
 members=new Set()
 seen=new Set()
 catalog=new Map()
 core=[]
 extra=[]
 spot=0
 received=0
 dropped=0
 written=0
 parts=0
 gaps=0
 peak=0
 quotes=0
 maxLag=0
 pending=0
 batch=''
 count=0
 slow=0
 observed=new Set()
 peakQuotes=0
 peakPrints=0
 intervalQuotes=0
 constructor(dir,log,{maxBatches=16,partMs=60000,partBytes=8*1024*1024}={}){
  this.log=msg=>{try{log('Prints '+msg)}catch{}}
  this.maxBatches=maxBatches
  this.worker=new Worker(new URL('./print-writer.mjs',import.meta.url),{
   workerData:{dir,partMs,partBytes},env:{},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:96}})
  this.closed=new Promise(resolve=>this.resolve=resolve)
  this.worker.on('message',msg=>{
   if(msg.failure)this.fail(msg.failure)
   if(msg.ack)this.pending--
   if(msg.ready)this.ready=true
   if(msg.committed){this.parts++;this.written+=msg.committed}
   if(msg.done){this.done=true;this.resolve()}
  })
  this.worker.on('error',()=>this.fail('WORKER_ERROR'))
  this.worker.on('exit',()=>{if(!this.done&&!this.failed)this.fail('WORKER_EXIT')})
  let last=performance.now(),report=last,second=last,received=0
  this.timer=setInterval(()=>{
   const now=performance.now()
   this.lag(now-last-100)
   last=now
   this.flush()
   if(now-second>=1000){
    const factor=1000/(now-second)
    this.peakQuotes=Math.max(this.peakQuotes,Math.round(this.intervalQuotes*factor))
    this.peakPrints=Math.max(this.peakPrints,Math.round((this.received-received)*factor))
    this.intervalQuotes=0
    received=this.received
    second=now
   }
   if(now-report>=60000){
    this.log('minute '+this.stats())
    report=now
   }
  },100)
 }
 stats(){
  return 'received='+this.received+' written='+this.written+' dropped='+this.dropped+
   ' parts='+this.parts+' contracts_requested_peak='+this.peak+' contracts_observed='+this.observed.size+
   ' gaps='+this.gaps+' extra_quotes='+this.quotes+' max_lag_ms='+Math.round(this.maxLag)+
   ' peak_quotes_per_s='+this.peakQuotes+' peak_prints_per_s='+this.peakPrints
 }
 gap(reason){this.gaps++;this.log('GAP '+reason)}
 lag(ms){
  this.maxLag=Math.max(this.maxLag,ms)
  this.slow=ms>=100?this.slow+1:0
  if(ms>=250||this.slow>=3)this.disable('EVENT_LOOP_LAG')
 }
 update(core,options,spot){
  this.core=core
  this.spot=spot
  for(const x of options)this.catalog.set(x.symbol,x)
 }
 subscription(){
  if(!this.enabled)return this.core
  for(const x of this.extra)this.catalog.set(x.symbol,x)
  const all=select(this.core,[...this.catalog.values()],this.spot,this.seen)
  this.members=new Set(all)
  for(const symbol of all)this.seen.add(symbol)
  return all
 }
 sent(symbols){
  this.peak=Math.max(this.peak,symbols.length-1)
  this.log('subscription sent symbols='+symbols.length+' (unconfirmed)')
 }
 add(line,ts){
  if(!this.enabled)return
  this.received++
  if(line.length>65536||this.pending>=this.maxBatches){
   if(!this.dropped++)this.gap('QUEUE_OR_RECORD_LIMIT')
   return
  }
  // Preserve vendor spelling, numeric precision, nulls and unknown fields.
  this.batch+=line.slice(0,line.lastIndexOf('}'))+',"ts_recv":'+ts+'}\n'
  this.count++
  if(this.count>=512||this.batch.length>=196608)this.flush()
 }
 flush(){
  if(!this.count||this.failed)return
  try{
   this.worker.postMessage({body:this.batch,count:this.count})
   this.pending++
   this.batch=''
   this.count=0
  }catch{this.fail('QUEUE_ERROR')}
 }
 fail(code){
  if(this.failed)return
  this.failed=true
  if(this.enabled)this.disable('writer '+code)
  else this.gap('writer '+code)
  this.resolve()
 }
 disable(reason){
  if(!this.enabled)return
  this.enabled=false
  clearInterval(this.timer)
  if(reason){
   this.gap(reason)
   try{this.restore?.()}catch{this.gap('RESTORE_FAILED')}
  }
  this.flush()
  if(!this.failed)try{this.worker.postMessage(null)}catch{this.fail('CLOSE_ERROR')}
 }
 async stop(){
  if(this.stopping)return
  this.stopping=true
  this.disable()
  const timer=setTimeout(()=>this.fail('DRAIN_TIMEOUT'),5000)
  await this.closed
  clearTimeout(timer)
  if(this.failed)await this.worker.terminate()
  this.dropped=this.received-this.written
  this.log('session '+this.stats())
 }
}
