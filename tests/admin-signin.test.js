import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../cloud/admin.js", import.meta.url), "utf8");
const noop = () => {};
async function login(replies, online = true) {
  const calls = [], saved = [], redirects = [], button = {};
  const notice = { append(a) { this.link = a.href; } };
  const form = { style: {}, querySelector: () => button };
  const ctx = vm.createContext({
    location: { origin: "https://admin.matiwheels.com", protocol: "https:",
      replace: path => redirects.push(path) },
    document: { querySelector: s => ({"#notice": notice, form, main: {replaceChildren: noop}})[s] || null,
      createElement: () => ({}), addEventListener: noop,
      documentElement: { classList: { add: noop, remove: noop } } },
    window: { addEventListener: noop }, navigator: { onLine: online },
    portalSessions: { watch: noop, read: () => "", put: (_, v) => saved.push(v), remove: noop },
    addEventListener: noop, setInterval: noop, setTimeout: noop, clearTimeout: noop,
    performance, AbortSignal,
    fetch: async (url, options) => {
      const {op, sessionProof} = JSON.parse(options.body);
      assert.equal(options.headers.Authorization, undefined);
      calls.push([url, op, options.redirect, sessionProof]);
      const result = replies.shift();
      if (result instanceof Error) throw result;
      return result;
    },
  });
  vm.runInContext(source, ctx);
  await vm.runInContext('draw = restoreFocus = updateRoutingFreshness = clearRoutingReading = () => {}; key = "dummy"; run("unlock")', ctx);
  assert.equal(button.disabled, false);
  return { calls, saved, redirects, notice, form, key: vm.runInContext("key", ctx) };
}
test("expired Access navigation drops the credential and restarts at the root", async () => {
  for (const r of [{type:"opaqueredirect"},new Response("<html>login", {headers:{"content-type":"text/html"}})]) {
    const s = await login([r]);
    assert.deepEqual(s.redirects, ["/"]);
    assert.deepEqual(s.saved, []);
    assert.deepEqual(s.calls, [["/session","unlock","manual","dummy"]]);
  }
});
test("interrupted unlock offers recovery without resending the key", async () => {
  for (const online of [true,false]) {
    const s = await login([new TypeError("Load failed")], online);
    assert.equal(s.key, "");
    assert.equal(s.calls.length, 1);
    assert.equal(s.notice.link, "/");
    assert.match(s.notice.textContent, online ? /connection/ : /offline/);
  }
});
test("retry only a dropped initial dashboard read with the session", async () => {
  const s = await login([Response.json({token:"session"}),new TypeError("Load failed"),Response.json({})]);
  assert.deepEqual(s.calls.map(c=>[c[1],c[3]]), [["unlock","dummy"],["list","session"],["list","session"]]);
  assert.equal(s.form.style.display, "none");
});
test("invalid success response cannot create a session", async () => {
  const s = await login([Response.json({})]);
  assert.deepEqual(s.saved, []);
  assert.equal(s.key, "");
});
test("a rejected key stays locked without retry or redirection", async () => {
  const s = await login([Response.json({error:"Denied"}, {status:403})]);
  assert.equal(s.calls.length, 1);
  assert.equal(s.key, "");
  assert.deepEqual(s.redirects, []);
  assert.equal(s.notice.textContent, "Denied");
});
test("repeated dashboard interruption stops after one retry", async () => {
  const s = await login([Response.json({token:"session"}),new TypeError("Load failed"),new TypeError("Load failed")]);
  assert.equal(s.calls.length, 3);
  assert.equal(s.notice.link, "/");
});
