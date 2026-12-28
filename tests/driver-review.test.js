import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {validateReview,submitReview,readReview,decideReview} from '../cloud/driver-review.js'

const jpeg='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAAwADADAREAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAYJ/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8Anu1TQ4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//Z'
const tomorrow=new Date(Date.now()+7*86400000).toISOString().slice(0,10)
function application(v=2) {
  const a={name:'Synthetic Reviewer',make:'Maker',model:'Model',year:2024,color:'Blue',ownership:'Owned',
    plate:'ABC 123',body:'MT-43',v,seats:[4,1,5][v],motorized:true,permit:true,consent:true,images:{}}
  const {docs,dates}=driverRequirements(v,a)
  for(const k of Object.keys(docs))a.images[k]=jpeg
  for(const k of Object.keys(dates))a[k]=tomorrow
  return a
}
function store(){
  const sql=new DatabaseSync(':memory:')
  sql.exec('CREATE TABLE media (driver TEXT); CREATE TABLE accounts (id TEXT, role TEXT, profile TEXT);')
  sql.exec(readFileSync('cloud/migrations/0006-driver-reviews.sql','utf8'))
  for(const file of ["0005-safety","0008-alerts"])sql.exec(readFileSync("cloud/migrations/"+file+".sql","utf8"))
  return {env:{MW_MEDIA:'fixture media',MW_PEPPER:'fixture pepper'},adminDigest:'fixture',
    first:(q,...args)=>sql.prepare(q).get(...args),add:(q,...args)=>sql.prepare(q).run(...args),
    guard(q,...args){assert.ok(this.first(q,...args))},audit(){},commit(){},save(){},noTrip(){}}
}
const driver=id=>({id,role:'driver',vehicle:2,check:{state:'registered',revision:1}})
const refused=e=>e instanceof Response && e.status===409
test('vehicle-specific evidence, dates, seats and consent',()=>{
  for(const v of [0,1,2]){
    const a=application(v)
    assert.equal(validateReview(a).vehicle.seats,a.seats)
    for(const change of [{name:''},{seats:9},{consent:false},{images:{}},{licenseUntil:'2001-01-01'},{plate:''}])
      assert.throws(()=>validateReview({...a,...change}),refused)
  }
  const a=application()
  assert.throws(()=>validateReview({...a,body:''}),refused)
  assert.throws(()=>validateReview({...a,ownership:'Borrowed'}),refused)
  a.motorized=false;a.plate='';a.images.identity=jpeg
  assert.equal(validateReview(a).vehicle.number,a.body)
})
test('private submissions are sealed and bound to one reviewer session and revision',async()=>{
  const db=store(),d=driver('one'),q={revision:1,application:application()}
  await submitReview(db,d,q)
  assert.equal(d.check.state,'pending')
  const record=db.first('SELECT * FROM driver_reviews')
  assert.ok(record.sealed&&!record.sealed.includes(q.application.name))
  assert.ok(!JSON.stringify(d).includes(q.application.name))
  await assert.rejects(submitReview(db,d,q),refused)
  for(const change of [{plate:'abc-123',body:'MT-71'},{plate:'DEF-789',body:'mt43'}])
    await assert.rejects(submitReview(db,driver('two'),{...q,application:{...q.application,...change}}),refused)
  const review=await readReview(db,d,{revision:2})
  assert.equal(review.fields['Legal name'],q.application.name)
  assert.ok(review.images['Vehicle front'])
  const decision={op:'verify',revision:2,proof:review.proof,attest:true}
  await assert.rejects(decideReview(db,d,{...decision,attest:false}),refused)
  await assert.rejects(decideReview({...db,adminDigest:'another'},d,decision),refused)
  await decideReview(db,d,decision)
  assert.equal(d.check.state,'approved')
  assert.equal(d.check.plateNumber,'ABC 123')
  assert.equal(d.check.bodyNumber,'MT-43')
  assert.equal(d.check.expires,undefined)
  assert.equal(d.check.validUntil,undefined)
  assert.equal(db.first('SELECT sealed FROM driver_reviews').sealed,null)
  await assert.rejects(readReview(db,d,{revision:2}),refused)
  await assert.rejects(submitReview(db,driver('two'),q),refused)
  db.add('DELETE FROM driver_reviews')
  db.add('INSERT INTO accounts VALUES(?,?,?)',d.id,d.role,JSON.stringify(d))
  await assert.rejects(submitReview(db,driver('two'),q),refused)
  await assert.rejects(submitReview(db,driver('two'),{...q,application:{...q.application,plate:'XYZ 456'}}),refused)
})
test('correction and rejection remove evidence and permit a corrected submission',async()=>{
  const d=driver('one'),db=store()
  for(const op of ['correction','rejectDriver']){
    await submitReview(db,d,{revision:d.check.revision,application:application()})
    const revision=d.check.revision
    await assert.rejects(decideReview(db,d,{revision,op,note:''}),refused)
    await decideReview(db,d,{revision,op,note:'Update the vehicle photo'})
    assert.equal(d.check.note,'Update the vehicle photo')
    assert.equal(db.first('SELECT * FROM driver_reviews'),undefined)
  }
})
