import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
test('map scheduler interleaves traffic without raising the three-request cap', async ()=>{
 const source=readFileSync('web/pilot.js','utf8')
 const start=source.indexOf('const scheduleTile='),end=source.indexOf('const homePath=',start)
 assert.ok(start>=0&&end>start)
 const timers=[],started=[],releases=[]
 const queue=vm.runInNewContext(source.slice(start,end)+'\nscheduleTile',{setTimeout:fn=>{timers.push(fn);return timers.length},DOMException})
 const add=(id,traffic=false)=>queue(new AbortController().signal,()=>new Promise(resolve=>{started.push(id);releases.push(resolve)}),traffic)
 const jobs=[add('base1'),add('base2'),add('base3'),add('traffic1',true),add('traffic2',true)]
 timers.shift()();timers.shift()();timers.shift()()
 assert.deepEqual(started,['base1','traffic1','base2'])
 releases[0]();await new Promise(resolve=>setImmediate(resolve))
 assert.deepEqual(started,['base1','traffic1','base2','traffic2'])
 releases[1]();await new Promise(resolve=>setImmediate(resolve))
 timers.shift()()
 assert.deepEqual(started,['base1','traffic1','base2','traffic2','base3'])
 for(const release of releases)release()
 await Promise.all(jobs)
})
test('shared map sources remain identical',()=>{
 for(const name of ['map.css','streets.js'])assert.equal(readFileSync('web/'+name,'utf8'),readFileSync('assets/'+name,'utf8'))
})

test('a failed flow tile preserves nearby traffic and a provider limit stops refresh',()=>{
 const source=readFileSync('web/vector-map.js','utf8')
 const logic=source.slice(source.indexOf('let partial=false'),source.indexOf('  function fail(error)',source.indexOf('let partial=false')))
 const suspendStart=source.indexOf('  function suspendFlow(){'),suspendEnd=source.indexOf('  function restoreFlow(){')
 assert.ok(suspendStart>=0&&suspendEnd>suspendStart)
 const suspend=source.slice(suspendStart,suspendEnd)
 const simulate=new Function('seenFlow','error',`
   let failedFlow=false,removed=false,ready=true,trafficVisible=true,lastFlowAt=0,state
   let flowGeneration=0,flowController=new AbortController(),detached=0
   const map={getStyle:()=>({})}
   function detachFlow(){detached++}
   function onTrafficState(next){state=next}
   function flowVisibility(){notifyTraffic()}
   ${logic}
   ${suspend}
   flowError(error)
   return {...state,detached,flowGeneration}
 `)
 const partial=simulate(true,Error('502'))
 assert.equal(partial.active,true)
 assert.equal(partial.partial,true)
 assert.equal(simulate(false,Error('502')).error,true)
 const limited=simulate(true,Error('429'))
 assert.equal(limited.limited,true)
 assert.equal(limited.active,false)
 assert.equal(limited.detached,1)
 assert.equal(limited.flowGeneration,1)
})

test('a transient failure does not disable the next vector refresh',()=>{
 const source=readFileSync('web/vector-map.js','utf8')
 const start=source.indexOf('timer=setInterval(()=>{',source.indexOf('const refreshMs='))
 const refresh=source.slice(start,source.indexOf('},refreshMs)',start)+'},refreshMs)'.length)
 const reloadStart=source.indexOf('  function refreshFlow(){'),reloadEnd=source.indexOf('  function flowVisibility(')
 assert.ok(reloadStart>=0&&reloadEnd>reloadStart)
 const reload=source.slice(reloadStart,reloadEnd)
 const run=new Function('limited','document',`
   let timer,removed=false,trafficVisible=true,failedFlow=true,seenFlow=false,partial=false
   const navigator={onLine:true},refreshMs=90000,flow=[['traffic',['tile']]],finishFlow=()=>{}
   const flowSources=new Map()
   let count=0
   const map={getSource:()=>({setTiles:()=>count++}),off(){},once(){}}
   function flowVisibility(){}
   function setInterval(callback){callback()}
   ${reload}
   ${refresh}
   return count
 `)
 assert.equal(run(false,{hidden:false}),1)
 assert.equal(run(false,{hidden:true}),0)
 assert.equal(run(true,{hidden:false}),0)
})
