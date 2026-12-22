import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const src=readFileSync("cloud/admin.js","utf8");
function setup(fetch,privateConsole=true){
  const clicks={}, events={}, images=[], controls=[], photos=[];
  const box={replaceChildren(){},dataset:{},addEventListener(name,cb){events[name]=cb}};
  const element=()=>({setAttribute(){},style:{},prepend(){},isConnected:true,classList:{add(){}},
    addEventListener(event,fn){this[event]=fn},decode:async()=>{}});
  const input=element(), review={...element(),open:true,querySelectorAll:()=>controls};
  const ctx={key:"mwa.test",privateConsole,vehicleNames:{},location:{protocol:"https:"},
    document:{hidden:false,createElement:()=>input},el:(_,tag)=>{
      if(tag==="div" && !box.created){box.created=true;return box;}
      const node=element();
      if(tag==="img")images.push(node);
      if(tag==="details")photos.push(node);
      return node;
    },disclosure:()=>review,
    button:(_,label,fn)=>{clicks[label]=fn;const control={};controls.push(control);return control},AbortSignal,fetch};
  runInNewContext(src.slice(src.indexOf("function verificationTools"),src.indexOf("function hidePrivateReviews")),ctx);
  ctx.verificationTools({}, {}, {id:"sample",check:{revision:2,vehicle:{},privateReview:true,state:"pending",deadline:Date.now()+60000}});
  return {ctx,clicks,input,photos,review,open:clicks["Open private documents"],events,box,images};
}
const ok=()=>Response.json({fields:{},proof:"test",images:{photo:"YWJj"}});
test("private review uses dedicated session only on admin host",async()=>{
  for(const dedicated of [true,false]){
    const ui=setup(async(url,opts)=>{
      assert.equal(url,dedicated?"/session":"/admin/placements");
      assert.equal(opts.headers.Authorization,dedicated?undefined:"Bearer mwa.test");
      assert.equal(opts.redirect,"manual");
      assert.equal(opts.cache,"no-store");
      assert.deepEqual(JSON.parse(opts.body),{id:"sample",revision:2,op:"readReview",...(dedicated?{sessionProof:"mwa.test"}:{})});
      return ok();
    },dedicated);
    await ui.open();
    assert.equal(ui.images.length,1);
  }
});
test("redirect and connection failures permit a deliberate retry",async()=>{
  const replies=[{type:"opaqueredirect"},new TypeError("Failed to fetch"),ok()];
  const ui=setup(async()=>{const r=replies.shift();if(r instanceof Error)throw r;return r});
  await ui.open();assert.match(ui.box.textContent,/Sign in/);
  await ui.open();assert.match(ui.box.textContent,/connection/);
  await ui.open();assert.equal(ui.images.length,1);
});
test("hidden review discards in-flight photos",async()=>{
  const ui=setup(async()=>ok());
  const pending=ui.open();ui.events.clearReview();await pending;
  assert.equal(ui.images.length,0);
});

test("confirmed driver decisions wait for presence and never replay",async()=>{
  for(const mode of ["ok","failed","changed","closed","hidden","logout"]){
    const ui=setup(async()=>ok()), sent=[];
    const gate=Promise.withResolvers();
    Object.assign(ui.ctx,{confirm:()=>true,presenceRefresh:gate.promise,busy:true,
      deadline:Date.now()+60000,run:(op,args)=>sent.push([op,args]),$:()=>({})});
    await ui.open();
    ui.photos[0].open=true;
    await ui.photos[0].toggle();
    ui.input.checked=true;
    ui.input.onchange();
    ui.clicks["Approve driver"]();
    ui.clicks["Approve driver"]();
    assert.equal(sent.length,0);
    ui.ctx.busy=false;
    if(mode==="closed")ui.review.open=false;
    if(mode==="hidden")ui.events.clearReview();
    if(mode==="logout")ui.ctx.key="";
    gate.resolve(mode==="failed"?undefined:{drivers:[{id:"sample",check:{
      privateReview:true,state:"pending",revision:mode==="changed"?3:2}}]});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(sent.length,mode==="ok"?1:0,mode);
    if(sent.length){
      assert.equal(sent[0][0],"verify");
      assert.deepEqual({...sent[0][1]},{id:"sample",revision:2,attest:true,proof:"test"});
    }
  }
});
