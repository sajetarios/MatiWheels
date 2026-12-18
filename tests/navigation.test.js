import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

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
test('Waze link uses latitude first and has an app-or-web HTTPS fallback',()=>{
 const link=new URL(nav.waze([6.95,126.21]));
 assert.equal(link.origin,'https://waze.com');
 assert.equal(link.searchParams.get('ll'),'6.95,126.21');
 assert.equal(link.searchParams.get('navigate'),'yes');
 assert.equal(nav.waze([NaN,126.21]),'');
 assert.equal(nav.waze([126.21,6.95]),'');
});
