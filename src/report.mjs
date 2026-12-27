import {store} from './store.mjs'
import {pathToFileURL} from 'node:url'
export function study(frames,events,seconds){
 const scores=new Map()
 let j=0
 const control=[]
 let next=0
 for(const f of frames)if(f.state==='ready'&&f.t>=next){
  control.push({t:f.t,name:'baseline',dir:0});next=f.t+60000
 }
 for(const e of [...events,...control].sort((a,b)=>a.t-b.t)){
  const key=e.name+' '+(e.dir>0?'up':e.dir<0?'down':'size')
  if(!scores.has(key))scores.set(key,{n:0,skip:0,hits:0,move:0,abs:0,upper:0,lower:0,high:0,low:0})
  const z=scores.get(key)
  while(j<frames.length&&frames[j].t<e.t)j++
  const start=frames[j],target=e.t+seconds*1000
  let k=j,hi=0,lo=0,first=0
  if(!start?.spot||start.t!==e.t){z.skip++;continue}
  while(frames[k].t<target){
   const f=frames[k+1]
   if(!f?.spot||f.t-frames[k].t>3500||f.day!==start.day)break
   k++
   const d=f.spot-start.spot
   hi=Math.max(hi,d);lo=Math.min(lo,d)
   if(!first&&Math.abs(d)>=.25)first=Math.sign(d)
  }
  if(frames[k].t<target||frames[k].t>target+2500){z.skip++;continue}
  const d=frames[k].spot-start.spot
  z.n++;z.hits+=Number(d*e.dir>.02);z.move+=d;z.abs+=Math.abs(d)
  z.upper+=Number(first===1);z.lower+=Number(first===-1);z.high+=hi;z.low+=lo
 }
 return Array.from(scores,([signal,z])=>{
  const avg=(x,m=100)=>z.n?+(x*m/z.n).toFixed(2):null
  return {signal,n:z.n,skipped:z.skip,'hit%':signal.endsWith('size')?null:avg(z.hits),
   'net¢':avg(z.move),'abs¢':avg(z.abs),'max¢':avg(z.high),'min¢':avg(z.low),
   '+25¢ first%':avg(z.upper),'-25¢ first%':avg(z.lower)}
 })
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
 const {db}=store()
 console.table(db.prepare('SELECT datetime(t/1000,"unixepoch","localtime") as localtime,detail FROM health ORDER BY t DESC LIMIT 6'.replaceAll('"',"'")).all())
 console.table(db.prepare('SELECT day,source,state,count(*) as frames FROM frames GROUP BY day,source,state').all())
 const frames=db.prepare('SELECT t,day,spot,state FROM frames ORDER BY t').all()
 const events=db.prepare('SELECT * FROM alerts ORDER BY t').all()
 for(const h of [30,60,180]){
  console.log(h+' seconds — experimental SPY midpoint outcomes')
  console.table(study(frames,events,h))
 }
 db.close()
}
