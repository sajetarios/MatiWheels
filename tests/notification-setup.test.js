import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const source=readFileSync(new URL('../web/alerts.js',import.meta.url),'utf8')
class Element {
  children=[]
  attrs={}
  append(child){this.children.push(child)}
  replaceChildren(){this.children=[]}
  setAttribute(key,value){this.attrs[key]=value}
  showModal(){this.open=true}
  focus(){}
  querySelectorAll(){return []}
  querySelector(selector){return selector==='[role=status]'?this.children[1]:this.children[0].children[1]}
  all(){return [this,...this.children.flatMap(child=>child.all())]}
}
async function inbox({android=false,configured=true,permission='default',rotated=false}={}){
  const body=new Element(), events=[], store=new Map()
  let registered=false, bell
  const cache={
    put:(k,v)=>store.set(k,v),delete:k=>store.delete(k),match:k=>store.get(k)?.clone()
  }
  let sub=rotated?{options:{applicationServerKey:new Uint8Array([9]).buffer},
    unsubscribe:async()=>{events.push('unsubscribe');sub=null;return true}}:null
  const worker={pushManager:{getSubscription:async()=>sub,subscribe:async()=>{
    events.push('subscribe')
    return sub={endpoint:'https://example.invalid/new'}
  }},getNotifications:async()=>{throw Error('Unavailable')}}
  const ctx={document:{body,createElement:()=>new Element(),createElementNS:()=>new Element(),addEventListener(){}},
    addEventListener(){},crypto,TextEncoder,Response,btoa,atob,setTimeout,clearTimeout,setInterval(){},
    location:{hash:''},URLSearchParams,caches:{open:async()=>cache},
    navigator:{serviceWorker:{addEventListener(){},register:async()=>worker,ready:Promise.resolve(worker),getRegistration:async()=>worker}},
    PushManager:class {},Notification:{permission,requestPermission:async()=>{
      events.push('permit')
      return ctx.Notification.permission='granted'
    }},
    fetch:async(_,req)=>{
      const q=JSON.parse(req.body)
      events.push(q.op)
      if(q.op==='alertRegister'){
        registered=true
        return Response.json({secret:'synthetic'})
      }
      return Response.json({items:[],registered,publicKey:configured?'AQID':'',androidConfigured:configured})
    }}
  ctx.window=ctx
  if(android)ctx.mwAndroid={send:async op=>{
    events.push(op)
    if(op==='pushOn'){
      await ctx.mwAlerts.refreshNative()
      registered=true
    }
    return {enabled:registered}
  }}
  runInNewContext(source,ctx)
  ctx.mwAlerts.mount(android?'driver':'passenger','synthetic',{before:b=>{bell=b}})
  await ctx.mwAlerts.refreshNative()
  bell.onclick()
  await ctx.mwAlerts.refreshNative()
  const click=name=>body.all().find(el=>el.attrs['aria-label']===name||el.textContent===name).onclick()
  await click('Notification settings')
  await click('Phone notifications')
  assert.ok(!registered)
  await click('Enable notifications')
  return {events,ready:ctx.mwAlerts.ready('synthetic'),message:body.children[0].children[1].textContent}
}

test('PWA asks for permission, subscribes and verifies ownership even if dismissing old notifications fails',async()=>{
  const {events,ready}=await inbox()
  assert.equal(ready,true)
  assert.deepEqual(events.slice(-4),['permit','subscribe','alertRegister','alerts'])
})
test('rotated web push key is replaced without asking for permission twice',async()=>{
  const {events,ready}=await inbox({permission:'granted',rotated:true})
  assert.equal(ready,true)
  assert.deepEqual(events.slice(-4),['unsubscribe','subscribe','alertRegister','alerts'])
  assert.ok(!events.includes('permit'))
})
test('denied notifications remain off with settings guidance',async()=>{
  const {events,ready,message}=await inbox({permission:'denied'})
  assert.equal(ready,false)
  assert.match(message,/blocked/)
  assert.ok(!events.includes('subscribe'))
})
test('Android resume during permission flow does not replace the pending registration',async()=>{
  const {events,ready}=await inbox({android:true})
  assert.equal(ready,true)
  assert.deepEqual(events.slice(-3),['pushOn','alerts','pushStatus'])
})
test('missing push configuration is explained before requesting device permission',async()=>{
  for(const android of [false,true]){
    const {events,message,ready}=await inbox({android,configured:false})
    assert.equal(ready,false)
    assert.match(message,/not configured/)
    assert.ok(!events.includes('permit')&&!events.includes('pushOn'))
  }
})
