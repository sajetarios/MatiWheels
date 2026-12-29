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
async function inbox({android=false,configured=true,permission='default',rotated=false,automatic=false,preference='',foreign=false,allowed=false}={}){
  const body=new Element(), events=[], store=new Map()
  let registered=false, bell, pref=preference
  const cache={
    put:(k,v)=>store.set(k,v),delete:k=>store.delete(k),match:k=>store.get(k)?.clone()
  }
  if(foreign)store.set('/.mw-account',new Response('other-account'))
  let sub=rotated?{options:{applicationServerKey:new Uint8Array([9]).buffer},
    unsubscribe:async()=>{events.push('unsubscribe');sub=null;return true}}:null
  const worker={pushManager:{getSubscription:async()=>sub,subscribe:async()=>{
    events.push('subscribe')
    return sub={endpoint:'https://example.invalid/new'}
  }},getNotifications:async()=>{throw Error('Unavailable')}}
  const ctx={document:{body,createElement:()=>new Element(),createElementNS:()=>new Element(),addEventListener(){}},
    addEventListener(){},crypto,TextEncoder,Response,btoa,atob,setTimeout,clearTimeout,setInterval(){},
    location:{hash:''},URLSearchParams,caches:{open:async()=>cache,delete:async()=>{store.clear();return true}},
    localStorage:{getItem:()=>pref,setItem:(_,v)=>{pref=v}},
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
    return {enabled:registered,allowed}
  }}
  runInNewContext(source,ctx)
  ctx.mwAlerts.mount(android?'driver':'passenger','synthetic',{before:b=>{bell=b}})
  await ctx.mwAlerts.refreshNative()
  const click=name=>body.all().find(el=>el.attrs['aria-label']===name||el.textContent===name).onclick()
  if(automatic){
    // mount() starts an async refresh; flush any overlapping completion.
    await new Promise(resolve=>setTimeout(resolve,15))
    return {events,ready:ctx.mwAlerts.ready('synthetic'),setup:bell.attrs['data-push-setup']==='true',
      dialogOpen:!!body.children[0].open,openInbox:()=>bell.onclick(),
      hasSetupAction:()=>body.all().some(el=>el.textContent==='Enable phone notifications'),
      enableFromInbox:()=>click('Enable phone notifications'),
      turnOff:()=>click('Phone notifications'),pref:()=>pref}
  }
  bell.onclick()
  await ctx.mwAlerts.refreshNative()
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


test('new ride account receives a direct enable prompt without a silent system permission request',async()=>{
  const r=await inbox({automatic:true})
  assert.equal(r.setup,true)
  assert.equal(r.dialogOpen,false) // Keep ride controls usable on initial load.
  assert.equal(r.ready,false)
  assert.ok(!r.events.includes('permit'))
  r.openInbox()
  assert.equal(r.hasSetupAction(),true)
  await r.enableFromInbox()
  assert.ok(r.events.includes('permit') && r.events.includes('alertRegister'))
})
test('already granted web permission automatically registers a new device',async()=>{
  const r=await inbox({automatic:true,permission:'granted'})
  assert.equal(r.ready,true)
  assert.ok(r.events.includes('alertRegister'))
  assert.ok(!r.events.includes('permit'))
})
test('auto-enrollment never takes over another browser account',async()=>{
  const r=await inbox({automatic:true,permission:'granted',foreign:true})
  assert.equal(r.ready,false)
  assert.equal(r.setup,true)
  assert.ok(!r.events.includes('alertRegister'))
})
test('explicit off and deferred permission are respected even if browser permission is granted',async()=>{
  for(const preference of ['off','later:'+(Date.now()+86400000)]){
    const r=await inbox({automatic:true,permission:'granted',preference})
    assert.equal(r.ready,false)
    assert.equal(r.setup,false)
    assert.ok(!r.events.includes('alertRegister'))
  }
})
test('Android already allowed by OS enrolls automatically with native permission status',async()=>{
  const r=await inbox({automatic:true,android:true,allowed:true})
  assert.equal(r.ready,true)
  assert.ok(r.events.includes('pushOn'))
})
test('server missing push credentials never requests permissions automatically',async()=>{
  for(const android of [false,true]){
    const r=await inbox({automatic:true,android,configured:false,allowed:true,permission:'granted'})
    assert.equal(r.ready,false)
    assert.equal(r.setup,false)
    assert.ok(!r.events.includes('pushOn')&&!r.events.includes('permit'))
  }
})

test('owner inbox uses the private session and filters rental activity and unread items', async()=>{
  const body=new Element(),requests=[]
  let bell
  const ctx={document:{body,createElement:()=>new Element(),createElementNS:()=>new Element(),addEventListener(){}},
    addEventListener(){},setInterval(){},navigator:{},URLSearchParams,
    location:{origin:'https://admin.matiwheels.com',hash:''},
    fetch:async(url,options)=>{
      requests.push({url,options})
      return Response.json({items:[
        {kind:'rentalApplication',title:'Rental profile',body:'Review profile',created:1,seen:0},
        {kind:'service',title:'Service update',body:'Details',created:2,seen:1}
      ]})
    }}
  ctx.window=ctx
  runInNewContext(source,ctx)
  ctx.mwAlerts.mount('admin','mwa.test',{before:b=>{bell=b}})
  bell.onclick()
  await ctx.mwAlerts.refreshNative()
  assert.match(bell.attrs['aria-label'],/1 unread/)
  const find=title=>body.all().find(el=>el.textContent===title)
  assert.ok(find('Service update'))
  await find('Rentals').onclick()
  assert.ok(find('Rental profile'))
  assert.ok(!find('Service update'))
  await find('Unread (1)').onclick()
  assert.ok(!find('Service update'))
  await find('Refresh').onclick()
  for(const {url,options} of requests){
    assert.equal(url,'/session')
    assert.equal(options.headers.Authorization,undefined)
    assert.equal(JSON.parse(options.body).sessionProof,'mwa.test')
  }
})
