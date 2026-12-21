import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { timingSafeEqual } from "node:crypto";

import worker from "../out/pages/_worker.js";
import {
  normalizePHMobile,
  formatPHMobile,
  maskPHMobile,
  normalizeEmail,
  maskEmail,
  evaluatePasswordStrength,
  generateNumericOtp,
  sealField,
  openField,
} from "../cloud/phone.js";
import {
  RESEND_FREE_PROVIDER_LIMITS,
  EMAIL_HARD_LIMITS,
  sendTransactionalEmail,
  buildOtpEmail,
} from "../cloud/email.js";
import { validateAuthSecurityMigration } from "../cloud/prepare-production.js";

crypto.subtle.timingSafeEqual ??= timingSafeEqual;

const ORIGIN = "https://pilot.test";
const ADMIN_KEY = "a".repeat(32);
const PEPPER = "b".repeat(32);
const MEDIA = "c".repeat(32);

function createDB() {
  const sqlite = new DatabaseSync(":memory:");
  const migrations = readdirSync("cloud/migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of migrations) {
    sqlite.exec(readFileSync("cloud/migrations/" + file, "utf8"));
  }
  sqlite.exec(readFileSync("cloud/official-recovery.sql", "utf8"));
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

function makeHarness(extraEnv = {}) {
  const db = createDB();
  const sentEmails = [];
  const env = {
    DB: db,
    MW_ADMIN_KEY: ADMIN_KEY,
    MW_PEPPER: PEPPER,
    MW_MEDIA: MEDIA,
    // Test sink captures outbound emails locally without hitting external network;
    // real Resend HTTP integration & quota behavior are tested separately below.
    MW_EMAIL_TEST_SINK: (msg) => {
      sentEmails.push(msg);
      return { ok: true, id: "local_msg_" + sentEmails.length };
    },
    ...extraEnv,
  };

  async function api(
    body,
    {
      token = "",
      cookie = "",
      ip = "203.0.113.10",
      ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1",
    } = {},
  ) {
    const headers = {
      "Content-Type": "application/json",
      "CF-Connecting-IP": ip,
      "User-Agent": ua,
      Origin: ORIGIN,
    };
    if (token) headers.Authorization = "Bearer " + token;
    if (cookie) headers.Cookie = cookie;
    const res = await worker.fetch(
      new Request(ORIGIN + "/api/pilot", { method: "POST", headers, body: JSON.stringify(body) }),
      env,
    );
    const data = await res.json().catch(() => ({}));
    const setCookie = res.headers.get("set-cookie") || "";
    const parsedCookie = setCookie ? setCookie.split(";")[0] : "";
    return { status: res.status, ok: res.ok, data, setCookie, cookie: parsedCookie };
  }

  async function unlockAdmin(ip = "203.0.113.99") {
    const res = await worker.fetch(
      new Request(ORIGIN + "/admin/placements", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + ADMIN_KEY,
          "CF-Connecting-IP": ip,
          "X-MW-Browser": "1",
          Origin: ORIGIN,
        },
        body: JSON.stringify({ op: "unlock" }),
      }),
      env,
    );
    assert.equal(res.status, 200);
    const cookie = res.headers.get("set-cookie").split(";")[0];
    const { token } = await res.json();
    return { token, cookie };
  }

  async function adminApi(body, adminSession, ip = "203.0.113.99") {
    const res = await worker.fetch(
      new Request(ORIGIN + "/admin/placements", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + adminSession.token,
          Cookie: adminSession.cookie,
          "CF-Connecting-IP": ip,
          "X-MW-Browser": "1",
          Origin: ORIGIN,
        },
        body: JSON.stringify(body),
      }),
      env,
    );
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, data };
  }

  return { db, env, sentEmails, api, unlockAdmin, adminApi };
}

function extractOtp(emailMsg) {
  const match = String(emailMsg?.text || "").match(/\b(\d{6})\b/);
  assert.ok(match, "Expected 6-digit OTP in email text");
  return match[1];
}

// ---------------------------------------------------------------------------
// Minimal CBOR encoder + DER ECDSA encoder for genuine WebCrypto WebAuthn tests
// ---------------------------------------------------------------------------
function b64uEncode(bytes) {
  return Buffer.from(bytes).toString("base64url");
}
function b64uDecode(str) {
  return new Uint8Array(Buffer.from(str, "base64url"));
}

function cborHead(major, n) {
  if (n < 24) return Uint8Array.of((major << 5) | n);
  if (n < 0x100) return Uint8Array.of((major << 5) | 24, n);
  if (n < 0x10000) return Uint8Array.of((major << 5) | 25, n >> 8, n & 0xff);
  return Uint8Array.of((major << 5) | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
}
function concatBytes(...chunks) {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}
function encodeCbor(val) {
  if (typeof val === "number") {
    return val >= 0 ? cborHead(0, val) : cborHead(1, -1 - val);
  }
  if (typeof val === "string") {
    const b = new TextEncoder().encode(val);
    return concatBytes(cborHead(3, b.length), b);
  }
  if (val instanceof Uint8Array) {
    return concatBytes(cborHead(2, val.length), val);
  }
  if (val instanceof Map) {
    const parts = [cborHead(5, val.size)];
    for (const [k, v] of val.entries()) {
      parts.push(encodeCbor(k), encodeCbor(v));
    }
    return concatBytes(...parts);
  }
  throw Error("Unsupported CBOR test type");
}

function p1363ToDer(sigBytes) {
  const trimInt = (slice) => {
    let i = 0;
    while (i < slice.length - 1 && slice[i] === 0) i++;
    let v = slice.slice(i);
    if (v[0] & 0x80) v = concatBytes(Uint8Array.of(0), v);
    return concatBytes(Uint8Array.of(0x02, v.length), v);
  };
  const r = trimInt(sigBytes.slice(0, 32));
  const s = trimInt(sigBytes.slice(32, 64));
  const seq = concatBytes(r, s);
  return concatBytes(Uint8Array.of(0x30, seq.length), seq);
}

async function createAuthenticator(alg = -7) {
  const credId = crypto.getRandomValues(new Uint8Array(24));
  let pair, coseMap;
  if (alg === -7) {
    pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    coseMap = new Map([
      [1, 2], // EC2
      [3, -7], // ES256
      [-1, 1], // P-256
      [-2, b64uDecode(jwk.x)],
      [-3, b64uDecode(jwk.y)],
    ]);
  } else {
    pair = await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    );
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    coseMap = new Map([
      [1, 3], // RSA
      [3, -257], // RS256
      [-1, b64uDecode(jwk.n)],
      [-2, b64uDecode(jwk.e)],
    ]);
  }
  let counter = 0;

  return {
    credId,
    credIdB64u: b64uEncode(credId),
    async makeAttestation({ challenge, rpId = "pilot.test", origin = ORIGIN, flags = 0x45 }) {
      const clientDataJSON = new TextEncoder().encode(
        JSON.stringify({ type: "webauthn.create", challenge, origin, crossOrigin: false }),
      );
      const rpIdHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rpId)));
      const aaguid = new Uint8Array(16);
      const len = Uint8Array.of((credId.length >> 8) & 0xff, credId.length & 0xff);
      const signCount = Uint8Array.of(0, 0, 0, counter);
      const authData = concatBytes(rpIdHash, Uint8Array.of(flags), signCount, aaguid, len, credId, encodeCbor(coseMap));
      const attObj = encodeCbor(
        new Map([
          ["fmt", "none"],
          ["attStmt", new Map()],
          ["authData", authData],
        ]),
      );
      return {
        id: b64uEncode(credId),
        transports: ["internal"],
        response: {
          clientDataJSON: b64uEncode(clientDataJSON),
          attestationObject: b64uEncode(attObj),
        },
      };
    },
    async makeAssertion({ challenge, rpId = "pilot.test", origin = ORIGIN, flags = 0x05, nextCount = null }) {
      counter = nextCount === null ? counter + 1 : nextCount;
      const clientDataJSON = new TextEncoder().encode(
        JSON.stringify({ type: "webauthn.get", challenge, origin, crossOrigin: false }),
      );
      const clientHash = new Uint8Array(await crypto.subtle.digest("SHA-256", clientDataJSON));
      const rpIdHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rpId)));
      const countBytes = Uint8Array.of((counter >>> 24) & 0xff, (counter >>> 16) & 0xff, (counter >>> 8) & 0xff, counter & 0xff);
      const authData = concatBytes(rpIdHash, Uint8Array.of(flags), countBytes);
      const signed = concatBytes(authData, clientHash);
      let sigBytes;
      if (alg === -7) {
        const rawSig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, signed));
        sigBytes = p1363ToDer(rawSig);
      } else {
        sigBytes = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, signed));
      }
      return {
        id: b64uEncode(credId),
        response: {
          clientDataJSON: b64uEncode(clientDataJSON),
          authenticatorData: b64uEncode(authData),
          signature: b64uEncode(sigBytes),
        },
      };
    },
  };
}

// ===========================================================================
// 1. Mobile normalization, email masking, password strength, AES-GCM sealing
// ===========================================================================
test("PH mobile normalization, email masking, password strength, and AES-GCM sealing", async () => {
  for (const input of [
    "09171234567",
    "+639171234567",
    "639171234567",
    "00639171234567",
    "9171234567",
    "0917-123 4567",
    "(+63) 917 123-4567",
  ]) {
    assert.equal(normalizePHMobile(input), "09171234567", `Failed to normalize ${input}`);
  }
  for (const bad of ["08171234567", "0917123456", "091712345678", "+12025550100", "", "abc"]) {
    assert.equal(normalizePHMobile(bad), null, `Should reject ${bad}`);
  }
  assert.equal(formatPHMobile("+639171234567"), "0917 123 4567");
  assert.equal(maskPHMobile("09171234567"), "0917 ••• ••67");

  assert.equal(normalizeEmail("  Juan.DelaCruz@Example.COM "), "juan.delacruz@example.com");
  assert.equal(normalizeEmail("not-an-email"), null);
  const masked = maskEmail("juan.delacruz@example.com");
  assert.ok(!masked.includes("juan.delacruz") && masked.endsWith(".com"), `Unexpected mask: ${masked}`);

  assert.equal(evaluatePasswordStrength("short").valid, false);
  assert.equal(evaluatePasswordStrength("aaaaaaaaaaaaaaaaaaaa").valid, false);
  assert.equal(evaluatePasswordStrength("09171234567-passphrase", { phone: "09171234567" }).valid, false);
  assert.equal(evaluatePasswordStrength("juan.delacruz-passphrase", { email: "juan.delacruz@example.com" }).valid, false);
  assert.equal(evaluatePasswordStrength("mango dahican sunrise harbor 2026").valid, true);

  for (let i = 0; i < 20; i++) {
    assert.match(generateNumericOtp(), /^\d{6}$/);
  }

  const sealed = await sealField(MEDIA, "mw-email-v1", "owner-1", "secret@matiwheels.test");
  assert.ok(!sealed.includes("secret@matiwheels.test"));
  assert.equal(await openField(MEDIA, "mw-email-v1", "owner-1", sealed), "secret@matiwheels.test");
  await assert.rejects(() => openField(MEDIA, "mw-email-v1", "owner-2", sealed));
  await assert.rejects(() => openField(MEDIA, "other-domain", "owner-1", sealed));
});

// ===========================================================================
// 2. Unified login, PH mobile normalization, dual-role selector, email verify & change
// ===========================================================================
test("Unified login, dual-role selection, email verification, and verified email change with reauth", async () => {
  const { db, sentEmails, api } = makeHarness();
  try {
    const pw1 = "dahican sunrise coconut breeze 1";
    const pw2 = "sleeping dinosaur bay harbor 2";

    // Passenger signup WITH email
    const pSign = await api({
      op: "signup",
      role: "passenger",
      name: "Maria Santos",
      phone: "+63 917-555-0101",
      email: "maria.old@example.test",
      password: pw1,
    });
    assert.equal(pSign.status, 200);
    assert.equal(pSign.data.emailVerification.sent, true);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].to, "maria.old@example.test");
    assert.match(sentEmails[0].from, /security@matiwheels\.com/);
    assert.match(sentEmails[0].html, /MatiWheels/);

    // Non-blocking: unverified user can still fetch state and use portal
    const pState = await api({ op: "get", role: "passenger" }, { token: pSign.data.token });
    assert.equal(pState.status, 200);
    assert.equal(pState.data.emailStatus, "unverified");
    assert.ok(pState.data.maskedEmail.includes("***"));
    assert.ok(!JSON.stringify(pState.data).includes("maria.old@example.test"), "Full email must never be leaked");

    // Verify signup OTP — confirm plaintext OTP is NEVER stored in D1
    const signupOtp = extractOtp(sentEmails[0]);
    const otpRows = db.sqlite.prepare("SELECT * FROM email_otps").all();
    assert.equal(otpRows.length, 1);
    assert.ok(!JSON.stringify(otpRows).includes(signupOtp), "OTP must never be stored in plaintext");

    const ver = await api({ op: "emailVerifyOtp", role: "passenger", code: signupOtp }, { token: pSign.data.token });
    assert.equal(ver.status, 200);
    assert.equal(ver.data.verified, true);

    const pState2 = await api({ op: "get", role: "passenger" }, { token: pSign.data.token });
    assert.equal(pState2.data.emailStatus, "verified");

    // Existing account sign-in works with normalized mobile format variant (9175550101) and unified role auto-detection
    const unifiedSingle = await api({ op: "signin", role: "auto", phone: "9175550101", password: pw1 });
    assert.equal(unifiedSingle.status, 200);
    assert.equal(unifiedSingle.data.role, "passenger");

    // Create a driver account with the SAME normalized mobile number and same password -> dual-role selection
    const dSign = await api({
      op: "signup",
      role: "driver",
      name: "Maria Driver",
      phone: "0917 555 0101",
      v: 2,
      password: pw1,
    });
    assert.equal(dSign.status, 200);
    const dState = await api({ op: "get", role: "driver" }, { token: dSign.data.token });
    assert.equal(dState.data.emailStatus, "missing");

    // Unified login with both accounts matching prompts user to select role
    const dual = await api({ op: "signin", role: "auto", phone: "09175550101", password: pw1 });
    assert.equal(dual.status, 200);
    assert.equal(dual.data.chooseMode, true);

    // Selecting intended role succeeds for both passenger and driver
    const pRole = await api({ op: "signin", role: "auto", choice: "passenger", phone: "639175550101", password: pw1 });
    assert.equal(pRole.status, 200);
    assert.equal(pRole.data.role, "passenger");
    const dRole = await api({ op: "signin", role: "auto", choice: "driver", phone: "+639175550101", password: pw1 });
    assert.equal(dRole.status, 200);
    assert.equal(dRole.data.role, "driver");

    // Verified email change requires password reauthentication
    const badChange = await api(
      { op: "emailChangeRequest", role: "passenger", currentPassword: pw2, email: "maria.new@example.test" },
      { token: pRole.data.token },
    );
    assert.equal(badChange.status, 401);

    const changeReq = await api(
      { op: "emailChangeRequest", role: "passenger", currentPassword: pw1, email: "maria.new@example.test" },
      { token: pRole.data.token },
    );
    assert.equal(changeReq.status, 200);
    assert.equal(changeReq.data.sent, true);
    const changeOtp = extractOtp(sentEmails.at(-1));
    assert.equal(sentEmails.at(-1).to, "maria.new@example.test");

    const beforeConfirmCount = sentEmails.length;
    const changeConf = await api(
      { op: "emailChangeConfirm", role: "passenger", code: changeOtp },
      { token: pRole.data.token },
    );
    assert.equal(changeConf.status, 200);
    assert.equal(changeConf.data.changed, true);

    // Must notify BOTH the previous verified email AND the new verified email!
    const postChangeEmails = sentEmails.slice(beforeConfirmCount);
    assert.ok(postChangeEmails.some((m) => m.to === "maria.old@example.test"), "Previous verified email must be notified on email change");
    assert.ok(postChangeEmails.some((m) => m.to === "maria.new@example.test"), "New verified email must be notified on email change");
  } finally {
    db.sqlite.close();
  }
});

// ===========================================================================
// 3. Forgot Password OTP Security (cooldown, expiry, 5 attempts, invalidation,
//    atomic single-use/replay, anti-enumeration, role binding, session revoke)
// ===========================================================================
test("Forgot password OTP security controls, anti-enumeration, and backup recovery codes", async () => {
  const { db, sentEmails, api } = makeHarness();
  try {
    const pwInitial = "pacific coastline matiao breeze 1";
    const pwReset = "pujada bay sunrise coconut palms 2";

    const s1 = await api({
      op: "signup",
      role: "passenger",
      name: "Carlos Reyes",
      phone: "09181112222",
      email: "carlos@example.test",
      password: pwInitial,
    });
    assert.equal(s1.status, 200);
    const verifyCode = extractOtp(sentEmails.at(-1));
    assert.equal((await api({ op: "emailVerifyOtp", role: "passenger", code: verifyCode }, { token: s1.data.token })).status, 200);

    // Second active session to verify ALL sessions are revoked on reset
    const s2 = await api({ op: "signin", role: "passenger", phone: "09181112222", password: pwInitial });
    assert.equal(s2.status, 200);

    // Anti-enumeration: unknown mobile returns identical generic response
    const unknownReq = await api({ op: "forgotPasswordRequest", role: "passenger", phone: "09189998888" }, { ip: "203.0.113.21" });
    assert.equal(unknownReq.status, 200);
    assert.equal(unknownReq.data.ok, true);
    assert.ok(!unknownReq.data.message.includes("@"), "Must never leak email address");

    // Real account forgot password request
    const beforeOtp = sentEmails.length;
    const realReq = await api({ op: "forgotPasswordRequest", role: "passenger", phone: "+63 918 111 2222" }, { ip: "203.0.113.22" });
    assert.equal(realReq.status, 200);
    assert.equal(realReq.data.message, unknownReq.data.message, "Generic response must match unknown account exactly");
    assert.equal(sentEmails.length, beforeOtp + 1);
    const otp1 = extractOtp(sentEmails.at(-1));

    // 60-second resend cooldown enforced uniformly for both real and unknown accounts (HTTP 429)
    const cooldownReq = await api({ op: "forgotPasswordRequest", role: "passenger", phone: "09181112222" }, { ip: "203.0.113.22" });
    assert.equal(cooldownReq.status, 429);
    const unknownCooldown = await api({ op: "forgotPasswordRequest", role: "passenger", phone: "09189998888" }, { ip: "203.0.113.21" });
    assert.equal(unknownCooldown.status, 429);
    assert.equal(sentEmails.length, beforeOtp + 1, "Must not send duplicate email during 60s cooldown");

    // Role binding: OTP issued for passenger cannot reset driver
    const wrongRole = await api({
      op: "forgotPasswordReset",
      role: "driver",
      phone: "09181112222",
      code: otp1,
      password: pwReset,
    });
    assert.equal(wrongRole.status, 401);

    // Invalidate prior OTP when a new OTP is generated (>61s elapsed)
    db.sqlite.prepare("DELETE FROM attempts").run();
    db.sqlite.prepare("UPDATE email_otps SET created_at = created_at - 65000").run();
    const resendReq = await api({ op: "forgotPasswordRequest", role: "passenger", phone: "09181112222" }, { ip: "203.0.113.23" });
    assert.equal(resendReq.status, 200);
    assert.equal(sentEmails.length, beforeOtp + 2);
    const otp2 = extractOtp(sentEmails.at(-1));

    // Old otp1 must now be invalidated
    const oldFail = await api({
      op: "forgotPasswordReset",
      role: "passenger",
      phone: "09181112222",
      code: otp1,
      password: pwReset,
    });
    assert.equal(oldFail.status, 401);

    // Max 5 wrong attempts invalidates otp2 (account rate limit or OTP attempt lockout)
    for (let i = 0; i < 5; i++) {
      const badCode = otp2 === "000000" ? "111111" : "000000";
      const wrong = await api(
        { op: "forgotPasswordReset", role: "passenger", phone: "09181112222", code: badCode, password: pwReset },
        { ip: "203.0.113." + (30 + i) },
      );
      assert.ok([401, 429].includes(wrong.status), `Expected 401 or 429, got ${wrong.status}`);
    }
    // Even after persistent account throttle window clears, otp2 itself is permanently invalidated at 5 attempts!
    db.sqlite.prepare("DELETE FROM attempts").run();
    const lockedAttempt = await api(
      { op: "forgotPasswordReset", role: "passenger", phone: "09181112222", code: otp2, password: pwReset },
      { ip: "203.0.113.40" },
    );
    assert.equal(lockedAttempt.status, 401);

    // Issue fresh otp3, test 5-min expiry rejection
    db.sqlite.prepare("DELETE FROM attempts").run();
    db.sqlite.prepare("UPDATE email_otps SET created_at = created_at - 70000").run();
    await api({ op: "forgotPasswordRequest", role: "passenger", phone: "09181112222" }, { ip: "203.0.113.41" });
    const otp3 = extractOtp(sentEmails.at(-1));
    db.sqlite.prepare("UPDATE email_otps SET expires_at = ? WHERE consumed_at IS NULL AND invalidated_at IS NULL").run(Date.now() - 1000);
    const expiredRes = await api(
      { op: "forgotPasswordReset", role: "passenger", phone: "09181112222", code: otp3, password: pwReset },
      { ip: "203.0.113.42" },
    );
    assert.equal(expiredRes.status, 401);

    // Issue fresh otp4 and test concurrent redemption (at most 1 succeeds) + replay protection
    db.sqlite.prepare("DELETE FROM attempts").run();
    db.sqlite.prepare("UPDATE email_otps SET created_at = created_at - 70000").run();
    await api({ op: "forgotPasswordRequest", role: "passenger", phone: "09181112222" }, { ip: "203.0.113.43" });
    const otp4 = extractOtp(sentEmails.at(-1));
    const beforeResetMail = sentEmails.length;

    const [rA, rB] = await Promise.all([
      api({ op: "forgotPasswordReset", role: "passenger", phone: "09181112222", code: otp4, password: pwReset }, { ip: "203.0.113.44" }),
      api({ op: "forgotPasswordReset", role: "passenger", phone: "09181112222", code: otp4, password: pwReset }, { ip: "203.0.113.45" }),
    ]);
    const wins = [rA, rB].filter((r) => r.status === 200);
    assert.equal(wins.length, 1, "Concurrent OTP redemption must succeed at most once");

    // Replay of consumed OTP fails
    const replay = await api(
      { op: "forgotPasswordReset", role: "passenger", phone: "09181112222", code: otp4, password: pwReset },
      { ip: "203.0.113.46" },
    );
    assert.equal(replay.status, 401);

    // Previous sessions s1 and s2 must BOTH be revoked!
    assert.equal((await api({ op: "get", role: "passenger" }, { token: s1.data.token })).status, 401);
    assert.equal((await api({ op: "get", role: "passenger" }, { token: s2.data.token })).status, 401);

    // Security notification email was sent
    assert.ok(sentEmails.slice(beforeResetMail).some((m) => m.to === "carlos@example.test" && /password/i.test(m.subject)));

    // Old password fails; new password signs in cleanly
    assert.equal((await api({ op: "signin", role: "passenger", phone: "09181112222", password: pwInitial }, { ip: "203.0.113.47" })).status, 401);
    const sNew = await api({ op: "signin", role: "passenger", phone: "09181112222", password: pwReset }, { ip: "203.0.113.48" });
    assert.equal(sNew.status, 200);

    // Backup recovery code remains supported alongside Email OTP
    const createRec = await api(
      { op: "createRecoveryAuth", role: "passenger", currentPassword: pwReset },
      { token: sNew.data.token, ip: "203.0.113.49" },
    );
    assert.equal(createRec.status, 200);
    assert.equal(createRec.data.code.length, 64);

    const pwBackup = "mount hamiguitan ridge breeze 3";
    const resetViaBackup = await api(
      { op: "resetPassword", role: "passenger", phone: "09181112222", code: createRec.data.code, password: pwBackup },
      { ip: "203.0.113.50" },
    );
    assert.equal(resetViaBackup.status, 200);
    assert.equal((await api({ op: "signin", role: "passenger", phone: "09181112222", password: pwBackup }, { ip: "203.0.113.51" })).status, 200);
  } finally {
    db.sqlite.close();
  }
});

// ===========================================================================
// 4. Resend HTTP Integration, Free Quota Hard Caps, 429 Handling & Unconfigured Mode
// ===========================================================================
test("Resend Free API integration, hard quota caps below free ceiling, HTTP 429 handling, and unconfigured fallback", async () => {
  assert.ok(EMAIL_HARD_LIMITS.daily < RESEND_FREE_PROVIDER_LIMITS.daily, "Daily cap must sit below Resend free limit");
  assert.ok(EMAIL_HARD_LIMITS.monthly < RESEND_FREE_PROVIDER_LIMITS.monthly, "Monthly cap must sit below Resend free limit");

  // Part A: Direct Resend HTTP contract test with mocked fetch (verifies security@matiwheels.com + Bearer + branded HTML + 429)
  const dbDirect = createDB();
  try {
    const calls = [];
    const mockFetch = async (url, init) => {
      calls.push({ url, init: { ...init, body: JSON.parse(init.body) } });
      return Response.json({ id: "re_live_mock_01" }, { status: 200 });
    };
    const msg = buildOtpEmail({ code: "482910", purpose: "password_reset", name: "Liza", role: "passenger", maskedMobile: "0917 ••• ••01" });
    const res = await sendTransactionalEmail(
      dbDirect,
      { RESEND_API_KEY: "re_synthetic_secret_key" },
      { to: "liza@example.test", ...msg, kind: "otp_password_reset", owner: "u1", fetchImpl: mockFetch },
    );
    assert.equal(res.sent, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.resend.com/emails");
    assert.equal(calls[0].init.headers.Authorization, "Bearer re_synthetic_secret_key");
    assert.match(calls[0].init.body.from, /security@matiwheels\.com/);
    assert.match(calls[0].init.body.html, /MatiWheels/);
    assert.match(calls[0].init.body.text, /482910/);

    // HTTP 429 quota response pauses gracefully with zero retry/billing
    const res429 = await sendTransactionalEmail(
      dbDirect,
      { RESEND_API_KEY: "re_synthetic_secret_key" },
      {
        to: "liza@example.test",
        ...msg,
        kind: "otp_password_reset",
        owner: "u1",
        fetchImpl: async () => Response.json({ name: "daily_quota_exceeded" }, { status: 429 }),
      },
    );
    assert.equal(res429.sent, false);
    assert.equal(res429.quotaExhausted, true);

    // Unconfigured RESEND_API_KEY fails gracefully without crashing
    const resUnconf = await sendTransactionalEmail(dbDirect, {}, { to: "liza@example.test", ...msg, kind: "otp_email_verify" });
    assert.equal(resUnconf.sent, false);
    assert.equal(resUnconf.unconfigured, true);
  } finally {
    dbDirect.sqlite.close();
  }

  // Part B: End-to-end hard daily quota cap blocks sends BEFORE outbound provider call
  const { db, sentEmails, api, unlockAdmin, adminApi } = makeHarness({ RESEND_API_KEY: "re_test_cap_only" });
  try {
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    db.sqlite.prepare("INSERT INTO email_usage(provider,kind,period,sent,failed,quota_blocked) VALUES('resend','day',?,85,0,0)").run(today);
    db.sqlite.prepare("INSERT INTO email_usage(provider,kind,period,sent,failed,quota_blocked) VALUES('resend','month',?,85,0,0)").run(month);

    const u = await api({
      op: "signup",
      role: "passenger",
      name: "Quota Test",
      phone: "09192223333",
      password: "quota limit zero cost test 2026",
    });
    assert.equal(u.status, 200);

    const sendRes = await api(
      { op: "emailSendOtp", role: "passenger", email: "quota@example.test" },
      { token: u.data.token },
    );
    assert.equal(sendRes.status, 200);
    assert.equal(sendRes.data.sent, false);
    assert.equal(sendRes.data.quotaExhausted, true);
    assert.match(sendRes.data.message, /free MatiWheels security email limit/i);
    assert.equal(sentEmails.length, 0);

    const admin = await unlockAdmin();
    const statusRes = await adminApi({ op: "emailStatus" }, admin);
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.data.emailUsage.state, "quota_paused");
    assert.equal(statusRes.data.emailUsage.daily.sent, 85);
    assert.equal(statusRes.data.emailUsage.daily.remaining, 0);
    assert.equal(statusRes.data.emailUsage.daily.quotaBlocked, 1);
  } finally {
    db.sqlite.close();
  }
});

// ===========================================================================
// 5. WebAuthn / Passkeys (ES256 + RS256, UV required, origin/RP/replay/clone/isolation)
// ===========================================================================
test("WebAuthn Passkeys: ES256 & RS256 enrollment, biometric UV enforcement, Keep me signed in, clone & isolation guards", async () => {
  const androidOrigin = "android:apk-key-hash:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const { db, api } = makeHarness({ MW_ANDROID_APK_ORIGINS: androidOrigin });
  try {
    const pwA = "biometric passkey safety matiao 1";
    const pwB = "second user isolation test pass 2";

    const uA = await api({ op: "signup", role: "passenger", name: "Ana Biometric", phone: "09201110001", password: pwA });
    const uB = await api({ op: "signup", role: "passenger", name: "Ben Isolated", phone: "09201110002", password: pwB });
    assert.equal(uA.status, 200);
    assert.equal(uB.status, 200);

    // --- ES256 (Face ID / Touch ID / Android / Windows Hello) ---
    const esAuth = await createAuthenticator(-7);
    const regBegin = await api({ op: "passkeyRegisterBegin", role: "passenger" }, { token: uA.data.token });
    assert.equal(regBegin.status, 200);
    assert.equal(regBegin.data.publicKey.authenticatorSelection.userVerification, "required");
    assert.equal(regBegin.data.publicKey.authenticatorSelection.residentKey, "required");
    assert.equal(regBegin.data.publicKey.authenticatorSelection.requireResidentKey, true);
    assert.equal(regBegin.data.publicKey.rp.id, "pilot.test");

    // Reject UV=false (flags 0x41 = AT+UP, no UV)
    const badUvAtt = await esAuth.makeAttestation({ challenge: regBegin.data.publicKey.challenge, flags: 0x41 });
    const badUvRes = await api(
      { op: "passkeyRegisterComplete", role: "passenger", challengeId: regBegin.data.challengeId, label: "No UV", credential: badUvAtt },
      { token: uA.data.token },
    );
    assert.equal(badUvRes.status, 401);

    // Reject wrong origin
    const badOriginAtt = await esAuth.makeAttestation({ challenge: regBegin.data.publicKey.challenge, origin: "https://evil.example" });
    const badOriginRes = await api(
      { op: "passkeyRegisterComplete", role: "passenger", challengeId: regBegin.data.challengeId, label: "Evil", credential: badOriginAtt },
      { token: uA.data.token },
    );
    assert.equal(badOriginRes.status, 403);

    // Valid ES256 registration
    const goodAtt = await esAuth.makeAttestation({ challenge: regBegin.data.publicKey.challenge, flags: 0x45 });
    const regFinish = await api(
      { op: "passkeyRegisterComplete", role: "passenger", challengeId: regBegin.data.challengeId, label: "iPhone Face ID", credential: goodAtt },
      { token: uA.data.token },
    );
    assert.equal(regFinish.status, 200);
    assert.equal(regFinish.data.label, "iPhone Face ID");

    // Sign in with ES256 passkey + Keep me signed in (browserSession + remember + trustedDays: 30)
    const authBegin = await api({ op: "passkeyAuthBegin", role: "passenger", phone: "09201110001" });
    assert.equal(authBegin.status, 200);
    assert.equal(authBegin.data.publicKey.userVerification, "required");

    // Reject UV=false assertion (flags 0x01)
    const noUvAssert = await esAuth.makeAssertion({ challenge: authBegin.data.publicKey.challenge, flags: 0x01, nextCount: 1 });
    const noUvAuth = await api({
      op: "passkeyAuthComplete",
      challengeId: authBegin.data.challengeId,
      credential: noUvAssert,
      browserSession: true,
      remember: true,
      trustedDays: 30,
    });
    assert.equal(noUvAuth.status, 401);

    // Valid ES256 assertion succeeds and preserves 30-day persistent cookie
    const goodAssert = await esAuth.makeAssertion({ challenge: authBegin.data.publicKey.challenge, flags: 0x05, nextCount: 2 });
    const authDone = await api({
      op: "passkeyAuthComplete",
      challengeId: authBegin.data.challengeId,
      credential: goodAssert,
      browserSession: true,
      remember: true,
      trustedDays: 30,
    });
    assert.equal(authDone.status, 200);
    assert.equal(authDone.data.role, "passenger");
    assert.ok(authDone.data.token.startsWith("mwp."));
    assert.match(authDone.setCookie, /Max-Age=2592000/);

    // Replay of same challenge must fail
    const replayAssert = await api({ op: "passkeyAuthComplete", challengeId: authBegin.data.challengeId, credential: goodAssert });
    assert.equal(replayAssert.status, 401);

    // Clone detection: signCount rollback (1 <= stored 2) must fail!
    const authBegin2 = await api({ op: "passkeyAuthBegin", role: "passenger" });
    const rollbackAssert = await esAuth.makeAssertion({ challenge: authBegin2.data.publicKey.challenge, flags: 0x05, nextCount: 1 });
    const rollbackRes = await api({ op: "passkeyAuthComplete", challengeId: authBegin2.data.challengeId, credential: rollbackAssert });
    assert.equal(rollbackRes.status, 401);

    // --- RS256 (Windows Hello / desktop security key) + Android APK origin ---
    const rsaAuth = await createAuthenticator(-257);
    const rsaBegin = await api({ op: "passkeyRegisterBegin", role: "passenger" }, { token: uA.data.token });
    const rsaAtt = await rsaAuth.makeAttestation({ challenge: rsaBegin.data.publicKey.challenge, origin: androidOrigin });
    const rsaFinish = await api(
      { op: "passkeyRegisterComplete", role: "passenger", challengeId: rsaBegin.data.challengeId, label: "Android Biometric", credential: rsaAtt },
      { token: uA.data.token },
    );
    assert.equal(rsaFinish.status, 200);

    const rsaAuthBegin = await api({ op: "passkeyAuthBegin", role: "passenger" });
    const rsaAssert = await rsaAuth.makeAssertion({ challenge: rsaAuthBegin.data.publicKey.challenge, origin: androidOrigin, nextCount: 5 });
    const rsaAuthDone = await api({
      op: "passkeyAuthComplete",
      challengeId: rsaAuthBegin.data.challengeId,
      credential: rsaAssert,
      browserSession: true,
      remember: false,
    });
    assert.equal(rsaAuthDone.status, 200);
    assert.ok(rsaAuthDone.data.token.startsWith("mwt."));

    // Account isolation: User B cannot revoke User A's passkey or sessions
    const crossRevoke = await api(
      { op: "passkeyRevoke", role: "passenger", passkeyId: esAuth.credIdB64u },
      { token: uB.data.token },
    );
    assert.equal(crossRevoke.status, 404);

    const secA = await api({ op: "securitySummary", role: "passenger" }, { token: uA.data.token });
    assert.equal(secA.status, 200);
    assert.equal(secA.data.passkeys.length, 2);
    assert.ok(secA.data.sessions.length >= 2);
    assert.ok(secA.data.activity.some((a) => a.event === "signin_passkey"));

    const otherSess = secA.data.sessions.find((s) => !s.current);
    const crossSessRevoke = await api(
      { op: "revokeSession", role: "passenger", sessionId: otherSess.id },
      { token: uB.data.token },
    );
    assert.equal(crossSessRevoke.status, 404);

    // User A revokes ES256 passkey -> subsequent auth with that passkey fails
    const revokeOwn = await api(
      { op: "passkeyRevoke", role: "passenger", passkeyId: esAuth.credIdB64u },
      { token: uA.data.token },
    );
    assert.equal(revokeOwn.status, 200);
    const postRevBegin = await api({ op: "passkeyAuthBegin", role: "passenger" });
    const postRevAssert = await esAuth.makeAssertion({ challenge: postRevBegin.data.publicKey.challenge, nextCount: 10 });
    assert.equal((await api({ op: "passkeyAuthComplete", challengeId: postRevBegin.data.challengeId, credential: postRevAssert })).status, 401);
  } finally {
    db.sqlite.close();
  }
});

// ===========================================================================
// 6. Super Admin-Assisted Account Recovery Lifecycle & Security Guarantees
// ===========================================================================
test("Super Admin-assisted account recovery enforces identity verification, key reauth, session revocation, single-use token, and no secret exposure", async () => {
  const { db, sentEmails, api, unlockAdmin, adminApi } = makeHarness();
  try {
    const pwOld = "original driver secret password 1";
    const pwRecovered = "recovered driver secret password 2";

    const drv = await api({
      op: "signup",
      role: "driver",
      name: "Dante Morales",
      phone: "09213334444",
      v: 1,
      email: "dante.lost@example.test",
      password: pwOld,
    });
    assert.equal(drv.status, 200);
    const vCode = extractOtp(sentEmails.at(-1));
    assert.equal((await api({ op: "emailVerifyOtp", role: "driver", code: vCode }, { token: drv.data.token })).status, 200);

    // User submits Super Admin-assisted recovery request (cannot self-approve)
    const submit = await api({
      op: "adminRecoverySubmit",
      role: "driver",
      phone: "+63 921 333 4444",
      reason: "Lost access to my old school email",
    });
    assert.equal(submit.status, 200);
    assert.match(submit.data.referenceNo, /^MWR-\d{8}-[A-F0-9]{6}$/);

    // Anti-enumeration for unknown mobile
    const submitGhost = await api(
      { op: "adminRecoverySubmit", role: "driver", phone: "09219998888", reason: "Testing unknown" },
      { ip: "203.0.113.77" },
    );
    assert.equal(submitGhost.status, 200);
    assert.match(submitGhost.data.referenceNo, /^MWR-\d{8}-[A-F0-9]{6}$/);

    // Super Admin opens Account Recovery queue
    const admin = await unlockAdmin();
    const list = await adminApi({ op: "recoveryList" }, admin);
    assert.equal(list.status, 200);
    assert.equal(list.data.requests.length, 1, "Ghost mobile must not pollute admin queue");
    const req = list.data.requests[0];
    assert.equal(req.referenceNo, submit.data.referenceNo);
    assert.equal(req.role, "driver");
    assert.equal(req.mobile, "0921 333 4444");
    assert.equal(req.status, "pending");
    assert.equal(req.identityStatus, "unverified");

    // Super Admin must NEVER view passwords, verifiers, OTPs, or private keys
    const listStr = JSON.stringify(list.data);
    assert.ok(!listStr.includes(pwOld));
    assert.ok(!listStr.includes(vCode));
    assert.ok(!listStr.includes("verifier"));

    // Guard 1: Cannot approve before identity verification is marked 'verified'
    const premature = await adminApi(
      { op: "recoveryApprove", id: req.id, remarks: "Trying early approval", adminKeyConfirm: ADMIN_KEY },
      admin,
    );
    assert.equal(premature.status, 400);

    // Step 1: Super Admin records identity verification
    const verified = await adminApi(
      {
        op: "recoveryVerify",
        id: req.id,
        identityStatus: "verified",
        identityMethod: "LTO Driver License & live video match",
        note: "Verified driver identity and plate records in person.",
      },
      admin,
    );
    assert.equal(verified.status, 200);
    assert.equal(verified.data.requests[0].identityStatus, "verified");

    // Guard 2: Wrong Super Admin reauthentication key rejected
    const wrongReauth = await adminApi(
      { op: "recoveryApprove", id: req.id, remarks: "Identity confirmed", adminKeyConfirm: "wrong-admin-key" },
      admin,
    );
    assert.equal(wrongReauth.status, 403);

    // Step 2: Approve with valid reauth -> revokes active sessions + returns single-use token (only hash stored in DB)
    const beforeApproveMail = sentEmails.length;
    const approved = await adminApi(
      { op: "recoveryApprove", id: req.id, remarks: "Verified ID match on video call", adminKeyConfirm: ADMIN_KEY },
      admin,
    );
    assert.equal(approved.status, 200);
    assert.ok(approved.data.issuedToken?.recoveryToken.startsWith("MWRT-"));
    const recoveryToken = approved.data.issuedToken.recoveryToken;

    // Raw token must NOT be stored in DB
    const dbRow = db.sqlite.prepare("SELECT * FROM admin_recovery_requests WHERE id=?").get(req.id);
    assert.ok(!JSON.stringify(dbRow).includes(recoveryToken), "Recovery token must only be stored as keyed HMAC");

    // Existing driver session must be revoked immediately!
    assert.equal((await api({ op: "get", role: "driver" }, { token: drv.data.token })).status, 401);
    // Prior email notified
    assert.ok(sentEmails.slice(beforeApproveMail).some((m) => m.to === "dante.lost@example.test"));

    // Step 3: User uses reference + one-time token to verify a NEW email address
    const sendNewOtp = await api({
      op: "adminRecoverySendEmailOtp",
      referenceNo: req.referenceNo,
      recoveryToken,
      email: "dante.new@example.test",
    });
    assert.equal(sendNewOtp.status, 200);
    const newEmailOtp = extractOtp(sentEmails.at(-1));
    assert.equal(sentEmails.at(-1).to, "dante.new@example.test");

    // Step 4: User completes recovery with OTP + new password
    const beforeCompleteMail = sentEmails.length;
    const complete = await api({
      op: "adminRecoveryComplete",
      referenceNo: req.referenceNo,
      recoveryToken,
      email: "dante.new@example.test",
      code: newEmailOtp,
      password: pwRecovered,
    });
    assert.equal(complete.status, 200);
    assert.equal(complete.data.completed, true);

    // Notifications sent to BOTH old and new verified emails
    const completeMails = sentEmails.slice(beforeCompleteMail);
    assert.ok(completeMails.some((m) => m.to === "dante.lost@example.test"));
    assert.ok(completeMails.some((m) => m.to === "dante.new@example.test"));

    // Single-use token cannot be reused
    const reuse = await api({
      op: "adminRecoverySendEmailOtp",
      referenceNo: req.referenceNo,
      recoveryToken,
      email: "attacker@example.test",
    });
    assert.equal(reuse.status, 401);

    // User signs in with new password and sees completed status + new verified email
    const newSign = await api({ op: "signin", role: "driver", phone: "09213334444", password: pwRecovered });
    assert.equal(newSign.status, 200);
    const newState = await api({ op: "get", role: "driver" }, { token: newSign.data.token });
    assert.equal(newState.status, 200);
    assert.equal(newState.data.emailStatus, "verified");
    assert.ok(newState.data.maskedEmail.includes("***"));
  } finally {
    db.sqlite.close();
  }
});

// ===========================================================================
// 7. Migration 0010 Validation & Auth Reconciliation Integrity
// ===========================================================================
test("Migration 0010-auth-security.sql passes strict validator and reconcile-auth.sql reports zero orphans", () => {
  const sql = readFileSync("cloud/migrations/0010-auth-security.sql", "utf8");
  validateAuthSecurityMigration(sql);

  const db = createDB();
  try {
    const reconcileSql = readFileSync("cloud/reconcile-auth.sql", "utf8");
    const queries = reconcileSql
      .split(";")
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith("--") && /\bSELECT\b/i.test(s));
    assert.ok(queries.length >= 6);
    for (const q of queries) {
      const rows = db.sqlite.prepare(q).all();
      for (const row of rows) {
        for (const [k, v] of Object.entries(row)) {
          if (k.startsWith("orphan_")) assert.equal(v, 0, `Expected zero orphans for ${k}`);
        }
      }
    }
  } finally {
    db.sqlite.close();
  }
});

// ===========================================================================
// 8. Official Android Digital Asset Links & Pinned APK Origin Verification
// ===========================================================================
test("Official build emits /.well-known/assetlinks.json and trusts pinned official Android APK origin", async () => {
  const assetLinks = JSON.parse(readFileSync("out/official/.well-known/assetlinks.json", "utf8"));
  assert.equal(Array.isArray(assetLinks), true);
  assert.equal(assetLinks.length, 1);
  assert.ok(assetLinks[0].relation.includes("delegate_permission/common.get_login_creds"));
  assert.ok(assetLinks[0].relation.includes("delegate_permission/common.handle_all_urls"));
  assert.equal(assetLinks[0].target.namespace, "android_app");
  assert.equal(assetLinks[0].target.package_name, "ph.matiwheels.pilot.passenger");
  assert.deepEqual(assetLinks[0].target.sha256_cert_fingerprints, [
    "7B:F4:E4:7B:E0:DD:B5:68:56:B6:C0:11:99:3F:A9:57:E2:D8:EB:C5:99:36:92:55:69:2C:65:38:BC:B3:26:03",
  ]);

  const officialWorker = (await import("../out/official/_worker.js")).default;
  const db = createDB();
  db.sqlite.exec("CREATE TABLE IF NOT EXISTS mw_official_identity(environment TEXT); DELETE FROM mw_official_identity; INSERT INTO mw_official_identity VALUES('matiwheels-production');");
  const env = {
    OFFICIAL_DB: db,
    OFFICIAL_ADMIN_KEY: ADMIN_KEY,
    OFFICIAL_PEPPER: PEPPER,
    OFFICIAL_MEDIA: MEDIA,
    MW_PRODUCTION_MODE: "true",
    ASSETS: { fetch: async () => new Response("not found", { status: 404 }) },
  };
  const callOfficial = async (body, token = "") => {
    const headers = { "Content-Type": "application/json", Origin: "https://app.matiwheels.com", "CF-Connecting-IP": "198.51.100.55" };
    if (token) headers.Authorization = "Bearer " + token;
    const res = await officialWorker.fetch(
      new Request("https://app.matiwheels.com/api/app", { method: "POST", headers, body: JSON.stringify(body) }),
      env,
    );
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  try {
    const signup = await callOfficial({
      op: "signup",
      role: "passenger",
      name: "Official Android",
      phone: "09225550101",
      email: "official.android@example.test",
      password: "official android biometric key 2026",
    });
    assert.equal(signup.status, 200);
    const pinnedApkOrigin = "android:apk-key-hash:e_Tke-DdtWhWtsARmT-pV-LY68WZNpJVaSxlOLyzJgM";
    const auth = await createAuthenticator(-7);
    const begin = await callOfficial({ op: "passkeyRegisterBegin", role: "passenger" }, signup.data.token);
    assert.equal(begin.status, 200);
    assert.equal(begin.data.publicKey.rp.id, "app.matiwheels.com");
    const att = await auth.makeAttestation({
      challenge: begin.data.publicKey.challenge,
      rpId: "app.matiwheels.com",
      origin: pinnedApkOrigin,
    });
    const fin = await callOfficial(
      { op: "passkeyRegisterComplete", role: "passenger", challengeId: begin.data.challengeId, label: "Official APK", credential: att },
      signup.data.token,
    );
    assert.equal(fin.status, 200);

    const ab = await callOfficial({ op: "passkeyAuthBegin", role: "passenger" });
    assert.equal(ab.status, 200);
    const asrt = await auth.makeAssertion({
      challenge: ab.data.publicKey.challenge,
      rpId: "app.matiwheels.com",
      origin: pinnedApkOrigin,
      nextCount: 1,
    });
    const ad = await callOfficial({ op: "passkeyAuthComplete", challengeId: ab.data.challengeId, credential: asrt });
    assert.equal(ad.status, 200);
    assert.equal(ad.data.role, "passenger");
  } finally {
    db.sqlite.close();
  }
});
