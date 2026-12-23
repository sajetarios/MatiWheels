import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";

const source=readFileSync("web/alert-worker.js","utf8");
async function background(responses){
  const handlers={},messages=[],opened=[];
  let pending,calls=0;
  const self={
    addEventListener:(name,fn)=>handlers[name]=fn,
    registration:{showNotification:(title,options)=>messages.push({title,...options})},
    clients:{matchAll:async()=>[],openWindow:url=>opened.push(url)}
  };
  vm.runInNewContext(source,{self,AbortSignal,setTimeout,
    caches:{open:async()=>({match:async()=>new Response("a".repeat(64))})},
    fetch:async()=>{
      const next=responses[calls++];
      if(next===0)throw Error("offline");
      if(typeof next==="number")return new Response(null,{status:next});
      return Response.json(next);
    }
  });
  const waitUntil=task=>pending=task;
  handlers.push({waitUntil,data:{json:()=>({ticket:"b".repeat(48)})}});
  await pending;
  if(messages.length){
    handlers.notificationclick({notification:{...messages[0],close(){}},waitUntil});
    await pending;
  }
  return {messages,opened,calls};
}
const decision={kind:"decision",event:"driver.decision.driver..3",role:"driver",expires:Date.now()+60000,body:"Open your profile"};
for(const title of ["Additional documents needed","Application approved","Application rejected"]){
  test(title+" opens the driver alert with no app windows",async()=>{
    const {messages,opened}=await background([{...decision,title}]);
    assert.equal(messages.length,1);
    assert.equal(messages[0].title,title);
    assert.deepEqual(opened,["/driver/#alert="+decision.event]);
  });
}
test("wake-up failures retry once, revoked or expired alerts stay silent",async()=>{
  for(const status of [0,503]){
    const result=await background([status,{...decision,title:"Additional documents needed"}]);
    assert.equal(result.calls,2);
    assert.equal(result.messages.length,1);
  }
  for(const response of [403,410,{...decision,expires:1}]){
    const result=await background([response]);
    assert.equal(result.calls,1);
    assert.equal(result.messages.length,0);
  }
});

test("a second account reading its inbox preserves the driver's push binding",async()=>{
  const window={addEventListener(){}},node=()=>({append(){},setAttribute(){},querySelectorAll(){return []}});
  const changes=[];
  const cache={match:async()=>new Response("driver-fingerprint"),delete:key=>changes.push(key)};
  const context={window,document:{body:node(),createElement:node,addEventListener(){}},
    navigator:{},crypto,TextEncoder,btoa,location:{hash:""},URLSearchParams,
    setInterval(){},clearInterval(){},fetch:async()=>Response.json({items:[],registered:false}),
    caches:{open:async()=>cache}};
  Object.assign(window,{caches:context.caches,crypto});
  vm.runInNewContext(readFileSync("web/alerts.js","utf8"),context);
  let painted=false;
  window.mwAlerts.mount("driver","other-session",{before(){}},()=>{});
  window.mwAlerts.verificationStatus({isConnected:true,set textContent(value){painted=value.includes("off for this driver")}},2);
  for(let i=0;i<30&&!painted;i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.ok(painted);
  assert.deepEqual(changes,[]);
});
