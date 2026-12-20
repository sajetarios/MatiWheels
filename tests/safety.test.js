import test from "node:test";
import assert from "node:assert/strict";
import {detect} from "../cloud/safety.js";
import {distance} from "../cloud/ride-rules.js";

function samples({away=0,accuracy=10,stage=4,move=0,gap=15000,until=300000}={}){
 const ride={s:stage}, flags=[];
 for(let time=0; time<=until; time+=gap){
   const fix={time,accuracy,pos:[6.95,126.21+move*time/15000],routeProgress:{away}};
   const reason=detect(ride,fix,distance);
   if(reason)flags.push([time,reason]);
   ride.live=fix;
 }
 return flags;
}
test("Check-ins require sustained, precise observations on the passenger leg",()=>{
 assert.deepEqual(samples(),[[300000,"Long stop"]]);
 for(const options of [{stage:2},{stage:3},{gap:30000},{accuracy:36},{move:.001}]){
   assert.deepEqual(samples(options),[]);
 }
});
test("Transient or small route deviations do not escalate",()=>{
 assert.deepEqual(samples({away:201,until:45000}),[[45000,"Off route"]]);
 assert.deepEqual(samples({away:201,until:30000}),[]);
 assert.deepEqual(samples({away:200,until:60000}),[]);
 assert.deepEqual(samples({away:300,accuracy:80}),[]);
});
