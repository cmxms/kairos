import {flow} from './tape.mjs'
const sum=(xs,f)=>xs.reduce((a,x)=>a+f(x),0)
export function exposure(rows){
 const weight=x=>10*x.oi // 10% hypothetical short book, standard 100x contracts
 const shocks=Array.from({length:12},(_,i)=>rows.every(x=>Number.isFinite(x.shock[i]))?
 sum(rows,x=>weight(x)*x.shock[i]):null)
 const out={shocks}
 for(const key of ['gamma','speed','color','zomma','vanna','charm']){
  out[key]=sum(rows,x=>weight(x)*x[key])
 }
 const u=shocks[2],d=-shocks[3]
 out.asym=(u-d)/(u+d||1)
 out.centroid=sum(rows,x=>weight(x)*x.gamma*x.k)/(out.gamma||1)
 return out
}
export class Monitor{
 history=[]
 last=new Map()
 reset(){this.history=[];this.last.clear()}
 tick(t,s,rows,book,tape){
  const h=this.history
  if(h.length&&t-h.at(-1).t>3500)this.reset()
  const valid=rows.filter(x=>x.shock&&Number.isFinite(x.oi)&&x.oi>0)
  const atm=rows.filter(x=>x.shock&&Math.abs(x.k-s)<=1.5)
  const result={signals:[],eligible:valid.length,atmIV:atm.length?sum(atm,x=>x.iv)/atm.length:null,
   excluded:rows.reduce((a,x)=>{const k=x.reason??(x.oi>0?'valid':'noOI');a[k]=(a[k]??0)+1;return a},{})}
  if(valid.length<6||![1,-1].every(c=>valid.some(x=>x.c===c&&Math.abs(x.k-s)<=1.5))){
   this.reset();return {...result,state:'insufficient'}
  }
  const hist=this.history
  hist.push({t,s,valid,book,tape})
  while(hist.length>1&&t-hist[1].t>=30000)hist.shift()
  const old=hist[0]
  if(t-old.t<30000)return {...result,state:'warming'}
  const ids=new Map(old.valid.map(x=>[x.symbol,x]))
  const common=valid.filter(x=>ids.get(x.symbol)?.oi===x.oi)
  const prev=common.map(x=>ids.get(x.symbol))
  const a=exposure(prev),b=exposure(common)
  const coverage=Math.min(a.gamma/exposure(old.valid).gamma,b.gamma/exposure(valid).gamma)
  if(!(common.length>=6&&coverage>=.8&&a.gamma>0&&b.gamma>0))return {...result,state:'basket'}
  const travel=s-old.s, growth=b.gamma/a.gamma-1
  const [,,up,down,u2,d2,,,,,time]=b.shocks
  const denom=(up-down)/2
  const quotePressure=sum(hist,x=>x.book)/hist.length
  const ivMove=sum(common,(x)=>x.oi*x.gamma*(x.iv-ids.get(x.symbol).iv))/sum(common,x=>x.oi*x.gamma)
  const vol=sum(common,x=>x.oi*10*x.vanna*(x.iv-ids.get(x.symbol).iv)*100)
  const mixed=common.map(x=>({...x,oi:-x.c*x.oi}))
  result.longCallsShortPuts=exposure(mixed).shocks
  result.time5=b.shocks[11]
  result.local={price:travel*a.gamma,volatility:sum(prev,x=>10*x.oi*x.vanna*
    (common.find(y=>y.symbol===x.symbol).iv-x.iv)*100),elapsed:a.charm*(t-old.t)/60000}
  result.local.total=sum(common,x=>10*x.oi*(x.delta-ids.get(x.symbol).delta))
  result.local.residual=result.local.total-result.local.price-result.local.volatility-result.local.elapsed
  const candidates=[]
  function flag(name,dir=0){candidates.push({name,dir})}
  result.flow=flow(hist)
  if(result.flow){
   const {prev,now,change,prior}=result.flow
   const d=Math.sign(now.imbalance)
   if(Math.min(prev.stockCoverage,now.stockCoverage)>=.5&&Math.abs(now.imbalance)>.15&&
     Math.abs(now.signed)>1.3*Math.abs(prev.signed)&&prior*d>.04&&change*d<prior*d*.4)
     flag('possible_absorption',-d)
   if(Math.min(now.optionCoverage,prev.optionCoverage)>=.5&&Math.abs(now.normalized)>.2){
    const sign=Math.sign(now.delta)
    if(change*sign<-.05)flag('option_divergence',sign)
    if(Math.abs(now.delta)>1.5*Math.abs(prev.delta)&&growth>.05&&Math.abs(travel)<.1)
     flag('delta_gamma_build',sign)
   }
  }
  if(Math.abs(travel)<=.1&&growth>.15)flag('quiet_gamma_build')
  if(Math.abs(b.asym)>.08)flag('sensitivity_skew',Math.sign(b.asym))
  if(u2>2.15*up)flag('up_convexity',1)
  if(-d2>2.15*(-down))flag('down_convexity',-1)
  if(Math.abs(time)>denom*.12)flag('short_book_time',Math.sign(time))
  if(Math.abs(vol)>denom*.2)flag('short_book_iv',Math.sign(vol))
  if(Math.abs(b.color)>b.gamma*.05)flag('gamma_time_shift')
  if(Math.abs(b.zomma)>b.gamma*.08)flag('gamma_vol_shift')
  if(Math.abs(travel)>.15&&growth<-.12)flag('sensitivity_fade',-Math.sign(travel))
  if(Math.abs(quotePressure)>.2&&Math.abs(travel)<.05)flag('quote_stall',-Math.sign(quotePressure))
  if(Math.abs(travel)<.1&&Math.abs(b.asym)>.035&&Math.sign(b.asym)*quotePressure>.1)
   flag('quiet_alignment',Math.sign(b.asym))
  for(const event of candidates){
   const id=event.name+event.dir
   if(t-(this.last.get(id)??-Infinity)>=60000){result.signals.push(event);this.last.set(id,t)}
  }
  return {...result,state:'ready',start:old.t,travel,coverage,common:common.length,growth,
   quotePressure,ivMove,vol,...b,candidates}
 }
}
