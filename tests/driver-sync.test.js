import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const source=readFileSync(new URL('../web/pilot.js',import.meta.url),'utf8')
function scenario(s,confirmLocation=false){
 const state={role:'driver',trip:{id:7,s,confirmLocation}}
 const elements={},requests=[]
 const $=id=>elements[id]??={dataset:{},textContent:'',getAttribute(k){return this[k]},
  setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]}}
 const noop=()=>{}
 const ctx={
  $,t:state,token:'current',appRole:'driver',driver:true,busy:false,callInFlight:null,cancelPending:null,
  syncFailures:0,document:{hidden:false},window:{},places:[],matchingFields:()=>({}),
  navigator:{geolocation:{getCurrentPosition(ok){ctx.fix=ok}}},matchingSampleFrom:p=>p,
  portalSessions:{tab:{setItem:noop},read:()=>true},sessionName:'driver',
  forApp:x=>x,completeStartup:noop,paint:noop,resetPickup:noop,refreshLive:noop,
  syncMatchingWatch:noop,syncShift:noop,syncWaitLock:noop,
  expirePortalSession(){ctx.token='';ctx.t=null},
  AbortController,AbortSignal,setTimeout,clearTimeout,
  fetch:(_,options)=>new Promise((resolve,reject)=>{
   requests.push({...JSON.parse(options.body),reply:(data=state,status=200)=>
    resolve({ok:status===200,status,json:async()=>data})})
   options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true})
  })
 }
 vm.runInNewContext(source.slice(source.indexOf('async function call(op'),source.indexOf('let passengerReady='))+
  source.slice(source.indexOf("$('go').onclick="),source.indexOf("$('cancel').onclick=")),ctx)
 return {ctx,requests,tap:$('go').onclick,$}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve))
for(const s of [1,2,3,4])test('single submission during refresh at stage '+s,async()=>{
 const {ctx,requests,tap,$}=scenario(s)
 const poll=ctx.call('get')
 const action=tap()
 await tap()
 requests[0].reply()
 await poll
 await tick()
 assert.deepEqual(requests.map(r=>r.op),['get',s===1?'accept':'advance'])
 assert.equal(requests[1].s,s)
 assert.equal(requests[1].id,7)
 requests[1].reply()
 await action
 assert.equal($('alert').textContent,'')
 assert.equal(ctx.busy,false)
})
test('slow poll yields to finish without a reconnect warning',async()=>{
 const {ctx,requests,tap,$}=scenario(4)
 const poll=ctx.call('get')
 const action=tap()
 await poll
 await tick()
 assert.equal(ctx.syncFailures,0)
 assert.equal($('alert').textContent,'')
 assert.equal(requests[1].op,'advance')
 requests[1].reply({error:'Review ride'},409)
 await action
 assert.equal(requests.length,2)
 assert.equal($('alert').textContent,'Review ride')
})
for(const change of ['session','ride','stage','expired'])test('discard tap after changed '+change,async()=>{
 const {ctx,requests,tap}=scenario(1)
 const poll=ctx.call('get')
 const action=tap()
 if(change==='session')ctx.token='other'
 requests[0].reply({role:'driver',trip:{id:change==='ride'?8:7,s:change==='stage'?2:1}},change==='expired'?401:200)
 await Promise.all([poll,action])
 assert.equal(requests.length,1)
})
test('GPS confirmation and a new poll can overlap safely',async()=>{
 const {ctx,requests,tap}=scenario(1,true)
 const action=tap()
 const poll=ctx.call('get')
 await tap()
 ctx.fix({accuracy:5})
 await tick()
 requests[0].reply()
 await poll
 await tick()
 assert.equal(requests.length,2)
 assert.equal(requests[1].matchingFix.accuracy,5)
 requests[1].reply()
 await action
})
test('different ride while waiting for GPS never receives the tap',async()=>{
 const {ctx,requests,tap}=scenario(1,true)
 const action=tap()
 ctx.t.trip={id:8,s:1}
 ctx.fix({accuracy:5})
 await action
 assert.equal(requests.length,0)
})
const security=readFileSync(new URL('../web/security-ui.js',import.meta.url),'utf8')
for(const reason of ['TimeoutError','NotAllowedError','success'])test('passkey sign-in '+reason,async()=>{
 const btn={innerHTML:'Use a passkey'},err={}
 let signedIn=false
 const ctx={
  $:id=>id==='authError'?err:null,passkeySupported:()=>true,
  b64uDecode:x=>x,b64uEncode:x=>x,location:{protocol:'https:'},
  postJson:async payload=>{
   if(payload.op==='passkeyAuthBegin'){
    assert.equal(btn.textContent,'Starting passkey sign-in…')
    if(reason==='TimeoutError')throw {name:reason}
    return {ok:true,data:{publicKey:{challenge:'test'}}}
   }
   assert.equal(btn.textContent,'Signing in…')
   return {ok:true,data:{token:'test',role:'driver'}}
  },
  navigator:{credentials:{get:async()=>{
   assert.equal(btn.textContent,'Waiting for device verification…')
   if(reason==='NotAllowedError')throw {name:reason}
   return {response:{}}
  }}},openMode:()=>{signedIn=true;return true}
 }
 vm.runInNewContext(security.slice(security.indexOf('async function performPasskeySignin'),security.indexOf('async function enrollPasskey')),ctx)
 await ctx.performPasskeySignin(btn)
 assert.equal(btn.disabled,false)
 assert.equal(signedIn,reason==='success')
 if(reason==='TimeoutError')assert.match(err.textContent,/connection/)
 if(reason==='NotAllowedError')assert.match(err.textContent,/password/)
})

test('pushes during an account read cause one follow-up read for the same session',async()=>{
 let resolve,reads=0
 const ctx={callInFlight:{done:new Promise(ok=>{resolve=ok})},token:'a',busy:true,navigator:{},document:{},
  window:{mwAuthReady:true},passengerReady:true,editingApplication:false,t:{},call:op=>{assert.equal(op,'get');reads++}}
 vm.runInNewContext(source.slice(source.indexOf('function refreshSession(event)'),source.indexOf('// Keep booking and live ride'))+
  source.slice(source.indexOf('function queuePushRefresh()'),source.indexOf("window.addEventListener('mwPushSync'")),ctx)
 ctx.refreshSession({type:'mwPushSync'})
 ctx.refreshSession({type:'mwPushSync'})
 assert.equal(reads,0)
 ctx.busy=false
 resolve()
 await ctx.callInFlight.done
 assert.equal(reads,1)
 ctx.busy=true
 ctx.callInFlight={done:Promise.resolve()}
 ctx.refreshSession({type:'mwPushSync'})
 ctx.token='b'
 ctx.busy=false
 await ctx.callInFlight.done
 assert.equal(reads,1)
})

test('a slow background account read does not swallow a driver going offline',async()=>{
 const {ctx,requests}=scenario(1)
 ctx.t={role:'driver',online:true,history:[]}
 const poll=ctx.call('get')
 const action=ctx.call('offline')
 await poll
 await tick()
 assert.deepEqual(requests.map(r=>r.op),['get','offline'])
 requests[1].reply({...ctx.t,online:false})
 await action
 assert.equal(ctx.t.online,false)
 assert.equal(ctx.syncFailures,0)
})

test('foreground payment acknowledgement waits for the read without resending a write',async()=>{
 const {ctx,requests}=scenario(5)
 ctx.appRole='passenger';ctx.driver=false
 ctx.t={role:'passenger',trip:{id:7,s:5},history:[]}
 const poll=ctx.call('get')
 const action=ctx.call('offerPayment',{id:7,idempotencyKey:'same-intent'})
 await poll
 await tick()
 assert.deepEqual(requests.map(r=>r.op),['get','offerPayment'])
 assert.equal(requests[1].idempotencyKey,'same-intent')
 requests[1].reply(ctx.t)
 await action
 assert.equal(requests.length,2)
 assert.equal(ctx.busy,false)
})

test('a queued reconnect/visibility burst is coalesced after the active request',async()=>{
 let finish,reads=0
 const ctx={callInFlight:{done:new Promise(ok=>{finish=ok})},token:'a',busy:true,navigator:{},document:{},
  window:{mwAuthReady:true},passengerReady:true,editingApplication:false,t:{},call:op=>{assert.equal(op,'get');reads++}}
 vm.runInNewContext(source.slice(source.indexOf('function refreshSession(event)'),source.indexOf('// Keep booking and live ride'))+
  source.slice(source.indexOf('function queuePushRefresh()'),source.indexOf("window.addEventListener('mwPushSync'")),ctx)
 for(const type of ['online','visibilitychange','mwPushSync','pageshow'])ctx.refreshSession({type})
 assert.equal(reads,0)
 ctx.busy=false;finish()
 await ctx.callInFlight.done
 assert.equal(reads,1)
 let finish2
 ctx.busy=true;ctx.callInFlight={intentWaiting:true,done:new Promise(ok=>{finish2=ok})}
 ctx.refreshSession({type:'online'})
 ctx.busy=false;finish2()
 await ctx.callInFlight.done
 assert.equal(reads,1,'confirmed action must retain priority over a queued poll')
})


test('checksum-pinned passenger booking yields only after the booking is confirmed',()=>{
 const callbacks=[],pending={op:'get',yielded:0,yieldToRide(){this.yielded++}}
 const ctx={appRole:'passenger',callInFlight:pending,token:'current',t:{approved:true},document:{hidden:false},
  bookingPending:false,$:()=>({open:true}),setTimeout:(f,ms)=>{assert.equal(ms,300);callbacks.push(f)}}
 const start=source.indexOf('function yieldPassengerBookingRead(')
 const end=source.indexOf("document.addEventListener('click',yieldPassengerBookingRead",start)
 vm.runInNewContext(source.slice(start,end),ctx)
 const click={target:{closest:selector=>selector==='#rdBook,#anyDriver'}}
 ctx.yieldPassengerBookingRead(click)
 callbacks.shift()()
 assert.equal(pending.yielded,0,'cancelled confirmation never aborts the poll')
 ctx.yieldPassengerBookingRead(click)
 ctx.bookingPending=true
 callbacks.shift()()
 assert.equal(pending.yielded,1)
 assert.equal(pending.intentWaiting,true)
 ctx.yieldPassengerBookingRead(click)
 ctx.token='different'
 callbacks.shift()()
 assert.equal(pending.yielded,1,'changed session never aborts the new user read')
})
