import { parentPort as port, workerData } from 'node:worker_threads'
import { mkdirSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, statfsSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

const {dir,partMs,partBytes}=workerData
let fd, path, count=0, bytes=0, timer
function reserve(){
 const disk=statfsSync(dir)
 if(disk.bavail*disk.bsize<5e9)throw Object.assign(Error(),{code:'LOW_DISK'})
}
function finish(){
 if(fd===undefined)return
 clearTimeout(timer)
 fsyncSync(fd)
 closeSync(fd)
 fd=undefined
 renameSync(path+'.tmp',path)
 port.postMessage({committed:count})
 bytes=count=0
}
function start(){
 reserve()
 path=join(dir,'part-'+Date.now()+'-'+randomUUID()+'.jsonl.gz')
 fd=openSync(path+'.tmp','wx')
 timer=setTimeout(()=>guard(finish),partMs)
}
function guard(fn){
 try{fn()}catch(e){
  clearTimeout(timer)
  if(fd!==undefined)try{closeSync(fd)}catch{}
  port.postMessage({failure:e.code||'WRITE_ERROR'})
  port.close()
 }
}
guard(()=>{
 mkdirSync(dir,{recursive:true})
 reserve()
 port.on('message',batch=>guard(()=>{
  if(batch===null){
   finish()
   port.postMessage({done:true})
   port.close()
   return
  }
  const raw=Buffer.from(batch.body)
  if(bytes+raw.length>partBytes)finish()
  if(fd===undefined)start()
  // Concatenated gzip members allow bounded synchronous writes in this worker.
  writeFileSync(fd,gzipSync(raw,{level:1}))
  bytes+=raw.length
  count+=batch.count
  port.postMessage({ack:true})
 }))
 port.postMessage({ready:true})
})
