import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../web/coverage.js';
import '../web/locations.js';

const index = matiPlaceSearch.create();
test('all 26 barangays are discoverable without choosing a filter', () => {
  const all = index.search('').matches;
  assert.equal(all.length,729);
  assert.equal(new Set(all.map(e=>e.barangay)).size,26);
  for (const b of matiArea.barangays()) {
    const hits = index.search('Brgy. '+b.name).matches;
    const expected = all.filter(e=>e.barangayId===b.id);
    assert.ok(expected.length >= 2,b.name);
    assert.ok(expected.every(e=>hits.includes(e)),b.name);
  }
  for(const [alias, b] of [['DSL','Don Salvador Lopez, Sr.'],['Lanca','Langka']]){
    const hits=index.search(alias).matches;
    assert.ok(all.filter(e=>e.barangay===b).every(e=>hits.includes(e)));
  }
});
test('new destinations match the recorded tile coordinates and barangay boundaries', () => {
  const source=JSON.parse(readFileSync('maps/mati-places-20261220.json','utf8'));
  assert.equal(source.entries.length,15);
  source.entries.forEach(({id,name,lat,lon,category,barangay},i)=>{
    assert.equal(id,685+i);
    assert.deepEqual(matiLocations[id],[name,lat,lon,category]);
    assert.equal(matiArea.name([lat,lon]),barangay);
    assert.ok(index.search(name).matches.some(e=>e.id===id),name);
  });
  assert.deepEqual(matiLocations[0].slice(0,3),['Mati Baywalk',6.95012,126.21707]);
});

import '../web/place-directory.js';
test('new stops match OSM records and preserve stable ride IDs',()=>{
  const proof=JSON.parse(readFileSync('maps/mati-osm-20261221.json','utf8'));
  assert.equal(proof.newRecords.length,30);
  for(const {name,lat,lon,id,category,barangay} of proof.newRecords){
    assert.deepEqual(matiLocations[id],[name,lat,lon,category]);
    assert.equal(matiArea.name([lat,lon]),barangay);
    assert.ok(index.search(name).matches.some(e=>e.id===id),name);
  }
  for(const [query,category] of [['Prk Kapamilya','puroks'],['Sityo Madang','sitios'],['Farmers Mall','businesses'],['Mati Baywalk Grand Stage','sights']]){
    assert.ok(index.search(query,{category}).matches.length,query)
  }
  assert.equal(index.search('Rizal Street').matches[0].id,421)
});
test('directory suggestions have valid Mati coordinates and cannot replace ride IDs',()=>{
  const listings=matiDirectory.search('');
  assert.equal(listings.length,352);
  for(const [query,category] of [['Baliraya','resorts'],['Donna Mae Eatery','food'],['Breve Coffee','food'],['Mariam Corn Mill','businesses'],['24K Mart','shops']]){
    assert.ok(matiDirectory.search(query,category).some(e=>e.name.startsWith(query)),query);
  }
  const [calma]=matiDirectory.search('Calma Mati','resorts');
  assert.equal(calma.name,'CALMA Mati');
  assert.equal(calma.barangay,'Bobon');
  assert.equal(calma.address,'Sitio Dita');
  assert.deepEqual(calma.point,[6.8688237,126.2937143]);
  assert.equal(new Set(listings.map(e=>e.source)).size,listings.length);
  for(const e of listings){
    assert.equal(matiArea.name(e.point),e.barangay);
    assert.equal(e.id,undefined);
    assert.ok(matiDirectory.search(e.name).some(row=>row.source===e.source),e.name)
  }
  assert.equal(matiDirectory.search('Mati Bridge','streets')[0].name,'Mati Bridge')
  assert.equal(matiDirectory.search('BLK 9','food')[0].name,'BLK 9 Korean Cafe')
});
