import test from "node:test";
import assert from "node:assert/strict";
import { timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { recognizeBrowser } from "../cloud/signin-notice.js";

test("sign-in notice recognition is independent of persistence and scoped to owner, browser and revocation", async t => {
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
  const returning = {...pilot, noticeCookie:undefined};
  assert.equal(await recognizeBrowser(returning,"p",lifetime,now+25*86400000),true);
  assert.equal(returning.noticeRenewal,true);
  assert.ok(returning.noticeCookie);
  assert.equal(await known({noticeCookies:returning.noticeCookie.split(";")[0]},"p",now+lifetime+1),true);
  assert.equal(await known({trusted:false}),true);
  const temporary = {...pilot, trusted:false, noticeCookies:""};
  assert.equal(await recognizeBrowser(temporary,"p",lifetime,now),false);
  const seen = temporary.noticeCookie.split(";")[0];
  assert.match(seen,/=r\./);
  assert.equal(await known({trusted:false,noticeCookies:seen},"p",now+lifetime-1),true);
  assert.equal(await known({trusted:false,noticeCookies:seen},"p",now+lifetime),false);
  assert.equal(await known({trusted:false,noticeCookies:seen},"d"),false);
  assert.equal(await known({trusted:false,noticeCookies:seen,recentFailures:true}),false);
  assert.equal(await known({noticeCookies:seen.replace("=r.","=")}),false);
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

test("renewed recognition markers round-trip when Keep me signed in changes", async t => {
  if (!crypto.subtle.timingSafeEqual) {
    crypto.subtle.timingSafeEqual = timingSafeEqual;
    t.after(() => { delete crypto.subtle.timingSafeEqual; });
  }
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE accounts(id TEXT, salt TEXT); INSERT INTO accounts VALUES ('p','synthetic'); CREATE TABLE audit(seq INTEGER PRIMARY KEY,target TEXT,action TEXT)");
  const now = 1800000000000, lifetime = 30 * 86400000, later = now + 25 * 86400000;
  for (const [initialTrusted, nextTrusted] of [[true,true],[true,false],[false,false],[false,true]]) {
    const first = {trusted:initialTrusted,userAgent:"iPhone CriOS Safari",env:{MW_PEPPER:"test"},
      first:(sql,...args)=>db.prepare(sql).get(...args)};
    assert.equal(await recognizeBrowser(first,"p",lifetime,now),false);
    const returning = {...first,trusted:nextTrusted,noticeCookie:undefined,noticeCookies:first.noticeCookie.split(";")[0]};
    assert.equal(await recognizeBrowser(returning,"p",lifetime,later),true);
    assert.ok(returning.noticeCookie,"near-expiry recognition is renewed");
    assert.equal(returning.noticeRenewal, !(!initialTrusted && nextTrusted),"only a new opt-in is a trust upgrade");
    const next = {...returning,noticeCookie:undefined,noticeCookies:returning.noticeCookie.split(";")[0]};
    assert.equal(await recognizeBrowser(next,"p",lifetime,later+1),true,
      `a marker issued for ${initialTrusted}→${nextTrusted} remains recognizable on the next ordinary sign-in`);
    assert.equal(next.noticeCookie,undefined,"a just-renewed marker does not rotate again");
  }
});
