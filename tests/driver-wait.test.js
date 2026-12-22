import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const pilot=readFileSync('web/pilot.js','utf8')
test('screen stays awake only for an opted-in visible idle driver',async()=>{
 let releases=0, requests=0
 const events={}
 const ctx={token:'driver',appRole:'driver',t:{approved:1,online:true,role:'driver'},lastAccountRead:Date.now(),
   document:{hidden:false,addEventListener:(name,fn)=>events[name]=fn},
   window:{addEventListener(){}},$:()=>null,
   navigator:{wakeLock:{async request(kind){
     assert.equal(kind,'screen')
     requests++
     return {release:async()=>{releases++},addEventListener(){}}
   }}}}
 runInNewContext(pilot.slice(pilot.indexOf('let waitLock='),pilot.indexOf('function showReconnecting')),ctx)
 await ctx.syncWaitLock()
 assert.equal(requests,0)
 await runInNewContext('waitAwake=true;syncWaitLock()',ctx)
 await ctx.syncWaitLock()
 assert.equal(requests,1)
 ctx.document.hidden=true
 events.visibilitychange()
 assert.equal(releases,1)
 ctx.document.hidden=false
 await ctx.syncWaitLock()
 ctx.t.online=false
 await ctx.syncWaitLock()
 assert.equal(releases,2)
 ctx.t.online=true
 await ctx.syncWaitLock()
 assert.equal(requests,2)
})
