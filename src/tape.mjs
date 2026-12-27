export class Tape{
 constructor(){this.reset()}
 reset(){this.bucket={};this.count=0;this.overflow=false}
 add(x,now){
  if(++this.count>50000){this.overflow=true;return}
  const b=this.bucket[x.symbol]??={total:0,buy:0,sell:0,reject:0,flags:0}
  const size=+x.size
  if(!(size>0)||x.cancel||x.correction){b.reject++;return}
  b.total+=size
  if(x.flag)b.flags+=size
  if(x.session&&x.session!=='normal'||!(+x.ask>+x.bid&&+x.bid>0)||!(Math.abs(now-x.date)<2500))return
  if(+x.last===+x.ask)b.buy+=size
  if(+x.last===+x.bid)b.sell+=size
 }
 flush(t,previous){
  const data=this.bucket
  const out={data,overflow:this.overflow,shares:0,signed:0,classified:0,contracts:0,eligible:0,delta:0,gross:0}
  for(const [symbol,b] of Object.entries(data)){
   if(symbol==='SPY'){
    out.shares=b.total;out.signed=b.buy-b.sell;out.classified=b.buy+b.sell
   }else{
    out.contracts+=b.total
    const g=previous?.rows.get(symbol)
    if(g?.shock&&t-previous.t<=2500){
     out.eligible+=b.buy+b.sell
     out.delta+=(b.buy-b.sell)*g.delta*100
     out.gross+=(b.buy+b.sell)*Math.abs(g.delta)*100
    }
   }
  }
  this.reset()
  return out
 }
}
export function flow(history){
 if(history.some(x=>!x.tape||x.tape.overflow))return null
 function bucket(rows){
  const sum=k=>rows.reduce((n,x)=>n+x.tape[k],0)
  const stock=sum('classified'),options=sum('gross')
  return {stockCoverage:stock/(sum('shares')||1),optionCoverage:sum('eligible')/(sum('contracts')||1),
   imbalance:sum('signed')/(stock||1),delta:sum('delta'),normalized:sum('delta')/(options||1),signed:sum('signed')}
 }
 const mid=history.findIndex(x=>x.t>=history.at(-1).t-15000)
 if(mid<2)return null
 const prev=bucket(history.slice(1,mid+1)),now=bucket(history.slice(mid+1))
 const change=history.at(-1).s-history[mid].s,prior=history[mid].s-history[0].s
 return {prev,now,change,prior}
}
