import test from "node:test";
import assert from "node:assert/strict";
import { createPlaceIndex, mountPlacePicker } from "../maps/navigation-lab/place-picker.mjs";
import { acquireOriginFix } from "../maps/navigation-lab/gps-quality.mjs";
import { ACCESS_WAYPOINTS } from "../maps/navigation-lab/access-waypoints.mjs";
import "../web/locations.js";

const find = createPlaceIndex(globalThis.matiLocations, ACCESS_WAYPOINTS, globalThis.matiLocationAliases);
test("search preserves exact catalog and preview-only waypoint identities", () => {
  assert.equal(find("Bus Terminal")[0].key, globalThis.matiLocations.findIndex(r => r[0] === "Bus Terminal"));
  assert.equal(find("Dahican Beach")[0].name, "Dahican Beach");
  assert.ok(find("Amihan-side lane").some(x => x.key === "wp:dahican-amihan-lane" && x.detail === "Preview only"));
  assert.ok(find("Cabuaya").some(x => x.name === "Cabuaya Integrated School"));
  assert.ok(find("").length <= 12);
  assert.deepEqual(find("unmatched-loc-000000"), []);
});

// Minimal event/element fixture: exercise the imported picker itself, including
// the mobile blur-before-click ordering. This is not a real browser/device test.
class Element {
  constructor(doc, tagName) {
    this.doc = doc; this.tagName = tagName; this.children = []; this.attrs = {};
    this.handlers = new Map(); this.value = ""; this.hidden = false; this.textContent = "";
  }
  addEventListener(type, fn, capture = false) {
    const handlers = this.handlers.get(type) || [];
    handlers.push({fn, capture}); this.handlers.set(type, handlers);
  }
  emit(type, extra = {}) {
    const event = { type, target: this, defaultPrevented: false,
      preventDefault(){this.defaultPrevented = true;}, ...extra };
    const path = [];
    for (let node = this; node; node = node.parent) path.push(node);
    for (const node of [...path].reverse()) {
      for (const {fn,capture} of node.handlers.get(type) || []) if(capture) fn(event);
    }
    for (const node of path) {
      for (const {fn,capture} of node.handlers.get(type) || []) if(!capture) fn(event);
    }
    return event;
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node.parent) node.parent.children = node.parent.children.filter(n => n !== node);
      node.parent = this; this.children.push(node);
    }
  }
  before(...nodes) {
    const parent = this.parent;
    for (const node of nodes) {
      node.parent = parent;
      parent.children.splice(parent.children.indexOf(this), 0, node);
    }
  }
  replaceChildren(...nodes) { for(const child of this.children) child.parent = null; this.children=[]; this.append(...nodes); }
  contains(el) { return this === el || this.children.some(child => child.contains(el)); }
  closest(tag) { return this.tagName === tag ? this : this.parent?.closest(tag); }
  querySelectorAll(tag) { return this.children.flatMap(c => [...(c.tagName === tag ? [c] : []), ...c.querySelectorAll(tag)]); }
  setAttribute(key,value) { this.attrs[key] = value; }
  select() {}
  focus() {
    if (this.doc.activeElement === this) return;
    this.doc.activeElement = this;
    this.emit("focus"); this.emit("focusin");
  }
  blur() { this.doc.activeElement = this.doc.body; this.emit("focusout",{ relatedTarget:null }); }
  click() { this.emit("click",{detail:0}); }
}
function fixture(){
  const document = new Element(null,"document");
  document.doc = document;
  document.createElement = tag => new Element(document,tag);
  document.body = document.createElement("body");
  document.append(document.body);
  const newPicker = which => {
    const parent = document.createElement("fieldset");
    const select = document.createElement("select"), coords = document.createElement("div");
    document.body.append(parent);parent.append(select,coords);
    let chosen = null, edits=0;
    const picker = mountPlacePicker({ document, which, select, coordinates:coords, find,
      hasSelection:()=>chosen!==null, onChoose:key=>{chosen=key;}, onEdit:()=>{chosen=null;edits++;} });
    const results = parent.children.find(el=>el.id===which+"-search-results");
    return { ...picker, parent, select, coords, results, chosen:()=>chosen, edits:()=>edits };
  };
  return {document, from:newPicker("from"), to:newPicker("to")};
}
test("touch selection survives a null-relatedTarget blur for both fields", () => {
  const {from,to}=fixture();
  for(const [picker, query, expected] of [[from,"Bus Terminal","Bus Terminal"],[to,"Dahican Beach","Dahican Beach"]]){
    picker.search.focus();picker.search.value=query;picker.search.emit("input");
    const first=picker.results.querySelectorAll("button")[0];
    assert.equal(first.textContent,expected);
    first.emit("pointerdown");
    picker.search.blur(); // Safari keyboard dismissal may happen before click.
    assert.equal(picker.results.hidden,false);
    first.emit("click",{detail:1});
    assert.equal(globalThis.matiLocations[picker.chosen()][0],expected);
    assert.equal(picker.results.hidden,true);
    assert.equal(picker.search.attrs["aria-expanded"],"false");
    assert.equal(picker.select.parent.tagName,"details"); // native fallback remains
    assert.equal(picker.coords.parent.tagName,"details");
  }
  assert.equal(from.chosen(),3);
  assert.equal(to.chosen(),4);
});
test("opening another endpoint or tapping outside dismisses, but editing never selects implicitly", () => {
  const {document,from,to}=fixture();
  from.search.focus();from.search.value="Cabuaya";from.search.emit("input");
  assert.equal(from.chosen(),null);
  assert.equal(from.results.hidden,false);
  to.search.focus();
  assert.equal(from.results.hidden,true);
  assert.equal(to.results.hidden,false);
  document.body.emit("pointerdown");
  assert.equal(to.results.hidden,true);
});
test("keyboard Enter selects one match, Escape dismisses and arrows focus results",()=>{
  const {document,from,to}=fixture();
  from.search.focus();from.search.value="Bus Terminal";from.search.emit("input");
  from.search.emit("keydown",{key:"ArrowDown"});
  assert.equal(document.activeElement,from.results.querySelectorAll("button")[0]);
  document.activeElement.click();
  assert.equal(from.chosen(),3);
  to.search.focus();to.search.value="Cabuaya Integrated School";to.search.emit("input");
  const buttons=to.results.querySelectorAll("button");
  assert.equal(buttons.length,1);
  to.search.emit("keydown",{key:"Enter"});
  assert.equal(globalThis.matiLocations[to.chosen()][0],"Cabuaya Integrated School");
  to.search.emit("click");to.search.emit("keydown",{key:"Escape"});
  assert.equal(to.results.hidden,true);
});

function gpsFixture(){
  let now=1_000_000, success, error, clearCount=0, id=0;
  const tasks = new Map(), results=[], failures=[], progress=[];
  const geolocation={watchPosition(s,e, options){ success=s;error=e;assert.equal(options.enableHighAccuracy,true);assert.equal(options.maximumAge,0);return 8; },
    clearWatch(w){assert.equal(w,8);clearCount++;}};
  const cancel = acquireOriginFix(geolocation,{now:()=>now,
    schedule(fn,ms){const key=++id;tasks.set(key,{fn,at:now+ms});return key;},
    unschedule(key){tasks.delete(key);},
    onSuccess:f=>results.push(f),onError:e=>failures.push(e),onProgress:f=>progress.push(f)
  });
  const advance=ms=>{const end=now+ms;while(true){const next=[...tasks].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>end)break;now=next[1].at;tasks.delete(next[0]);next[1].fn();}now=end;};
  const fix=(accuracy, timestamp=now, lat=6.95)=>success({coords:{latitude:lat,longitude:126.21,accuracy},timestamp});
  return {advance, fix, error:code=>error({code}), cancel, results, failures, progress, clearCount:()=>clearCount, now:()=>now, timers:()=>tasks.size};
}
test("cold GPS start waits through weak and temporary errors and uses actual precise coordinates",()=>{
  const f=gpsFixture();f.fix(120);f.advance(1000);f.error(3);f.fix(30);f.advance(1000);f.fix(9,f.now(),6.950123);
  assert.deepEqual(f.results.map(x=>[x.accuracy,x.lat]),[[9,6.950123]]);
  assert.deepEqual(f.failures,[]);assert.equal(f.clearCount(),1);assert.equal(f.timers(),0);
});
test("usable estimate is not upgraded; waits briefly for refinement",()=>{
  const f=gpsFixture();f.fix(28);f.advance(3000);f.fix(24);assert.equal(f.results.length,0);f.advance(1000);
  assert.equal(f.results[0].accuracy,24);
});
test("later weak observation cannot be replaced with a stale better sample",()=>{
  const f=gpsFixture();f.fix(25);f.advance(3000);f.fix(80);f.advance(27000);
  assert.equal(f.results.length,0);assert.deepEqual(f.failures,["no-usable-fix"]);assert.equal(f.clearCount(),1);
});
test("corrupt, duplicate, future and stale fixes do not grant an origin",()=>{
  const f=gpsFixture();f.fix(100);f.fix(3);f.fix(2,f.now()+6000);f.fix(2,f.now()-30000);f.advance(30000);
  assert.equal(f.results.length,0);assert.deepEqual(f.failures,["no-usable-fix"]);
});
test("permission denial and cancellation clear the temporary watch without a late selection",()=>{
  const f=gpsFixture();f.error(1);f.fix(5);assert.deepEqual(f.failures,["permission-denied"]);assert.equal(f.clearCount(),1);assert.equal(f.results.length,0);
  const g=gpsFixture();g.cancel();g.fix(5);g.advance(30000);assert.equal(g.results.length,0);assert.equal(g.failures.length,0);assert.equal(g.clearCount(),1);assert.equal(g.timers(),0);
});
