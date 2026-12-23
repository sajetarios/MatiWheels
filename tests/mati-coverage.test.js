import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {pin,points,matchDrivers} from '../cloud/ride-rules.js';

// Point-on-surface samples from the 2026 Q3 medium-resolution PSGC export.
const samples=JSON.parse(readFileSync('tests/mati-points.json','utf8'));
const read=path=>readFileSync(path,'utf8');
const ctx=vm.createContext({});
vm.runInContext(read('web/coverage.js')+'\n'+read('web/streets.js'),ctx);
const pilot=read('web/pilot.js');
vm.runInContext(pilot.slice(pilot.indexOf('function matchingSampleFrom('),pilot.indexOf('function stopMatchingWatch(')),ctx);
test('Passenger pins, driver GPS and Worker matching agree across Mati',()=>{
  assert.equal(Object.keys(samples).length,26);
  assert.equal(globalThis.matiArea.barangays().length,26);
  for(const [name,pos] of Object.entries(samples)){
    assert.equal(globalThis.matiArea.name(pos),name);
    assert.ok(ctx.inside(pos),name);
    const fix=ctx.matchingSampleFrom({coords:{latitude:pos[0],longitude:pos[1],accuracy:12},timestamp:Date.now()});
    assert.ok(fix&&pin(fix.pos),name);
    const row={id:'d',profile:JSON.stringify({pin:pos,matchingSource:'gps',matchingAccuracy:10,
      matchingAt:Date.now(),seen:Date.now(),online:true,zone:0,vehicle:0,balance:100,
      check:{state:'approved',expires:Date.now()+50000,vehicle:{seats:4}}})};
    assert.equal(matchDrivers([row],{a:0,b:1,n:1,v:0,pin:pos},0,{}).length,1,name);
  }
  assert.equal(globalThis.matiArea.name([6.8667,126.3251]),'Bobon');
  assert.ok(points.every(pin));
  for(const p of [null,[],[NaN,126.31],[6.9,Infinity],['6.95',126.21],[126.3251,6.8667],[6.8667,126.3251,1],[7.07,125.61],[6.86,126.22],[6.45,126.35]]) {
    assert.equal(pin(p),false,JSON.stringify(p));assert.equal(ctx.inside(p),false);
  }
});
test('Android and browser package identical polygons and names',()=>{
  const src=read('web/coverage.js');
  assert.equal(src,read('assets/coverage.js'));
  const packed=src.split('const packed=[')[1].split('];')[0].trim();
  assert.ok(read('RideActions.java').includes(packed));
  for(const file of ['web/passenger/index.html','web/driver/index.html','assets/map.html'])
    assert.match(read(file),/coverage\.js[^]*streets\.js/);
});
