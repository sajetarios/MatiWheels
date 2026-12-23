import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const read = path => readFileSync(path, 'utf8')
const worker = read('cloud/worker.js')
const client = read('web/pilot.js')
const join = read('web/join/index.html')

for (const role of ['passenger','driver']) {
  test(role + ' registration uses the public signup form', () => {
    assert.ok(join.includes(role==='driver'?'/driver/?signup=1':'href="/?signup=1"'))
    const html = read('web/'+role+'/index.html')
    const form = html.slice(html.indexOf('<form id=auth'),html.indexOf('</form>'))
    assert.doesNotMatch(join + form,/pilot|fictional|sample|test only/i)
    assert.match(form,/Your privacy matters/)
    assert.match(form,/View privacy details/)
    assert.match(form,/Paid rides aren’t available yet/)
    assert.match(form,/verify it by SMS/)
    const fields = {}
    const $ = id => fields[id] ??= {value:''}
    const scope = { $, mode:'signin',roleChoice:()=>role,show:(id,on)=>$(id).hidden=!on }
    vm.runInNewContext(client.slice(client.indexOf('function setMode(next)'),client.indexOf("$('accountRole').onchange"))+";setMode('signup')",scope)
    assert.equal($('registrationInfo').hidden,false)
    assert.equal($('approval').hidden,role!=='driver')
    vm.runInNewContext("setMode('signin')",scope)
    assert.equal($('registrationInfo').hidden,true)
  })
}

test('launch driver signup saves vehicle without credits, verification or dispatch access',async()=>{
  const method=(a,b)=>worker.slice(worker.indexOf(a),worker.indexOf(b,worker.indexOf(a)))
  const api=vm.runInNewContext('({'+method('async auth(q, ip)','noTrip(a,b)')+','+method('async application(u, q)','async act(token')+'})',{
    id:()=> 'fixture',sign:async()=> 'digest',verify:async()=> 'verifier',DAY:86400000,
    json:JSON.stringify,check:assert.ok,integer:(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b
  })
  let profile
  Object.assign(api,{env:{},throttle(){},first(){},audit(){},commit(){},
    add(sql,...args){if(sql.includes('INSERT INTO accounts'))profile=JSON.parse(args.at(-1))},
    money(){assert.fail('unexpected opening credits')}
  })
  const q={op:'signup',role:'driver',name:'Alex',phone:'09000000000',password:'local fixture only',v:2,registration:'launch'}
  await api.auth(q,'local')
  assert.equal(profile.vehicle,2)
  assert.equal(profile.balance,0)
  assert.equal(profile.online,false)
  assert.equal(profile.check.state,'registered')
  for(const op of ['submitCheck','saveApplication'])
    await assert.rejects(api.application(profile,{op}),/private verification form/)
  await assert.rejects(api.auth({...q,phone:'123'},'local'),/mobile number/)
})
