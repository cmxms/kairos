import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {root} from './store.mjs'
import {gunzipSync} from 'node:zlib'
const db=new DatabaseSync(join(root,'kairos.db'),{readOnly:true})
db.exec('PRAGMA busy_timeout=3000')
function show(){
 const now=Date.now(),f=db.prepare('SELECT * FROM frames ORDER BY t DESC LIMIT 1').get()
 console.clear()
 console.log('KAIROS   /   SPY 0DTE      RESEARCH ONLY     '+new Date().toLocaleString())
 const health=db.prepare('SELECT * FROM health ORDER BY t DESC LIMIT 1').get()
 if(health)console.log('Last log   '+new Date(health.t).toLocaleString()+'   '+health.detail)
 if(!f){console.log('Waiting for first regular-session snapshot');return}
 const age=now-f.t,features=JSON.parse(f.features),raw=JSON.parse(gunzipSync(f.raw))
 const fresh=age>=0&&age<=4000&&f.spot&&now<raw.close
 console.log('Last snapshot   '+new Date(f.t).toLocaleString()+'    '+f.source)
 if(!fresh)console.log('NO CURRENT DATA   |   Closed, stale or unavailable')
 else{
  console.log('SPY $'+f.spot.toFixed(3)+'   '+features.state.toUpperCase()+'    Age '+(age/1000).toFixed(1)+'s')
  console.log('Contracts',features.excluded)
  if(features.state==='ready'){
   console.log('30s gamma change '+(features.growth*100).toFixed(1)+'%    ATM IV '+(features.atmIV*100).toFixed(2)+'%')
   console.log('Hedge shares assuming short 10% OI, tracked common contracts')
   console.log('SPY +25 cents '+Math.round(features.shocks[2])+'    SPY -25 cents '+Math.round(features.shocks[3]))
   console.log('Long book reverses both signs. Actual positioning unknown.')
   console.log('Active hypotheses   '+(features.candidates.map(x=>x.name).join(', ')||'none'))
  }
 }
 console.log('\nHistorical events   |   experimental, not trade recommendations')
 for(const x of db.prepare('SELECT * FROM alerts ORDER BY t DESC LIMIT 8').all())
  console.log(new Date(x.t).toLocaleString(),x.name,['down','magnitude','up'][x.dir+1])
 console.log('\nClosing this window leaves the scheduled recorder running.')
}
show();if(!process.argv.includes('--once'))setInterval(show,1000)
