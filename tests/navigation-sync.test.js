import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../web/pilot.js',import.meta.url),'utf8');
const routing=source.slice(source.indexOf('async function requestRouting('),source.indexOf('let lastInteraction='));
const uploading=source.slice(source.indexOf('function movingFix('),source.indexOf('async function startLiveNavigation('));

function fixture(){
 const now=Date.now(),events=[],pending=[];
 const session={id:'test-ride',token:'test-session',sid:'test-share',started:true,last:0,sent:0,
  fix:{pos:[6.95,126.21],time:now,accuracy:5,speed:5}};
 const context=vm.createContext({Date,Math,Number,Promise,Error,document:{hidden:false},driver:true,
  token:'test-session',t:{trip:{id:'test-ride',s:2}},sharing:session,liveMsg:'',
  sendLive:async(s,op,details)=>{
   events.push({op,...details});
   await new Promise((resolve,reject)=>pending.push({resolve,reject}));
  },
  fetch:async(url,options)=>{
   events.push(JSON.parse(options.body));
   return {ok:true,redirected:false,headers:{get:()=> 'application/json'},json:async()=>({routing:{status:'ready'}})};
  },renderLive:()=>{},stopSharing:()=>{context.sharing=null;}});
 vm.runInContext(routing+'\n'+uploading+'\nglobalThis.run={stream,requestRouting};',context);
 return {now,events,pending,session,context,run:context.run};
}
async function settle(){for(let i=0;i<12;i++)await Promise.resolve();}
const request={op:'route',id:'test-ride',s:2,reason:'off-route',consent:true};

test('rerouting waits for an earlier GPS upload then sends the newest fix without the sharing cadence delay',async()=>{
 const f=fixture();
 const earlier=f.run.stream(f.session);
 f.session.fix={pos:[6.9503,126.2102],time:f.now+1,accuracy:5,speed:5};
 const routing=f.run.requestRouting(request);
 await settle();
 assert.equal(f.events.length,1,'No route can use the in-flight, older position');
 f.pending.shift().resolve();
 await earlier;await settle();
 assert.equal(f.events.length,2);
 assert.equal(f.events[1].op,'liveFix');
 assert.equal(f.events[1].time,f.now+1);
 assert.equal(f.events[1].pos[0],6.9503);
 f.pending.shift().resolve();
 await routing;
 assert.deepEqual(f.events.map(x=>x.op),['liveFix','liveFix','route']);
 assert.equal(f.session.sent,f.now+1);
});

test('stopping GPS during a pending upload cancels the subsequent route request',async()=>{
 const f=fixture(),routing=f.run.requestRouting(request);
 f.context.sharing=null;
 f.pending.shift().resolve();
 await assert.rejects(routing,/Trip changed/);
 assert.deepEqual(f.events.map(x=>x.op),['liveFix']);
});

test('a failed current GPS upload waits briefly and recovers without a provider failure',async()=>{
 const f=fixture(),routing=f.run.requestRouting(request);
 f.pending.shift().reject(Error('Synthetic network interruption'));
 const waiting=await routing;
 assert.equal(waiting.routing.status,'waiting');
 assert.equal(waiting.routing.reason,'fresh-gps-required');
 assert.equal(waiting.routing.retryAfterMs,2000);
 assert.deepEqual(f.events.map(x=>x.op),['liveFix']);
 assert.equal(f.session.sent,0);
 const recovered=f.run.requestRouting(request);
 f.pending.shift().resolve();
 await recovered;
 assert.deepEqual(f.events.map(x=>x.op),['liveFix','liveFix','route']);
});

test('an aborted route request is not sent after its GPS upload completes',async()=>{
 const f=fixture(),signal={aborted:false},routing=f.run.requestRouting(request,{signal});
 signal.aborted=true;
 f.pending.shift().resolve();
 await assert.rejects(routing,/Trip changed/);
 assert.deepEqual(f.events.map(x=>x.op),['liveFix']);
});

test('only precise moving fixes use the shorter GPS interval',async()=>{
 const f=fixture(),s=f.session;
 s.last=f.now-2200;
 s.fix.accuracy=30;
 assert.equal(await f.run.stream(s),false);
 s.fix.accuracy=5;
 const sending=f.run.stream(s);
 assert.equal(f.events.length,1);
 s.fix={...s.fix,accuracy:9,time:f.now+1};
 f.pending.shift().resolve({acceptedAt:f.now});
 await sending;
 assert.match(f.context.liveMsg,/±9 m/);
 assert.equal(s.sent,f.now);
});
