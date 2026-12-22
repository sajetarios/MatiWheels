import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../web/streets.js',import.meta.url),'utf8');
const start=source.indexOf(' function acceptRouting(');
const end=source.indexOf(' async function switchRoute(',start);
assert.ok(start>=0&&end>start,'exercise the actual client route acceptance function');

function harness(){
 const context=vm.createContext({});
 vm.runInContext(source+`\n
  var now=2000000;Date.now=()=>now;
  var tripInfo={id:'synthetic-trip',s:4},road=null,routingState=null,request=null;
  var requireRoutePolicy=false,retiredRouteAt=-Infinity,retiredRouteRevision=null;
  var routeInitialized=false,wrongWayCount=0,spokenCues=new Set(),lastSpeechAt=-Infinity;
  var nextRequestAt=0,lastRequest=0,routeSerial=0,leg='synthetic-trip:4',failures=0,message='';
  var gps=null,gpsAccuracy=Infinity,fixExpiresAt=0,cameraViewport=null,following=false,speechStops=0;
  var stage={querySelector:()=>null},document={createElement:()=>({remove(){}})};
  function stopSpeech(){speechStops++}
  function routingMessage(state){return state.reason||''}
  ${source.slice(start,end)}
 `,context);
 return context;
}

function route(at=2000000,revision='initial'){
 return {status:'ready',tripId:'synthetic-trip',stage:4,provider:'tomtom',routePolicyVersion:1,
  generatedAt:at,freshUntil:at+90000,expiresAt:at+600000,revision,trafficAware:false,
  route:{code:'Ok',routes:[{distance:1000,duration:240,
   geometry:{coordinates:[[126.21,6.95],[126.215,6.95]]},
   legs:[{steps:[
    {distance:1000,duration:240,maneuver:{type:'depart',location:[126.21,6.95]}},
    {distance:0,duration:0,maneuver:{type:'arrive',location:[126.215,6.95]}}
   ]}]}]}};
}

for(const reason of ['route-refresh-required','no-valid-route'])test(reason+' retires reviewed routes and rejects reordered responses',()=>{
 const h=harness(),first=route();
 assert.equal(h.acceptRouting(first),true);
 h.now+=2000;
 const retired={status:'waiting',tripId:'synthetic-trip',stage:4,route:null,reason,invalidatedAt:h.now};
 const speechBefore=h.speechStops;
 assert.equal(h.acceptRouting(retired),false);
 assert.equal(h.road,null);
 assert.ok(h.speechStops>speechBefore);
 for(const replay of [first,{...first,routePolicyVersion:undefined},route(h.now-1,'older-unseen'),route(h.now,'same-generation')]){
  assert.equal(h.acceptRouting(replay),false);
  assert.equal(h.road,null,'an out-of-order response cannot restore prohibited geometry');
 }
 h.now+=1000;
 const checked=route(h.now,'freshly-checked');
 assert.equal(h.acceptRouting(checked),true);
 assert.equal(h.road.revision,'freshly-checked');
 assert.equal(h.acceptRouting(retired),true,'an older invalidation cannot discard a newer checked route');
 assert.equal(h.road.revision,'freshly-checked');
});

test('temporary provider interruption retains valid directions and wrong-trip messages cannot retire them',()=>{
 const h=harness();
 h.acceptRouting(route());
 h.acceptRouting({status:'unavailable',tripId:'synthetic-trip',stage:4,reason:'provider-timeout'});
 assert.equal(h.road.revision,'initial');
 assert.equal(h.requireRoutePolicy,false);
 assert.equal(h.acceptRouting({status:'waiting',tripId:'another-trip',stage:4,reason:'no-valid-route',invalidatedAt:h.now+1000}),false);
 assert.equal(h.road.revision,'initial');
 assert.equal(h.requireRoutePolicy,false);
});
