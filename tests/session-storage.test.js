import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

const source = readFileSync(new URL("../web/sessions.js", import.meta.url), "utf8");
const script = new Script(source + "\nportalSessions;", { filename: "web/sessions.js" });
const passenger = "mwp." + "1".repeat(32);
const driver = "mwp." + "2".repeat(32);

function storage() {
  const values = new Map();
  return {
    failReads: false,
    getItem(key) {
      if (this.failReads) throw new Error("Storage temporarily unavailable");
      return values.get(String(key)) ?? null;
    },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(String(key)); },
    clear() { values.clear(); },
  };
}

function page({ path = "/", localStorage = storage(), sessionStorage = storage() } = {}) {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), {
    hidden: false,
    documentElement: { style: {} },
  });
  const location = new URL(path, "https://matiwheels.test");
  const sessions = script.runInNewContext({
    window, document, location, localStorage, sessionStorage, URLSearchParams,
  });
  return { sessions, window, document, localStorage, sessionStorage };
}

function observe(sessions, role, current) {
  const state = { current, changes: [] };
  sessions.watch(role, () => state.current, next => {
    state.current = next;
    state.changes.push(next);
  });
  return state;
}

function dispatch(target, type, fields = {}) {
  target.dispatchEvent(Object.assign(new Event(type), fields));
}

test("last-role selection preserves raw sessions held only in tab storage", () => {
  for (const role of ["passenger", "driver"]) {
    const first = page();
    const token = "a".repeat(64);
    first.sessions.tab.setItem("mwPilot:" + role, token);
    first.localStorage.setItem("mw.lastRole", role);
    assert.equal(first.localStorage.getItem("mw.remember." + role), null);

    const reloaded = page(first);
    assert.equal(reloaded.sessions.launchRole("passenger"), role);
    assert.equal(reloaded.sessions.tab.getItem("mwPilot:" + role), token);
  }
});

test("a raw session in another tab does not override the current tab's role", () => {
  const path = "http://matiwheels.test/";
  const localStorage = storage();
  const passengerTab = page({ path, localStorage });
  const driverTab = page({ path, localStorage });
  passengerTab.sessions.tab.setItem("mwPilot:passenger", "a".repeat(64));
  passengerTab.sessions.activate("passenger");
  driverTab.sessions.tab.setItem("mwPilot:driver", "b".repeat(64));
  driverTab.sessions.activate("driver");
  assert.equal(localStorage.getItem("mw.remember.passenger"), null);
  assert.equal(localStorage.getItem("mw.remember.driver"), null);

  const reloaded = page({ path, localStorage, sessionStorage: passengerTab.sessionStorage });
  assert.equal(reloaded.sessions.launchRole("passenger"), "passenger");
});

test("foreground storage errors preserve the active remembered selector", () => {
  const p = page();
  p.sessions.put("passenger", passenger);
  const state = observe(p.sessions, "passenger", passenger);
  p.localStorage.failReads = true;
  dispatch(p.document, "visibilitychange");
  assert.deepEqual(state.changes, []);
  assert.equal(state.current, passenger);
  assert.equal(p.sessions.read("passenger"), passenger);

  p.localStorage.failReads = false;
  dispatch(p.document, "visibilitychange");
  assert.deepEqual(state.changes, []);
});

test("confirmed removal and clear events still sign out when storage reads fail", () => {
  for (const key of ["mw.remember.passenger", null]) {
    const p = page();
    p.sessions.put("passenger", passenger);
    const state = observe(p.sessions, "passenger", passenger);
    if (key) p.localStorage.removeItem(key);
    else p.localStorage.clear();
    p.localStorage.failReads = true;
    dispatch(p.window, "storage", { key, oldValue: passenger, newValue: null });
    assert.deepEqual(state.changes, [""]);
    assert.equal(p.sessions.read("passenger"), "");
  }
});

test("a queued removal event uses the latest replacement session when readable", () => {
  const p = page();
  p.sessions.put("passenger", passenger);
  const state = observe(p.sessions, "passenger", passenger);
  const replacement = "mwp." + "3".repeat(32);
  const key = "mw.remember.passenger";
  p.localStorage.removeItem(key);
  p.localStorage.setItem(key, replacement);
  dispatch(p.window, "storage", { key, oldValue: passenger, newValue: null });
  assert.deepEqual(state.changes, [replacement]);
  assert.equal(p.sessions.read("passenger"), replacement);

  dispatch(p.window, "storage", { key, oldValue: null, newValue: replacement });
  assert.deepEqual(state.changes, [replacement]);
});

test("signing out suppresses cold-launch fallback to another remembered role", () => {
  const first = page();
  first.sessions.put("passenger", passenger);
  first.sessions.put("driver", driver);
  first.sessions.activate("passenger");
  first.sessions.remove("passenger", passenger);

  const reopened = page({ localStorage: first.localStorage });
  assert.equal(reopened.sessions.read("driver"), driver);
  assert.equal(reopened.sessions.launchRole("passenger"), "");
});

test("an explicit passenger document retains its role despite a saved driver", () => {
  const p = page({ path: "/passenger/index.html" });
  p.sessions.put("driver", driver);
  p.sessions.activate("driver");
  assert.equal(p.sessions.launchRole("passenger"), "passenger");
  const unifiedEntry = page({ localStorage: p.localStorage });
  assert.equal(unifiedEntry.sessions.launchRole("passenger"), "driver");
});

test("admin lock sends the browser marker and cannot report a 403 as success",async()=>{
  const window=new EventTarget(), document=new EventTarget();
  const location=new URL("https://example.test/admin/");
  const calls=[];
  const sessions=script.runInNewContext({window,document,location,URLSearchParams,AbortSignal,
    localStorage:storage(),sessionStorage:storage(),
    fetch:async(path,init)=>{calls.push([path,init]);return new Response(null,{status:403})}});
  await assert.rejects(sessions.end("admin","mwa."+"a".repeat(32)),/Sign out failed/);
  const [[path,init]]=calls;
  assert.equal(path,"/admin/placements");
  assert.equal(init.headers["X-MW-Browser"],"1");
  assert.equal(JSON.parse(init.body).op,"lock");
});

test("client logout ends both client sessions, preserves Admin and can retry a partial failure", async () => {
  for (const first of ["passenger", "driver"]) {
    const window = new EventTarget(), calls = [];
    const tokens = { passenger, driver, admin: "mwa." + "a".repeat(32) };
    const other = first === "driver" ? "passenger" : "driver";
    let offline = true;
    const sessions = script.runInNewContext({
      window, AbortSignal, localStorage:storage(), sessionStorage:storage(),
      fetch:async (path, init) => {
        assert.equal(path,"/api/pilot");
        const {op,role} = JSON.parse(init.body);
        assert.equal(op,"logout");
        assert.equal(init.headers.Authorization,"Bearer "+tokens[role]);
        calls.push(role);
        return new Response(null,{status:offline?503:200});
      }
    });
    for (const [role,token] of Object.entries(tokens)) sessions.put(role,token);
    await assert.rejects(sessions.endClients(first,tokens[first]));
    assert.equal(sessions.read(first),tokens[first]);
    assert.equal(sessions.read(other),tokens[other]);
    offline = false;
    await sessions.endClients(first,tokens[first]);
    assert.deepEqual(calls,[other,other,first]);
    assert.equal(sessions.read("admin"),tokens.admin);
    assert.equal(sessions.read("driver"),"");
    assert.equal(sessions.read("passenger"),"");
  }
});

test("unified entry selects Driver before map startup while preserving explicit routes", () => {
  for (const path of ["/", "/?login=1", "/?profile=passenger", "/#alert=123", "/passenger/"]) {
    const localStorage = storage();
    localStorage.setItem("mw.remember.driver", driver);
    const redirects = [];
    const location = new URL(path, "https://matiwheels.test");
    location.replace = url => redirects.push(url);
    script.runInNewContext({
      document: {documentElement: {dataset: {role: "passenger"}}},
      location, localStorage, sessionStorage: storage(), URLSearchParams,
    });
    assert.deepEqual(redirects, path === "/" ? ["/driver/"] : []);
  }
});
