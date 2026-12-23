import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import liveClock from "../cloud/alert-clock.js";
import testClock from "../cloud/alert-clock-test.js";
import { sign } from "../cloud/security.js";

const testSite = "https://matiwheels-alert-test.pages.dev";
const production = "https://matiwheels-pilot.pages.dev";

test("Device build refuses live bindings, production, aliases and payments", async () => {
  execFileSync(process.execPath, ["cloud/build.js", "--device-test"]);
  const { default: devices } = await import("../out/device-test/_worker.js");
  const { default: live } = await import("../out/pages/_worker.js");
  const call = async (worker, host, env, path = "/api/pilot") =>
    (
      await worker.fetch(
        new Request(host + path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ op: "alertClock", time: Date.now() }),
        }),
        env,
      )
    ).status;
  const isolated = { TEST_DB: {} };
  assert.equal(await call(devices, production, isolated), 403);
  assert.equal(await call(devices, testSite, { ...isolated, DB: {} }), 403);
  assert.equal(await call(devices, testSite, {}), 403);
  assert.equal(
    await call(devices, testSite, isolated, "/api/v2/webhooks/payment"),
    403,
  );
  assert.equal(await call(live, testSite, { DB: {} }), 403);
  // Even an isolated database requires tester authentication.
  assert.equal(await call(devices, testSite, isolated), 403);
});

test("Retry workers sign only for their respective fixed origins", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ ok: true }),
  );
  await assert.rejects(testClock.scheduled({}, {}), /credential/);
  assert.equal(request.mock.callCount(), 0);
  for (const [worker, origin] of [
    [testClock, testSite],
    [liveClock, production],
  ]) {
    const secret = randomBytes(32).toString("hex");
    await worker.scheduled({}, { MW_ALERT_CLOCK: secret });
    const [url, options] = request.mock.calls.at(-1).arguments;
    assert.equal(url, origin + "/api/pilot");
    const body = JSON.parse(options.body);
    assert.equal(body.op, "alertClock");
    assert.equal(options.redirect, "manual");
    assert.equal(
      options.headers.Authorization,
      "Bearer " + (await sign(secret, "clock:" + body.time)),
    );
  }
});

import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { readFile } from "node:fs/promises";
test("The device Worker protects assets and API, unlocks Android and web with short-lived cookies and rejects forgery", async (t) => {
  const code = randomBytes(20).toString("hex");
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      scriptPath: "out/device-test/_worker.js",
      compatibilityDate: "2026-06-01",
      d1Databases: ["TEST_DB"],
      bindings: { MW_TEST_PASS: code },
    }),
  );
  t.after(() => mf.dispose());
  const request = (path, opts = {}) =>
    mf.dispatchFetch(testSite + path, { ...opts, redirect: "manual" });
  const login = (code, android = false, origin = testSite) =>
    request("/test-access" + (android ? "?android=1" : ""), {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: origin,
      },
      body: new URLSearchParams({ code }).toString(),
    });
  const form = await request("/");
  assert.equal(form.headers.get("referrer-policy"), "same-origin");
  assert.match(await form.text(), /Tester code/);
  const blocked = await login(code, false, "null");
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get("set-cookie"), null);
  assert.match(await blocked.text(), /request was blocked/);
  assert.equal((await request("/release.json")).status, 403);
  assert.equal((await login(code, false, production)).status, 403);
  assert.equal((await login("wrong")).status, 403);
  for (const native of [true, false]) {
    const result = await login(code, native);
    assert.equal(result.status, 303);
    assert.equal(
      result.headers.get("location"),
      native ? "/test-android" : "/",
    );
    const cookie = result.headers.get("set-cookie");
    assert.match(cookie, /Secure; HttpOnly; Path=\/; SameSite=Strict/);
    const headers = { Cookie: cookie.split(";")[0] };
    assert.match(
      await (await request("/test-android", { headers })).text(),
      /confirmed/,
    );
    const api = (Cookie) =>
      request("/api/pilot", {
        method: "POST",
        headers: { Cookie, "Content-Type": "application/json" },
        body: '{"op":"get"}',
      });
    assert.equal((await api(headers.Cookie + "a")).status, 403);
    assert.equal((await api(headers.Cookie)).status, 503);
  }
  assert.doesNotMatch(
    await readFile("out/pages/_worker.js", "utf8"),
    /MW_TEST_PASS|__Host-mw_device_test/,
  );
  assert.deepEqual(
    JSON.parse(await readFile("out/device-test/_routes.json", "utf8")).include,
    ["/*"],
  );
});
