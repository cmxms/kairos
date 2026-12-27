import { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { existsSync } from 'node:fs'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const file = process.env.KAIROS_DB || join(process.env.LOCALAPPDATA || join(homedir(),'AppData','Local'), 'KairosSPY', 'kairos.db')
const server = new McpServer({name:'kairos',version:'1.0.0'})
const epoch = z.number().int().min(1_000_000_000_000).max(9_999_999_999_999)
const frame = {at_ms:epoch.optional().describe('Exact recorded frame_ms for replay. Omit for latest only.')}
const names = ['spot_plus_010','spot_minus_010','spot_plus_025','spot_minus_025',
 'spot_plus_050','spot_minus_050','spot_plus_100','spot_minus_100',
 'iv_plus_1pt','iv_minus_1pt','elapsed_60s','elapsed_300s']
const grid = (values,sign=1)=>Object.fromEntries(names.map((key,i)=>
 [key,Number.isFinite(values?.[i]) ? sign*values[i] : null]))
const fields = ['delta','gamma','theta','vega','rho','vanna','charm','vomma','veta','speed','color','zomma','ultima']
const pick = (x,keys)=>Object.fromEntries(keys.map(k=>[k,x[k]??null]))
const fail = reason=>({available:false,reason})
function output(data,isError=false){
 return {content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data,isError}
}
function tool(name,description,args,read){
 server.registerTool('kairos_'+name,{
  description,inputSchema:z.object(args).strict(),
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
 },async params=>{
  if(!existsSync(file))return output(fail('database_missing'))
  let db
  try{
   db=new DatabaseSync(file,{readOnly:true,allowExtension:false})
   db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=500; BEGIN')
   return output(read(db,params))
  }catch(e){
   return output(fail(e.errcode===5?'database_busy':'database_or_schema_error'),true)
  }finally{db?.close()}
 })
}
function snapshot(db,at){
 const row=at===undefined?db.prepare('SELECT * FROM frames ORDER BY t DESC LIMIT 1').get():
  db.prepare('SELECT * FROM frames WHERE t=?').get(at)
 if(!row)return {meta:fail(at===undefined?'no_frames':'frame_not_found')}
 const raw=JSON.parse(gunzipSync(row.raw,{maxOutputLength:4*1024*1024}))
 const f=JSON.parse(row.features)
 if(raw.version!==1||!Array.isArray(raw.rows)||!Number.isFinite(raw.close)||f.state!==row.state)
  throw Error('schema')
 const age=Date.now()-row.t
 const replay=at!==undefined
 const reason=(!replay&&age<0)?'clock_skew':(!replay&&Date.now()>=raw.close)?'closed':
  (!replay&&age>4000)?'stale_frame':(!(row.spot>0)||row.state==='stale'||row.t>=raw.close)?'invalid_spot':null
 const meta={available:!reason,reason,mode:replay?'historical':'latest',frame_ms:row.t,
  day:row.day,age_ms:age,source:row.source,state:row.state,model:raw.version,
  close_ms:raw.close,eligible:f.eligible??0,tracked:raw.rows.length,excluded:f.excluded??null}
 return {meta,raw,f,spot:row.spot}
}
function view(name,description,args,ready,render){
 tool(name,description+' Optional at_ms selects an exact historical frame. Check available first.',
  {...frame,...args},(db,p)=>{
   const x=snapshot(db,p.at_ms)
   if(!x.meta.available)return x.meta
   if(ready&&x.meta.state!=='ready')return {...x.meta,...fail('analytics_unavailable')}
   return {...x.meta,...render(x,p)}
  })
}
tool('data_health','Latest frame freshness, recorder state, coverage and last log time. No trading access.',{},db=>{
 const {meta}=snapshot(db)
 const log=db.prepare('SELECT t FROM health ORDER BY rowid DESC LIMIT 1').get()
 return {...meta,last_log_ms:log?.t??null,analytics_ready:meta.available&&meta.state==='ready'}
})
view('market_snapshot','Recorded SPY midpoint, quote, ATM IV decimal and approximate flow. Experimental research.',{},false,
 ({raw,f,spot})=>({spot,quote:raw.spy,atm_iv:f.atmIV??null,flow:f.flow??null,
  pressure_30s:f.quotePressure??null,rate:raw.rate}))
function contract(x){
 return {symbol:x.symbol,strike:x.k,right:x.c===1?'call':'put',
  ...pick(x,['bid','ask','bidsz','asksz','biddate','askdate','oi','iv','delta','gamma']),
  exclusion:x.reason??(x.oi>0?null:'noOI')}
}
view('option_chain','Tracked SPY same-day options ordered by distance to spot. Includes excluded rows with reasons.',
 {right:z.enum(['call','put']).optional(),min_strike:z.number().positive().optional(),
  max_strike:z.number().positive().optional(),limit:z.number().int().min(1).max(100).default(12)},false,
 ({raw,spot},p)=>{
  if(p.min_strike>p.max_strike)return fail('invalid_range')
  const rows=raw.rows.map(contract).filter(x=>(!p.right||p.right===x.right)&&
   x.strike>=(p.min_strike??0)&&x.strike<=(p.max_strike??Infinity))
   .sort((a,b)=>Math.abs(a.strike-spot)-Math.abs(b.strike-spot)||a.symbol.localeCompare(b.symbol))
  return {spot,matched:rows.length,contracts:rows.slice(0,p.limit)}
 })
view('contract_greeks','13 per-option Greeks, IV, quotes and isolated delta shocks for one exact SPY OCC symbol.',
 {symbol:z.string().regex(/^SPY[0-9]{6}[CP][0-9]{8}$/)},false,({raw,spot},p)=>{
 const x=raw.rows.find(x=>x.symbol===p.symbol)
 if(!x)return fail('outside_tracked_window')
 return {spot,contract:contract(x),greeks:pick(x,fields),delta_changes:grid(x.shock),
  units:'Pre-multiplier. IV decimal. Volatility and rate derivatives per point, spot per dollar, theta per day, other time derivatives per minute.'}
})
view('hedge_scenarios','Hypothetical hedge changes in shares for 10% of OI. Dealer inventory unknown. Spot shocks in cents.',{},true,
 ({f,spot})=>({spot,common:f.common,common_weight_fraction:f.coverage,
  assumption:'10% dated OI on common contracts. Positive means hedge increases. No dealer identification.',
  short:grid(f.shocks),long:grid(f.shocks,-1),long_calls_short_puts:grid(f.longCallsShortPuts)}))
view('active_signals','Experimental candidates true at this sample and separately emitted alerts. Direction is an unvalidated hypothesis.',{},true,
 ({f})=>({candidates:f.candidates,emitted:f.signals,dir_key:'1 up, -1 down, 0 magnitude only',tape_available:!!f.flow}))
view('exposure_changes','Recorded approximately 30-second common-basket changes and hypothetical short 10% OI hedge attribution. No forecasts.',{},true,
 ({f,meta})=>({start_ms:f.start,elapsed_ms:meta.frame_ms-f.start,common:f.common,
  common_weight_fraction:f.coverage,spot_change:f.travel,gamma_growth_fraction:f.growth,
  gamma_weighted_iv_change_decimal:f.ivMove,hedge_change_shares:f.local,
  current_sensitivity:pick(f,['gamma','speed','color','zomma','vanna','charm','asym','centroid'])}))
tool('signal_history','Historical emitted hypotheses only. Newest first, from_ms inclusive and before_ms exclusive. Limit counts distinct alert timestamps.',
 {from_ms:epoch.optional(),before_ms:epoch.optional(),limit:z.number().int().min(1).max(100).default(20)},
 (db,{from_ms=0,before_ms=Number.MAX_SAFE_INTEGER,limit})=>{
  if(from_ms>=before_ms)return fail('invalid_range')
  const rows=db.prepare(`WITH times AS (SELECT DISTINCT t FROM alerts WHERE t>=? AND t<?
   ORDER BY t DESC LIMIT ?) SELECT a.t AS frame_ms,a.name,a.dir,f.day,f.source,f.spot
   FROM times JOIN alerts a ON times.t=a.t JOIN frames f ON f.t=a.t ORDER BY a.t DESC,a.name`)
   .all(from_ms,before_ms,limit)
  return {available:true,mode:'historical',events:rows,next_before_ms:rows.at(-1)?.frame_ms??null}
 })
await server.connect(new StdioServerTransport())
