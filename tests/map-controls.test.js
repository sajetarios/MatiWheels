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
