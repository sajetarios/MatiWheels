import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { prepareProduction, validateRoutingMigration } from "../cloud/prepare-production.js";
import { verifyProduction } from "../cloud/verify-production.js";

const migration = await readFile(new URL("../cloud/migrations/0002-routing.sql", import.meta.url), "utf8");
const initial = await readFile(new URL("../cloud/migrations/0001.sql", import.meta.url), "utf8");
const env = {
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  CLOUDFLARE_API_TOKEN: "test-only-never-print-this-value",
  CF_PROJECT: "matiwheels-test",
  CF_BRANCH: "main",
  CF_DB_ID: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
};

function fixture(options = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(initial);
  db.exec("INSERT INTO accounts VALUES('preserve-me','passenger','synthetic','salt','verifier','{}',7)");
  const calls = [], logs = [];
  const project = {
    name: env.CF_PROJECT, production_branch: env.CF_BRANCH,
    deployment_configs: { production: {
      d1_databases: { DB: { id: options.database || env.CF_DB_ID } },
      env_vars: {
        TOMTOM_API_KEY: { type: options.secretType || "secret_text" },
        ...(options.navigationVars || {}),
      },
    } },
  };
  async function fetchImpl(url, init) {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
    assert.equal(init.headers.Authorization, "Bearer " + env.CLOUDFLARE_API_TOKEN);
    assert.equal(init.redirect, "error");
    let result;
    if (url.endsWith("/pages/projects/" + env.CF_PROJECT)) result = project;
    else if (url.endsWith("/d1/database/" + env.CF_DB_ID)) {
      if (options.noD1Access) return new Response(JSON.stringify({ errors: [{ message: env.CLOUDFLARE_API_TOKEN }] }), { status: 403 });
      result = { uuid: env.CF_DB_ID };
    } else if (url.endsWith("/query")) {
      const body = JSON.parse(init.body);
      if (body.sql.startsWith("SELECT")) result = [{ success: true, results: db.prepare(body.sql).all(...body.params) }];
      else {
        if (options.unknownWriteOutcome) throw new Error("Transport failure " + env.CLOUDFLARE_API_TOKEN);
        db.exec(body.sql);
        result = body.sql.split(";").filter((item) => item.trim()).map(() => ({ success: true, results: [] }));
      }
    } else throw new Error("Unexpected URL");
    return new Response(JSON.stringify({ success: true, result }), { status: 200 });
  }
  return { db, calls, logs, fetchImpl, log: (line) => logs.push(line) };
}

test("Production migration preserves existing accounts and is idempotent", async () => {
  const f = fixture();
  try {
    const before = f.db.prepare("SELECT * FROM accounts").all();
    const first = await prepareProduction({ env, migration, ...f });
    assert.equal(first.createdObjects, 7);
    assert.deepEqual(f.db.prepare("SELECT * FROM accounts").all(), before);
    f.db.exec("INSERT INTO routing_usage(provider,kind,period,used) VALUES('tomtom','month','2026-12',42)");
    const second = await prepareProduction({ env, migration, ...f });
    assert.equal(second.createdObjects, 0);
    assert.equal(f.db.prepare("SELECT used FROM routing_usage").get().used, 42);
    assert.equal(f.calls.filter((call) => call.body?.sql.startsWith("create")).length, 1);
    assert(!JSON.stringify(f.logs).includes(env.CLOUDFLARE_API_TOKEN));
  } finally { f.db.close(); }
});

test("A mismatched Pages binding or exposed API key prevents all D1 calls", async () => {
  for (const options of [{ database: "ffffffff-bbbb-cccc-dddd-eeeeeeeeeeee" }, { secretType: "plain_text" }]) {
    const f = fixture(options);
    try {
      await assert.rejects(prepareProduction({ env, migration, ...f }));
      assert.equal(f.calls.length, 1);
    } finally { f.db.close(); }
  }
});

test("Existing schema conflicts fail before writing, even when other tables are missing", async () => {
  const f = fixture();
  try {
    f.db.exec("CREATE TABLE routing_usage (provider TEXT, incompatible TEXT)");
    await assert.rejects(prepareProduction({ env, migration, ...f }), /schema conflicts/);
    assert(!f.calls.some((call) => call.body?.sql.startsWith("create")));
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM accounts").get().n, 1);
  } finally { f.db.close(); }
});

test("Missing D1 scope and unknown mutation outcomes stop without secret output or retries", async () => {
  for (const options of [{ noD1Access: true }, { unknownWriteOutcome: true }]) {
    const f = fixture(options);
    try {
      let error;
      try { await prepareProduction({ env, migration, ...f }); } catch (caught) { error = caught; }
      assert(error);
      assert(!error.message.includes(env.CLOUDFLARE_API_TOKEN));
      assert(f.calls.filter((call) => call.body?.sql.startsWith("create")).length <= 1);
      assert(!f.logs.length);
    } finally { f.db.close(); }
  }
});

test("Production helper rejects changes outside the reviewed additive routing schema", async () => {
  for (const addition of [
    "DROP TABLE accounts;", "DELETE FROM rides;", "CREATE TABLE anything_else(id TEXT);",
    "CREATE INDEX IF NOT EXISTS routing_unapproved ON accounts(id);",
    "UPDATE settings SET rate=0;", "CREATE TABLE IF NOT EXISTS routing_unknown(id TEXT);",
  ]) {
    assert.throws(() => validateRoutingMigration(migration + addition));
    const f = fixture();
    try {
      await assert.rejects(prepareProduction({ env, migration: migration + addition, ...f }));
      assert.equal(f.calls.length, 0);
    } finally { f.db.close(); }
  }
});

test("Published release verification requires the checked revision and both matching role pages", async () => {
  const release = { version: "0.32", androidVersionCode: 32, revision: "b".repeat(40) };
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    return new Response(url.includes("/release.json") ? JSON.stringify(release)
      : '<meta name="matiwheels-release" content="0.32">', { status: 200 });
  };
  const result = await verifyProduction({ project: env.CF_PROJECT, release, fetchImpl });
  assert.equal(result.revision, release.revision);
  assert.equal(calls.length, 3);
  assert(calls.every((url) => url.startsWith("https://matiwheels-test.pages.dev/")));
  assert(calls.some((url) => url.endsWith("/driver/")));
});

test("Stale release metadata or stale role HTML cannot report publication success", async () => {
  const release = { version: "0.32", androidVersionCode: 32, revision: "b".repeat(40) };
  for (const staleMetadata of [true, false]) {
    await assert.rejects(verifyProduction({ project: env.CF_PROJECT, release, fetchImpl: async (url) =>
      new Response(url.includes("/release.json")
        ? JSON.stringify({ ...release, revision: staleMetadata ? "c".repeat(40) : release.revision })
        : '<meta name="matiwheels-release" content="0.31">', { status: 200 }) }));
  }
});

test("Navigation publication requires explicit production map readiness and enabled routing", async () => {
  const ready = { MW_NAVIGATION_MAP_READY: { type: "plain_text", value: "true" } };
  for (const navigationVars of [
    {}, { MW_NAVIGATION_MAP_READY: { type: "plain_text", value: "false" } },
    { MW_NAVIGATION_MAP_READY: { type: "secret_text" } },
    { ...ready, MW_NAVIGATION_DISABLED: { type: "plain_text", value: "true" } },
    { ...ready, ROUTING_DISABLED: { type: "plain_text", value: "true" } },
    { ...ready, ROUTING_DISABLED: { type: "secret_text" } },
  ]) {
    const f = fixture({ navigationVars });
    try {
      await assert.rejects(prepareProduction({ env, migration, ...f, requireNavigation: true }), /Navigation release blocked/);
      assert.equal(f.calls.length, 1);
    } finally { f.db.close(); }
  }
  const f = fixture({ navigationVars: ready });
  try {
    const result = await prepareProduction({ env, migration, ...f, requireNavigation: true });
    assert.equal(result.createdObjects, 7);
  } finally { f.db.close(); }
});

test("Safety upgrade preserves existing data and refuses unrelated tables", async () => {
  const safety = await readFile("cloud/migrations/0005-safety.sql","utf8");
  const f = fixture();
  try {
    await assert.rejects(prepareProduction({env,migration,safety:safety+"DROP TABLE accounts;",...f}));
    await prepareProduction({env,migration,safety,...f});
    f.db.exec("INSERT INTO safety_cases(id,ride,source,opened) VALUES('sample','test','driver',1)");
    assert.equal((await prepareProduction({env,migration,safety,...f})).createdObjects,0);
    assert.equal(f.db.prepare("SELECT count(*) n FROM safety_cases").get().n,1);
  } finally { f.db.close(); }
});

test("Coverage upgrade preserves saved areas and rejects unrelated statements", async () => {
  const coverage = await readFile("cloud/migrations/0007-service-area.sql","utf8");
  const f = fixture();
  try {
    await assert.rejects(prepareProduction({env,migration,coverage:coverage+"DROP TABLE accounts;",...f}));
    await prepareProduction({env,migration,coverage,...f});
    f.db.exec("INSERT INTO service_area VALUES(1,'[1102509002]',1)");
    assert.equal((await prepareProduction({env,migration,coverage,...f})).createdObjects,0);
    assert.equal(f.db.prepare("SELECT paused FROM service_area").get().paused,"[1102509002]");
  } finally { f.db.close(); }
});

test("Locations and navigation upgrade is additive, idempotent, and rejects unrelated statements", async () => {
  const locationsNav = await readFile("cloud/migrations/0009-locations-nav.sql", "utf8");
  const f = fixture();
  try {
    const before = f.db.prepare("SELECT * FROM accounts").all();
    await assert.rejects(prepareProduction({ env, migration, locationsNav: locationsNav + "DROP TABLE accounts;", ...f }));
    const first = await prepareProduction({ env, migration, locationsNav, ...f });
    assert.ok(first.createdObjects > 7);
    assert.deepEqual(f.db.prepare("SELECT * FROM accounts").all(), before);
    f.db.exec("INSERT INTO location_overrides(id,name,lat,lon,category,barangay_id,address,aliases_json,source,verified,active,updated_at,rev) VALUES(10000,'Bobon Test Point',6.8707,126.3118,'Landmark',1102509002,'','[]','admin',1,1,1,1)");
    const second = await prepareProduction({ env, migration, locationsNav, ...f });
    assert.equal(second.createdObjects, 0);
    assert.equal(f.db.prepare("SELECT name FROM location_overrides WHERE id=10000").get().name, "Bobon Test Point");
  } finally { f.db.close(); }
});

test("Alert migration is additive, empty by default, credential gated and rerunnable", async () => {
  const alerts = await readFile("cloud/migrations/0008-alerts.sql","utf8");
  const secrets = Object.fromEntries(["VAPID_PUBLIC_KEY","VAPID_PRIVATE_KEY","MW_ALERT_CLOCK","FCM_SERVICE_ACCOUNT"].map(name=>[name,{type:"secret_text"}]));
  const f=fixture({navigationVars:secrets});
  const missing=fixture();
  const paid=fixture({navigationVars:{...secrets,MW_PRODUCTION_MODE:{type:"plain_text",value:"true"}}});
  try {
    await assert.rejects(prepareProduction({env,migration,alerts,...missing}),/Missing push secret/);
    await assert.rejects(prepareProduction({env,migration,alerts,...paid}),/test payments/);
    await assert.rejects(prepareProduction({env,migration,alerts:alerts+"DROP TABLE accounts;",...f}));
    await prepareProduction({env,migration,alerts,...f});
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM alert_pilot").get().n,0);
    f.db.exec("INSERT INTO alert_pilot VALUES('passenger','preserve-me')");
    assert.equal((await prepareProduction({env,migration,alerts,...f})).createdObjects,0);
    assert.equal(f.db.prepare("SELECT owner FROM alert_pilot").get().owner,"preserve-me");
  } finally { f.db.close(); missing.db.close(); paid.db.close(); }
});
