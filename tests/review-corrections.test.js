import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { submitReview, readReview, decideReview } from "../cloud/driver-review.js";

test("pedicab corrections reuse only retained photos within the original deadline",async()=>{
  const sql=new DatabaseSync(":memory:");
  sql.exec("CREATE TABLE driver_reviews(driver TEXT PRIMARY KEY,revision INTEGER,plate_key TEXT,body_key TEXT,sealed TEXT,deadline INTEGER)");
  const db={
    env:{MW_MEDIA:"test-media",MW_PEPPER:"test-pepper"},
    noTrip(){},save(){},audit(){},commit(){},
    first(query,...values){if(query.includes("driver_reviews"))return sql.prepare(query).get(...values)},
    guard(query,...values){assert.ok(this.first(query,...values))},
    add(query,...values){if(query.includes("driver_reviews"))sql.prepare(query).run(...values)}
  };
  const driver={role:"driver",id:"fixture",check:{revision:1,state:"registered"}};
  const jpeg=n=>Buffer.from([255,216,255,192,0,11,8,0,64,0,64,1,1,17,0,255,218,0,2,n,255,217]).toString("base64");
  const submit=images=>submitReview(db,driver,{revision:driver.check.revision,application:{
    v:2,name:"Sample Driver",ownership:"Owned",motorized:false,permit:true,body:"MT-123",
    seats:2,year:2020,make:"Local",model:"Sidecar",color:"Blue",permitUntil:"2099-12-31",
    consent:true,allowReuse:true,images
  }});
  const correct=replace=>decideReview(db,driver,{revision:driver.check.revision,op:"correction",note:"Please update",replace});
  await submit({portrait:jpeg(1),front:jpeg(2),rear:jpeg(3),identity:jpeg(4),permit:jpeg(5)});
  const deadline=driver.check.deadline;
  await correct(["Vehicle front"]);
  assert.equal(driver.check.savedKeys.length,4);
  await assert.rejects(submit({}),e=>e instanceof Response && e.status===409);
  await submit({front:jpeg(6)});
  await correct([]);
  await submit({});
  const review=await readReview(db,driver,{revision:driver.check.revision});
  assert.equal(review.images["Vehicle front"],jpeg(6));
  assert.equal(review.images["Recent face photo"],jpeg(1));
  assert.equal(Object.keys(review.images).length,5);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM driver_reviews").get().n,1);
  assert.equal(driver.check.deadline,deadline);
  await correct([]);
  driver.check.deadline=Date.now()-1;
  await assert.rejects(submit({}),e=>e instanceof Response && e.status===409);
  sql.close();
});
