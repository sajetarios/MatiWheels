import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../marketing/_worker.js';
const db = new DatabaseSync(':memory:');
db.exec("CREATE TABLE accounts(id TEXT PRIMARY KEY,profile TEXT); INSERT INTO accounts VALUES('h','{}'),('r','{}')");
for (const file of ['0012-rentals','0013-rental-hosts','0014-rental-catalog'])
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

// Exercise the actual save, gallery and reservation code on an isolated SQLite database.
import {rentals} from '../cloud/rentals.js';
db.exec(`ALTER TABLE accounts ADD COLUMN phone TEXT; UPDATE accounts SET profile='{}',phone=id;
CREATE TABLE stale (bad INTEGER CHECK(bad=0));`);
const jobs=[];
const sql=(q,...v)=>({all:()=>db.prepare(q).all(...v),first:()=>db.prepare(q).get(...v),run:()=>({meta:db.prepare(q).run(...v)})});
const pilot={sql,db:{batch:async qs=>qs.map(x=>({results:x.all()}))},
  guard:(q,...v)=>jobs.push(sql('INSERT INTO stale SELECT 1 WHERE NOT EXISTS ('+q+')',...v)),
  add:(...args)=>jobs.push(sql(...args)),commit:async()=>{
    db.exec('BEGIN');
    try{for(const job of jobs)job.run();db.exec('COMMIT');}
    catch(e){db.exec('ROLLBACK');throw e;}finally{jobs.length=0;}
  }};
const save={action:'save',model:'Sample SUV',area:'Mati',windows:[['2099-04-01','2099-04-30']],rate:1500,seats:7,gearbox:'Automatic',
  catalog:{features:['Bluetooth','Air conditioning'],body:'SUV',weekly:9000,deposit:2000,photos:['/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAgADADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDlKKKKwMQooooAKKKKACiiigAooooAKKKKAP/Z']}};
const owner=q=>rentals(pilot,{id:'h'},q),customer=q=>rentals(pilot,{id:'r'},q);
await assert.rejects(customer(save));
await assert.rejects(owner({...save,catalog:{...save.catalog,weekly:20000}}));
await assert.rejects(owner({...save,catalog:{...save.catalog,photos:['not a photo']}}));
await owner(save);
const cars=(await customer({action:'list'})).cars;
const car=cars.find(c=>c.model==='Sample SUV');
assert.equal(car.catalog.count,1);
assert.equal(car.catalog.weekly,9000);
const picture=()=>get('photo='+car.id+'&slot=0');
assert.equal((await picture()).headers.get('Content-Type'),'image/jpeg');
const publicData=await (await get('')).json();
assert.equal(publicData.hosts[0].cars.find(c=>c.id===car.id).catalog.body,'SUV');
assert.ok(!JSON.stringify(publicData).includes('/9j/'));
await customer({action:'request',id:car.id,revision:car.revision,start:'2099-04-02',end:'2099-04-09'});
const reservation=(await owner({action:'list'})).bookings.find(b=>b.model==='Sample SUV');
assert.equal(reservation.catalog.weekly,9000);
await owner({action:'confirm',id:reservation.id,meeting:'Central, 9 AM'});
await assert.rejects(owner({...save,id:car.id,revision:car.revision,rate:2300}));
assert.equal((await customer({action:'list'})).bookings.find(b=>b.model==='Sample SUV').state,'confirmed');
for(const state of ['pending','rejected','suspended']){
  db.prepare('UPDATE rental_hosts SET state=?').run(state);
  assert.equal((await picture()).status,404);
  await assert.rejects(customer({action:'gallery',id:car.id}));
}
db.exec("UPDATE rental_hosts SET state='approved'; UPDATE rental_cars SET published=0;");
assert.equal((await picture()).status,404);
console.log('Gallery, price protection, approved access and confirmed reservations passed');
