import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../web/coverage.js';
import '../web/locations.js';

const index = matiPlaceSearch.create();
test('all 26 barangays are discoverable without choosing a filter', () => {
  const all = index.search('').matches;
  assert.equal(all.length,699);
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
