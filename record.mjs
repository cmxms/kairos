import {authenticate} from './src/auth.mjs'
import {calendar,chain,quotes,stream,discover} from './src/feed.mjs'
import {Prints,printDir} from './src/prints.mjs'
import {rate,YEAR,calculate} from './src/model.mjs'
import {Monitor} from './src/signals.mjs'
import {Tape} from './src/tape.mjs'
const tape=new Tape()
let previous
import {store,root} from './src/store.mjs'
import {statfsSync} from 'node:fs'
import {createServer} from 'node:net'
import {setTimeout as wait} from 'node:timers/promises'
const lock=createServer(c=>c.destroy())
lock.on('error',()=>process.exit(1))
await new Promise(resolve=>lock.listen('\\\\.\\pipe\\KairosSPYRecorderV1',resolve))
const out=store(), monitor=new Monitor()
const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(new Date())
let socket,win,universe,cache=new Map(),nextTry=0,lastCheck=0,attempt=0
let prints,attempted=false
const wantsPrints=process.env.KAIROS_PRINTS!=='0'&&!process.argv.includes('--rest')
function prepare(){
 attempted=true
 try{
  prints=new Prints(printDir(date),out.log)
  discover(date,prints).catch(()=>{if(prints.enabled)prints.gap('expiration discovery')})
 }catch{out.log('Prints GAP startup failure')}
}
async function stop(){
 socket?.stop()
 await prints?.stop()
 out.log('Stopped');out.db.close();lock.close()
}
function midpoint(q,now){
 return q&&q.bid>0&&q.ask>q.bid&&q.ask-q.bid<=.15&&
 Math.min(q.askdate,q.biddate)>=now-2500&&Math.max(q.askdate,q.biddate)<=now+1000?
 (q.bid+q.ask)/2:null
}
function fallback(){
 socket?.stop();socket=null;cache.clear();monitor.reset()
 prints?.disable('stream lost or stale, next connection core only')
 nextTry=Date.now()+60000
 out.log('Stream gap or stale SPY. REST snapshots until retry.')
}
async function run(){
 authenticate()
 out.log('Starting SPY '+date+' model v1 rate '+rate)
 while(true){
  const started=Date.now()
  try{
   if(win===undefined)win=await calendar(date)
   if(!win||started>=win.close)break
   if(wantsPrints&&!attempted&&started>=win.open-120000)prepare()
   if(started<win.open-60000){await wait(Math.min(30000,win.open-60000-started));continue}
   if(!universe){
    const spy=(await quotes(['SPY'])).get('SPY')
    const ref=(spy.bid+spy.ask)/2
    if(!(ref>0))throw Error('No reference quote')
    universe=await chain(date,ref)
    prints?.update(universe.symbols,universe.options,ref)
    out.log('Universe '+universe.contracts.length+' center '+universe.center)
   }
   if(!socket&&started>=nextTry&&!process.argv.includes('--rest')){
    nextTry=started+60000
    try{
     socket=await stream(universe.symbols,cache,fallback,tape,prints)
     out.log('Stream requested')
    }catch{fallback()}
   }
   if(started<win.open){await wait(1000);continue}
   let mode='WS',map=cache
   const hasOptions=universe.contracts.some(x=>{
    const q=cache.get(x.symbol)
    return q&&started-Math.min(q.biddate,q.askdate)<5000
   })
   if(!socket||!midpoint(cache.get('SPY'),Date.now())||!hasOptions){
    if(socket&&started>win.open+15000&&started>nextTry-45000)fallback()
    mode='REST';map=await quotes(universe.symbols)
   }
   const t=Date.now(),spy=map.get('SPY'),s=midpoint(spy,t)
   if(t>=win.close)break
   const T=(win.close-t)/1000/YEAR
   const rows=universe.contracts.map(x=>{
    const q={...x,...map.get(x.symbol)}
    return {...q,...(s?calculate(s,T,q,t):{reason:'spot'})}
   })
   const book=s?(spy.bidsz-spy.asksz)/(spy.bidsz+spy.asksz||1):0
   const trades=tape.flush(t,previous)
   previous=mode==='WS'&&s?{t,rows:new Map(rows.map(x=>[x.symbol,x]))}:null
   const f=s?monitor.tick(t,s,rows,book,mode==='WS'?trades:null):{state:'stale',signals:[]}
   if(!s)monitor.reset()
   out.save(t,date,mode,s,f,{version:1,rate,close:win.close,spy,rows,trades})
   if(f.signals.length)out.log('Experimental '+f.signals.map(x=>x.name).join(','))
   if(t-lastCheck>60000){
    const disk=statfsSync(root)
    if(disk.bavail*disk.bsize<5e9)prints?.disable('LOW_DISK')
    if(disk.bavail*disk.bsize<2e9){out.log('Low disk. Stopping');break}
    out.log(mode+' '+f.state+' eligible '+(f.eligible??0)+' SPY '+s)
    lastCheck=t
   }
   if(s&&Math.abs(s-universe.center)>=5){
    const next=await chain(date,s)
    if(next.center!==universe.center){
     universe=next;monitor.reset();cache.clear()
     prints?.update(next.symbols,next.options,s)
     socket?.subscribe(next.symbols)
     previous=null;tape.reset();out.log('New center '+next.center)
    }
   }
   attempt=0
   await wait(Math.max(50,(mode==='WS'?1000:2000)-(Date.now()-started)))
  }catch(e){
   if(e.code?.startsWith('ERR_SQLITE'))throw e
   monitor.reset()
   out.log('Gap '+(e.message.startsWith('Tradier HTTP')?e.message:e.name))
   if(prints?.enabled)prints.gap('core request or sampling failure')
   await wait(Math.min(60000,2000*2**Math.min(attempt++,5)))
   if(!win&&attempt>=8)throw Error('Calendar unavailable')
  }
 }
}
try{await run()}finally{await stop()}
