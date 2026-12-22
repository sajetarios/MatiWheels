import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import { normalizeORS, normalizeGeoapify, normalizeValhalla } from '../cloud/routing.js';

const source=readFileSync(new URL('../web/streets.js',import.meta.url),'utf8');
const context=vm.createContext({});
vm.runInContext(source+'\nglobalThis.nav = mwNavigation;',context);
const nav=context.nav;
const routeData=()=>({code:'Ok',routes:[{
 distance:1000,duration:240,
 geometry:{coordinates:[[126.21,6.95],[126.215,6.95],[126.215,6.954]]},
 legs:[{steps:[
  {name:'First Road',distance:500,duration:120,maneuver:{type:'depart',location:[126.21,6.95]}},
  {name:'Second Road',distance:500,duration:120,maneuver:{type:'turn',modifier:'left',location:[126.215,6.95]}},
  {name:'',distance:0,duration:0,maneuver:{type:'arrive',location:[126.215,6.954]}}
 ]}]
}]});

test('Android and browser use identical navigation code and styles',()=>{
 assert.equal(source,readFileSync(new URL('../assets/streets.js',import.meta.url),'utf8'));
 assert.equal(readFileSync(new URL('../web/map.css',import.meta.url),'utf8'),readFileSync(new URL('../assets/map.css',import.meta.url),'utf8'));
});
test('route parser converts longitude/latitude and validates provider responses',()=>{
 const route=nav.parse(routeData());
 assert.equal(route.points[0][0],6.95);
 assert.equal(route.points[0][1],126.21);
 for(const data of [{code:'NoRoute'}, {code:'Ok',routes:[]}, {...routeData(),code:'NoSegment'}, {routes:routeData().routes}]){
  assert.throws(()=>nav.parse(data));
 }
 const malformed=routeData();
 malformed.routes[0].geometry.coordinates[0]=[Infinity,6.95];
 assert.throws(()=>nav.parse(malformed));
 const broken=routeData();
 delete broken.routes[0].legs[0].steps[0].maneuver;
 assert.throws(()=>nav.parse(broken));
});
test('next-turn distance belongs to the next maneuver, not the completed turn',()=>{
 const route=nav.parse(routeData());
 let guide=nav.guidance(route);
 assert.equal(guide.text,'Turn left onto Second Road');
 assert.equal(guide.nextDistance,500);
 route.progress=route.length*.4;
 guide=nav.guidance(route);
 assert.equal(guide.nextDistance,100);
 assert.equal(guide.remaining,600);
 assert.equal(guide.duration,144);
 route.progress=route.length*.6;
 guide=nav.guidance(route);
 assert.equal(guide.text,'Continue on Second Road');
 assert.equal(guide.nextDistance,400);
 assert.equal(guide.remaining,400);
 route.progress=route.length;
 guide=nav.guidance(route);
 assert.equal(guide.kind,'arrive');
 assert.equal(guide.remaining,0);
});
test('route matching measures distance to the segment, not just vertices',()=>{
 const route=nav.parse(routeData());
 const midway=nav.project(route,[6.95,126.2125]);
 assert.ok(midway.away<.1);
 assert.ok(midway.along>250&&midway.along<290);
 const off=nav.project(route,[6.951,126.2125]);
 assert.ok(off.away>100&&off.away<115);
 const limited=nav.project(route,[6.95,126.214],0,100);
 assert.ok(limited.along<=100.001);
 const bounded=nav.project(route,[6.95,126.21],200,300);
 assert.ok(bounded.along>=199.99);
});
test('remaining ETA uses remaining step durations on roads with different speeds',()=>{
 const data=routeData(),raw=data.routes[0];
 raw.duration=360;
 raw.legs[0].steps[0].duration=300;
 raw.legs[0].steps[1].duration=60;
 const route=nav.parse(data);
 route.progress=route.length*.6;
 assert.equal(nav.guidance(route).duration,48);
});
test('already at the stop is a valid zero-distance route, without NaN estimates',()=>{
 const data=routeData(),route=data.routes[0];
 route.distance=0;route.duration=0;
 route.geometry.coordinates=[[126.21,6.95],[126.21,6.95]];
 route.legs[0].steps=[
  {distance:0,duration:0,maneuver:{type:'depart',location:[126.21,6.95]}},
  {distance:0,duration:0,maneuver:{type:'arrive',location:[126.21,6.95]}}
 ];
 const guide=nav.guidance(nav.parse(data));
 assert.equal(guide.remaining,0);
 assert.equal(guide.duration,0);
 assert.equal(guide.kind,'arrive');
});
test('roundabouts, sharp turns, ramps and unnamed streets have readable directions',()=>{
 assert.equal(nav.instruction({type:'roundabout',exit:3,name:'Bay Road'}).text,'At the roundabout, take exit 3 onto Bay Road');
 assert.equal(nav.instruction({type:'turn',modifier:'uturn'}).kind,'uturn');
 assert.equal(nav.instruction({type:'turn',modifier:'sharp right'}).text,'Turn sharply right');
 assert.equal(nav.instruction({type:'fork',modifier:'slight left',name:'Market Road'}).text,'Keep left onto Market Road');
 assert.equal(nav.instruction({type:'off ramp',modifier:'right',name:'Terminal Road'}).text,'Take the exit on the right onto Terminal Road');
 assert.equal(nav.instruction({type:'unrecognized',modifier:'left'}).text,'Turn left');
});
test('spoken turns require explicit voice activation and a current accurate active route',()=>{
 const ready={enabled:true,stage:2,hasGps:true,accuracy:15,fixExpiresAt:30000,
  now:10000,routeReady:true,offRoute:0,routing:false,hidden:false,offline:false};
 assert.equal(nav.voiceEligible(ready),true);
 assert.equal(nav.voiceEligible({...ready,accuracy:35}),true);
 assert.equal(nav.voiceEligible({...ready,stage:4}),true);
 for(const change of [
  {enabled:false},{enabled:undefined},{stage:0},{stage:1},{stage:3},{stage:5},
  {hasGps:false},{accuracy:36},{accuracy:60},{accuracy:61},{accuracy:-1},{accuracy:Infinity},{accuracy:NaN},
  {fixExpiresAt:10000},{fixExpiresAt:9999},{now:NaN},
  {routeReady:false},{offRoute:1},{offRoute:2},{routing:true},
  {hidden:true},{offline:true},
 ]) assert.equal(nav.voiceEligible({...ready,...change}),false,JSON.stringify(change));
});
test('spoken prompts use actual turn distance and a stable key within a distance band',()=>{
 const left={index:2,kind:'left',text:'Turn left onto Bay Road',nextDistance:50,remaining:900};
 const cue=nav.voiceCue(left);
 assert.ok(cue&&cue.key&&cue.text);
 assert.match(cue.text,/50 met(?:re|er)s/i);
 assert.match(cue.text,/turn left onto Bay Road/i);
 assert.equal(nav.voiceCue({...left,nextDistance:60}).key,cue.key);
 assert.notEqual(nav.voiceCue({...left,nextDistance:20}).key,cue.key);
 assert.notEqual(nav.voiceCue({...left,index:3}).key,cue.key);
 const farther=nav.voiceCue({...left,nextDistance:1500});
 assert.match(farther.text,/1\.5 kilomet(?:re|er)s/i);
 assert.doesNotMatch(farther.text,/1500 kilomet/i);
});
test('approaching a turn creates a new cue without repeating each GPS sample',()=>{
 const base={index:0,kind:'right',text:'Turn right',remaining:1500};
 const distances=[1000,500,200,50,15];
 const keys=distances.map(nextDistance=>nav.voiceCue({...base,nextDistance}).key);
 assert.equal(new Set(keys).size,distances.length);
 const one=nav.voiceCue({...base,nextDistance:190});
 const two=nav.voiceCue({...base,nextDistance:185});
 assert.equal(one.key,two.key);
});
test('invalid or unavailable directions never produce a spoken route prompt',()=>{
 const base={index:0,kind:'left',text:'Turn left',nextDistance:50,remaining:300};
 assert.equal(nav.voiceCue(null),null);
 for(const nextDistance of [NaN,Infinity,-1]){
  assert.equal(nav.voiceCue({...base,nextDistance}),null);
 }
});
test('a final road segment is spoken as continuing now, not after its remaining distance',()=>{
 const route=nav.parse(routeData());
 route.progress=route.length*.6;
 const cue=nav.voiceCue(nav.guidance(route));
 assert.match(cue.text,/^Continue on Second Road for 400 met(?:re|er)s\./i);
 assert.doesNotMatch(cue.text,/^In /);
});

test('connected step geometry preserves bends missing from a straight overview',()=>{
 const data=routeData(), row=data.routes[0];
 const [start,bend,end]=row.geometry.coordinates;
 row.geometry.coordinates=[start,end];
 const steps=row.legs[0].steps;
 steps[0].geometry={coordinates:[start,bend]};
 steps[1].geometry={coordinates:[bend,end]};
 steps[2].geometry={coordinates:[end,end]};
 const route=nav.parse(data);
 assert.equal(route.points.length,3);
 assert.equal(nav.project(route,[bend[1],bend[0]]).away,0);
 steps[1].geometry.coordinates=[start,end];
 assert.throws(()=>nav.parse(data),/Disconnected/);
});

test('remaining time follows the physical maneuver when step and geometry lengths differ',()=>{
 const data=routeData(),row=data.routes[0];
 const [start,turn,end]=row.geometry.coordinates;
 const steps=row.legs[0].steps;
 steps[0].geometry={coordinates:[start,turn]};
 steps[1].geometry={coordinates:[turn,end]};
 steps[2].geometry={coordinates:[end]};
 steps[0].distance=200;
 steps[0].duration=60;
 steps[1].distance=800;
 steps[1].duration=180;
 const route=nav.parse(data);
 route.progress=route.cumulative[1]+(route.length-route.cumulative[1])/2;
 assert.ok(Math.abs(nav.guidance(route).duration-90)<1e-6);
 assert.ok(Math.abs(nav.guidance(route).remaining-400)<1e-6);
});

test('provider guidance stays intact while retaining maneuver icons',()=>{
 const data=routeData();
 data.routes[0].legs[0].steps[1].instruction='Bear left toward Mati Public Market.';
 const route=nav.parse(data);
 assert.equal(nav.guidance(route).text,'Bear left toward Mati Public Market.');
 assert.equal(nav.guidance(route).kind,'left');
});

test('shared routing rejects expired, malformed and cross-trip snapshots',()=>{
 const now=2000000,trip={id:'ride-a',s:2};
 const base={status:'ready',tripId:trip.id,stage:trip.s,provider:'tomtom',trafficAware:true,
  trafficDelaySeconds:30,route:routeData(),revision:1,generatedAt:now-10000,
  freshUntil:now+80000,expiresAt:now+590000};
 const route=nav.snapshot(base,now,trip);
 assert.equal(route.provider,'tomtom');
 assert.equal(route.trafficAware,true);
 assert.equal(route.trafficDelaySeconds,30);
 assert.equal(route.duration,240,'Traffic delay is already in the provider duration');
 for(const change of [{status:'waiting'},{provider:'demo'},{provider:'constructor'},{tripId:'ride-b'},{stage:4},
  {expiresAt:now},{generatedAt:now+6000},{freshUntil:0},{revision:null},
  {expiresAt:now+700000},{generatedAt:NaN}]){
  assert.equal(nav.snapshot({...base,...change},now,trip),null,JSON.stringify(change));
 }
 assert.equal(nav.snapshot({...base,provider:'osrm'},now,trip).trafficAware,false);
 assert.equal(nav.snapshot({...base,freshUntil:now-1},now,trip).trafficAware,true,
  'Staleness remains distinct from provider capability and is rendered using freshUntil');
});

test('all server routing providers can supply directions without inventing live traffic',()=>{
 const now=2000000;
 for(const [provider,name] of Object.entries({ors:'OpenRouteService',geoapify:'Geoapify',valhalla:'Valhalla',osrm:'OSRM'})){
  const route=nav.snapshot({status:'ready',provider,trafficAware:true,trafficDelaySeconds:30,
   route:routeData(),revision:provider,generatedAt:now-1000,freshUntil:now+89000,expiresAt:now+599000},now);
  assert.ok(route,provider+' route should be accepted');
  assert.equal(nav.guidance(route).text,'Turn left onto Second Road');
  assert.equal(route.trafficAware,false);
  const indicator=nav.trafficIndicator(route,now,false,false);
  assert.equal(indicator.text,name+' road estimate · No live traffic');
  assert.equal(indicator.fresh,false);
 }
});

test('route traffic clips passed sections, rejects malformed data and distinguishes unknown or stale readings',()=>{
 const now=2000000,base={status:'ready',provider:'tomtom',trafficAware:true,trafficDelaySeconds:30,
  route:routeData(),revision:'traffic-test',generatedAt:now-1000,freshUntil:now+89000,expiresAt:now+599000,
  trafficSections:[{startPointIndex:0,endPointIndex:1,magnitudeOfDelay:2},{startPointIndex:1,endPointIndex:2,magnitudeOfDelay:3}]};
 const road=nav.snapshot(base,now);
 assert.equal(nav.trafficIndicator(road,now,false,false).state,'major');
 assert.equal(nav.remainingTraffic(road).length,2);
 road.progress=road.cumulative[1]+(road.length-road.cumulative[1])/2;
 const visible=nav.remainingTraffic(road);
 assert.equal(visible.length,1);
 assert.equal(visible[0].magnitude,3);
 assert.ok(visible[0].points[0][0]>6.95&&visible[0].points[0][0]<6.954);
 assert.equal(nav.trafficIndicator(road,now+90000,false,false).fresh,false);
 assert.equal(nav.trafficIndicator(road,now,true,false).fresh,false);
 const unknown=nav.snapshot({...base,trafficDelaySeconds:null,trafficSections:null},now);
 assert.equal(nav.trafficIndicator(unknown,now,false,false).state,'unknown');
 assert.match(nav.trafficIndicator(unknown,now,false,false).text,/unavailable/);
 const clear=nav.snapshot({...base,trafficDelaySeconds:0,trafficSections:[]},now);
 assert.match(nav.trafficIndicator(clear,now,false,false).text,/No reported delay/);
 const invalid=nav.snapshot({...base,trafficSections:[{startPointIndex:0,endPointIndex:99,magnitudeOfDelay:2}]},now);
 assert.equal(invalid.traffic,null);
 assert.equal(nav.remainingTraffic(invalid).length,0);
 assert.equal(nav.trafficIndicator(nav.snapshot({...base,provider:'osrm'},now),now,false,false).fresh,false);
});

test('route-wide delay levels do not fabricate street incidents or imply clear roads without coverage',()=>{
 const now=2000000
 const sample=(trafficDelaySeconds,trafficSections=[])=>nav.snapshot({
  status:'ready',provider:'tomtom',trafficAware:true,trafficDelaySeconds,trafficSections,
  route:routeData(),revision:1,generatedAt:now-1000,freshUntil:now+89000,expiresAt:now+599000
 },now)
 const flow=road=>nav.trafficIndicator(road,now,false,true)
 assert.equal(flow(sample(0)).state,'unknown')
 assert.equal(flow(sample(0)).label,'No reported delay')
 assert.equal(flow(sample(0,null)).state,'unknown')
 assert.equal(flow(sample(0,null)).label,'No reported delay')
 assert.equal(flow(sample(null,null)).label,'Traffic unavailable')
 assert.equal(flow(sample(60)).state,'minor')
 const delayed=sample(360)
 assert.equal(flow(delayed).label,'Heavy traffic')
 assert.equal(nav.remainingTraffic(delayed).length,0)
 assert.equal(flow({...sample(130),duration:1000}).state,'moderate')
 assert.equal(flow(sample(130)).state,'major')
 const closure=sample(0,[{startPointIndex:1,endPointIndex:2,magnitudeOfDelay:4}])
 assert.equal(flow(closure).state,'major')
 assert.match(flow(closure).label,/Closure/)
 assert.equal(flow({...closure,offRoute:2}).state,'pending')
 assert.equal(nav.trafficIndicator(closure,now,true,false).state,'stale')
})

test('zero route delay never establishes free-flow coverage on streets without observed segments',()=>{
 const now=2000000
 const base={status:'ready',provider:'tomtom',trafficAware:true,trafficSource:'live',trafficDelaySeconds:0,
  route:routeData(),revision:1,generatedAt:now-1000,freshUntil:now+89000,expiresAt:now+599000}
 for(const trafficSections of [[],null,undefined]){
  const road=nav.snapshot({...base,trafficSections},now)
  const status=nav.trafficIndicator(road,now,false,false)
  assert.equal(status.state,'unknown')
  assert.equal(status.label,'No reported delay')
  assert.equal(status.fresh,true,'the route summary can be current while street coverage is unknown')
  assert.equal(nav.remainingTraffic(road).length,0)
 }
 const road=nav.snapshot({...base,trafficSections:[{startPointIndex:0,endPointIndex:1,magnitudeOfDelay:0}]},now)
 assert.equal(nav.trafficIndicator(road,now,false,false).state,'unknown','unknown incident magnitude is not free flow')
 road.progress=road.length
 assert.equal(nav.trafficIndicator(road,now,false,false).state,'unknown','passing the last incident does not verify remaining roads')
})

test('deviation requests a route update without claiming a stale traffic feed',()=>{
 const now=2000000,road=nav.snapshot({status:'ready',provider:'tomtom',trafficAware:true,
  trafficDelaySeconds:0,trafficSections:[],route:routeData(),revision:1,
  generatedAt:now-1000,freshUntil:now+89000,expiresAt:now+599000},now);
 road.offRoute=2;
 const waiting=nav.trafficIndicator(road,now,false,false);
 assert.equal(waiting.state,'pending');
 assert.equal(waiting.label,'Route update pending');
 assert.equal(waiting.fresh,false,'Traffic from the old road cannot describe the new position');
 assert.match(waiting.text,/Off route/);
 assert.doesNotMatch(waiting.text,/stale|Traffic update pending/);
 const loading=nav.trafficIndicator(road,now,false,false,true);
 assert.equal(loading.label,'Updating route');
 assert.match(loading.text,/Finding a road route/);
 assert.equal(nav.trafficIndicator(road,now,true,false).text,'Traffic unavailable offline');
 road.offRoute=0;
 assert.equal(nav.trafficIndicator(road,now+90000,false,false).state,'stale');
});

test('automatic route recovery stays bounded after repeated failures and honors server throttles',()=>{
 const now=2000000,base={now,lastRequest:now,nextRequestAt:now+30000,reason:'off-route'};
 assert.equal(nav.retryDelay(base),30000,'GPS updates cannot send requests faster than the route gap');
 assert.equal(nav.retryDelay({...base,reason:'refresh'}),90000,'Traffic refresh retains its longer interval');
 assert.equal(nav.retryDelay({...base,failures:1}),60000);
 assert.equal(nav.retryDelay({...base,failures:2}),120000);
 const third=nav.retryDelay({...base,failures:3});
 assert.equal(third,240000,'Three transient failures must leave a scheduled recovery');
 assert.equal(nav.retryDelay({...base,failures:3,now:now+third}),0,'Recovery becomes due without a manual reset');
 for(const failures of [4,10,1000]){
  assert.equal(nav.retryDelay({...base,failures}),300000,'Continued failures use a five-minute maximum backoff');
  assert.equal(nav.retryDelay({...base,failures,nextRequestAt:now+3600000}),3600000,'A server cooldown takes precedence');
 }
 assert.equal(nav.retryDelay({...base,failures:4,waiting:true,nextRequestAt:now+2000}),3000,
  'A queued request can resume at the short deviation gap without ignoring a server cooldown');
 assert.equal(nav.retryDelay({...base,failures:4,waiting:true,nextRequestAt:now+600000}),600000);
 assert.equal(nav.retryDelay({...base,lastRequest:-Infinity,nextRequestAt:0}),0);
 assert.equal(nav.retryDelay({...base,now:now+30000,nextRequestAt:now+45000}),15000,
  'A later polling deadline still leaves a bounded wait when an earlier timer wakes');
 assert.equal(nav.retryDelay({...base,now:now+45000,nextRequestAt:now+45000}),0);
});

test('a retained route does not turn a failed provider request into a successful refresh',()=>{
 for(const reason of ['provider-retry-compact','provider-timeout','provider-unavailable','provider-cooldown']){
  assert.equal(nav.requestOutcome({status:'ready',reason},true),'retry',reason);
  assert.equal(nav.requestOutcome({status:'unavailable',reason},false),'retry',reason);
 }
 for(const reason of ['route-pending','request-throttled']){
  assert.equal(nav.requestOutcome({status:'ready',reason},true),'waiting',reason);
  assert.equal(nav.requestOutcome({status:'waiting',reason},false),'waiting',reason);
 }
 for(const reason of [undefined,'traffic-aware','fallback-no-live-traffic']){
  assert.equal(nav.requestOutcome({status:'ready',reason},true),'ready');
  assert.equal(nav.requestOutcome({status:'ready',reason},false),'unavailable',
   'A reported success still needs a valid route');
 }
 for(const reason of ['provider-configuration-required','free-limit-protected','routing-disabled']){
  assert.equal(nav.requestOutcome({status:'ready',reason},true),'unavailable',reason);
 }
});

test('camera can preview the actual street direction at rest but not off route',()=>{
 const r=nav.parse(routeData())
 assert.ok(Math.abs(nav.roadBearing(r,r.points[0])-90)<1)
 r.progress=r.cumulative[1]+1
 assert.ok(Math.abs(nav.roadBearing(r,r.points[1]))<1)
 assert.equal(nav.roadBearing(r,r.points[0]),null)
 r.offRoute=1
 assert.equal(nav.roadBearing(r,r.points[1]),null)
 r.offRoute=0;r.progress=r.length
 assert.equal(nav.roadBearing(r,r.points[2]),null)
})

test('geometry-only snapshot preserves ETA and marks missing turn instructions',()=>{
 const now=2000000,route=routeData(),row=route.routes[0]
 row.legs[0].steps=[{name:'',distance:1000,duration:240,maneuver:{type:'notification',location:row.geometry.coordinates[0]}}]
 const snapshot=nav.snapshot({status:'ready',geometryOnly:true,provider:'tomtom',route,trafficAware:true,
  generatedAt:now-1000,freshUntil:now+89000,expiresAt:now+599000,revision:2},now)
 assert.equal(snapshot.geometryOnly,true)
 assert.equal(nav.guidance(snapshot).duration,240)
 assert.equal(nav.trafficIndicator(snapshot,now,false,false).state,'unknown')
})

test('moving driver keeps pace while a stationary fix dampens noise',()=>{
 const start=[6.95,126.21],pos=[6.95004,126.21]
 assert.equal(nav.filterPosition(start,3,{pos,speed:5},9,1000),pos)
 assert.equal(nav.filterPosition(start,3,{pos},9,8000),pos)
 const filtered=nav.filterPosition(start,3,{pos,speed:0},9,1000)
 assert.ok(filtered[0]>start[0]&&filtered[0]<pos[0])
})
test('heading ignores drift and low-speed compass swings but accepts a real turn',()=>{
 const a=[6.95,126.21],b=[6.95004,126.21]
 assert.equal(nav.course(a,b,9,{},90).angle,null)
 assert.equal(nav.course(a,b,9,{speed:0,heading:270},90).angle,null)
 assert.equal(nav.course(a,b,9,{speed:6,heading:270},90).angle,270)
 assert.equal(nav.course(a,[6.9502,126.21],9,{},90).angle,0)
})
test('route snapping respects precise fixes and leaves weak positions unsnapped',()=>{
 assert.equal(nav.canSnap(3,20),false)
 assert.equal(nav.canSnap(29,8),false)
 assert.equal(nav.canSnap(9,6),true)
})

test('confirmed deviation can reroute after three seconds and respects longer cooldowns',()=>{
 const base={now:101000,lastRequest:100000,nextRequestAt:103000,reason:'off-route'}
 assert.equal(nav.retryDelay(base),2000)
 assert.equal(nav.retryDelay({...base,now:103000}),0)
 assert.equal(nav.retryDelay({...base,nextRequestAt:160000}),59000)
 assert.equal(nav.retryDelay({...base,failures:1}),59000)
})

test('deviation distinguishes an adjacent street from ordinary GPS uncertainty',()=>{
 assert.equal(nav.deviationThreshold(5),22)
 assert.equal(nav.deviationThreshold(15),24)
 assert.equal(nav.deviationThreshold(35),56)
 assert.ok(28>nav.deviationThreshold(8),'An accurate fix on a nearby different road can confirm deviation')
 assert.ok(28<nav.deviationThreshold(25),'The same offset with poor precision cannot confirm deviation')
})

test('fallback street labels advance at the actual junction and use coded turns',()=>{
 const coordinates=[[126.21,6.95],[126.2105,6.95],[126.2105,6.954]]
 const names=['Old Road','Left Lane',''],instructions=['Head east on Old Road','Turn right onto Left Lane','You have arrived']
 const distances=[900,100,0],durations=[180,60,0]
 const ors=normalizeORS({features:[{geometry:{coordinates},properties:{summary:{distance:1000,duration:240},segments:[{steps:names.map((name,i)=>({name,instruction:instructions[i],distance:distances[i],duration:durations[i],type:[11,1,10][i],way_points:[i,Math.min(i+1,2)]}))}]}}]}).route
 const geo=normalizeGeoapify({features:[{geometry:{type:'MultiLineString',coordinates:[coordinates]},properties:{distance:1000,time:240,legs:[{steps:names.map((name,i)=>({name,instruction:{text:instructions[i],type:['StartAt','Right','DestinationReached'][i]},distance:distances[i],time:durations[i],from_index:i,to_index:Math.min(i+1,2)}))}]}}]}).route
 let encoded='',previous=[0,0]
 for(const point of coordinates){
  const next=[Math.round(point[1]*1e6),Math.round(point[0]*1e6)]
  for(let i=0;i<2;i++){
   let value=next[i]-previous[i];value=value<0?~(value<<1):value<<1
   while(value>=32){encoded+=String.fromCharCode((32|(value&31))+63);value>>=5}
   encoded+=String.fromCharCode(value+63)
  }
  previous=next
 }
 const valhalla=normalizeValhalla({trip:{summary:{length:1,time:240},legs:[{shape:encoded,maneuvers:names.map((name,i)=>({street_names:[name],instruction:instructions[i],type:[1,10,4][i],length:distances[i]/1000,time:durations[i],begin_shape_index:i,end_shape_index:Math.min(i+1,2)}))}]}}).route
 for(const [provider,data] of Object.entries({ors,geo,valhalla})){
  const route=nav.parse(data)
  assert.equal(nav.guidance(route).kind,'right',provider+' must not interpret Left Lane as a left turn')
  route.progress=nav.project(route,[6.9501,126.2105]).along
  assert.equal(nav.guidance(route).text,'Continue on Left Lane',provider+' must retire the old road at the physical junction')
  assert.equal(nav.guidance(route).index,1)
 }
})

test('Geoapify keeps later leg instructions at their own geometry indices',()=>{
 const a=[126.21,6.95],b=[126.2105,6.95],c=[126.2105,6.954]
 const raw={features:[{geometry:{type:'MultiLineString',coordinates:[[a,b],[b,c]]},properties:{distance:1000,time:240,legs:[
  {steps:[{from_index:0,distance:300,time:60,name:'First',instruction:{type:'StartAt',text:'Head east'}}]},
  {steps:[{from_index:0,distance:700,time:180,name:'Second',instruction:{type:'Left',text:'Turn left'}},{from_index:1,distance:0,time:0,instruction:{type:'DestinationReached',text:'Arrive'}}]}
 ]}}]}
 const row=normalizeGeoapify(raw).route.routes[0]
 assert.deepEqual(row.legs[0].steps[1].maneuver.location,b)
 assert.deepEqual(row.legs[0].steps[1].geometry.coordinates,[b,c])
 const disconnected=structuredClone(raw)
 disconnected.features[0].geometry.coordinates[1][0]=[126.3,6.97]
 assert.throws(()=>normalizeGeoapify(disconnected),/Geoapify geometry/)
 raw.features[0].properties.legs[1].steps[0].from_index=900
 assert.throws(()=>normalizeGeoapify(raw),/guidance geometry/)
})

test('pickup and destination voice milestones suppress jitter and prioritize nearby turns',()=>{
 for(const stage of [2,4]){
 const cue=(remaining,last=0,kind='straight',accuracy=8,gap=remaining)=>nav.arrivalCue(stage,{remaining,kind,nextDistance:50},gap,accuracy,last)
 assert.equal(cue(505),null)
 assert.match(cue(481).text,/approaching/)
 assert.match(cue(195,1).text,/200 meters/)
 assert.equal(cue(208,2),null)
 assert.equal(cue(17,2,'left'),null)
 assert.equal(cue(17,2,'straight',35),null)
 assert.equal(cue(17,2,'straight',8,85),null)
 assert.match(cue(17,2).text,stage===2?/arrived at the pickup/:/arrived at your destination/)
 assert.equal(cue(22,3),null)
 }
})

test('immediate turn after a synthetic zero-distance depart is not skipped and rapid next turn peeks ahead',()=>{
 const data={code:'Ok',routes:[{
  distance:600,duration:120,
  geometry:{coordinates:[[126.21,6.95],[126.21,6.9515],[126.214,6.9515]]},
  legs:[{steps:[
   {name:'',distance:0,duration:0,maneuver:{type:'depart',modifier:'straight',location:[126.21,6.95]}},
   {name:'Rizal St',distance:160,duration:35,maneuver:{type:'turn',modifier:'left',location:[126.21,6.95]}},
   {name:'Quezon St',distance:440,duration:85,maneuver:{type:'turn',modifier:'sharp right',location:[126.21,6.9515]}},
   {name:'',distance:0,duration:0,maneuver:{type:'arrive',location:[126.214,6.9515]}}
  ]}]
 }]}
 const route=nav.parse(data)
 const first=nav.guidance(route)
 assert.equal(first.text,'Turn left onto Rizal St')
 assert.equal(first.kind,'left')
 assert.ok(first.following,'A follow-up turn within 250 m should be previewed')
 assert.equal(first.following.kind,'sharp-right')
 assert.equal(first.following.text,'Turn sharply right onto Quezon St')
})

test('heading-aware projection prefers the matching travel direction and smoothHeading dampens jitter without hiding U-turns',()=>{
 const loop={code:'Ok',routes:[{
  distance:800,duration:160,
  geometry:{coordinates:[[126.21,6.95],[126.214,6.95],[126.214,6.9501],[126.21,6.9501]]},
  legs:[{steps:[
   {name:'Outbound',distance:400,duration:80,maneuver:{type:'depart',location:[126.21,6.95]}},
   {name:'Return',distance:400,duration:80,maneuver:{type:'turn',modifier:'uturn',location:[126.214,6.95]}},
   {name:'',distance:0,duration:0,maneuver:{type:'arrive',location:[126.21,6.9501]}}
  ]}]
 }]}
 const route=nav.parse(loop)
 const eastbound=nav.project(route,[6.95005,126.212],0,route.length,90)
 const westbound=nav.project(route,[6.95005,126.212],0,route.length,270)
 assert.equal(eastbound.index,1)
 assert.equal(westbound.index,3)
 assert.equal(nav.smoothHeading(null,90,500),90,'Initial heading snaps directly')
 const damped=nav.smoothHeading(90,100,1000)
 assert.ok(damped>90&&damped<100,'Small compass jitter is smoothed')
 assert.equal(nav.smoothHeading(90,270,1000),270,'U-turn snaps immediately without lag')
 assert.equal(nav.filterPosition([6.95,126.21],8,{pos:[6.95004,126.21],speed:5},20,1000)[0],6.95004,'Moving vehicle stays responsive up to 25m accuracy')
 // Short (<3m) junction chamfer vertices still preserve road bearing for heading matching.
 const chamfer={code:'Ok',routes:[{
  distance:400,duration:80,
  geometry:{coordinates:[[126.21,6.95],[126.212,6.95],[126.21201,6.95],[126.21201,6.952]]},
  legs:[{steps:[
   {name:'Quezon St',distance:200,duration:40,maneuver:{type:'depart',location:[126.21,6.95]}},
   {name:'Rizal St',distance:200,duration:40,maneuver:{type:'turn',modifier:'left',location:[126.21201,6.95]}},
   {name:'',distance:0,duration:0,maneuver:{type:'arrive',location:[126.21201,6.952]}}
  ]}]
 }]}
 const chamferRoute=nav.parse(chamfer)
 const atCorner=nav.project(chamferRoute,[6.95,126.212005],0,chamferRoute.length,90)
 assert.ok(atCorner&&atCorner.bearing!=null,'Short <3m corner segment must still compute a valid road bearing')
})

test('snapshot parses alternatives and trafficIndicator distinguishes live, historical, severe, and unavailable states',()=>{
 const now=2000000
 const altRoute=routeData()
 altRoute.routes[0].distance=1400
 altRoute.routes[0].duration=300
 const live=nav.snapshot({
  status:'ready',provider:'tomtom',trafficAware:true,trafficSource:'live',trafficOptimized:true,
  trafficUpdatedAt:now-5000,trafficDelaySeconds:0,trafficSections:[{startPointIndex:1,endPointIndex:2,magnitudeOfDelay:4}],
  selectedIndex:0,
  alternatives:[
   {index:0,label:'Via Quezon St',distance:1000,duration:240,deltaSeconds:0,deltaDistance:0,route:routeData()},
   {index:1,label:'Via Bypass Rd',distance:1400,duration:300,deltaSeconds:60,deltaDistance:400,route:altRoute}
  ],
  route:routeData(),revision:'alt-1',generatedAt:now-5000,freshUntil:now+85000,expiresAt:now+595000
 },now)
 assert.equal(live.alternatives.length,2)
 assert.equal(live.alternatives[1].points.length,3)
 assert.equal(live.alternatives[1].deltaMeters,400)
 const sev=nav.trafficIndicator(live,now,false,false)
 assert.equal(sev.source,'live')
 assert.equal(sev.severe,true)
 assert.equal(sev.updatedAt,now-5000)

 const historical=nav.snapshot({
  status:'ready',provider:'tomtom',trafficAware:false,trafficSource:'historical',trafficOptimized:false,
  historicDuration:260,route:routeData(),revision:'hist-1',generatedAt:now-2000,freshUntil:now+88000,expiresAt:now+598000
 },now)
 assert.equal(historical.trafficAware,false)
 assert.equal(historical.trafficOptimized,false)
 const histInd=nav.trafficIndicator(historical,now,false,false)
 assert.equal(histInd.state,'historical')
 assert.equal(histInd.source,'historical')
 assert.equal(histInd.fresh,false)
 assert.match(histInd.text,/historical/i)
 assert.equal(nav.instruction({type:'exit roundabout',modifier:'right',name:'Dahican Rd'}).kind,'roundabout')
 assert.equal(nav.instruction({type:'turn',modifier:'slight left',name:'Baywalk'}).kind,'slight-left')
})
