import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import '../web/locations.js';

const rows = globalThis.matiLocations;
const search = globalThis.matiPlaceSearch.create();
const ids = query => search.search(query).matches.map(e => e.id);

test('catalog additions preserve every persisted location and both platform copies', () => {
  const old = JSON.stringify(rows.slice(0, 418));
  assert.equal(createHash('sha256').update(old).digest('hex'),
    'afb8055d5c038653e12f8c0c11913b8c8cf68ad65a12dfa0ab59c8fdb08b6160');
  assert.equal(rows.length, 685);
  assert.equal(readFileSync('web/locations.js', 'utf8'), readFileSync('assets/locations.js', 'utf8'));
  assert.equal(new Set(rows.map(row => row[0])).size, rows.length);
});

test('new airport, park and local road destinations exist in the shipped source map', async () => {
  const bytes = readFileSync('maps/mati.pmtiles');
  const archive = new PMTiles({ getKey: () => 'source-map', async getBytes(offset, length) {
    return { data: Uint8Array.from(bytes.subarray(offset, offset + length)).buffer };
  } });
  const proof = JSON.parse(readFileSync('maps/location-search-sources.json', 'utf8'));
  for (const entry of proof.added) {
    assert.deepEqual(rows[entry.id].slice(0, 3), [entry.name, ...entry.coordinate]);
    assert.match(rows[entry.id][3], /approximate/);
    const [lat, lon] = entry.coordinate, n = 2 ** entry.zoom;
    const x = Math.floor((180 + lon) * n / 360);
    const y = Math.floor(n * (1 - Math.asinh(Math.tan(Math.PI * lat / 180)) / Math.PI) / 2);
    const data = await archive.getZxy(entry.zoom, x, y);
    assert.ok(data, entry.name + ' source tile exists');
    const layer = new VectorTile(new Pbf(new Uint8Array(data.data))).layers[entry.layer];
    const found = Array.from({ length: layer.length }, (_, i) => layer.feature(i))
      .find(feature => feature.id === entry.featureId && feature.properties.name === entry.sourceLabel);
    assert.ok(found, entry.name + ' matches the named map feature');
    assert.ok(lat >= 6.9 && lat <= 6.99 && lon >= 126.17 && lon <= 126.31);
  }
  assert.deepEqual(proof.added.filter(e => e.routeName).map(e => e.name),
    ['Rizal Extension', 'Rizal Street', 'Limatoc Street']);
});

test('the reported Fairview destination retains its listing Plus Code point and exact local query', () => {
  const proof = JSON.parse(readFileSync('maps/location-search-sources.json', 'utf8')).external[0];
  const alphabet = '23456789CFGHJMPQRVWX', code = proof.fullPlusCode.replace('+', '');
  let lat = -90, lon = -180, resolution = 20;
  for (let i = 0; i < 10; i += 2) {
    lat += alphabet.indexOf(code[i]) * resolution;
    lon += alphabet.indexOf(code[i + 1]) * resolution;
    if (i < 8) resolution /= 20;
  }
  let latResolution = resolution, lonResolution = resolution;
  for (const character of code.slice(10)) {
    latResolution /= 5; lonResolution /= 4;
    const cell = alphabet.indexOf(character);
    lat += Math.floor(cell / 4) * latResolution;
    lon += (cell % 4) * lonResolution;
  }
  assert.ok(Math.abs(lat + latResolution / 2 - proof.coordinate[0]) < 1e-10);
  assert.ok(Math.abs(lon + lonResolution / 2 - proof.coordinate[1]) < 1e-10);
  assert.deepEqual(rows[proof.id].slice(0, 3), [proof.name, ...proof.coordinate]);
  assert.deepEqual(ids('Prk fairview, riverside, Mati'), [423]);
  assert.ok(proof.coordinate[1] >= 126.17, 'Never substitute the other Riverside outside the service area');
});

test('alternate names, accents, abbreviations and category words find existing places', () => {
  for (const [query, id] of [
    ['Mati City Hall', 2], ['Mati Bus Terminal', 3], ['Davao Oriental State University', 5],
    ['DOSCST', 5], ['DOPMC', 110], ['cafe dahican', 59], ['MXI', 418], ['Rizal Street', 421],
  ]) assert.equal(ids(query)[0], id, query + ' puts the exact place first');
  assert.equal(ids('711').length, 8);
  assert.deepEqual(ids('prk 8 7'), ids('purok 8 7'));
  assert.deepEqual(ids('brgy Matiao'), ids('barangay Matiao'));
  assert.deepEqual(ids('Prk fairview, riverside, Mati'), [423]);
  assert.deepEqual(rows[423].slice(1, 3), [6.9649875, 126.199140625]);
  assert.match(search.get(423).label, /Riverside, Barangay Central/);
  assert.deepEqual(new Set(ids('7Eleven')), new Set(ids('7-Eleven')));
  assert.ok(search.search('botika').matches.every(e => /Pharmacy|Chemist/.test(e.category)));
  assert.ok(search.search('hospital').matches.every(e => e.category === 'Hospital'));
  assert.ok(search.search('', { category: 'schools' }).matches.every(e => e.group === 'schools'));
  assert.ok(search.search('', { category: 'health' }).matches.length > search.search('hospital').matches.length);
});

test('a verified alias is shown once while existing IDs remain usable', () => {
  assert.deepEqual(ids('provincial museum'), [377]);
  assert.equal(ids('subangan')[0], 377);
  assert.ok(!ids('subangan').includes(111));
  assert.equal(search.get(111), search.get(377));
  assert.deepEqual(search.get(377).ids.sort((a, b) => a - b), [111, 377]);
  assert.equal(rows[111][0], 'Davao Oriental Provincial Museum');
  assert.equal(search.entries.length, 684);
});

test('same-name branches and distinct campus buildings remain selectable', () => {
  const branches = search.search('7-Eleven').matches;
  assert.equal(branches.length, 8);
  assert.equal(new Set(branches.map(e => e.label)).size, 8);
  assert.ok(branches.every(e => !e.name.includes('126.')));
  const villages = search.entries.filter(e => e.name === 'Don Luis Village');
  assert.equal(villages.length, 2);
  assert.notEqual(villages[0].label, villages[1].label);
  assert.ok(villages.every(e => !e.label.includes('Don Luis Village · Don Luis Village')));
  assert.ok(ids('dorsu').includes(5) && ids('dorsu').includes(90) && ids('dorsu').includes(122));
});

test('one spelling error is recoverable, unrelated queries stay empty, and nearby branches rank by selected pickup', () => {
  const typo = search.search('dahcan beach');
  assert.equal(typo.similar, true);
  assert.equal(typo.matches[0].id, 4);
  assert.equal(search.search('notamatch').matches.length, 0);
  const nearby = search.search('7-Eleven', { origin: rows[3].slice(1, 3) });
  assert.equal(nearby.matches[0].id, 12);
  assert.match(search.subtitle(nearby.matches[0], rows[3].slice(1, 3)), /m from pickup/);
  assert.equal(search.search('Rizal Street', { origin: rows[4].slice(1, 3) }).matches[0].id, 421);
});

test('deduplication requires matching names, category and practically identical pins', () => {
  const fixture = globalThis.matiPlaceSearch.create([
    ['Test Shop', 6.95, 126.22, 'Convenience'],
    ['Test Shop', 6.95001, 126.22001, 'Convenience'],
    ['Test Shop', 6.96, 126.23, 'Convenience'],
    ['Test Shop', 6.95, 126.22, 'Pharmacy'],
  ]);
  assert.equal(fixture.entries.length, 3);
  assert.equal(fixture.get(1), fixture.get(0));
  assert.notEqual(fixture.get(2), fixture.get(0));
  assert.notEqual(fixture.get(3), fixture.get(0));
});
