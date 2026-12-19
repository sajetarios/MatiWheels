import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync,existsSync} from "node:fs";
import {applyObservation,observation} from "../cloud/mati-fuel.js";
import {activeTariff,pilotPolicy,priceFor} from "../cloud/tariff.js";

const row={city:"Mati City",province:"Davao Oriental",grade:"RON 91",metric:"common",week:"2026-12-08",cents:6950};
const now=Date.parse("2026-12-19T09:00:00+08:00");
test("Ignore malformed, wrong, out-of-table, stale and future fuel observations",()=>{
  for(const bad of [{city:"Lupon"},{province:"Davao del Sur"},{grade:"RON 95"},{metric:"range"},
    {week:"2026-12-22"},{week:"2026-11-01"},{week:"2026-11-31"},{cents:4999},{cents:20001},{cents:"NONE"},{cents:6100.9}])
    assert.equal(observation({...row,...bad},now),null);
});
test("One observation per week, manual priority, protected rides and fresh quotes",async()=>{
  const sqlite=new DatabaseSync(":memory:");
  const folder="cloud/migrations";
  if(existsSync(folder)){
    for(const f of readdirSync(folder).filter(n=>n.endsWith(".sql")).sort())sqlite.exec(readFileSync(folder+"/"+f,"utf8"));
  }else sqlite.exec("CREATE TABLE audit(seq INTEGER PRIMARY KEY,at INTEGER,actor TEXT,action TEXT,target TEXT,detail TEXT)");
  const db={prepare(sql){const stmt=sqlite.prepare(sql);return {bind(...args){return {
    run:()=>({meta:stmt.run(...args)}),first:()=>stmt.get(...args)
  }}}}};
  const current=async()=>pilotPolicy(2,await activeTariff(db,2,now));
  assert.equal(await applyObservation(db,row,now),true);
  const original=await current(),locked=priceFor(original,4500,2,10,12);
  assert.equal(locked.fare,49);
  assert.equal(await applyObservation(db,row,now),false);
  assert.equal(await applyObservation(db,{...row,cents:9000},now),false);
  assert.equal(await applyObservation(db,{...row,week:"2026-12-01"},now),false);
  assert.equal(await applyObservation(db,{...row,week:"2026-12-15",cents:8000},now),true);
  const latest=await current();
  assert.notEqual(latest.version,original.version);
  assert.equal(priceFor(latest,4500,2,10,12).fare,52);
  assert.equal(locked.fare,49);
  assert.equal(await activeTariff(db,0,now),null);
  assert.equal(await activeTariff(db,1,now),null);
  sqlite.prepare("INSERT INTO audit(at,actor,action,target,detail) VALUES(?, 'admin','tariffApprove','manual',?)")
    .run(now,JSON.stringify({vehicle:2,effectiveAt:now,fuelCents:8250}));
  assert.equal(await applyObservation(db,{...row,week:"2026-12-15"},now),false);
  assert.equal((await current()).fuelCents,8250);
  assert.equal(await applyObservation(db,{...row,week:"2026-12-22"},now+7*86400000),true);
  sqlite.close();
});
