import test from 'node:test'
import assert from 'node:assert/strict'
import {gunzipSync} from 'node:zlib'
import {greeks,iv,price,calculate,YEAR} from '../src/model.mjs'
import {Monitor} from '../src/signals.mjs'
import {study} from '../src/report.mjs'
import {store} from '../src/store.mjs'
import {Tape,flow} from '../src/tape.mjs'
test('flow separates assumed side from unknowns and rejects stale delta',()=>{
 const tape=new Tape(),t=10000
 const print={symbol:'SPY',bid:'10',ask:'10.02',size:'100',date:t,last:'10.02'}
 tape.add(print,t);tape.add({...print,last:10.01},t)
 tape.add({...print,symbol:'put'},t)
 const b=tape.flush(t,{t:t-1000,rows:new Map([['put',{delta:-.4,shock:[]}]])})
 assert.equal(b.delta,-4000);assert.equal(b.signed,100)
 assert.equal(flow(Array.from({length:31},(_,i)=>({s:700,t:i*1000,tape:b}))).now.stockCoverage,.5)
 tape.add({...print,symbol:'put'},t)
 assert.equal(tape.flush(t,{t:t-5000,rows:new Map([['put',{delta:-.4,shock:[]}]])}).eligible,0)
})
const near=(x,y,name)=>assert.ok(Math.abs(x-y)<Math.max(1e-6,Math.abs(y)*.002),name+' '+x+' '+y)
test('13 Greeks against finite differences, near ATM expiry grid',()=>{
 for(const c of [-1,1])for(const minutes of [360,60,5,1])for(const v of [.1,.25,.6]){
  const T=minutes*60/YEAR,s=740,k=s*(1+.35*v*Math.sqrt(T))
  const p=price(s,k,T,v,c),g=greeks(s,k,T,v,c)
  near(iv(s,k,T,p,c),v,'iv')
  const diff=(f,h)=>(f(h)-f(-h))/(2*h)
  const S=x=>greeks(s+x,k,T,v,c),V=x=>greeks(s,k,T,v+x,c),U=x=>greeks(s,k,T-x/YEAR,v,c)
  near(g.delta,diff(x=>price(s+x,k,T,v,c),.0001),'delta')
  near(g.gamma,diff(x=>S(x).delta,.0001),'gamma')
  near(g.theta,diff(x=>price(s,k,T-x/YEAR,v,c),.01)*86400,'theta')
  near(g.vega,diff(x=>price(s,k,T,v+x,c),.00001)/100,'vega')
  near(g.rho,diff(x=>price(s,k,T,v,c,.04+x),.0001)/100,'rho')
  near(g.vanna,diff(x=>V(x).delta,.00001)/100,'vanna')
  near(g.charm,diff(x=>U(x).delta,.01)*60,'charm')
  near(g.speed,diff(x=>S(x).gamma,.0001),'speed')
  near(g.color,diff(x=>U(x).gamma,.01)*60,'color')
  near(g.zomma,diff(x=>V(x).gamma,.00001)/100,'zomma')
  near(g.vomma,diff(x=>V(x).vega,.00001)/100,'vomma')
  near(g.veta,diff(x=>U(x).vega,.01)*60,'veta')
  near(g.ultima,diff(x=>V(x).vomma,.00001)/100,'ultima')
 }
})
test('synthetic chain to persistent frame to signal report with gaps',()=>{
 const m=new Monitor(),out=store(null),db=out.db
 const start=1700000000000
 for(let i=0;i<=100;i++){
  const t=start+i*1000,T=3600/YEAR,s=i>30?740.3:740
  const rows=[]
  for(const k of [738,739,740,741,742])for(const c of [1,-1]){
   const p=price(s,k,T,i<20?.3:.15,c)
   const q={symbol:k+'_'+c,k,c,oi:k===741?20000:100,bid:p-.005,ask:p+.005,biddate:t,askdate:t}
   rows.push({...q,...calculate(s,T,q,t)})
   assert.equal(calculate(s,T,q,t+6000).reason,'age')
  }
  const f=m.tick(t,s,rows,.3)
  if(i===30)assert.ok(f.signals.some(x=>x.name==='quiet_gamma_build'))
  out.save(t,'demo','WS',s,f,{rows})
 }
 const events=db.prepare('SELECT * FROM alerts').all(),frames=db.prepare('SELECT t,spot,day,state FROM frames').all()
 assert.equal(JSON.parse(gunzipSync(db.prepare('SELECT raw FROM frames LIMIT 1').get().raw)).rows.length,10)
 const score=study(frames,events,60).find(x=>x.signal==='quiet_gamma_build size')
 assert.equal(score['abs¢'],30)
 assert.equal(study(frames.filter((x,i)=>i<40||i>50),events,60).find(x=>x.signal===score.signal).n,0)
 assert.equal(m.tick(start+120000,740,[],0).state,'insufficient')
 db.close()
})
