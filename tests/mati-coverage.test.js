import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {pin,points,matchDrivers} from '../cloud/ride-rules.js';

// Point-on-surface samples from the 2026 Q3 medium-resolution PSGC export.
const samples={
 "Badas": [
  6.9171,
  126.179
 ],
 "Bobon": [
  6.8707,
  126.3118
 ],
 "Buso": [
  7.01,
  126.2313
 ],
 "Cabuaya": [
  6.5456,
  126.2036
 ],
 "Central": [
  6.9662,
  126.2042
 ],
 "Culian": [
  6.9677,
  126.172
 ],
 "Dahican": [
  6.9239,
  126.2726
 ],
 "Danao": [
  6.9241,
  126.126
 ],
 "Dawan": [
  6.9097,
  126.1491
 ],
 "Don Enrique Lopez": [
  6.9928,
  126.307
 ],
 "Don Martin Marundan": [
  6.9833,
  126.264
 ],
 "Don Salvador Lopez, Sr.": [
  7.0381,
  126.2611
 ],
 "Langka": [
  6.3417,
  126.1965
 ],
 "Lawigan": [
  6.8186,
  126.3213
 ],
 "Libudon": [
  6.9473,
  126.1437
 ],
 "Luban": [
  6.4452,
  126.2019
 ],
 "Macambol": [
  6.7424,
  126.2204
 ],
 "Mamali": [
  6.8759,
  126.1557
 ],
 "Matiao": [
  6.9613,
  126.2404
 ],
 "Mayo": [
  7.0082,
  126.3204
 ],
 "Sainz": [
  6.9942,
  126.2175
 ],
 "Sanghay": [
  6.9895,
  126.1395
 ],
 "Tagabakid": [
  7.0103,
  126.3556
 ],
 "Tagbinonga": [
  7.0688,
  126.2333
 ],
 "Taguibo": [
  7.0561,
  126.205
 ],
 "Tamisan": [
  6.8451,
  126.3027
 ]
};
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
