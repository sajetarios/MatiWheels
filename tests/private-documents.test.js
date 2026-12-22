import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const src=readFileSync("cloud/admin.js","utf8");
function setup(fetch,privateConsole=true){
  const clicks={}, events={}, images=[];
  const box={replaceChildren(){},dataset:{},addEventListener(name,cb){events[name]=cb}};
  const element=()=>({style:{},prepend(){},addEventListener(){}});
  const ctx={key:"mwa.test",privateConsole,vehicleNames:{},location:{protocol:"https:"},
    document:{hidden:false,createElement:element},el:(_,tag)=>{
      if(tag==="div")return box;
      const node=element();
      if(tag==="img")images.push(node);
      return node;
    },disclosure:()=>({open:true,isConnected:true,addEventListener(){}}),
    button:(_,label,fn)=>{clicks[label]=fn;return {}},AbortSignal,fetch};
  runInNewContext(src.slice(src.indexOf("function verificationTools"),src.indexOf("function hidePrivateReviews")),ctx);
  ctx.verificationTools({}, {}, {id:"sample",check:{revision:2,vehicle:{},privateReview:true,state:"pending",deadline:Date.now()+60000}});
  return {open:clicks["Open private documents"],events,box,images};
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
