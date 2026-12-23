import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {readFile,readdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHmac} from 'node:crypto';
import {points} from '../cloud/ride-rules.js';
import {HOUR} from '../cloud/availability.js';

test('nearby API and one-hour availability use real D1 sessions without push registration',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'mw-nearby-'));
 const pepper='nearby-pepper-'.repeat(4);
 const mf=new Miniflare({...convertV4MiniflareOptions({cf:false,modules:true,scriptPath:'out/pages/_worker.js',
  compatibilityDate:'2026-06-01',d1Databases:['DB'],bindings:{MW_ADMIN_KEY:'nearby-admin-'.repeat(4),MW_PEPPER:pepper,MW_MEDIA:'nearby-media-'.repeat(4)}}),resourcePersistencePath:dir});
 t.after(async()=>{await mf.dispose();await rm(dir,{recursive:true,force:true})});
 const db=await mf.getD1Database('DB');
 for(const name of (await readdir('cloud/migrations')).filter(n=>n.endsWith('.sql')).sort()){
  for(const sql of (await readFile('cloud/migrations/'+name,'utf8')).replace(/^--.*$/gm,'').split(';'))
   if(sql.trim())await db.prepare(sql).run();
 }
 const tokens=new Map(),now=Date.now(),until=now+HOUR-206000;
 const digest=token=>createHmac('sha256',pepper).update('session:'+token).digest('hex');
 async function seed(id,role,vehicle=0,extra={}){
  const token=String(tokens.size+1).repeat(64);tokens.set(id,token);
  const profile={name:'Private '+id,ref:'public-'+id,online:role==='driver',vehicle,zone:0,pin:points[0],
   matchingSource:'manual',seen:now-206000,shiftSession:digest(token),shiftUntil:until,
   locationCount:points.length,balance:10000,votes:0,sum:0,favoriteRequests:false,
   check:{state:'approved',expires:now+HOUR*2,vehicle:{seats:[6,1,5][vehicle],make:'Private',model:'Private',number:'SECRET PLATE'}},...extra};
  await db.prepare('INSERT INTO accounts(id,role,phone,salt,verifier,profile,rev) VALUES(?,?,?,?,?,?,0)')
   .bind(id,role,id,'test','test',JSON.stringify(profile)).run();
  await db.prepare('INSERT INTO sessions VALUES(?,?,?)').bind(digest(token),id,now+HOUR*2).run();
 }
 async function api(id,role,op,extra={},status=200){
  const body=JSON.stringify({role,op,...extra});
  const response=await mf.dispatchFetch('https://example.test/api/pilot',{method:'POST',headers:{
   'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(body)),Authorization:'Bearer '+(tokens.get(id)||'')},body});
  const data=await response.json();
  assert.equal(response.status,status,op+' '+JSON.stringify(data));return data;
 }
 const set=async(id,changes)=>{
  const row=await db.prepare('SELECT profile FROM accounts WHERE id=?').bind(id).first();
  await db.prepare('UPDATE accounts SET profile=? WHERE id=?').bind(JSON.stringify({...JSON.parse(row.profile),...changes}),id).run();
 };
 await seed('passenger','passenger');
 for(const [id,v] of [['car',0],['motorcycle',1],['pedicab',2]])await seed(id,'driver',v);
 await seed('pending','driver',0,{check:{state:'pending',expires:now+HOUR}});
 await seed('disabled','driver',0,{disabled:true});
 await api('missing','passenger','nearby',{point:points[0]},401);
 await api('passenger','driver','nearby',{point:points[0]},409);
 await api('disabled','driver','nearby',{point:points[0]},401);
 await api('pending','driver','nearby',{point:points[0]},403);
 await api('passenger','passenger','nearby',{point:[0,0]},409);
 for(const [id,role] of [['passenger','passenger'],['car','driver']]){
  const map=await api(id,role,'nearby',{point:points[0],v:1,carSeats:4});
  assert.deepEqual(map.drivers.map(d=>d.vehicle).sort(),[0,1,2]);
  assert.equal(map.radiusKm,5);
  assert.ok(map.drivers.every(d=>d.availableUntil===until&&d.stationary));
  assert.equal(map.drivers.find(d=>d.ref==='public-car').own,role==='driver');
  assert.doesNotMatch(JSON.stringify(map),/Private|SECRET|shiftSession|session-|passenger/);
 }
 assert.equal((await db.prepare('SELECT count(*) AS n FROM alert_devices').first()).n,0);
 await api('car','driver','offline');
 assert.equal((await api('passenger','passenger','nearby',{point:points[0]})).drivers.some(d=>d.vehicle===0),false);
 const started=Date.now();
 const state=await api('car','driver','online',{zone:0,foreground:true,push:false,locationCount:points.length});
 assert.ok(state.availableUntil>=started+HOUR&&state.availableUntil<=Date.now()+HOUR);
 const deadline=Date.now()+60000;
 await set('car',{seen:Date.now()-59*60000,matchingConfirmedAt:Date.now()-59*60000,availableUntil:deadline,shiftUntil:deadline});
 assert.equal((await api('passenger','passenger','nearby',{point:points[0]})).drivers.find(d=>d.vehicle===0).availableUntil,deadline);
 await set('car',{availableUntil:Date.now()-1,shiftUntil:Date.now()-1});
 assert.equal((await api('passenger','passenger','nearby',{point:points[0]})).drivers.some(d=>d.vehicle===0),false);
 const gps=await api('car','driver','online',{zone:0,foreground:true,push:false,
  matchingFix:{pos:points[0],accuracy:12,time:Date.now()}});
 await api('car','driver','shiftFix',{});
 await api('car','driver','shiftFix',{matchingFix:{pos:points[4],accuracy:12,time:Date.now()-60000}});
 await api('car','driver','shiftFix',{matchingFix:{pos:points[4],accuracy:100,time:Date.now()}});
 const retained=(await api('passenger','passenger','nearby',{point:points[0]})).drivers.find(d=>d.vehicle===0);
 assert.equal(retained.availableUntil,gps.availableUntil);assert.deepEqual(retained.point,points[0]);
 await db.prepare('DELETE FROM sessions WHERE owner=?').bind('car').run();
 assert.equal((await api('passenger','passenger','nearby',{point:points[0]})).drivers.some(d=>d.vehicle===0),false);
 // A busy driver remains labeled busy only at its public profile point.
 await db.prepare('INSERT INTO rides VALUES(?,?,?,?,?,?,0)').bind('active','passenger','motorcycle',2,Date.now(),JSON.stringify({
  live:{pos:points[4],at:Date.now(),time:Date.now()},passenger:'SECRET RIDER',destPin:points[4]})).run();
 const busy=(await api('passenger','passenger','nearby',{point:points[0]})).drivers.find(d=>d.vehicle===1);
 assert.equal(busy.status,'busy');assert.deepEqual(busy.point,points[0]);
 await api('pedicab','driver','logoutAll');
 assert.equal((await api('passenger','passenger','nearby',{point:points[0]})).drivers.some(d=>d.vehicle===2),false);
});
