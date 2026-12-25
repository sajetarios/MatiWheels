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
async function uploadWebFix(motion={}){
 const now=Date.now(),requests=[];
 const fix={pos:[6.95,126.21],time:now,accuracy:9,...motion};
 const live={id:'synthetic-ride',sid:'a'.repeat(32),token:key,started:true,last:0,sent:0,fix};
 const ctx=vm.createContext({sharing:live,liveMsg:'',AbortSignal,Date:{now:()=>now},
  forApp:payload=>({...payload,role:'driver'}),renderLive(){},
  async fetch(url,options){
   requests.push({url,body:JSON.parse(options.body)});
   return {ok:true,redirected:false,headers:{get:()=> 'application/json'},json:async()=>({})};
  }});
 // Exercise the production uploader and HTTP serializer together, not a
 // duplicate payload builder. The original observation remains untouched.
 vm.runInContext(pilot.slice(pilot.indexOf('async function sendLive('),pilot.indexOf('function stopSharing('))+
  pilot.slice(pilot.indexOf('function movingFix('),pilot.indexOf('async function pollAndroidGPS(')),ctx);
 assert.equal(await ctx.stream(live,true),true);
 assert.equal(requests.length,1);
 assert.equal(requests[0].url,'/api/pilot');
 assert.equal(live.sent,fix.time);
 assert.equal(live.fix,fix);
 return {fix,payload:requests[0].body};
}
test('PWA live uploads preserve measured motion including stopped speed and north heading',async()=>{
 for(const motion of [{speed:0,heading:0},{speed:0.4,heading:270},{speed:8.25,heading:359.96},
  {speed:45},{heading:90}]){
  const {fix,payload}=await uploadWebFix(motion);
  assert.deepEqual(payload,{op:'liveFix',id:'synthetic-ride',sid:'a'.repeat(32),role:'driver',
   pos:fix.pos,time:fix.time,accuracy:fix.accuracy,...motion});
 }
});
test('PWA live uploads omit unavailable or invalid optional motion without inventing a zero',async()=>{
 for(const motion of [{},{speed:null,heading:null},{speed:NaN,heading:NaN},
  {speed:Infinity,heading:Infinity},{speed:-1,heading:-1},{speed:45.01,heading:360},
  {speed:'4',heading:'90'}]){
  const {fix,payload}=await uploadWebFix(motion);
  assert.equal(Object.hasOwn(payload,'speed'),false);
  assert.equal(Object.hasOwn(payload,'heading'),false);
  assert.deepEqual(payload.pos,fix.pos);
  assert.equal(payload.time,fix.time);
  assert.equal(payload.accuracy,fix.accuracy);
 }
});
function qualityFixture(){
 let now=Date.now(),serverWeak=false;
 const previous={pos:[6.95,126.21],time:now-9000,accuracy:5,speed:0};
 const session={id:'synthetic-ride',sid:'a'.repeat(32),started:true,last:now-9000,
  sent:previous.time,fix:previous,delivered:previous};
 const requests=[];
 const ctx=vm.createContext({s:session,sharing:session,Date:{now:()=>now},liveMsg:'',
  inside:()=>true,renderLive(){},refreshLive(){},
  sendLive(s,op,payload){return new Promise(resolve=>requests.push({op,payload,
   finish(){serverWeak=op==='liveCheck';resolve({});}}));}});
 const acceptStart=pilot.indexOf('  const accept=p=>{');
 vm.runInContext(pilot.slice(pilot.indexOf('function movingFix('),pilot.indexOf('async function pollAndroidGPS('))+
  pilot.slice(acceptStart,pilot.indexOf('  const failed=e=>{',acceptStart))+'\nglobalThis.acceptFix=accept;',ctx);
 return {ctx,session,requests,get serverWeak(){return serverWeak;},
  observe(accuracy,advance=0){now+=advance;ctx.acceptFix({coords:{latitude:6.95,longitude:126.21,accuracy,speed:0},timestamp:now});return now;},
  async settle(){for(let i=0;i<12;i++)await Promise.resolve();},
  close(){ctx.sharing=null;for(const request of requests)request.finish();}};
}
test('a held weak-GPS report completes before the recovered observation is uploaded',async()=>{
 const f=qualityFixture();
 try{
  const weakAt=f.observe(150);
  const recoveredAt=f.observe(5,1000);
  assert.equal(f.requests.length,1,'A recovery must not overtake the pending weak report');
  assert.equal(f.requests[0].op,'liveCheck');
  assert.equal(f.requests[0].payload.qualityTime,weakAt);
  f.requests[0].finish();await f.settle();
  assert.equal(f.requests.length,2);
  assert.equal(f.requests[1].op,'liveFix');
  assert.equal(f.requests[1].payload.time,recoveredAt);
  f.requests[1].finish();await f.settle();
  assert.equal(f.serverWeak,false);
  assert.equal(f.session.weakReported,false);
  assert.equal(f.session.sent,recoveredAt);
 }finally{f.close();}
});
test('weak GPS is ordered after an in-flight fix and before a newer recovery',async()=>{
 const f=qualityFixture();
 try{
  f.observe(5,7000);
  const weakAt=f.observe(150,1000);
  const recoveredAt=f.observe(5,1000);
  assert.deepEqual(f.requests.map(r=>r.op),['liveFix']);
  f.requests[0].finish();await f.settle();
  assert.deepEqual(f.requests.map(r=>r.op),['liveFix','liveCheck']);
  assert.equal(f.requests[1].payload.qualityTime,weakAt);
  f.requests[1].finish();await f.settle();
  assert.deepEqual(f.requests.map(r=>r.op),['liveFix','liveCheck','liveFix']);
  assert.equal(f.requests[2].payload.time,recoveredAt);
  f.requests[2].finish();await f.settle();
  assert.equal(f.serverWeak,false);
 }finally{f.close();}
});
test('stopping sharing cancels a recovery waiting behind a weak-GPS report',async()=>{
 const f=qualityFixture();
 try{
  f.observe(150);f.observe(5,1000);
  f.ctx.sharing=null;
  f.requests[0].finish();await f.settle();
  assert.deepEqual(f.requests.map(r=>r.op),['liveCheck']);
 }finally{f.close();}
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
