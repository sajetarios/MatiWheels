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
test('Warm resume only updates idle screens and rechecks for rides after the network response',async()=>{
 let now=0,updated=0,requests=0,midRequest=()=>{},onChange;
 const context={window:{mwAndroid:{}},Date:{now:()=>now},lastInteraction:0,
  document:{hidden:false,addEventListener(_,cb){onChange=cb},querySelector:s=>s.startsWith('meta')?{content:'0.55'}:null},
  location:{reload(){updated++}},navigator:{onLine:true},AbortSignal,
  t:{approved:true},sharing:null,busy:false,callInFlight:null,editingApplication:false,draft:null,destDraft:null,pickupNoteValue:'',
  async fetch(path,options){requests++;assert.equal(path,'/release.json');assert.equal(options.cache,'no-store');midRequest();return {ok:true,json:async()=>({version:'0.56'})}}
 };
 vm.runInNewContext(pilot.slice(pilot.indexOf('// Android normally loads')),context);
 async function resume(){
  now++;context.document.hidden=true;await onChange();
  now+=61000;context.document.hidden=false;await onChange();
 }
 context.t.trip={};await resume();assert.equal(requests,0);
 context.t.trip=null;context.draft=[6,126];await resume();assert.equal(requests,0);
 context.draft=null;midRequest=()=>{context.t.trip={}};await resume();assert.equal(updated,0);
 context.t.trip=null;midRequest=()=>{};await resume();assert.equal(updated,1);
});
test('Android installer needs a recent successful idle session, including after download',()=>{
 for(const role of ['driver','passenger']){
  const ctx={window:{mwAndroid:{}},Date:{now:()=>100000},lastInteraction:0,lastAccountRead:95000,
   token:key,t:{role,approved:true},navigator:{onLine:true},document:{addEventListener(){},querySelector(){return null}},
   syncFailures:0,busy:false,callInFlight:null,sharing:null,matchingStarting:false,editingApplication:false,
   draft:null,gpsPin:null,destDraft:null,pickupNoteValue:''};
  vm.runInNewContext(pilot.slice(pilot.indexOf('// Android normally loads')),ctx);
  const safe=ctx.window.mwAndroid.canUpdate;
  assert.equal(safe(),true);
  for(const blocked of [{token:''},{lastAccountRead:1},{syncFailures:1},{busy:true},{sharing:{}},{matchingStarting:true},
   {draft:{}},{destDraft:{}},{lastInteraction:99000},{t:{approved:false}},{t:{approved:true,online:true}},
   {t:{approved:true,trip:{s:3}}},{document:{hidden:true}},{document:{querySelector:()=>true}}]){
   const original={...ctx}; Object.assign(ctx,blocked);assert.equal(safe(),false,JSON.stringify(blocked));Object.assign(ctx,original);
  }
 }
});

test('driver shift tracking only activates on a capable signed-in host',async()=>{
 const {api,sent,reply}=host('driver');
 api.bind('driver',key);
 assert.ok(!api.shifts);
 reply(sent[0],{shifts:true});
 await Promise.resolve();
 assert.equal(api.shifts,true);
 const start=api.send('shiftOn','driver',key);
 assert.equal(sent[1].op,'shiftOn');
 reply(sent[1],{});
 await start;
 api.logout('driver',key);
 reply(sent[2],{});
 assert.equal(api.shifts,false);
});
