import test from "node:test";
import assert from "node:assert/strict";
import { timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { recognizeBrowser } from "../cloud/signin-notice.js";

test("sign-in notice recognition is scoped to consent, owner, browser and revocation", async t => {
  if (!crypto.subtle.timingSafeEqual) {
    crypto.subtle.timingSafeEqual = timingSafeEqual;
    t.after(() => { delete crypto.subtle.timingSafeEqual; });
  }
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`CREATE TABLE accounts(id TEXT, salt TEXT);
    INSERT INTO accounts VALUES ('p','one'),('d','two');
    CREATE TABLE audit(seq INTEGER PRIMARY KEY, target TEXT, action TEXT);`);
  const now = 1800000000000, lifetime = 30 * 86400000;
  const pilot = { trusted: true, userAgent: "iPhone CriOS Safari", env: { MW_PEPPER: "test" },
    first: (sql,...args) => db.prepare(sql).get(...args) };
  const known = (patch={}, owner="p", at=now) =>
    recognizeBrowser({...pilot,...patch}, owner, lifetime, at);
  assert.equal(await recognizeBrowser(pilot,"p",lifetime,now),false);
  assert.match(pilot.noticeCookie,/^__Host-mw-notice-.*; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000$/);
  const marker = pilot.noticeCookie.split(";")[0];
  pilot.noticeCookies = "other=1; " + marker;
  assert.equal(await known(),true);
  assert.equal(await known({trusted:false}),false);
  assert.equal(await known({noticeCookies:""}),false);
  assert.equal(await known({noticeCookies:marker.slice(0,-1)+(marker.endsWith("a")?"b":"a")}),false);
  assert.equal(await known({userAgent:"iPhone Safari"}),false);
  assert.equal(await known({recentFailures:true}),false);
  assert.equal(await known({},"d"),false);
  assert.equal(await known({},"p",now+lifetime),false);
  db.exec("INSERT INTO audit(target,action) VALUES ('d','logoutAll'),('p','logout')");
  assert.equal(await known(),true);
  for (const action of ["revokeSession","logoutAll","signOut","disable","changePassword"]) {
    db.prepare("INSERT INTO audit(target,action) VALUES ('p',?)").run(action);
    assert.equal(await recognizeBrowser(pilot,"p",lifetime,now),false);
    pilot.noticeCookies = pilot.noticeCookie.split(";")[0];
    assert.equal(await known(),true);
  }
  db.exec("UPDATE accounts SET salt='rotated'");
  assert.equal(await known(),false);
});
