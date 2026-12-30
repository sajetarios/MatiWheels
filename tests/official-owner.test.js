import test from "node:test";
import assert from "node:assert/strict";
import { ownerOrigin, ownerIdentity } from "../cloud/official-owner.js";
import { isolate } from "../cloud/isolation.js";
test("owner routes require dedicated Access assertion, even with correct bindings", async () => {
  const env = {
    MW_PRODUCTION_MODE: "true",
    OFFICIAL_DB: {
      prepare() {
        throw Error("unexpected read");
      },
    },
  };
  for (const url of [
    ownerOrigin + "/admin/",
    ownerOrigin + "/admin/readiness",
    ownerOrigin + "/api/app",
    ownerOrigin.replace("https://", "https://preview.") + "/admin/",
    "https://app.matiwheels.com/admin/placements",
  ]) {
    const result = await isolate(
      new Request(url, {
        headers: { "Cf-Access-Authenticated-User-Email": "owner@example.test" },
      }),
      env,
      true,
    );
    assert.ok([403, 404].includes(result.status));
  }
});
test("verify Access signature, application, validity and subject for the admin origin", async () => {
  const algorithm = "RSASSA-PKCS1-v1_5";
  const pair = await crypto.subtle.generateKey(
    {
      name: algorithm,
      hash: "SHA-256",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const encode = (data) =>
    Buffer.from(JSON.stringify(data)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  let signed;
  const verify = async (claims = {}, alter = false) => {
    const body =
      encode({ alg: "RS256", kid: "test" }) +
      "." +
      encode({
        iss: "https://fragrant-wind-ab8e.cloudflareaccess.com",
        aud: [
          "f0fc74d6bea362716e1fab658123c6da0f4e6dbc062b9b4b9251800407da5cf9",
        ],
        exp: now + 60,
        iat: now,
        type: "app",
        sub: "owner",
        email: "owner@example.test",
        ...claims,
      });
    const sig = await crypto.subtle.sign(
      algorithm,
      pair.privateKey,
      Buffer.from(body),
    );
    const token =
      body + "." + Buffer.from(sig).toString("base64url") + (alter ? "AA" : "");
    signed = token;
    return ownerIdentity(
      new Request(ownerOrigin + "/admin/", {
        headers: { "Cf-Access-Jwt-Assertion": token },
      }),
      async () => [{ ...jwk, kid: "test" }],
    );
  };
  const id = await verify();
  const cookie = new Request(ownerOrigin + "/admin/", {
    headers: { Cookie: "CF_Authorization=" + signed },
  });
  assert.equal(
    await ownerIdentity(cookie, async () => [{ ...jwk, kid: "test" }]),
    id,
  );
  cookie.headers.set("Cf-Access-Jwt-Assertion", "invalid");
  assert.equal(
    await ownerIdentity(cookie, async () => [{ ...jwk, kid: "test" }]),
    null,
  );
  await exerciseWorker(
    signed,
    { ...jwk, kid: "test" },
    async (claims) => {
      await verify(claims);
      return signed;
    },
    async () => {
      await verify({ sub: "other" });
      return signed;
    },
  );
  assert.match(id, /^[a-f0-9]{64}$/);
  assert.notEqual(id, await verify({ sub: "other" }));
  for (const bad of [
    { aud: ["other"] },
    { iss: "other" },
    { type: "org" },
    { exp: now },
    { nbf: now + 3600 },
    { sub: "" },
    { email: null },
  ])
    assert.equal(await verify(bad), null);
  assert.equal(await verify({}, true), null);
});
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { timingSafeEqual } from "node:crypto";
import officialWorker from "../out/official/_worker.js";
import standalone from "../out/admin/_worker.js";
const shared = process.env.MW_TEST_HOSTED_ADMIN === "1";
const worker = shared ? (await import("../out/hosted-admin/_worker.js")).default : officialWorker;
const adminWorker = shared ? worker : standalone;
async function exerciseWorker(assertion, key, signAdmin, other) {
  const db = createDB(
    readdirSync("cloud/migrations")
      .filter((name) => name.endsWith(".sql"))
      .sort(),
  );
  for (const file of ["official-identity", "official-recovery"])
    db.sqlite.exec(readFileSync("cloud/" + file + ".sql", "utf8"));
  const env = {
    OFFICIAL_DB: db,
    MW_PRODUCTION_MODE: "true",
    OFFICIAL_ADMIN_KEY: "a".repeat(32),
    OFFICIAL_PEPPER: "b".repeat(32),
    OFFICIAL_MEDIA: "c".repeat(32),
  };
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ keys: [key] });
  crypto.subtle.timingSafeEqual ??= timingSafeEqual;
  try {
    const ready = async () =>
      worker.fetch(
        new Request(ownerOrigin + "/admin/readiness", {
          headers: { "Cf-Access-Jwt-Assertion": assertion },
        }),
        env,
      );
    const unlock = async (jwt, secret = env.OFFICIAL_ADMIN_KEY) =>
      worker.fetch(
        new Request(ownerOrigin + "/admin/placements", {
          method: "POST",
          headers: {
            Origin: ownerOrigin,
            "Cf-Access-Jwt-Assertion": jwt,
            "Content-Type": "application/json",
            "X-MW-Browser": "1",
            Authorization: "Bearer " + secret,
          },
          body: JSON.stringify({ op: "unlock" }),
        }),
        env,
      );
    assert.deepEqual(await (await ready()).json(), {
      ready: true,
      ownerConfigured: false,
    });
    assert.equal((await unlock(assertion, "wrong")).status, 403);
    assert.equal((await ready()).status, 200);
    const unlocked = await unlock(assertion);
    assert.equal(unlocked.status, 200);
    const cookie = unlocked.headers.get("set-cookie").split(";")[0];
    const { token } = await unlocked.json();
    const admin = (op) =>
      worker.fetch(
        new Request(ownerOrigin + "/admin/placements", {
          method: "POST",
          headers: {
            "X-MW-Browser": "1",
            Origin: ownerOrigin,
            "Cf-Access-Jwt-Assertion": assertion,
            "Content-Type": "application/json",
            Cookie: cookie,
            Authorization: "Bearer " + token,
          },
          body: JSON.stringify({ op }),
        }),
        env,
      );
    assert.equal((await unlock(assertion)).status, 200);
    assert.ok((await unlock(await other())).status >= 400);
    assert.deepEqual(await (await ready()).json(), {
      ready: true,
      ownerConfigured: true,
    });
    assert.equal(db.sqlite.prepare("SELECT count(*) n FROM owners").get().n, 2);
    assert.equal((await admin("activity")).status, 200);
    db.sqlite.exec(readFileSync("cloud/official-owner-passkey.sql", "utf8"));
    env.MW_APEX_COMPAT = "true";
    const gateway = (
      q,
      secret = env.OFFICIAL_ADMIN_KEY,
      origin = "https://app.matiwheels.com",
    ) =>
      worker.fetch(
        new Request("https://app.matiwheels.com/api/owner/placements", {
          method: "POST",
          headers: {
            "X-MW-Console": "apex",
            "X-MW-Browser": "1",
            Origin: origin,
            "Content-Type": "application/json",
            Cookie: cookie,
            Authorization: "Bearer " + secret,
          },
          body: JSON.stringify(q),
        }),
        env,
      );
    // A stale compatibility variable and a client-supplied marker cannot reopen the gateway.
    for (const op of ["unlock", "ownerPair", "ownerBegin", "activity", "list"])
      assert.equal((await gateway({ op })).status, 404);
    // Separate admin event handler, same official database. Only synthetic identities.
    const origin = "https://admin.matiwheels.com";
    const aud = "9".repeat(64);
    const jwt = await signAdmin({ aud: [aud] });
    const cfg = {
      ...env,
      ADMIN_ACCESS_AUD: aud,
      ASSETS: {
        fetch: () =>
          new Response('<form id="adminLogin">', { headers: { "Content-Type": "text/html" } }),
      },
    };
    const get = (url = origin, assertion = jwt, bindings = cfg) =>
      adminWorker.fetch(
        new Request(url, { headers: { "Cf-Access-Jwt-Assertion": assertion } }),
        bindings,
      );
    for (const url of [
      ownerOrigin,
      ...(shared ? [] : ["https://app.matiwheels.com"]),
      "https://preview.pages.dev",
      "https://matiwheels.com",
    ])
      assert.equal((await get(url)).status, 403);
    for (const bad of [
      assertion,
      "",
      jwt + "x",
      await signAdmin({ aud: [aud], sub: "another" }),
      await signAdmin({ aud: [aud], exp: 1 }),
    ])
      assert.equal((await get(origin, bad)).status, 403);
    for (const bad of [
      { DB: db },
      { TEST_DB: db },
      { ADMIN_ACCESS_AUD: "" },
      { MW_PRODUCTION_MODE: "false" },
    ])
      assert.equal((await get(origin, jwt, { ...cfg, ...bad })).status, 403);
    if (shared) {
      const app = "https://app.matiwheels.com";
      const publicCfg = {...cfg, ASSETS:{fetch:()=>new Response("public fixture")}};
      assert.equal(await (await get(app, "", publicCfg)).text(), "public fixture");
      assert.equal((await get(app+"/admin/admin.js", jwt, publicCfg)).status, 404);
      assert.equal((await get(origin+"/passenger/index.html")).status,404);
      assert.equal((await get(origin+"/admin/admin.js", "")).status,403);
      assert.match(await (await get(origin+"/admin/admin.js")).text(),/admin-section/);
      const recovery = readFileSync("out/official/admin/index.html","utf8");
      for (const [,path] of recovery.matchAll(/src="(\/static\/[^"]+)"/g))
        assert.equal(await (await get(ownerOrigin+path,assertion,publicCfg)).text(), "public fixture");
    }
    const page = await get();
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /data-passkey="none"/);
    if (shared) {
      const nonce = page.headers.get("Content-Security-Policy").match(/'nonce-([a-f0-9]+)'/)[1];
      assert.equal(html.includes("MW_REQUEST_NONCE"), false);
      assert.equal(html.includes("<script src="), false);
      assert.equal(html.split('<script nonce="' + nonce + '">').length - 1, 8);
      assert.match(html, /mw\.appearance\.v1/);
      assert.equal((await get()).headers.get("Content-Security-Policy").includes(nonce), false);
    }
    assert.match(page.headers.get("Cache-Control"), /no-store/);
    assert.match(
      page.headers.get("Content-Security-Policy"),
      /frame-ancestors 'none'/,
    );
    assert.equal(page.headers.get("X-Robots-Tag"), "noindex, nofollow");
    const act = (q, auth = env.OFFICIAL_ADMIN_KEY, c = "", headers = {}) =>
      adminWorker.fetch(
        new Request(origin + "/admin/placements", {
          method: "POST",
          headers: {
            Origin: origin,
            "X-MW-Browser": "1",
            "Content-Type": "application/json",
            "Cf-Access-Jwt-Assertion": jwt,
            Authorization: "Bearer " + auth,
            Cookie: c,
            "CF-Connecting-IP": "192.0.2.17",
            ...headers,
          },
          body: JSON.stringify(q),
        }),
        cfg,
      );
    for (const headers of [
      { Origin: "https://matiwheels.com" },
      { "Sec-Fetch-Site": "same-site" },
      { "X-MW-Browser": "0" },
      { "Cf-Access-Jwt-Assertion": "", "X-MW-Console": "apex" },
    ])
      assert.equal(
        (await act({ op: "ownerBegin" }, "", "", headers)).status,
        403,
      );
    assert.equal((await act({ op: "activity" }, token, cookie)).status, 403);
    for (const prefix of ["mwp.", "mwt."])
      assert.equal(
        (await act({ op: "list" }, prefix + "a".repeat(32))).status,
        403,
      );
    // No passkey yet. The correct key alone must not grant access.
    const pre = (fields = {}, headers = {}, secret = env.OFFICIAL_ADMIN_KEY) =>
      act({op:"unlock", ...fields}, secret, "", {"CF-Connecting-IP":"192.0.2.60", ...headers});
    for (const invalid of ["", assertion, jwt+"x", await signAdmin({aud:[aud],sub:"other"}),
      await signAdmin({aud:[aud],exp:1})])
      assert.equal((await pre({}, {"Cf-Access-Jwt-Assertion":invalid,"X-MW-Console":"apex"})).status,403);
    assert.equal((await pre({}, {Origin:"https://matiwheels.com"})).status,403);
    assert.equal((await pre({credential:null})).status,403);
    assert.equal((await pre({challenge:"invalid"})).status,403);
    assert.equal((await pre({}, {}, "incorrect")).status,403);
    const sessionCall = (proof, extra = {}, op = "unlock", cookie = "") =>
      adminWorker.fetch(new Request(origin + "/session", {
        method: "POST",
        headers: { Origin: origin, "X-MW-Browser": "1", "Content-Type": "application/json",
          "Cf-Access-Jwt-Assertion": jwt, "CF-Connecting-IP": "192.0.2.60", Cookie: cookie, ...extra },
        body: JSON.stringify({op, sessionProof: proof}),
      }), cfg);
    for (const extra of [{ Origin: "https://matiwheels.com" }, { Authorization: "Bearer unexpected" },
      {"Cf-Access-Jwt-Assertion": ""}, {"Sec-Fetch-Site":"cross-site"}])
      assert.equal((await sessionCall(env.OFFICIAL_ADMIN_KEY, extra)).status,403);
    assert.equal((await sessionCall("wrong")).status,403);
    assert.equal((await sessionCall(env.OFFICIAL_ADMIN_KEY, {}, "approve")).status,403);
    const early = await sessionCall(env.OFFICIAL_ADMIN_KEY);
    assert.equal(early.status,200);
    const earlyCookie = early.headers.get("Set-Cookie").split(";")[0];
    const earlyToken = (await early.json()).token;
    assert.equal((await sessionCall(earlyToken, {}, "list")).status,403);
    assert.equal((await sessionCall(earlyToken, {}, "list", earlyCookie)).status,200);
    for (const op of ["rentalHosts", "rentalReview"]) {
      assert.equal((await sessionCall(earlyToken, {}, op)).status, 403);
      assert.equal((await sessionCall(earlyToken, {Authorization:"Bearer unexpected"}, op, earlyCookie)).status, 403);
    }
    assert.equal((await sessionCall(earlyToken, {}, "alerts")).status,403);
    const inbox = await sessionCall(earlyToken, {}, "alerts", earlyCookie);
    assert.equal(inbox.status,200);
    assert.ok(Array.isArray((await inbox.json()).items));
    assert.equal((await sessionCall(earlyToken, {}, "alertRegister",earlyCookie)).status,403);
    const rentals = await sessionCall(earlyToken, {}, "rentalHosts", earlyCookie);
    assert.equal(rentals.status, 200);
    assert.ok(Array.isArray((await rentals.json()).hosts));
    // An empty review reaches input validation but cannot change any record.
    assert.equal((await sessionCall(earlyToken, {}, "rentalReview", earlyCookie)).status, 409);
    assert.equal((await act({op:"activity"},earlyToken,earlyCookie)).status,200);
    assert.equal((await act({op:"activity"},earlyToken,earlyCookie,{"Cf-Access-Jwt-Assertion":""})).status,403);
    assert.equal((await act({op:"ownerPair"},earlyToken,"")).status,403);
    assert.equal((await act({op:"ownerPair"},earlyToken,earlyCookie)).status,200);
    assert.equal((await act({op:"lock"},earlyToken,earlyCookie)).status,200);
    assert.equal((await act({op:"ownerPair"},earlyToken,earlyCookie)).status,403);
    assert.equal((await act({op:"activity"},earlyToken,earlyCookie)).status,403);
    assert.equal(db.sqlite.prepare("SELECT count(*) n FROM official_owner_key").get().n,0);
    assert.equal(db.sqlite.prepare("SELECT count(*) n FROM audit WHERE action='ownerBackupVerified'").get().n,1);
    const { code } = await (await admin("ownerPair")).json();
    assert.match(code, /^[a-f0-9]{32}$/);
    const options = await (await act({ op: "ownerBegin", code })).json();
    assert.equal(options.rp.id, "matiwheels.com");
    assert.equal(options.authenticatorSelection.userVerification, "required");
    assert.equal((await act({ op: "ownerBegin", code })).status, 403);
    assert.equal(
      (
        await act({
          op: "ownerRegister",
          challenge: options.challenge,
          credential: {},
        })
      ).status,
      403,
    );
    assert.equal(
      db.sqlite.prepare("SELECT count(*) n FROM official_owner_key").get().n,
      0,
    );
    const begin = await (await act({ op: "ownerBegin" })).json();
    assert.equal(begin.rpId, "matiwheels.com");
    for (let i = 0; i < 2; i++)
      assert.equal(
        (
          await act({
            op: "unlock",
            credential: {},
            challenge: begin.challenge,
          })
        ).status,
        403,
      );
    db.sqlite
      .prepare("INSERT INTO official_owner_key VALUES(1,?,?,?,?,?)")
      .run(
        db.sqlite
          .prepare("SELECT target FROM audit WHERE action='ownerBootstrap'")
          .get().target,
        "fixture",
        "AA==",
        0,
        Date.now(),
      );
    assert.match(await (await get()).text(), /data-passkey="ready"/);
    const enrolled = await (await act({ op: "ownerBegin" })).json();
    assert.equal(enrolled.rpId, "matiwheels.com");
    assert.equal(enrolled.userVerification, "required");
    assert.deepEqual(enrolled.allowCredentials.map(c => c.id), ["fixture"]);
    const login = await act({ op: "unlock" });
    assert.equal(login.status, 200);
    const set = login.headers.get("Set-Cookie");
    assert.match(
      set,
      /^__Host-mw-admin-.*; Path=\/; HttpOnly; Secure; SameSite=Strict$/,
    );
    const session = (await login.json()).token;
    const authorized = (op) => act({ op }, session, set.split(";")[0]);
    assert.equal((await authorized("activity")).status, 200);
    assert.equal((await act({ op: "activity" }, session)).status, 403);
    assert.equal((await authorized("lock")).status, 200);
    assert.equal((await authorized("activity")).status, 403);
    const again = await act({ op: "unlock" });
    const againToken = (await again.json()).token;
    const againCookie = again.headers.get("Set-Cookie").split(";")[0];
    const recent = db.sqlite
      .prepare("SELECT digest FROM owners ORDER BY rowid DESC LIMIT 1")
      .get();
    db.sqlite
      .prepare("UPDATE owners SET expires=? WHERE digest=?")
      .run(Date.now() - 1, recent.digest);
    assert.equal(
      (await act({ op: "activity" }, againToken, againCookie)).status,
      403,
    );
    assert.equal(
      db.sqlite
        .prepare("DELETE FROM owners WHERE digest=? AND expires<=?")
        .run(recent.digest, Date.now()).changes,
      1,
    );
    // A separate client exercises the account limit independently of the IP limit.
    const client = {"CF-Connecting-IP":"192.0.2.35"};
    for (let i = 0; i < 6; i++)
      assert.equal((await act({ op: "unlock" }, "wrong", "", client)).status, 403);
    assert.equal((await act({ op: "unlock" }, env.OFFICIAL_ADMIN_KEY, "", client)).status, 429);
    delete env.MW_APEX_COMPAT;
    assert.equal((await gateway({ op: "ownerBegin" })).status, 404);
    assert.equal((await gateway({ op: "unlock" })).status, 404);
    assert.equal(
      (
        await worker.fetch(
          new Request("https://app.matiwheels.com/api/owner/admin.js", {
            headers: { "X-MW-Console": "apex" },
          }),
          env,
        )
      ).status,
      404,
    );
    assert.equal((await admin("lock")).status, 200);
    assert.equal((await admin("activity")).status, 403);
    assert.equal(db.sqlite.prepare("SELECT count(*) n FROM owners").get().n, 1);
  } finally {
    globalThis.fetch = original;
    db.sqlite.close();
  }
}
function createDB(
  migrations = [
    "0001.sql",
    "0002-routing.sql",
    "0003-production-hardening.sql",
    "0004-revenue.sql",
    "0005-safety.sql",
    "0006-driver-reviews.sql",
    "0007-service-area.sql",
    "0008-alerts.sql",
  ],
) {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of migrations)
    sqlite.exec(readFileSync("cloud/migrations/" + file, "utf8"));
  const make = (query, args = []) => ({
    query,
    args,
    bind(...values) {
      return make(query, values);
    },
    async first() {
      return sqlite.prepare(query).get(...args) || null;
    },
    async all() {
      return { results: sqlite.prepare(query).all(...args) };
    },
    async run() {
      return { meta: sqlite.prepare(query).run(...args) };
    },
  });
  return {
    sqlite,
    prepare: (q) => make(q),
    async batch(stmts) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const out = [];
        for (const s of stmts) {
          const isReturning = /\bRETURNING\b/i.test(s.query);
          const stmt = sqlite.prepare(s.query);
          out.push(
            isReturning
              ? { results: stmt.all(...s.args) }
              : { results: [], meta: stmt.run(...s.args) },
          );
        }
        sqlite.exec("COMMIT");
        return out;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

test("private rental requests use the owner session for lists, decisions and photos", async () => {
  const {runInNewContext} = await import("node:vm");
  const src = readFileSync("cloud/admin.js","utf8");
  const request = runInNewContext(src.slice(src.indexOf("async function adminRequest("),src.indexOf("function renderEmailQuotaPanel"))+";adminRequest", {
    key:"mwa.test", privateConsole:true, location:{protocol:"https:"}, AbortSignal,
    fetch:async (url, opts)=>{
      assert.equal(url,"/session");
      assert.equal(opts.redirect,"manual");
      assert.equal(opts.credentials,"same-origin");
      assert.equal(opts.headers.Authorization,undefined);
      const body=JSON.parse(opts.body);
      assert.equal(body.sessionProof,"mwa.test");
      return Response.json(body);
    }
  });
  for(const [op,fields] of [["rentalHosts",{}],["rentalReview",{car:"sample",images:true}],["rentalReview",{owner:"sample",state:"approved"}]]){
    assert.deepEqual(await request(op,fields),{op,...fields,sessionProof:"mwa.test"});
  }
});
