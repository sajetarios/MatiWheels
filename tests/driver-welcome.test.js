import test from 'node:test'
import assert from 'node:assert/strict'
import {decideReview} from '../cloud/driver-review.js'
import {sign} from '../cloud/security.js'

test('official approval grants non-cash credits once, including after resubmission', async () => {
  const ledger = []
  const db = {env:{OFFICIAL_DB:{}, MW_PEPPER:'synthetic'}, enabled:false, adminDigest:'test',
    guard(){}, noTrip(){}, add(){}, money(d, amount, reason, event){
      d.balance += amount
      ledger.push({amount,reason,event})
    }}
  const driver = {id:'example',balance:0}
  async function review(revision, op='verify', attest=true) {
    driver.check = {state:'pending',revision,deadline:Date.now()+60000,validUntil:Date.now()+60000}
    const proof = await sign(db.env.MW_PEPPER,'review:example:'+revision+':test')
    await decideReview(db,driver,{op,revision,attest,proof,note:'Check license'})
  }
  await review(1,'correction')
  await review(3,'rejectDriver')
  await assert.rejects(review(5,'verify',false))
  db.enabled=true
  await review(7)
  db.enabled=false
  delete db.env.OFFICIAL_DB
  await review(9)
  assert.equal(ledger.length,0)
  db.env.OFFICIAL_DB={}
  await review(11)
  assert.equal(driver.balance,50000)
  await assert.rejects(decideReview(db,driver,{op:'verify',revision:11}))
  driver.balance=0
  await review(13)
  assert.equal(driver.balance,0)
  assert.deepEqual(ledger,[{amount:50000,reason:'Welcome test credits',event:'welcome-test-example'}])
})
