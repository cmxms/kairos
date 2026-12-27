const list=x=>Array.isArray(x)?x:x?[x]:[]
let remaining=Infinity
export async function api(path,args={},background=false){
 if(background&&remaining<35)throw Error('Shared rate budget low')
 const token=process.env.TRADIER_TOKEN
 if(!token)throw Error('Missing production token')
 const session=path==='events/session'
 const resp=await fetch('https://api.tradier.com/v1/markets/'+path+'?'+new URLSearchParams(args),{
  method:session?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(8000),
  headers:{Authorization:'Bearer '+token,Accept:'application/json'}})
 if(!resp.ok)throw Error('Tradier HTTP '+resp.status)
 remaining=Number(resp.headers.get('x-ratelimit-available')??100)
 if(remaining<10)throw Error('Shared rate budget low')
 return resp.json()
}
export async function calendar(date){
 const [year,month]=date.split('-')
 const day=list((await api('calendar',{year,month})).calendar.days.day).find(x=>x.date===date)
 if(!day)throw Error('Calendar missing')
 if(day.status==='closed')return null
 const hours=day.open??day.premarket?.end
 const start=hours?.start??day.premarket?.end,end=hours?.end??day.postmarket?.start
 if(!start||!end)throw Error('Calendar hours unavailable')
 const zone=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',timeZoneName:'short'}).formatToParts(new Date(date+'T16:00Z')).find(x=>x.type==='timeZoneName').value
 const at=x=>Date.parse(date+'T'+x+(zone==='EDT'?'-04:00':'-05:00'))
 if(!(at(end)>at(start)))throw Error('Invalid calendar')
 return {open:at(start),close:at(end)}
}
function normalize(x){
 return {symbol:x.symbol,bid:+x.bid,ask:+x.ask,bidsz:+(x.bidsz??x.bidsize??0),
 asksz:+(x.asksz??x.asksize??0),biddate:+(x.biddate??x.bid_date),askdate:+(x.askdate??x.ask_date)}
}
export async function quotes(symbols){
 const data=list((await api('quotes',{symbols:symbols.join(','),greeks:false})).quotes?.quote)
 return new Map(data.map(x=>[x.symbol,normalize(x)]))
}
function standard(response,date){
 const data=list(response.options?.option)
 .filter(x=>x.expiration_date===date&&/^SPY\d{6}[CP]\d{8}$/.test(x.symbol)&&+x.contract_size===100)
 if(!data.length)throw Error('No standard SPY contracts for '+date)
 return data
}
export async function discover(date,prints,request=api){
 const response=await request('options/expirations',{symbol:'SPY',includeAllRoots:false},true)
 const dates=[...new Set(list(response.expirations?.date))].sort()
 if(!dates.includes(date))throw Error('Missing expiration data')
 for(const day of dates){
  const distance=(Date.parse(day)-Date.parse(date))/86400000
  if(!(distance>=1&&distance<=7)||!prints.enabled)continue
  try{
   const result=await request('options/chains',{symbol:'SPY',expiration:day,greeks:false},true)
   for(const x of standard(result,day))prints.extra.push({symbol:x.symbol,k:+x.strike})
  }catch(e){
   prints.gap('chain '+day)
   if(e.message==='Shared rate budget low'||e.message==='Tradier HTTP 429')break
  }
 }
 if(prints.enabled)prints.refresh?.()
}
export async function chain(date,spot){
 const data=standard(await api('options/chains',{symbol:'SPY',expiration:date,greeks:false}),date)
 const strikes=[...new Set(data.map(x=>+x.strike))].sort((a,b)=>a-b)
 const center=strikes.reduce((a,b)=>Math.abs(a-spot)<=Math.abs(b-spot)?a:b)
 const i=strikes.indexOf(center),keep=strikes.slice(Math.max(i-15,0),i+16)
 const contracts=data.filter(x=>keep.includes(+x.strike)).map(x=>({symbol:x.symbol,k:+x.strike,
 c:x.option_type==='call'?1:-1,oi:x.open_interest==null?null:+x.open_interest}))
 return {center,contracts,symbols:['SPY',...contracts.map(x=>x.symbol)],
  options:data.map(x=>({symbol:x.symbol,k:+x.strike}))}
}
export function dispatch(line,core,cache,tape,prints,ts=Date.now()){
 const x=JSON.parse(line)
 if(x.error||x.errors||x.type==='error')throw Error('Feed error')
 const keep=core.has(x.symbol)
 if(x.type==='quote'){
  if(prints?.enabled)prints.intervalQuotes++
  if(keep)cache.set(x.symbol,normalize(x))
  else if(prints?.enabled)prints.quotes++
 }else if(x.type==='timesale'){
  if(keep)tape?.add(x,ts)
  if(prints?.enabled&&x.symbol!=='SPY'&&prints.seen.has(x.symbol))prints.add(line,ts)
 }
 if(prints?.enabled&&x.symbol!=='SPY'&&prints.members.has(x.symbol)&&!prints.observed.has(x.symbol))prints.observed.add(x.symbol)
}
export async function stream(symbols,cache,onEnd,tape,prints){
 const id=(await api('events/session')).stream?.sessionid
 if(!id)throw Error('Session unavailable')
 const ws=new WebSocket('wss://ws.tradier.com/v1/markets/events')
 return connectMarket(ws,id,symbols,cache,onEnd,tape,prints)
}
export function connectMarket(ws,id,symbols,cache,onEnd,tape,prints){
 let stopped=false,core=new Set(symbols)
 function subscribe(s){
  core=new Set(s)
  if(ws.readyState!==WebSocket.OPEN)return
  try{
   const all=prints?.enabled?prints.subscription():s
   ws.send(JSON.stringify({symbols:all,sessionid:id,filter:['quote','timesale'],linebreak:true}))
   if(prints?.enabled)prints.sent(all)
  }catch{
   if(prints?.enabled)prints.disable('subscription send failure')
   else ws.close()
  }
 }
 if(prints){
  prints.refresh=()=>{if(!stopped)subscribe([...core])}
  prints.restore=()=>{if(!stopped)subscribe([...core])}
 }
 const timer=setTimeout(()=>ws.close(),10000)
 ws.onopen=()=>{clearTimeout(timer);subscribe([...core]);console.log('Market socket connected')}
 ws.onmessage=event=>{
  try{
   for(const line of event.data.trim().split(/\r?\n/)){
    if(stopped)return
    dispatch(line,core,cache,tape,prints)
   }
  }catch{
   if(prints?.enabled)prints.disable('subscription refused or malformed message')
   else ws.close()
  }
 }
 ws.onerror=()=>ws.close()
 ws.onclose=()=>{clearTimeout(timer);if(!stopped)onEnd()}
 return {stop(){stopped=true;ws.close()},subscribe}
}
