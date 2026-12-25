import test from "node:test";
import assert from "node:assert/strict";
import liveClock from "../cloud/alert-clock.js";
import testClock from "../cloud/alert-clock-test.js";
import { sign } from "../cloud/security.js";

// These credentials and responses are synthetic. Every request is intercepted;
// no Access account, live dispatcher, or notification delivery is exercised.
const appCredential = "synthetic-clock-application-credential-32-bytes";
const clientId = "synthetic-clock-client.access";
const clientSecret = "cfast_" + "a".repeat(40) + "b".repeat(8);
const env = (extra = {}) => ({ MW_ALERT_CLOCK: appCredential, ...extra });
const pair = {
  MW_ALERT_ACCESS_CLIENT_ID: clientId,
  MW_ALERT_ACCESS_CLIENT_SECRET: clientSecret,
};
const targets = [
  ["pilot", liveClock, "https://matiwheels-pilot.pages.dev/api/pilot"],
  ["isolated test", testClock, "https://matiwheels-alert-test.pages.dev/api/pilot"],
];

function observe(t, response = () => Response.json({ queued: 0, overdueMs: 0, failed: 0 })) {
  t.mock.method(Date, "now", () => Date.UTC(2026, 11, 23));
  const fetch = t.mock.method(globalThis, "fetch", async () => response());
  const log = t.mock.method(console, "log", () => {});
  const error = t.mock.method(console, "error", () => {});
  return { fetch, log, error };
}

async function signedRequest(observed, target) {
  assert.equal(observed.fetch.mock.callCount(), 1);
  const [url, options] = observed.fetch.mock.calls[0].arguments;
  assert.equal(url, target);
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "manual");
  const body = JSON.parse(options.body);
  assert.deepEqual(body, { op: "alertClock", time: Date.now() });
  const headers = new Headers(options.headers);
  assert.equal(headers.get("Content-Type"), "application/json");
  assert.equal(headers.get("Authorization"), "Bearer " + await sign(appCredential, "clock:" + body.time));
  return headers;
}

function noCredentialLogs(observed, values) {
  const logs = JSON.stringify([...observed.log.mock.calls, ...observed.error.mock.calls].map(call => call.arguments));
  for (const value of values) assert.ok(!logs.includes(value), "A credential must not appear in console output");
}

for (const [name, worker, target] of targets) {
  test(`clock Access ${name}: absent pair preserves the signed request and scheduled-only handler`, async t => {
    const observed = observe(t);
    await worker.scheduled({}, env());
    const headers = await signedRequest(observed, target);
    assert.equal(headers.get("CF-Access-Client-Id"), null);
    assert.equal(headers.get("CF-Access-Client-Secret"), null);
    assert.equal(worker.fetch, undefined);
    assert.deepEqual(observed.log.mock.calls[0].arguments, [{ queued: 0, overdueMs: 0, failed: 0 }]);
    noCredentialLogs(observed, [appCredential]);
  });

  for (const [format, secret] of [
    ["new-style synthetic", clientSecret],
    ["legacy-style synthetic", "ab".repeat(32)],
    ["format-independent synthetic", "synthetic+service/credential._~-"],
  ]) {
    test(`clock Access ${name}: complete ${format} pair accompanies application authorization`, async t => {
      const observed = observe(t);
      await worker.scheduled({}, Object.freeze(env({ ...pair, MW_ALERT_ACCESS_CLIENT_SECRET: secret })));
      const headers = await signedRequest(observed, target);
      assert.equal(headers.get("CF-Access-Client-Id"), clientId);
      assert.equal(headers.get("CF-Access-Client-Secret"), secret);
      noCredentialLogs(observed, [appCredential, clientId, secret]);
    });
  }
}

for (const [name, credentials] of [
  ["missing secret", { MW_ALERT_ACCESS_CLIENT_ID: clientId }],
  ["missing ID", { MW_ALERT_ACCESS_CLIENT_SECRET: clientSecret }],
  ["empty ID", { ...pair, MW_ALERT_ACCESS_CLIENT_ID: "" }],
  ["empty secret", { ...pair, MW_ALERT_ACCESS_CLIENT_SECRET: "" }],
  ["both empty", { MW_ALERT_ACCESS_CLIENT_ID: "", MW_ALERT_ACCESS_CLIENT_SECRET: "" }],
  ["null values", { MW_ALERT_ACCESS_CLIENT_ID: null, MW_ALERT_ACCESS_CLIENT_SECRET: null }],
  ["numeric ID", { ...pair, MW_ALERT_ACCESS_CLIENT_ID: 42 }],
  ["object secret", { ...pair, MW_ALERT_ACCESS_CLIENT_SECRET: { value: clientSecret } }],
  ["leading ID whitespace", { ...pair, MW_ALERT_ACCESS_CLIENT_ID: " " + clientId }],
  ["trailing secret whitespace", { ...pair, MW_ALERT_ACCESS_CLIENT_SECRET: clientSecret + " " }],
  ["internal whitespace", { ...pair, MW_ALERT_ACCESS_CLIENT_SECRET: "synthetic service credential" }],
  ["ID carriage return", { ...pair, MW_ALERT_ACCESS_CLIENT_ID: clientId + "\r" }],
  ["secret newline", { ...pair, MW_ALERT_ACCESS_CLIENT_SECRET: clientSecret + "\nInjected: value" }],
  ["secret tab", { ...pair, MW_ALERT_ACCESS_CLIENT_SECRET: "\t" + clientSecret }],
  ["secret NUL", { ...pair, MW_ALERT_ACCESS_CLIENT_SECRET: clientSecret + "\u0000" }],
  ["ID DEL", { ...pair, MW_ALERT_ACCESS_CLIENT_ID: clientId + "\u007f" }],
  ["non-ASCII ID", { ...pair, MW_ALERT_ACCESS_CLIENT_ID: "synthetic-é.access" }],
  ["non-ASCII secret", { ...pair, MW_ALERT_ACCESS_CLIENT_SECRET: "synthetic-🔐" }],
  ["oversized ID", { ...pair, MW_ALERT_ACCESS_CLIENT_ID: "i".repeat(4097) }],
  ["oversized secret", { ...pair, MW_ALERT_ACCESS_CLIENT_SECRET: "s".repeat(4097) }],
]) {
  test(`clock Access rejects ${name} before sending a request`, async t => {
    const observed = observe(t);
    let failure;
    await assert.rejects(liveClock.scheduled({}, env(credentials)), error => {
      failure = error;
      return error instanceof Error && error.message === "Invalid clock Access configuration";
    });
    assert.equal(observed.fetch.mock.callCount(), 0);
    assert.equal(observed.log.mock.callCount(), 0);
    assert.equal(observed.error.mock.callCount(), 0);
    for (const value of [appCredential, clientId, clientSecret]) assert.ok(!String(failure).includes(value));
  });
}

test("clock Access accepts the generous header-value bound without a token-format assumption", async t => {
  const observed = observe(t);
  await liveClock.scheduled({}, env({ MW_ALERT_ACCESS_CLIENT_ID: "i".repeat(4096), MW_ALERT_ACCESS_CLIENT_SECRET: "s".repeat(4096) }));
  const headers = await signedRequest(observed, targets[0][2]);
  assert.equal(headers.get("CF-Access-Client-Id")?.length, 4096);
  assert.equal(headers.get("CF-Access-Client-Secret")?.length, 4096);
});

for (const status of [301, 302, 303, 307, 308, 401, 403]) {
  test(`clock Access HTTP ${status} is rejected without a second request or credential logging`, async t => {
    const location = "https://example.invalid/interactive-login?synthetic=" + clientSecret;
    const observed = observe(t, () => new Response(null, { status, headers: { Location: location } }));
    await assert.rejects(liveClock.scheduled({}, env(pair)), { message: "Alert dispatcher returned " + status });
    const headers = await signedRequest(observed, targets[0][2]);
    assert.equal(headers.get("CF-Access-Client-Id"), clientId);
    assert.equal(headers.get("CF-Access-Client-Secret"), clientSecret);
    assert.equal(observed.log.mock.callCount(), 0);
    assert.equal(observed.error.mock.callCount(), 0);
    noCredentialLogs(observed, [appCredential, clientId, clientSecret, location]);
  });
}

for (const credential of [undefined, null, "", "x".repeat(31), 42]) {
  test(`clock Access still requires an application credential (${typeof credential}, ${String(credential).length})`, async t => {
    const observed = observe(t);
    await assert.rejects(liveClock.scheduled({}, env({ ...pair, MW_ALERT_CLOCK: credential })), /Missing clock credential/);
    assert.equal(observed.fetch.mock.callCount(), 0);
    assert.equal(observed.log.mock.callCount(), 0);
    assert.equal(observed.error.mock.callCount(), 0);
  });
}
