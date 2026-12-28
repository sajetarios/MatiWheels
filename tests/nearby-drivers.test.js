import test from 'node:test';
import assert from 'node:assert/strict';
import {nearbyDrivers} from '../cloud/nearby-drivers.js';
import {HOUR} from '../cloud/availability.js';
import {points} from '../cloud/ride-rules.js';
const now=Date.now(),center=points[0];
function row(id,vehicle=0,extra={}){
 const profile={ref:'public-'+id,name:'Private driver name',phone:'private-phone',
  online:true,vehicle,zone:0,pin:center,matchingSource:'manual',matchingConfirmedAt:now-120000,
  seen:now-120000,shiftSession:'session-'+id,shiftUntil:now+HOUR-120000,
  availableUntil:now+HOUR-120000,availabilityVersion:1,automatic:true,
  balance:0,check:{state:'approved',expires:now+2*HOUR,vehicle:{seats:[6,1,5][vehicle],number:'PRIVATE PLATE'}},...extra};
 return {id,role:'driver',rev:0,bound:1,profile:JSON.stringify(profile)};
}
test('nearby map shows all vehicle categories independent of booking seats, credits and fares',()=>{
 const rows=[row('car',0),row('motorcycle',1),row('pedicab',2)];
 const shown=nearbyDrivers(rows,center,'car',now);
 assert.deepEqual(shown.map(d=>d.vehicle).sort(),[0,1,2]);
 assert.equal(shown.find(d=>d.ref==='public-car').own,true);
 assert.ok(shown.every(d=>d.stationary&&d.availableUntil===now+HOUR-120000));
 assert.deepEqual(Object.keys(shown[0]).sort(),['availableUntil','locationAt','own','point','ref','stationary','status','vehicle']);
 assert.doesNotMatch(JSON.stringify(shown),/Private|private|PLATE|session|balance|phone|seats/);
});
test('map excludes offline, disabled, unapproved, expired, revoked and distant drivers',()=>{
 const rows=[row('ok'),row('offline',0,{online:false}),row('disabled',0,{disabled:true}),
  row('expired',0,{shiftUntil:now-1,availableUntil:now-1}),
  row('unapproved',0,{check:{state:'pending',expires:now+HOUR}}),
  row('far',0,{pin:points[4]}),{...row('revoked'),bound:0}];
 assert.deepEqual(nearbyDrivers(rows,center,'viewer',now).map(d=>d.ref),['public-ok']);
});
test('busy marker uses only the public matching point, never private ride data',()=>{
 const busy={...row('busy'),busy:1,trip:JSON.stringify({live:{pos:[6.92,126.27]},passenger:'Private rider',destination:'Private stop'})};
 const marker=nearbyDrivers([busy],center,'viewer',now)[0];
 assert.equal(marker.status,'busy');
 assert.deepEqual(marker.point,center);
 assert.equal(marker.locationAt,now-120000);
 assert.doesNotMatch(JSON.stringify(marker),/Private|6.92|126.27/);
});
test('map keeps no-push legacy online drivers only until the original remaining deadline',()=>{
 const legacy=row('legacy',0,{availableUntil:undefined,availabilityVersion:undefined,automatic:undefined});
 assert.equal(nearbyDrivers([legacy],center,'viewer',now).length,1);
 assert.equal(nearbyDrivers([legacy],center,'viewer',now+HOUR).length,0);
});

test('approved drivers stay visible with past or absent approval dates',()=>{
 const rows=[row('old',0,{check:{state:'approved',expires:now-1}}),
   row('new',0,{check:{state:'approved'}})]
 const visible=nearbyDrivers(rows,center,null,now)
 assert.equal(visible.length,2)
 for(const d of visible)assert.equal(d.availableUntil,now+HOUR-120000)
})
