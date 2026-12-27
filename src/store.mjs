import {DatabaseSync} from 'node:sqlite'
import {gzipSync} from 'node:zlib'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
export const root=join(process.env.LOCALAPPDATA??'.','KairosSPY')
export function store(path=root){
 if(path)mkdirSync(path,{recursive:true})
 const db=new DatabaseSync(path?join(path,'kairos.db'):':memory:')
 db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS frames(t INTEGER PRIMARY KEY,day TEXT,source TEXT,spot REAL,state TEXT,features TEXT,raw BLOB);
 CREATE TABLE IF NOT EXISTS alerts(t INTEGER,name TEXT,dir INTEGER,PRIMARY KEY(t,name));
 CREATE TABLE IF NOT EXISTS health(t INTEGER,detail TEXT);
 CREATE INDEX IF NOT EXISTS byday ON frames(day,t);`)
 const frame=db.prepare('INSERT INTO frames VALUES(?,?,?,?,?,?,?)')
 const alert=db.prepare('INSERT INTO alerts VALUES(?,?,?)')
 const health=db.prepare('INSERT INTO health VALUES(?,?)')
 return {db,log(msg){health.run(Date.now(),msg);console.log(new Date().toISOString(),msg)},
 save(t,date,mode,s,f,raw){
  db.exec('BEGIN')
  try{
   frame.run(t,date,mode,s,f.state,JSON.stringify(f),gzipSync(JSON.stringify(raw),{level:1}))
   for(const x of f.signals)alert.run(t,x.name,x.dir)
   db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
 }}
}
