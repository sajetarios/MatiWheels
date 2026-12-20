import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const pilot=read('web/pilot.js');
function host(role='driver',top=true) {
 const sent=[];
 const port={postMessage(raw){sent.push(JSON.parse(raw))}};
 const window={MatiAndroid:port};
 window.top=top?window:{};
 vm.runInNewContext(read('web/android.js'),{window,document:{documentElement:{dataset:{role}}},setTimeout,clearTimeout});
 return {api:window.mwAndroid,sent,reply(request,result,error=''){port.onmessage({data:JSON.stringify({seq:request.seq,result,error})})}};
}
const key='mwp.'+'a'.repeat(32);
test('Android integration is scoped to top-level passenger and driver sessions',async()=>{
 assert.equal(host('admin').api,undefined);
 assert.equal(host('driver',false).api,undefined);
 for (const role of ['passenger','driver']) {
  const {api,sent,reply}=host(role);
  await assert.rejects(api.send('start',role,'a'.repeat(64)));
  await assert.rejects(api.send('start',role==='driver'?'passenger':'driver',key));
  api.bind(role,key);api.bind(role,key);
  assert.equal(sent.length,1);
  reply(sent[0],{});
  const first=api.send('pushStatus',role,key),second=api.send('pushOn',role,key);
  reply(sent[2],null,'Permission denied');reply(sent[1],{enabled:false});
  await assert.rejects(second,/Permission denied/);
  assert.equal((await first).enabled,false);
  api.logout(role,key);assert.equal(sent[3].op,'logout');reply(sent[3],{});
 }
});
test('A locked Android screen keeps GPS running while a normal browser pauses',()=>{
 const listeners={};
 const context={document:{hidden:true,addEventListener:(n,cb)=>listeners[n]=cb},window:{addEventListener:(n,cb)=>listeners[n]=cb},sharing:{native:true},stopSharing(){context.sharing=null}};
 vm.runInNewContext(pilot.slice(pilot.indexOf("document.addEventListener('visibilitychange',()=>{if(document.hidden&&sharing"),pilot.indexOf("window.addEventListener('pagehide',()=>{if(sharing)stopSharing()})")+ "window.addEventListener('pagehide',()=>{if(sharing)stopSharing()})".length),context);
 listeners.visibilitychange();assert.ok(context.sharing);
 listeners.pagehide();assert.equal(context.sharing,null);
 context.sharing={};listeners.visibilitychange();assert.equal(context.sharing,null);
});
test('Android routing waits for the native uploader and never issues a second web GPS upload',async()=>{
 const ops=[],live={native:true,id:'ride',started:true,token:key,fix:{time:Date.now()}};
 const ctx={sharing:live,window:{mwAndroid:{send:async op=>{ops.push(op);return {active:true,sent:live.fix.time}}}}};
 vm.runInNewContext(pilot.slice(pilot.indexOf('async function stream('),pilot.indexOf('async function pollAndroidGPS(')),ctx);
 assert.equal(await ctx.stream(live,true),true);
 assert.deepEqual(ops,['flush']);
 ctx.window.mwAndroid.send=async()=>({active:false});
 assert.equal(await ctx.stream(live,true),false);
});
test('Native location fixes are ignored after a trip change',async()=>{
 let resolve;
 const s={native:true,token:key,id:'ride'};
 const ctx={sharing:s,document:{hidden:false},window:{mwAndroid:{send:()=>new Promise(r=>resolve=r)}}};
 vm.runInNewContext(pilot.slice(pilot.indexOf('async function pollAndroidGPS('),pilot.indexOf('async function startLiveNavigation(')),ctx);
 const pending=ctx.pollAndroidGPS(s);
 ctx.sharing=null;resolve({active:true,time:Date.now(),lat:6.95,lon:126.2});
 await pending;
 assert.equal(s.fix,undefined);
});
