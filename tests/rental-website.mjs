import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../marketing/_worker.js';
const db = new DatabaseSync(':memory:');
db.exec("CREATE TABLE accounts(id TEXT PRIMARY KEY,profile TEXT); INSERT INTO accounts VALUES('h','{}'),('r','{}')");
for (const file of ['0012-rentals','0013-rental-hosts','0014-rental-market'])
  db.exec(readFileSync(new URL('../cloud/migrations/'+file+'.sql',import.meta.url),'utf8'));
db.exec(`INSERT INTO rental_hosts VALUES('h','company','Test Fleet','Mati','Local rentals','approved',1,0);
INSERT INTO rental_cars VALUES('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','h','Sedan','Central',5,'Automatic',1500,
'[["2099-04-01","2099-04-10"],["2099-04-12","2099-04-20"]]',1,1);
INSERT INTO rental_requests VALUES('b','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','r','2099-04-06','2099-04-07','confirmed','private',1);`);
const env = {FARE_SOURCE:{prepare:sql=>({bind:(...args)=>({all:()=>({
  success:true, results:db.prepare(sql).all(Object.fromEntries(args.map((x,i)=>['?'+(i+1),x])))
})})})}};
const get = query=>worker.fetch(new Request('https://example.org/api/rental-directory?'+query),env);
async function count(first,last) {
  const response=await get(first?'start=2099-04-'+first+'&end=2099-04-'+last:'');
  assert.equal(response.status,200);
  const body=await response.json();
  assert.doesNotMatch(JSON.stringify(body),/private|windows|busy|renter/);
  return body.hosts.length;
}
assert.equal(await count(),1);
assert.equal(await count('01','05'),1);
assert.equal(await count('05','06'),0);
assert.equal(await count('07','08'),0);
assert.equal(await count('08','08'),1);
assert.equal(await count('10','12'),0);
assert.equal((await get('start=2099-02-29&end=2099-03-02')).status,400);
assert.equal((await get('start=2099-04-01')).status,400);
db.exec("UPDATE rental_hosts SET state='pending'");
assert.equal(await count('01','05'),0);
db.exec("UPDATE rental_hosts SET state='approved'; UPDATE accounts SET profile='{\"disabled\":true}'");
assert.equal(await count('01','05'),0);
