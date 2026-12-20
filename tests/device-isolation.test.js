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
  // Only the isolated binding gets as far as the missing-secret check.
  assert.equal(await call(devices, testSite, isolated), 503);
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
