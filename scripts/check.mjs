import {authenticate} from '../src/auth.mjs'
import {quotes,calendar,chain,stream} from '../src/feed.mjs'
authenticate()
const date=process.argv[2]
console.log(await calendar(date))
const q=(await quotes(['SPY'])).get('SPY')
console.log(q)
const u=await chain(date,(q.bid+q.ask)/2)
console.log(u.contracts.length,u.contracts[0])
console.log((await quotes(u.symbols)).size)
const socket=await stream(u.symbols,new Map(),()=>console.log('stream closed'))
await new Promise(r=>setTimeout(r,3000))
socket.stop()
