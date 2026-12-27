import {limitFor, radius, progress, fastest, plausible} from "./search.js";
import {pickupSeconds} from "./routing.js";
import {pinned,issuePair,ownerBegin,ownerFinish} from "./owner-passkey.js";
import { recognizeBrowser } from "./signin-notice.js";
import {isolate,disabled as disabledOperations} from './isolation.js';
import {arm,updateMotion,needsFix,endParking,validBinding,checkedProfile,HOUR} from "./availability.js";
import {nearbyDrivers,NEARBY_RADIUS_KM} from "./nearby-drivers.js";
import {center,notify,offer,status,proximity,resolveTicket,drain,cleanup,dispatch} from './alerts.js';
import { submitReview, readReview, decideReview } from "./driver-review.js";
import {detect,record,raise,participant,pending,consoleSafety} from "./safety.js";
import {prepareDispatch,planGroup,invoiceSummary,sharedAvailability,poolId} from "./dispatch.js";
import {finance,driverRevenue,verifyOrder,serviceFee} from "./revenue.js";
import { matiTile } from "./mati-tiles.js";
import {validateParty,approved,online,reachable,matchingReady,points,pin,ad,FAVORITE_POLICY,unpack,matchDrivers,sendMessage,transition,closedRide,distance} from "./ride-rules.js";
import {sampleCapacity,capacity} from "./capacity.js";
import { navigationReady, navigationMapResource, navigationStyleURL } from "./navigation-map.js";
import { refreshFuel } from "./mati-fuel.js";
import qr from "qrcode-generator";
import { checkApplication } from "mw-validator";
import { check, id, sign, verify, integer, equal, photo } from "./security.js";
import { discoveryPolicy, recordCompletedRating, sponsoredSelection } from "./discovery.js";
import { requestRoute, selectAlternativeRoute, routingSnapshot, routingUsage, requestFareDistance, routeProgressForFix, routingConfig } from "./routing.js";
import { carClassPolicy, pilotPolicy, validatePilotPolicy, activeSQL, activeTariff, tariffReport, validateDraft, priceFor, makeFareOffer, verifyFareOffer, feeFor } from "./tariff.js";
import { adminLocationsReport, handleAdminLocationOp, publicLocationsDelta, recordNavTelemetry, resolveLocationPoint, submitLocationSuggestion } from "./locations-store.js";
import { normalizePHMobile, maskPHMobile, evaluatePasswordStrength, parseDeviceLabel } from "./phone.js";
import { emailMonitoringReport } from "./email.js";
import {
  beginPasskeyRegistration, completePasskeyRegistration,
  beginPasskeyAuth, completePasskeyAuth,
  listPasskeys, renamePasskey, revokePasskey,
} from "./webauthn.js";
import {
  recordLoginActivity, recordSessionMeta, getEmailSummaryForState,
  sendAccountSecurityEmail, attachSignupEmail,
  handleEmailSendOtp, handleEmailVerifyOtp, handleEmailChangeRequest, handleEmailChangeConfirm,
  handleForgotPasswordRequest, handleForgotPasswordReset, handleChangePassword,
  handleSecuritySummary, handleRevokeSession, handleSecurityPrefs,
  handleAuthenticatedCreateRecovery, handleDeleteAccount,
  handleAdminRecoverySubmit, handleAdminRecoveryList, handleAdminRecoveryVerify,
  handleAdminRecoveryApprove, handleAdminRecoveryReject,
  handleAdminRecoverySendEmailOtp, handleAdminRecoveryComplete,
} from "./auth-recovery.js";

const DAY = 86400000;
const TRUST_WINDOW = 30 * DAY;
const NOTICE_WINDOW = 30 * DAY;
const TRUST_REFRESH_INTERVAL = 60 * 60 * 1000;
// Browser clients send a random selector as Bearer. The other half stays
// in an HttpOnly, host-only cookie. Neither half authenticates on its own.
function browserCookie(selector, secret, lifetime) {
  return "__Host-mw-" + selector + "=" + secret +
    "; Path=/; HttpOnly; Secure; SameSite=Strict" +
    (lifetime == null ? "" : "; Max-Age=" + lifetime);
}
const PHT_OFFSET = 8 * 60 * 60 * 1000;
const OVERVIEW_DAYS = 14;
const xy = [
  [40, 67],
  [20, 36],
  [37, 49],
  [13, 22],
  [90, 76],
  [68, 40],
];
function quote(q) {
  validateParty(q);
  const { a, b, v, n, pin: loc, destPin, pickupPos, destPos } = q;
  const fromPos = loc || pickupPos || points[a];
  const toPos = destPin || destPos || points[b];
  check(
    (integer(a, 0, points.length - 1) || (integer(a, 10000, 999999) && !!(loc || pickupPos))) &&
      (integer(b, 0, points.length - 1) || (integer(b, 10000, 999999) && !!(destPin || destPos))) &&
      (loc == null || pin(loc)) &&
      (destPin == null || pin(destPin)) &&
      (loc == null && destPin == null ? a !== b : true) &&
      pin(fromPos) && pin(toPos),
  );
  const km = loc || destPin || pickupPos || destPos || !xy[a] || !xy[b]
    ? distance(fromPos, toPos) * 1.25
    : Math.hypot(xy[a][0] - xy[b][0], xy[a][1] - xy[b][1]) / 12;
  return {
    fare:
      5 * Math.round(([55, 26, 23][v] + km * [14, 9, 7][v]) / 5) * (v === 2 ? n : v===0 && (n>4 || q.carSeats===6) ? 1.2 : 1),
    minutes: Math.ceil(3 + km * [2.6, 2.8, 3.2][v]),
  };
}
const PAY_METHODS = ["Cash", "GCash", "Maya", "QRPh"];
const IDEM_RE = /^[A-Za-z0-9_-]{12,64}$/;
const PAYMENT_REF_RE = /^[A-Za-z0-9 -]{4,24}$/;
const DEFAULT_MAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const ALLOWED_STYLE_HOSTS = /^(?:tiles\.openfreemap\.org|[a-z0-9-]+\.r2\.dev|[a-z0-9.-]+\.matiwheels\.ph)$/i;
function configuredMapStyle(env) {
  const raw = typeof env.MW_MAP_STYLE_URL === "string" ? env.MW_MAP_STYLE_URL.trim() : "";
  if (!raw) return DEFAULT_MAP_STYLE;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password && ALLOWED_STYLE_HOSTS.test(parsed.hostname))
      return parsed.href;
  } catch {}
  return DEFAULT_MAP_STYLE;
}
function configuredMapProvider(env) {
  return env.MW_MAP_PROVIDER === "tomtom" && navigationReady(env) ? "tomtom" : "openfreemap";
}
async function receiptCodeFor(pepper, rideId, fare, method) {
  const digest = await sign(pepper, `receipt:${rideId}:${fare}:${method}`);
  return digest.slice(0, 8).toUpperCase();
}
function paymentQrPayload(t, production = false, receiptCode = "") {
  const ref = t.id.slice(0, 8).toUpperCase();
  if (production && t.method === "QRPh") {
    return `00020101021228390014ph.ppmi.qrph0111MATIWHEELS0208${ref}52044121530360854${String(t.fare).length.toString().padStart(2,"0")}${t.fare}5802PH5911MATIWHEELS6009MATI CITY62${String(12+receiptCode.length).padStart(2,"0")}0508${ref}07${receiptCode.length.toString().padStart(2,"0")}${receiptCode}6304`;
  }
  if (production) {
    return `MATIWHEELS ${t.method} ${ref} PHP ${t.fare}${receiptCode ? " RC " + receiptCode : ""}`;
  }
  return "TEST ONLY " + t.method + " " + t.id.slice(0, 8) + " PHP " + t.fare;
}
function matrix(t, production = false) {
  const text = paymentQrPayload(t, production, t.receiptCode || "");
  const typeNumber = text.length > 62 ? 0 : 4;
  const code = qr(typeNumber, "M");
  code.addData(text);
  code.make();
  const count = code.getModuleCount();
  return Array.from({ length: count }, (_, i) =>
    Array.from({ length: count }, (_, j) => (code.isDark(i, j) ? 1 : 0)).join(""),
  );
}
const json = JSON.stringify;
const trip = (row) =>
  row && {
    ...JSON.parse(row.data),
    id: row.id,
    s: row.stage,
    p: row.p,
    d: row.d,
    rev: row.rev,
  };
const liveDeadline = (fix) => fix && [fix.at, fix.time].every(Number.isFinite)
  ? Math.min(fix.at, fix.time) + 30000 : 0;
const MATCH_WRITE = 15000;
function matchingFix(value, now = Date.now()) {
  if (!value || !pin(value.pos) || !Number.isFinite(value.accuracy) ||
      value.accuracy <= 0 || value.accuracy > 50 ||
      !Number.isFinite(value.time) || value.time < now - 20000 || value.time > now + 2000) return null;
  return { pos: value.pos.map(x => Math.round(x * 100000) / 100000),
    accuracy: Math.ceil(value.accuracy), time: value.time, moving: Number.isFinite(value.speed) && value.speed > 1.5 };
}
function clearMatching(u) {
  endParking(u);
  delete u.pin;
  delete u.matchingSource;
  delete u.matchingAt;
  delete u.matchingAccuracy;
  delete u.matchingWrittenAt;
  delete u.matchingConfirmedAt;
  delete u.movingUntil;
  delete u.shiftSession;
  delete u.shiftUntil;
}
function storeMatching(u, fix, now = Date.now()) {
  const anchor=u.parkPoint || u.pin;
  updateMotion(u,fix,anchor ? distance(anchor,fix.pos) : 0,now);
  u.matchingSource = "gps";
  u.pin = fix.pos;
  u.matchingAt = fix.time;
  u.matchingAccuracy = fix.accuracy;
  u.matchingWrittenAt = now;
  if(u.availableUntil>now)u.parkPoint=fix.pos;
}
// Use the same eligibility predicate for queue ordering, admin diagnostics
// and the pre-charge check. Offline status is deliberately not a blocker.
function sponsorshipChecks(row, now) {
  return {
    accountEnabled: !row.disabled,
    verificationApproved: row.checked === "approved",
    verificationCurrent: Number.isFinite(row.expires) && row.expires > now,
    sufficientCredit: Number.isFinite(row.balance) &&
      row.balance >= discoveryPolicy.sponsorshipTestCreditCost * 100,
    noUnfinishedRide: !row.busy,
  };
}
function sponsorshipBlockers(checks) {
  return Object.entries(checks).filter(([, ok]) => !ok).map(([code]) => code);
}
const sponsorshipMessages = {
  accountEnabled: "The driver account is disabled. Review account access first.",
  verificationApproved: "Driver verification is not approved. Review the application first.",
  verificationCurrent: "Driver verification is expired or missing. Renew and approve the application first.",
  sufficientCredit: "The driver needs at least ₱25 in test credit.",
  noUnfinishedRide: "The driver has an unfinished ride. Resolve it before approving sponsorship.",
  capacityAvailable: "All five sponsorship places for this vehicle type are reserved. Wait for an available slot.",
  firstInQueue: "Approve the earliest eligible sponsorship request first.",
  pendingRequest: "This pending sponsorship request is no longer available. Refresh the queue.",
};

export class Pilot {
  constructor(env) {
    this.env = env;
    this.controlled = !!env.OFFICIAL_DB;
    this.db = env.DB;
    this.jobs = [];
    this.actor = "admin";
  }
  sql(statement, ...values) {
    return this.db.prepare(statement).bind(...values);
  }
  async renewAvailability(u,expiry,now) {
    return arm(u,null,expiry,u.pin || points[u.zone],now);
  }
  async usage() {
    const result = await routingUsage(this.db,this.env);
    result.capacity = await capacity(this.db,result.day).catch(()=>null);
    return result;
  }
  first(...args) {
    if(this.sample)return this.all(...args).then(rows=>rows[0]||null);
    return this.sql(...args).first();
  }
  async all(...args) {
    const result=await this.sql(...args).all();
    this.sample?.add(result);
    return result.results;
  }
  add(...args) {
    this.jobs.push(this.sql(...args));
  }
  guard(query, ...args) {
    this.add(
      "INSERT INTO stale SELECT 1 WHERE NOT EXISTS (" + query + ")",
      ...args,
    );
  }
  async commit() {
    if (!this.jobs.length) return;
    if (this.session)
      this.guard(
        "SELECT 1 FROM sessions WHERE digest=? AND expires>?",
        this.session,
        Date.now(),
      );
    try {
      const results=await this.db.batch(this.jobs);
      if(this.sample)results.forEach(this.sample.add);
    } catch (e) {
      if (/stale_revision|UNIQUE constraint/.test(e.message)) check(false);
      throw e;
    }
    this.jobs = [];
    if(this.wake && this.ctx?.waitUntil){
      this.wake=false;
      this.ctx.waitUntil(dispatch(this.env).catch(()=>console.error("Push drain failed")));
    }
  }
  audit(action, target, detail = {}) {
    this.add(
      "INSERT INTO audit(at,actor,action,target,detail) VALUES(?,?,?,?,?)",
      Date.now(),
      this.actor,
      action,
      target,
      json(detail),
    );
  }
  save(u) {
    const { id, rev, role, ...profile } = u;
    this.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?", id, rev);
    this.add(
      "UPDATE accounts SET profile=?,rev=rev+1 WHERE id=?",
      json(profile),
      id,
    );
  }
  store(t) {
    const { id, p, d, rev, s, ...data } = t;
    this.guard("SELECT 1 FROM rides WHERE id=? AND rev=?", id, rev);
    this.add(
      "UPDATE rides SET stage=?,d=?,stamp=?,data=?,rev=rev+1 WHERE id=?",
      s,
      d,
      Date.now(),
      json(data),
      id,
    );
    // Route snapshots belong to exactly one active leg and GPS-sharing session.
    // Closing a ride or stopping sharing physically removes its route geometry.
    this.add("DELETE FROM routing_routes WHERE ride=? AND (stage<>? OR sharing<>? OR ? NOT IN (2,4) OR ?='')",
      id, s, t.sid || "", s, t.sid || "");
    this.add("DELETE FROM routing_jobs WHERE ride=? AND (stage<>? OR sharing<>? OR ? NOT IN (2,4) OR ?='')",
      id, s, t.sid || "", s, t.sid || "");
  }
  money(d, amount, reason, event = id()) {
    d.balance += amount;
    check(integer(d.balance, 0, 100000000));
    this.add(
      "INSERT INTO wallet VALUES(?,?,?,?,?,?)",
      event,
      d.id,
      Date.now(),
      reason,
      amount,
      d.balance,
    );
  }
  async throttle(ip) {
    const now = Date.now(),
      bucket = await sign(this.env.MW_PEPPER, "ip:" + ip);
    const row = await this.first(
      "INSERT INTO attempts VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN until_ms<=? THEN 1 ELSE hits+1 END,until_ms=CASE WHEN until_ms<=? THEN excluded.until_ms ELSE until_ms END RETURNING hits",
      bucket,
      now + 60000,
      now,
      now,
    );
    check(row.hits <= 12, "Try again in a minute.", 429);
    this.add("DELETE FROM attempts WHERE until_ms<=?", now);
    this.add("DELETE FROM sessions WHERE expires<=?", now);
  }
  async throttleAccount(scope, identifier) {
    const now = Date.now(),
      bucket = await sign(this.env.MW_PEPPER, "acct:" + scope + ":" + identifier);
    const existing = await this.first(
      "SELECT until_ms,hits FROM attempts WHERE bucket=?",
      bucket,
    );
    if (existing && existing.until_ms > now && existing.hits >= 3) this.recentFailures = true;
    if (existing && existing.until_ms > now && existing.hits >= 6) {
      check(false, "Too many attempts. Try again later.", 429);
    }
    return bucket;
  }
  async recordAuthFailure(bucket) {
    const now = Date.now();
    const existing = await this.first(
      "SELECT until_ms,hits FROM attempts WHERE bucket=?",
      bucket,
    );
    const hits = existing && existing.until_ms > now ? existing.hits + 1 : 1;
    const lockoutMs = hits >= 10 ? 900000 : hits >= 6 ? 300000 : 120000;
    await this.sql(
      "INSERT INTO attempts(bucket,until_ms,hits) VALUES(?,?,?) ON CONFLICT(bucket) DO UPDATE SET hits=excluded.hits,until_ms=excluded.until_ms",
      bucket,
      now + lockoutMs,
      hits,
    ).run();
  }
  clearAuthFailures(bucket) {
    if (bucket) this.add("DELETE FROM attempts WHERE bucket=?", bucket);
  }
  async readIdempotency(owner, op, key) {
    if (!key) return null;
    check(typeof key === "string" && IDEM_RE.test(key), "Invalid idempotency key.", 400);
    const row = await this.first(
      "SELECT status,response FROM idempotency_keys WHERE owner=? AND op=? AND idem_key=? AND expires_at>?",
      owner, op, key, Date.now(),
    );
    return row ? JSON.parse(row.response) : null;
  }
  saveIdempotency(owner, op, key, response, status = 200) {
    if (!key || !IDEM_RE.test(key)) return;
    const now = Date.now();
    this.add("DELETE FROM idempotency_keys WHERE expires_at<=?", now);
    this.add(
      "INSERT INTO idempotency_keys(owner,op,idem_key,status,response,created_at,expires_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,op,idem_key) DO NOTHING",
      owner, op, key, status, json(response), now, now + DAY,
    );
  }
  // Recovery is opt-in. Never trust a phone number or a prior pilot code alone.
  async recovery(q, ip) {
    const {role, password, op} = q;
    check(["driver","passenger"].includes(role) && typeof q.phone==="string");
    const number=normalizePHMobile(q.phone);
    check(number && typeof password==="string" && password.length>=15 && password.length<=128);
    if (op === "resetPassword") {
      const strength = evaluatePasswordStrength(password, { phone: number });
      check(strength.valid, strength.error, 400);
    }
    await this.throttle(ip);
    const pepper=this.env.MW_PEPPER, phone=await sign(pepper,"phone:"+number);
    const bucket=await this.throttleAccount(role,phone);
    const row=await this.first(`SELECT a.id,a.salt,a.verifier,a.rev,a.profile,json_extract(a.profile,'$.disabled') disabled,
      c.digest,c.expires FROM accounts a LEFT JOIN account_recovery c ON c.owner=a.id
      WHERE a.phone=? AND a.role=?`,phone,role);
    const reset=op==="resetPassword",salt=reset?id():row?.salt||id();
    const verifier=await verify(password,salt,pepper);
    const code=reset?String(q.code||"").trim():id()+id();
    const digest=await sign(pepper,"recovery:"+role+":"+phone+":"+code);
    if (!row || row.disabled || !(reset ? /^[a-f0-9]{64}$/.test(code) && row.expires>Date.now() &&
      equal(digest,row.digest) : equal(verifier,row.verifier))) {
      await this.recordAuthFailure(bucket);
      check(false,"Check the account and recovery details.",401);
    }
    this.actor=row.id;
    this.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?",row.id,row.rev);
    if(reset){
      this.guard("SELECT 1 FROM account_recovery WHERE owner=? AND digest=? AND expires>?",row.id,digest,Date.now());
      this.add("DELETE FROM account_recovery WHERE owner=?",row.id);
      this.add("UPDATE accounts SET salt=?,verifier=?,rev=rev+1 WHERE id=?",salt,verifier,row.id);
      this.add("DELETE FROM alert_devices WHERE owner=?",row.id);
      this.add("DELETE FROM sessions WHERE owner=?",row.id);
    }else{
      this.add("INSERT OR REPLACE INTO account_recovery(owner,digest,expires) VALUES(?,?,?)",row.id,digest,Date.now()+365*DAY);
    }
    this.clearAuthFailures(bucket);
    if (reset) notify(this, row.id, "security", row.id, "Password reset",
      "Your password was reset using a recovery code.", null, Date.now()+DAY, id());
    this.audit(op,row.id);
    await this.commit();
    if (reset) {
      const profile = JSON.parse(row.profile || "{}");
      await this.recordAuthEvent(row.id, "password_reset_code", { method: "recovery_code", ip, clearMeta: true });
      await sendAccountSecurityEmail(this, {
        owner: row.id, role, name: profile.name || "", event: "password_changed",
        deviceLabel: parseDeviceLabel(this.userAgent), critical: true,
      });
    } else {
      await this.recordAuthEvent(row.id, "recovery_code_created", { method: "password", ip });
    }
    return reset?{reset:true}:{code};
  }
  validateNewPassword(password, number, email) {
    const res = evaluatePasswordStrength(password, { phone: number, email });
    check(res.valid, res.error, 400);
  }
  async recordAuthEvent(owner, event, { method = "", ip = "", digest = null, trusted = false, clearMeta = false } = {}) {
    try {
      const now = Date.now();
      const stmts = [];
      if (clearMeta) stmts.push(this.sql("DELETE FROM session_meta WHERE owner=?", owner));
      if (digest) {
        stmts.push(this.sql(
          "INSERT OR REPLACE INTO session_meta(digest,owner,method,device_label,trusted,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
          digest, owner, method, parseDeviceLabel(this.userAgent), trusted ? 1 : 0, now, now,
        ));
      }
      const ipHash = (await sign(this.env.MW_PEPPER, "activity-ip:" + (ip || "local"))).slice(0, 16);
      stmts.push(this.sql(
        "INSERT INTO login_activity(id,owner,event,method,device_label,ip_hash,status,created_at) VALUES(?,?,?,?,?,?,?,?)",
        id(), owner, event, method, parseDeviceLabel(this.userAgent), ipHash, event === "signin_blocked" ? "failed" : "success", now,
      ));
      await this.db.batch(stmts);
    } catch {
      // Safe fallback for minimal test schemas without 0010-auth-security.sql.
    }
  }
  async persistMaskedPhoneIfMissing(owner, number) {
    try {
      if (!number) return;
      const masked = maskPHMobile(number);
      await this.sql(
        "UPDATE accounts SET profile=json_set(profile,'$.maskedPhone',?) WHERE id=? AND json_extract(profile,'$.maskedPhone') IS NULL",
        masked, owner,
      ).run();
    } catch {}
  }
  async auth(q, ip) {
    const { role, password, op, v } = q;
    check(
      typeof q.phone === "string" && (["driver", "passenger"].includes(role) || (op === "signin" && role === "auto")),
    );
    let cleaned = q.phone.trim().replace(/[\s().-]+/g, "");
    if (cleaned.startsWith("+")) cleaned = cleaned.slice(1);
    if (cleaned.startsWith("0063")) cleaned = "0" + cleaned.slice(4);
    else if (cleaned.startsWith("6309") && cleaned.length === 13) cleaned = cleaned.slice(2);
    else if (cleaned.startsWith("639") && cleaned.length === 12) cleaned = "0" + cleaned.slice(2);
    else if (cleaned.startsWith("9") && cleaned.length === 10) cleaned = "0" + cleaned;
    const number = cleaned;
    check(/^09\d{9}$/.test(number), "Use a Philippine mobile number.");
    check(
      typeof password === "string" &&
        password.length >= 15 &&
        password.length <= 128,
      "Use 15–128 characters.",
    );
    if (op === "signup") this.validateNewPassword?.(password, number, q.email);
    await this.throttle(ip);
    const pepper = this.env.MW_PEPPER,
      phone = await sign(pepper, "phone:" + number);
    const acctBucket = op === "signin" ? await this.throttleAccount("client-signin", phone) : null;
    if (role === "auto") {
      const rows = await this.all(
        "SELECT id,role,salt,verifier,rev,json_extract(profile,'$.disabled') AS disabled FROM accounts WHERE phone=? AND role IN ('driver','passenger')", phone);
      const matches = [];
      // Always do both derivations, even for an unknown phone.
      for (let i=0; i<2; i++) {
        const row = rows[i];
        const candidate = await verify(password, row?.salt || id(), pepper);
        if (row && equal(candidate, row.verifier)) matches.push(row);
      }
      if (!matches.length) {
        await this.recordAuthFailure(acctBucket);
        check(false, "Check your sign-in details.", 401);
      }
      const usable = matches.filter(r => !r.disabled);
      check(usable.length, "Account suspended. Contact MatiWheels support.", 403);
      // A fresh sign-in authenticates a profile independently. Only switchMode
      // rotates an existing session and requires both profiles to be idle.
      if (usable.length === 2 && !q.choice) return { chooseMode: true };
      const selected = q.choice == null ? usable[0] : usable.find(r => r.role === q.choice);
      check(selected, "Check your sign-in details and selected profile.", 401);
      await this.checkClientRisk(selected.id, selected.role, ip);
      this.clearAuthFailures(acctBucket);
      this.actor = selected.id;
      for (const r of usable) this.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?",r.id,r.rev);
      return this.issueMode(selected,usable.find(r => r !== selected),Date.now()+(this.trusted ? TRUST_WINDOW : DAY),op,{ip,number});
    }
    const row = await this.first(
      "SELECT id,salt,verifier,rev,json_extract(profile,'$.disabled') AS disabled FROM accounts WHERE role=? AND phone=?",
      role,
      phone,
    );
    const salt = row?.salt || id(),
      verifier = await verify(password, salt, pepper);
    this.actor = row?.id || id();
    if (op === "signup") {
      check(
        !row &&
          typeof q.name === "string" &&
          /^[\p{L}\p{M}0-9 .,’'-]{2,28}$/u.test(q.name.trim()),
        "Check account details or sign in.",
      );
      const u = { name: q.name.trim(), maskedPhone: number.slice(0, 4) + " ••• ••" + number.slice(9) };
      const launchDriver = role === "driver" && (q.registration === "launch" || this.publicReview);
      if (role === "driver") {
        check(integer(v, 0, 2));
        Object.assign(u, {
          vehicle: v,
          balance: launchDriver ? 0 : 50000,
          votes: 0,
          sum: 0,
          ref: id(),
          online: false,
          check: { state: launchDriver ? "registered" : "new", revision: 1 },
        });
      }
      this.add(
        "INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,?,?,?,?,?)",
        this.actor,
        role,
        phone,
        salt,
        verifier,
        json(u),
      );
      if (role === "driver" && !launchDriver)
        this.money(
          { balance: 0, id: this.actor },
          50000,
          "Opening test credits",
        );
    } else {
      if (!(row && !row.disabled && equal(verifier, row.verifier))) {
        await this.recordAuthFailure(acctBucket);
        check(false, "Check your sign-in details.", 401);
      }
      await this.checkClientRisk(row.id, role, ip);
      this.clearAuthFailures(acctBucket);
      this.guard(
        "SELECT 1 FROM accounts WHERE id=? AND rev=?",
        row.id,
        row.rev,
      );
    }
    const token = id() + id();
    const digest = await sign(pepper, (this.trusted ? "trusted-session:" : "session:") + token);
    this.add(
      "INSERT INTO sessions VALUES(?,?,?)",
      digest,
      this.actor,
      Date.now() + (this.trusted ? TRUST_WINDOW : DAY),
    );
    if(op==="signin")await this.signInNotice(this.actor);
    this.audit(op, this.actor);
    await this.commit();
    if (this.pendingTrustNotice) await sendAccountSecurityEmail(this, { ...this.pendingTrustNotice, role });
    if (this.recordAuthEvent) {
      await this.recordAuthEvent(this.actor, op === "signup" ? "signup" : "signin_password", {
        method: op === "signup" ? "signup" : "password", ip, digest, trusted: !!this.trusted,
      });
    }
    if (op === "signin" && this.persistMaskedPhoneIfMissing) {
      await this.persistMaskedPhoneIfMissing(this.actor, number);
    }
    const out = { token, role };
    if (op === "signup" && typeof q.email === "string" && q.email.trim() && this.onSignupEmail) {
      out.emailVerification = await this.onSignupEmail({
        owner: this.actor, role, name: q.name.trim(), maskedMobile: number.slice(0, 4) + " ••• ••" + number.slice(9),
        rawEmail: q.email, ip,
      });
    }
    return out;
  }
  noTrip(a,b) {
    this.guard("SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM rides WHERE stage<6 AND (p IN (?,?) OR d IN (?,?)))",a,b,a,b);
  }
  async checkClientRisk(owner, role, ip) {
    if (!this.recentFailures) return;
    // A valid password after repeated failures must not issue a session.
    // Keep recovery and WebAuthn available even when email is at capacity.
    const deviceLabel = parseDeviceLabel(this.userAgent);
    notify(this, owner, "security", owner, "Sign-in blocked",
      deviceLabel + ". Repeated attempts detected. Review your security settings.",
      null, Date.now()+DAY, "risk-" + Math.floor(Date.now()/300000));
    this.audit("blockedSignIn", owner);
    await this.commit();
    await this.recordAuthEvent(owner, "signin_blocked", {method:"password", ip});
    await sendAccountSecurityEmail(this, {
      owner, role, event: "suspicious_attempt", deviceLabel, critical: true,
    });
    check(false, "Sign-in paused after repeated attempts. Use your passkey or recover your account. You can retry after the security pause.", 403);
  }
  async signInNotice(owner) {
    let known = false;
    try {
      if (this.browserSignIn) known = await recognizeBrowser(this, owner, NOTICE_WINDOW);
    } catch {
      // A recognition failure must never suppress a security notice.
    }
    const device = parseDeviceLabel(this.userAgent);
    if (this.trusted && this.noticeCookie && !this.noticeRenewal && device !== "Unknown device")
      this.pendingTrustNotice = { owner, deviceLabel: device, event: "trusted_device" };
    if (known) return;
    notify(this, owner, "security", owner, "New sign-in",
      device + ". If this wasn’t you, review your active sessions.", null, Date.now()+DAY, id());
  }
  async onSignupEmail(args) {
    return attachSignupEmail(this, args);
  }
  async issueMode(target,other,expires,op,meta = {}) {
    const token = id()+id();
    const digest = await sign(this.env.MW_PEPPER,(this.trusted ? "trusted-session:" : "session:")+token);
    this.add("INSERT INTO sessions VALUES(?,?,?)",digest,target.id,expires);
    if(op==="signin" || op==="passkeySignin")await this.signInNotice(target.id);
    this.audit(op,target.id);
    const proof = other ? await sign(this.env.MW_PEPPER,"mode:"+digest+":"+other.id) : undefined;
    await this.commit();
    if (this.pendingTrustNotice) await sendAccountSecurityEmail(this, { ...this.pendingTrustNotice, role: target.role });
    await this.recordAuthEvent(
      target.id,
      op === "passkeySignin" ? "signin_passkey" : op === "switchMode" ? "switch_mode" : "signin_password",
      { method: op === "passkeySignin" ? "passkey" : op === "switchMode" ? "switchMode" : "password", ip: meta.ip || "", digest, trusted: !!this.trusted },
    );
    if (meta.number) await this.persistMaskedPhoneIfMissing(target.id, meta.number);
    return {token,role:target.role,proof};
  }
  async switchMode(u,q,ip,expires) {
    const pepper = this.env.MW_PEPPER;
    const role = u.role === "driver" ? "passenger" : "driver";
    const other = await this.first(
      "SELECT id,role,rev,salt,verifier,json_extract(profile,'$.disabled') AS disabled FROM accounts WHERE role=? AND phone=(SELECT phone FROM accounts WHERE id=?)",role,u.id);
    const expected = await sign(pepper,"mode:"+this.session+":"+(other?.id || ""));
    if (!other || !equal(q.proof,expected)) {
      await this.throttle(ip);
      check(typeof q.password === "string" && q.password.length >= 15 && q.password.length <= 128,"Enter the other profile’s password.");
      const candidate = await verify(q.password,other?.salt || id(),pepper);
      check(other && equal(candidate,other.verifier),"Check the other profile’s password and mobile number.",403);
    }
    check(!other.disabled,"This profile is suspended.",403);
    check(!await this.active(u) && !await this.active(other),"Finish the current ride before switching.");
    this.noTrip(u.id,other.id);
    this.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?",other.id,other.rev);
    if (u.role === "driver") {
      u.online = false;
      clearMatching(u);
      this.save(u);
    } else this.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?",u.id,u.rev);
    // Rotate the session atomically. Never extend its original lifetime.
    this.guard("SELECT 1 FROM sessions WHERE digest=? AND expires>?",this.session,Date.now());
    this.add("DELETE FROM sessions WHERE digest=?",this.session);
    this.session = null;
    return this.issueMode(other,u,expires,"switchMode");
  }
  async user(k) {
    return this.checkedUser(await this.first("SELECT id,rev,role,profile FROM accounts WHERE id=?",k));
  }
  async checkedUser(row) {
    const user=unpack(row);
    if(user.role!=="driver" || (!user.shiftSession && !user.parkProof))return user;
    const binding=await this.first(`SELECT ${validBinding} AS bound FROM accounts a WHERE a.id=?`,Date.now(),Date.now(),user.id);
    return unpack(checkedProfile({...row,bound:binding?.bound}));
  }
  async active(u) {
    const key = u.role === "driver" ? "d" : "p";
    return trip(
      await this.first(
        "SELECT * FROM rides WHERE " + key + "=? AND stage<6 ORDER BY " +
          (u.role==="driver" ? "stage, json_extract(data,'$.offered') IS NULL,id" :
            "CASE WHEN stage=1 THEN 0 WHEN stage=5 AND json_extract(data,'$.offered') IS NULL THEN 1 ELSE stage END,id"),
        u.id,
      ),
    );
  }
  async readPhoto(d) {
    if (!d.photoTag) return null;
    const data = await this.first(
      "SELECT ciphertext FROM media WHERE driver=? AND tag=?",
      d.id,
      d.photoTag,
    );
    return data
      ? photo(this.env.MW_MEDIA, d.photoTag, data.ciphertext, true)
      : null;
  }
  async sponsorshipRows(vehicle = null) {
    const hasVehicle = vehicle !== null && vehicle !== undefined;
    const rows = await this.all(
      `SELECT a.id,json_extract(a.profile,'$.vehicle') AS vehicle,
       json_extract(a.profile,'$.ad') AS placement,
       json_extract(a.profile,'$.check.state') AS checked,
       json_extract(a.profile,'$.check.expires') AS expires,
       coalesce(json_extract(a.profile,'$.disabled'),0) AS disabled,
       json_extract(a.profile,'$.balance') AS balance,
       EXISTS(SELECT 1 FROM rides WHERE d=a.id AND stage<6) AS busy
       FROM accounts a WHERE a.role='driver'
       AND json_extract(a.profile,'$.ad.state') IN ('active','pending')` +
        (hasVehicle ? " AND json_extract(a.profile,'$.vehicle')=?" : ""),
      ...(hasVehicle ? [vehicle] : []),
    );
    return rows.map((row) => ({ ...row, placement: JSON.parse(row.placement) }));
  }
  sponsorshipSummary(vehicle, driverId, rows, now = Date.now()) {
    const sameVehicle = rows.filter((row) => row.vehicle === vehicle);
    // Active campaigns keep their reserved place even while a driver is busy
    // or offline. Existing campaigns above the new limit are not revoked.
    const active = sameVehicle.filter((row) => row.placement.state === "active" && row.placement.ends > now);
    const pending = sameVehicle.filter((row) => row.placement.state === "pending");
    const eligible = pending.filter((row) => sponsorshipBlockers(sponsorshipChecks(row, now)).length === 0)
      .sort((a, b) => (a.placement.requestedAt || 0) - (b.placement.requestedAt || 0) || a.id.localeCompare(b.id));
    const position = eligible.findIndex((row) => row.id === driverId);
    const capacityAvailable = active.length < discoveryPolicy.maxActivePerVehicle;
    const request = pending.find((row) => row.id === driverId);
    const checks = request ? sponsorshipChecks(request, now) : null;
    const blockers = checks ? sponsorshipBlockers(checks) : [];
    if (checks && !capacityAvailable) blockers.push("capacityAvailable");
    if (checks && position > 0) blockers.push("firstInQueue");
    // A pending record with no queue position must never become approvable
    // merely because a UI or snapshot is stale.
    if (checks && position < 0 && !blockers.length) blockers.push("pendingRequest");
    return {
      vehicle,
      activeCount: active.length,
      pendingCount: pending.length,
      maxActive: discoveryPolicy.maxActivePerVehicle,
      queuePosition: position < 0 ? null : position + 1,
      capacityAvailable,
      nextSlotAt: active.length ? Math.min(...active.map((row) => row.placement.ends)) : null,
      ...(checks ? {
        eligibility: {
          checks, blockers,
          canApprove: capacityAvailable && position === 0 && blockers.length === 0,
          verificationExpires: Number.isFinite(request.expires) ? request.expires : null,
        },
      } : {}),
    };
  }
  async members(t){
    if(t.groupId)return (await this.all("SELECT * FROM rides WHERE p=? AND json_extract(data,'$.groupId')=? ORDER BY id",t.p,t.groupId)).map(trip);
    if(t.pool)return (await this.all("SELECT * FROM rides WHERE d=? AND stage<6 AND json_extract(data,'$.pool')=? ORDER BY id",t.d,t.pool)).map(trip);
    return [t];
  }
  async cancelAssignment(t){
    const rides=t.groupId?await this.members(t):[t];
    check(rides.every(r=>r.s<4),"A car has departed. Contact support for help.");
    for(const ride of rides)this.close(ride,null,false);
  }
  alertsFor(u) {
    return ["driver","passenger"].includes(u.role);
  }
  async state(u, knownTrip = undefined) {
    const driver = u.role === "driver",
      key = driver ? "d" : "p",
      t = knownTrip === undefined ? await this.active(u) : knownTrip;
    const out = {
      name: u.name, role: u.role, approved: 1, discoveryPolicy, alertsAvailable:this.alertsFor(u),
      mapProvider: configuredMapProvider(this.env),
      mapStyleUrl: configuredMapStyle(this.env),
      mapArchive: this.env.MATI_MAPS ? "r2" : "local",
      trafficOverlay: navigationReady(this.env),
      productionMode: this.env.MW_PRODUCTION_MODE === "true",
      controlledBooking: this.controlled,
      maskedMobile: u.maskedPhone || "",
    };
    try {
      const sec = await this.first(
        "SELECT e.owner AS hasEmail,e.verified,e.masked_email,e.pending_masked_email,(SELECT count(*) FROM passkeys p WHERE p.owner=? AND p.revoked_at IS NULL) AS passkeys FROM (SELECT 1) LEFT JOIN account_emails e ON e.owner=?",
        u.id, u.id,
      );
      if (sec?.hasEmail) {
        out.emailStatus = sec.verified ? "verified" : "unverified";
        out.maskedEmail = sec.masked_email || "";
        if (sec.pending_masked_email) out.pendingMaskedEmail = sec.pending_masked_email;
        out.passkeyCount = sec.passkeys || 0;
      } else {
        out.emailStatus = "missing";
        out.maskedEmail = "";
        out.passkeyCount = sec?.passkeys || 0;
      }
    } catch {
      out.emailStatus = "missing";
      out.maskedEmail = "";
      out.passkeyCount = 0;
    }
    if (out.mapProvider === "openfreemap" || navigationReady(this.env)) out.previewMap = true;
    if (!driver && !t && this.paused?.size) out.pausedBarangays=[...this.paused];
    if (!driver && !t) out.tariffVehicles=this.roadFares?[0,1,2]:(await this.all("SELECT DISTINCT json_extract(detail,'$.vehicle') AS vehicle FROM audit WHERE action='tariffApprove' AND json_extract(detail,'$.effectiveAt')<=?",Date.now())).map(row=>row.vehicle).sort();
    if (driver) {
      const { balance, vehicle, photoTag } = u;
      const valid = approved(u) || !!t;
      Object.assign(out, {
        balance,
        vehicle,
        photoTag,
        online: online(u),
        // Only this driver's own stationary matching location, never a passenger pin.
        ...((!t || t.s===1) && online(u) ? {
          matchingPoint: u.pin || points[u.zone],
          matchingSource: u.matchingSource === "gps" ? "gps" : "manual",
          matchingReady: matchingReady(u) && this.serves(u.pin || points[u.zone]),
          ...(u.availableUntil>Date.now()?{availableUntil:u.availableUntil}:{}),
          coveragePaused: !this.serves(u.pin || points[u.zone]),
          ...(u.matchingSource === "gps" ? {
            matchingAt: u.matchingAt, matchingAccuracy: u.matchingAccuracy,
          } : {}),
        } : {}),
        ad: ad(u),
        sponsorship: this.sponsorshipSummary(vehicle, u.id, await this.sponsorshipRows(vehicle)),
        currentRate: this.enabled && u.passUntil>Date.now() ? 0 : this.rate,
        ...(this.enabled ? {service:{cents:u.serviceCents||0,pass:this.pass,until:u.passUntil||0}} : {}),
        favoriteRequests: u.favoriteRequests !== false,
        approved: +valid,
        publicReview: !!this.publicReview,
        check:
          !valid && u.check.state === "approved"
            ? { ...u.check, state: "expired" }
            : u.check,
      });
    }
    const history = await this.all(
      "SELECT id,stamp,stage,data FROM rides WHERE " +
        key +
        "=? AND stage>=6 ORDER BY stamp DESC LIMIT 10",
      u.id,
    );
    out.history = history.map((r) => {
      const { gpsTelemetryAt, ...data } = JSON.parse(r.data);
      return {
        ...data,
        s: r.stage,
        id: r.id,
        updated: r.stamp,
        ref: r.id.slice(0, 8),
      };
    });
    if (driver) for (const row of out.history) delete row.receipt;
    else if(out.history.some(r=>r.groupId)){
      const groups=new Set(),history=[];
      for(const row of out.history){
        if(!row.groupId){history.push(row);continue}
        if(groups.has(row.groupId)||row.groupId===t?.groupId)continue;
        groups.add(row.groupId);
        const invoice=invoiceSummary(await this.members({...row,p:u.id}));
        history.push({...row,id:invoice.id,ref:invoice.id.slice(0,8),invoice,n:invoice.n,fare:invoice.total/100});
      }
      out.history=history;
    }
    if(!driver&&!t)out.groupPercent=this.groupPercent;
    if (t) {
      const {
        p,
        d,
        rev,
        sid,
        lastFix,
        weakGps,
        expires,
        rotate,
        skipped,
        search,
        live,
        contacts,
        gpsTelemetryAt,
        ...view
      } = t;
      if (driver && t.s >= 2 && t.s <= 4) view.origin = u.pin || points[u.zone];
      const car = driver ? u : await this.user(d);
      if (t.s === 1) {
        if(!driver && search)view.search=progress(search);
        if(driver && needsFix(u)) view.confirmLocation=true;
        if(!driver)delete view.confirmLocation;
        view.offerUntil=t.direct?expires:Math.min(expires,rotate);
        view.canQuote = !this.controlled && driver && t.direct && !t.favorite && !t.tariff && t.km > 5 && !t.extra;
        if (driver) {
          delete view.a;
          delete view.pin;
          delete view.pickupPos;
          delete view.pickupLabel;
          delete view.pickupNote;
          view.km = Math.round(t.km * 10) / 10;
        } else {
          const { number, ...details } = car.check.vehicle;
          view.pendingCar = details;
        }
      } else
        view.vehicleCard = { ...car.check.vehicle, photoTag: car.photoTag };
      if (!driver || t.s > 1)
        view.partner = driver ? (await this.user(p)).name : car.name;
      if (!driver && sid && t.s >= 2 && t.s <= 4) {
        // Never expose the sharing session key or an expired location.
        view.gpsState = weakGps ? "weak" : lastFix ? "delayed" : "acquiring";
      }
      // A delayed upload must not restart the freshness of an old observation.
      // Keep the existing response fields; clients already honor remaining.
      const remaining = liveDeadline(live) - Date.now();
      if (remaining > 0 && t.s >= 2 && t.s <= 4) {
        const {routeProgress, watch, course, ...position} = live;
        view.live = { ...position, remaining };
        if (!driver) view.gpsState = "live";
      }
      if (!this.controlled && t.s === 5) {
        const production = this.env.MW_PRODUCTION_MODE === "true";
        if (t.receiptCode) view.receiptCode = t.receiptCode;
        if (t.paymentRef) view.paymentRef = t.paymentRef;
        if (t.method !== "Cash") view.qr = matrix(t, production);
      }
      if (t.s >= 2 && t.s <= 5) {
        view.sharingNumber = !!contacts?.[u.role];
        view.contact = contacts?.[driver ? "passenger" : "driver"] || "";
      }
      if ([2, 4].includes(t.s)) view.routing = await routingSnapshot(this.db, this.env, t);
      if ([2, 3, 4].includes(t.s) && (configuredMapProvider(this.env) === "openfreemap" || navigationReady(this.env))) view.vectorMap = true;
      if ([2, 3, 4].includes(t.s) && navigationReady(this.env)) view.trafficOverlay = true;
      if (t.waived) {view.rate=0;view.feeCents=0;}
      if(t.groupId){
        const cars=await this.members(t);
        view.waiting=cars.filter(r=>r.s===1).length;
        view.departed=cars.some(r=>r.s>=4);
        if(!driver){
          for(const r of cars)if(r.s<6)r.partner=(await this.user(r.d)).name;
          view.invoice=invoiceSummary(cars);
        }
      }
      if(t.pool){
        const rides=await this.members(t);
        view.occupied=rides.reduce((sum,r)=>sum+r.n+(r.roadside||0),0);
        view.capacity=car.check.vehicle.seats;
        if(driver)view.manifest=rides.map(r=>({ref:r.id.slice(0,8),n:r.n,s:r.s,offered:!!r.offered,fare:r.fare}));
      }
      if(t.s>=2 && t.s<=5)view.safety=await participant(this,t,u.role);
      out.trip = view;
    }
    if(!driver&&!t){
      const waiting=await this.pendingSearch(u.id);
      if(waiting){
        const {p,d,rev,search,skipped,expires,rotate,confirmLocation,...info}=waiting;
        out.trip={...info,search:progress(search,true),offerUntil:expires};
      }
    }
    return out;
  }
  serves(point) {
    const id = globalThis.matiArea.locate(point);
    return id !== null && !this.paused?.has(id);
  }
  guardArea() {
    this.guard("SELECT 1 WHERE COALESCE((SELECT rev FROM service_area WHERE id=1),0)=?",this.areaRev);
  }
  async choices(u, q, price = quote(q), rate = this.rate, range=5) {
    const fee = feeFor({...price,rate}),
      shared=q.pedicab==="shared",
      rows = await this.all(
        `SELECT a.id,a.profile,a.rev,a.role,l.link,l.preferred,${validBinding} AS bound,
        EXISTS(SELECT 1 FROM rides WHERE d=a.id AND stage<6) busy FROM accounts a
   LEFT JOIN links l ON l.d=a.id AND l.p=?
   WHERE a.role='driver' AND json_extract(a.profile,'$.online')=1
   AND json_extract(a.profile,'$.vehicle')=?
   AND (json_extract(a.profile,'$.seen')>? OR json_extract(a.profile,'$.availableUntil')>?
     OR json_extract(a.profile,'$.shiftUntil')>?)
   AND (NOT EXISTS (SELECT 1 FROM rides WHERE d=a.id AND stage<6)
     ${shared?"OR EXISTS(SELECT 1 FROM rides WHERE d=a.id AND stage<6 AND json_extract(data,'$.pool') IS NOT NULL)":""})`,
        Date.now(),Date.now(),u.id, q.v, Date.now()-90000, Date.now(), Date.now(),
      );
    const paid = price.id ? price.monetized : this.enabled;
    // The private pair cannot enter the general pool, even during rotation,
    // direct selection, shared pedicab or group matching.
    const scoped=this.pair ? rows.filter(r=>(u.id===this.pair.passenger)===(r.id===this.pair.driver)) : rows;
    // Older official schemas enforce one active ride per driver. Never
    // migrate indexes in response to a booking.
    const single=shared && this.controlled && await this.first("SELECT 1 FROM sqlite_master WHERE type='index' AND name='driver_active'");
    const eligible=shared?await sharedAvailability(this,single?scoped.filter(r=>!r.busy):scoped,q,fee):scoped;
    const choices=matchDrivers(eligible.map(r=>checkedProfile(r)),q,fee,price,paid,range)
      .filter(({d})=>this.serves(d.pin || points[d.zone]));
    if(q.pedicab==="exclusive")return choices.filter(x=>x.card.seats===5);
    return shared?choices.sort((a,b)=>Number(!!b.pool)-Number(!!a.pool)):choices;
  }
  async nearby(u,point) {
    check(pin(point),"Choose a location inside Mati City.");
    const now=Date.now();
    const rows=await this.all(`SELECT a.id,a.rev,a.role,a.profile,${validBinding} AS bound,
      EXISTS(SELECT 1 FROM rides WHERE d=a.id AND stage<6) AS busy
      FROM accounts a WHERE a.role='driver' AND json_extract(a.profile,'$.online')=1
      AND (json_extract(a.profile,'$.seen')>? OR json_extract(a.profile,'$.availableUntil')>?
        OR json_extract(a.profile,'$.shiftUntil')>?)`,now,now,now-90000,now,now);
    const scoped=this.pair?rows.filter(r=>(u.id===this.pair.passenger || u.id===this.pair.driver)===(r.id===this.pair.driver)):rows;
    return {drivers:nearbyDrivers(scoped,point,u.id,now).filter(d=>this.serves(d.point)),radiusKm:NEARBY_RADIUS_KM,updatedAt:now};
  }
  // A short-lived request has no driver until a real offer exists. Use the
  // existing expiring key store so there is no schema change or fake account.
  async pendingSearch(owner){
    if(this.pendingOwner===owner)return this.waiting;
    const row=await this.first("SELECT response FROM idempotency_keys WHERE owner=? AND op='dispatch' AND idem_key='pending' AND expires_at>?",owner,Date.now());
    this.pendingOwner=owner;
    return this.waiting=row && JSON.parse(row.response);
  }
  queueSearch(t){
    this.pendingOwner=null;
    t.search.next=Date.now()+9500;
    this.add("DELETE FROM idempotency_keys WHERE owner=? AND op='dispatch' AND expires_at<=?",t.p,Date.now());
    this.add("INSERT INTO idempotency_keys(owner,op,idem_key,status,response,created_at,expires_at) VALUES(?,'dispatch','pending',202,?,?,?)",t.p,json(t),Date.now(),t.expires);
  }
  removeSearch(t){
    this.pendingOwner=null;
    this.guard("SELECT 1 FROM idempotency_keys WHERE owner=? AND op='dispatch' AND idem_key='pending' AND json_extract(response,'$.id')=? AND json_extract(response,'$.search.next')=?",t.p,t.id,t.search.next);
    this.add("DELETE FROM idempotency_keys WHERE owner=? AND op='dispatch' AND idem_key='pending'",t.p);
  }
  async selectPickup(list,q,search,owner){
    if(!search)return list[0];
    const eligible=list.filter(x=>x.km<=radius(search)&&!q.skipped?.includes(x.d.id));
    if(search.compared||eligible.length<2||!this.session)return eligible[0];
    search.compared=true;
    const target=q.pin||q.pickupPos||points[q.a];
    const pick=await fastest(eligible,x=>pickupSeconds(this.db,this.env,owner,this.session,
      x.d.pin||points[x.d.zone],target,q.v));
    return matchingReady(pick.d)?pick:null;
  }
  async resumeSearch(t){
    const start=t.pin||t.pickupPos||points[t.a],end=t.destPin||t.destPos||points[t.b];
    this.removeSearch(t);
    if(!!t.testRide!==this.controlled||!this.serves(start)||!this.serves(end)||!!t.monetized!==!!this.enabled)return;
    this.guardArea();
    t.search.limit=Math.min(t.search.limit,limitFor(start,this.env));
    const choices=await this.choices({id:t.p},t,t,t.rate,radius(t.search));
    const pick=await this.selectPickup(choices,t,t.search,t.p);
    const now=Date.now();
    if(now>=t.expires)return;
    if(!pick){this.queueSearch(t);return}
    const {p,id,s,rev,d,...data}=t;
    Object.assign(data,{km:pick.km,waived:pick.waived,confirmLocation:true,rotate:now+20000});
    pick.d.lastOfferedAt=now;
    this.save(pick.d);
    this.add("INSERT INTO rides(id,p,d,stage,stamp,data,rev) VALUES(?,?,?,1,?,?,?)",id,p,pick.d.id,now,json(data),rev??0);
    offer(this,{...data,id,d:pick.d.id});
    this.audit("dispatch",id);
  }
  async book(u, q) {
    if(q.op==="request"){
      this.guard("SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM idempotency_keys WHERE owner=? AND op='dispatch' AND expires_at>?)",u.id,Date.now());
      this.guard("SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE p=? AND stage<6)",u.id);
    }
    check(q.favorite == null || typeof q.favorite === "boolean");
    check(q.favorite !== true || typeof q.target === "string", "Choose a saved favorite driver first.");
    const pickupNote = typeof q.pickupNote === "string"
      ? q.pickupNote.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 160) : "";
    check(q.pickupNote == null || typeof q.pickupNote === "string", "Enter readable pickup instructions.");
    let resolvedA = null, resolvedB = null;
    if (!q.pin && Number.isInteger(q.a) && q.a >= 10000) {
      resolvedA = await resolveLocationPoint(this.db, q.a);
      check(resolvedA, "Selected pickup location is unavailable.");
    }
    if (!q.destPin && Number.isInteger(q.b) && q.b >= 10000) {
      resolvedB = await resolveLocationPoint(this.db, q.b);
      check(resolvedB, "Selected destination location is unavailable.");
    }
    // Only server-resolved place IDs can supply stored coordinates.
    const pickupPos = q.pin ?? resolvedA?.point ?? points[q.a];
    const destPos = q.destPin || resolvedB?.point || points[q.b];
    if (q.pin != null) check(pin(q.pin), "Pickup location is outside Mati City.");
    if (q.destPin != null) check(pin(q.destPin), "Destination is outside Mati City.");
    const enrichedQ = {
      ...q,
      pickupPos: q.pin ? undefined : resolvedA?.point,
      destPos: q.destPin ? undefined : resolvedB?.point,
    };
    const group=q.v===0&&integer(q.n,7,24);
    const legacy = quote(group?{...enrichedQ,n:1}:enrichedQ);
    check(pin(pickupPos), "Pickup location is outside Mati City.");
    check(pin(destPos), "Destination is outside Mati City.");
    check(this.serves(pickupPos),"Pickups are paused in this barangay. Choose another pickup.");
    check(this.serves(destPos),"Drop-offs are paused in this barangay. Choose another destination.");
    if(q.op==="request"){
      this.guardArea();
      if(this.controlled)check(q.method==="Test" && !this.enabled && this.roadFares,"Test booking unavailable.",403);
    }
    if(group)check(!q.target&&!q.favorite&&!q.carSeats&&["fareQuote","request"].includes(q.op),"Check the Group Ride fare first.");
    // A map preview cannot create a booking or issue a signed fare.
    if(q.op==="fareQuote" && q.previewOnly===true){
      check(q.consent===true && q.includePath===true && !q.target && !q.groupPlan);
      const road=await requestFareDistance(this.db,this.env,{owner:u.id,session:this.session,from:pickupPos,to:destPos,vehicle:q.v,destId:q.b,includePath:true});
      return {roadPath:road.roadPath,minutes:road.minutes,meters:road.meters};
    }
    if(q.pedicab==="shared")check(!q.pin,"Choose a named pickup for a shared pedicab.");
    check(!q.groupPlan||group);
    if(!group && q.v===0 && q.carSeats===undefined) q={...enrichedQ,carSeats:q.n>4?6:4};
    else q = enrichedQ;
    if(this.roadFares && q.v===2 && ["preview","discover","fareQuote"].includes(q.op)) await refreshFuel(this.db);
    const saved = await activeTariff(this.db,q.v);
    const basePolicy=this.roadFares ? pilotPolicy(q.v,saved) : saved;
    const policy=group?basePolicy:carClassPolicy(basePolicy,q);
    if(q.pedicab)check(policy?.basis==="passenger","Pedicabs require a per-passenger tariff.");
    if (q.op === "fareQuote") {
      check(policy,"No approved tariff is active for this vehicle.");
      check(q.consent===true,"Confirm road-distance calculation first.");
      const road=await requestFareDistance(this.db,this.env,{owner:u.id,session:this.session,from:pickupPos,to:destPos,vehicle:q.v,destId:q.b,includePath:q.includePath===true&&!group});
      if(group){
        const {invoice}=await planGroup(this,u,q,policy,road);
        const groupPlan=JSON.stringify(invoice);
        const priceQuote=await makeFareOffer(this.env.MW_PEPPER,this.session,{...q,groupPlan},policy,this.settingRev,road.meters,road.minutes);
        return {invoice,groupPlan,priceQuote};
      }
      const offer=await makeFareOffer(this.env.MW_PEPPER,this.session,q,policy,this.settingRev,road.meters,road.minutes);
      return {...priceFor(policy,road.meters,q.pedicab==="exclusive"?5:q.n,this.rate,road.minutes),priceQuote:offer,roadPath:road.roadPath};
    }
    const reading=q.op==="preview"||q.op==="discover";
    const price=policy ? reading ? {...legacy,feeCents:0,tariffPending:true} :
      await verifyFareOffer(this.env.MW_PEPPER,this.session,q,policy,this.settingRev,this.rate) : legacy;
    check(reading || policy || q.priceQuote==null,"Fare rules changed. Check the fare again.");
    if(group){
      check(policy&&q.method===(this.controlled?"Test":"Cash")&&typeof q.groupPlan==="string","Use cash for each car on one invoice.");
      const {invoice,legs}=await planGroup(this,u,q,policy,q.priceQuote);
      check(JSON.stringify(invoice)===q.groupPlan,"Available cars changed. Review the new price before booking.");
      if(this.controlled)check(await this.first("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='protect_assignment_0'"),"Multiple cars are unavailable. Book one vehicle at a time.");
      else await prepareDispatch(this);
      const groupId=id(),now=Date.now();
      this.guardFare(q,policy,saved);
      for(const [carIndex,{car,pick,price:standard}] of legs.entries()){
        const tid=id(),fare=car.cents/100;
        const data={...standard,groupId,carIndex,carCount:legs.length,groupPercent:invoice.percent,
          fullCents:standard.tariff.fareCents,discountCents:car.subsidy,fare,
          a:q.a,b:q.b,v:0,n:car.passengers,carSeats:car.size,exclusive:true,
          method:q.method,...(this.controlled?{testRide:true}:{}),pin:q.pin||null,custom:!!q.pin,
          ...(q.destPin ? { destPin: q.destPin } : {}),
          ...(resolvedA && !q.pin ? { pickupPos: resolvedA.point, pickupLabel: resolvedA.name } : {}),
          ...(resolvedB && !q.destPin ? { destPos: resolvedB.point, destLabel: resolvedB.name } : {}),
          ...(pickupNote ? { pickupNote } : {}),
          rate:this.rate,km:pick.km,confirmLocation:this.controlled||needsFix(pick.d),
          receiptCode:this.controlled?undefined:await receiptCodeFor(this.env.MW_PEPPER,tid,fare,"Cash"),
          ...(this.enabled?{monetized:true,waived:pick.waived}:{}),direct:true,expires:now+120000};
        pick.d.lastOfferedAt=now;
        this.save(pick.d);
        this.add("INSERT INTO rides(id,p,d,stage,stamp,data) VALUES(?,?,?,1,?,?)",tid,u.id,pick.d.id,now,json(data));
        offer(this,{...data,id:tid,d:pick.d.id});
      }
      this.audit("groupRequest",groupId,invoice);
      return this.finishBooking(u,q);
    }
    const search=q.op==="request" && q.progressive===true && q.target==null && q.pedicab!=="shared"
      ? {started:Date.now(),limit:limitFor(pickupPos,this.env)} : null;
    const choices = await this.choices(u,q,price,this.rate,search?radius(search):5);
    const pick=search?await this.selectPickup(choices,{...q,skipped:[]},search,u.id):
      choices.find((x) => q.target == null || x.card.ref === q.target);
    if (q.op === "preview" || q.op === "discover") {
      const card = pick?.card;
      if (card?.tag && card.tag !== q.known)
        card.jpeg = await this.readPhoto(pick.d);
      // Include the selected exterior once; each shelf reuses its public card.
      const cards = choices.map(({ card: { jpeg, ...card } }) => card);
      const rcfg = routingConfig(this.env);
      return {
        available: card || null,
        choices: cards,
        sponsored: sponsoredSelection(cards, u.id),
        monthlyTopRated: cards.filter((c) => c.monthlyTopRated).sort((a, b) =>
          b.monthlyRating - a.monthlyRating || b.monthlyVotes - a.monthlyVotes),
        discoveryPolicy,
        eligibility: {
          pickupBarangay: globalThis.matiArea.name(pickupPos) || "",
          destBarangay: globalThis.matiArea.name(destPos) || "",
          locationEligible: true,
          driverAvailable: !!card,
          routingAvailable: !!(rcfg.enabled && (rcfg.primaryConfigured || rcfg.fallbackConfigured)),
        },
        ...(policy ? { tariffVersion:policy.version,tariffRev:this.settingRev } : {}),
      };
    }
    if (q.op === "request" && q.idempotencyKey) {
      const cached = await this.readIdempotency(u.id, "request", q.idempotencyKey);
      if (cached) return cached;
    }
    check(
      (pick || search) && (this.controlled?q.method==="Test":PAY_METHODS.includes(q.method)),
      q.favorite === true ? "Your favorite driver is unavailable. Choose another driver or find a nearby ride." : "Driver unavailable. Select again.",
    );
    if(q.pedicab==="shared"){
      if(!this.controlled)await prepareDispatch(this);
      this.guard("SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE d=? AND stage BETWEEN 3 AND 5)",pick.d.id);
      if(pick.pool)this.guard("SELECT 1 FROM rides WHERE d=? AND stage<3 AND json_extract(data,'$.pool')=?",pick.d.id,pick.pool);
    }
    const { a, b, v, n, method } = q,
      tid = id();
    const receiptCode = this.controlled ? undefined : await receiptCodeFor(this.env.MW_PEPPER, tid, price.fare, method);
    const data = {
      a,
      b,
      v,
      n,
      ...(v === 0 ? {exclusive:true, carSeats:q.carSeats} : {}),
      ...(v === 2 ? {payMode:q.payMode ?? "group",pedicab:q.pedicab} : {}),
      ...(q.pedicab==="shared"?{pool:poolId(pick)}:{}),
      method,
      ...(this.controlled?{testRide:true}:{}),
      receiptCode,
      pin: q.pin || null,
      custom: !!q.pin,
      ...(q.destPin ? { destPin: q.destPin } : {}),
      ...(resolvedA && !q.pin ? { pickupPos: resolvedA.point, pickupLabel: resolvedA.name } : {}),
      ...(resolvedB && !q.destPin ? { destPos: resolvedB.point, destLabel: resolvedB.name } : {}),
      ...(pickupNote ? { pickupNote } : {}),
      ...price,
      rate: this.rate,
      ...(this.enabled ? {monetized:true,waived:pick?.waived} : {}),
      direct: !!q.target || q.pedicab==="shared",
      ...(q.favorite === true ? { favorite: true } : {}),
      km: pick?.km,
      ...(search?{search}:{}),
      confirmLocation: pick && (this.controlled||needsFix(pick.d)||!!search),
      expires: search ? search.started+120000 : Date.now() + (q.favorite === true ? FAVORITE_POLICY.responseSeconds * 1000 : 600000),
      rotate: Date.now() + 20000,
    };
    if(!pick){
      this.guardFare(q,policy,saved);
      this.queueSearch({...data,id:tid,p:u.id,s:1});
      this.audit("search",tid);
      return this.finishBooking(u,q);
    }
    pick.d.lastOfferedAt = Date.now();
    this.save(pick.d);
    this.guardFare(q,policy,saved);
    if (q.favorite === true) this.guard("SELECT 1 FROM links WHERE p=? AND d=? AND preferred=1", u.id, pick.d.id);
    this.add(
      "INSERT INTO rides(id,p,d,stage,stamp,data) VALUES(?,?,?,1,?,?)",
      tid,
      u.id,
      pick.d.id,
      Date.now(),
      json(data),
    );
    offer(this,{...data,id:tid,d:pick.d.id});
    this.audit("request", tid, { fare: data.fare, rate: data.rate, favorite: data.favorite === true, tariffVersion:data.tariff?.version||null, method });
    return this.finishBooking(u,q);
  }
  guardFare(q,policy,saved){
    this.guard("SELECT 1 FROM settings WHERE rev=?", this.settingRev);
    // The database clock also protects a scheduled activation between preview and insert.
    this.guard("SELECT 1 WHERE coalesce(("+activeSQL.replace("<=?","<=CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)") +"),'')=?",q.v,saved?.version||"");
    if (policy) this.guard("SELECT 1 WHERE ? > CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)",q.priceQuote.expires);
  }
  async finishBooking(u,q){
    await this.commit();
    const resultState = await this.state(u);
    if (q.idempotencyKey && IDEM_RE.test(q.idempotencyKey)) {
      this.saveIdempotency(u.id, "request", q.idempotencyKey, resultState);
      await this.commit();
    }
    return resultState;
  }
  close(t, d, paid, passenger, deferDriverSave=false) {
    check(!!t.testRide===this.controlled && (!this.controlled || (t.method==="Test" && !t.monetized)), "Ride mode mismatch.",403);
    const now = Date.now();
    const closed = closedRide(t, d, paid, passenger);
    if(this.controlled)closed.testRide=true;
    if (paid) {
      const commissionCents = t.monetized && t.waived ? 0 : feeFor(t);
      if(t.monetized){
        closed.monetized=true;
        closed.feeCents=commissionCents;
        if(t.waived) closed.rate=0;
        serviceFee(this,d,t,commissionCents);
      }else{
        if(!this.controlled&&t.discountCents)this.money(d,t.discountCents,"Group Ride discount credit","group-"+t.id);
        this.money(d, -commissionCents, this.controlled?"Test ride commission":"Ride commission", this.controlled?"test-ride-"+t.id:t.id);
        if(!deferDriverSave)this.save(d);
      }
      this.add(
        "INSERT INTO links(p,d,link) VALUES(?,?,?) ON CONFLICT(p,d) DO NOTHING",
        t.p,
        t.d,
        id(),
      );
      notify(this,t.d,"earnings",t.id,t.monetized?"Ride earnings":"Test ride summary",
        "Fare ₱"+t.fare+" · Commission ₱"+(commissionCents/100).toFixed(2),6);
      const balance=t.monetized?d.serviceCents:d.balance;
      if(commissionCents>0 && balance<commissionCents)
        notify(this,t.d,"wallet",String(Math.floor(now/DAY)),t.monetized?"Low service credits":"Low test credits","Your balance is below the commission on this ride.");
      const rc = t.receiptCode || "";
      closed.receipt = {
        ...closed.receipt,
        ...(rc ? { receiptCode: rc } : {}),
        ...(t.paymentRef ? { paymentRef: t.paymentRef } : {}),
        settledAt: now,
        fareBreakdown: {
          fare: t.fare,
          extra: t.extra || 0,
          commissionCents,
          driverNetCents: (t.fullCents??Math.round(t.fare*100)) - commissionCents,
          platformDiscountCents:t.discountCents||0,
          rate: closed.rate,
          method: t.method,
          tariffVersion: t.tariff?.version || null,
        },
      };
      if(this.controlled){
        closed.receipt.testRide=true;
        closed.receipt.amountPaidCents=0;
        delete closed.receipt.settledAt;
        closed.receipt.completedAt=now;
        this.audit("testRideCompleted",t.id,{testCreditsUsed:commissionCents});
      }else this.add(
        `INSERT INTO payment_intents(id,ride,method,provider,amount_cents,receipt_code,status,metadata,created_at,updated_at)
         VALUES(?,?,?,'manual',?,?,'settled',?,?,?)
         ON CONFLICT(ride) DO UPDATE SET status='settled',amount_cents=excluded.amount_cents,updated_at=excluded.updated_at,
         metadata=json_set(payment_intents.metadata,'$.settledAt',excluded.updated_at)`,
        id(), t.id, t.method, Math.round(t.fare * 100), rc,
        json({ paymentRef: t.paymentRef || null, settledAt: now }),
        now, now,
      );
    } else if(!this.controlled) {
      this.add(
        "UPDATE payment_intents SET status='cancelled',updated_at=? WHERE ride=? AND status IN ('pending','offered')",
        now, t.id,
      );
    }
    this.store(closed); status(this,closed);
  }
  async rotate(t, d) {
    if(t.groupId){await this.cancelAssignment(t);return}
    if (!t.direct && t.expires > Date.now() && !t.extra) {
      const skipped = [...(t.skipped || []), t.d];
      if(t.search){
        const start=t.pin||t.pickupPos||points[t.a];
        if(!this.serves(start)||!this.serves(t.destPin||t.destPos||points[t.b])){
          this.close(t,d,false);return;
        }
        t.search.limit=Math.min(t.search.limit,limitFor(start,this.env));
        this.guardArea();
      }
      const candidate = (await this.choices({ id: t.p }, t, t, t.rate,t.search?radius(t.search):5)).find(
        (r) => !skipped.includes(r.d.id) && (t.monetized ? r.waived || (r.d.serviceCents||0)>=feeFor(t) : r.d.balance >= feeFor(t)),
      );
      if (candidate) {
        candidate.d.lastOfferedAt = Date.now();
        this.save(candidate.d);
        offer(this,{...t,d:candidate.d.id,rotate:Date.now()+20000});
        this.store({
          ...t,
          d: candidate.d.id,
          ...(t.monetized ? {waived:candidate.waived} : {}),
          skipped,
          km: candidate.km,
          confirmLocation: this.controlled||needsFix(candidate.d)||!!t.search,
          rotate: Date.now() + 20000,
        });
        notify(this,t.p,"search",t.id,"Finding another driver","Your request is still active.",1,t.expires);
        this.audit("reassign", t.id);
        return;
      }
      if(t.search){
        // Release only the unaccepted offer. Preserve its request and skipped
        // drivers atomically. A concurrent accept/cancel invalidates this guard.
        this.guard("SELECT 1 FROM rides WHERE id=? AND stage=1 AND rev=?",t.id,t.rev);
        this.add("DELETE FROM rides WHERE id=? AND stage=1 AND rev=?",t.id,t.rev);
        const {d:previous,rev,...pending}=t;
        this.queueSearch({...pending,skipped,rev:rev+1});
        return;
      }
    }
    this.close(t, d, false);
    this.audit("release", t.id);
  }
  async application(u, q) {
    const c = u.check,
      draft = q.op === "saveApplication";
    check(!this.publicReview && !c.privateReview && c.state !== "registered", "Use the private verification form.");
    check(
      !online(u) &&
        c.state !== "pending" &&
        q.revision === c.revision &&
        integer(q.step, 0, 4),
    );
    const {
      clean: f,
      v,
      error,
    } = checkApplication(q.application, Date.now(), 4, draft);
    check(!error, error);
    if (draft) c.draft = { fields: f, step: q.step };
    else {
      check(q.attest === true);
      const categoryChanged = v !== u.vehicle, placement = ad(u);
      check(!categoryChanged || placement?.state !== "active",
        "Your active sponsorship reserves a place in the current vehicle category. Wait until it expires or ask Super Admin to end it before changing categories. You can still update details within the same category.");
      // Moving an uncharged request to another category joins that category's
      // queue now; it cannot keep an earlier place earned in a different pool.
      if (categoryChanged && placement?.state === "pending")
        placement.requestedAt = Date.now();
      const { color, make, model, type, number, year, seats } = f;
      u.check = {
        state: "pending",
        fields: f,
        revision: c.revision + 1,
        vehicle: {
          color,
          make,
          model,
          type,
          number,
          year: +year,
          seats: +seats,
        },
        documents: [
          "license",
          "receipt",
          "registration",
          "insurance",
          "permit",
          "authority",
        ]
          .filter((k) => f[k])
          .map((k) => ({ label: k, code: "TEST-" + f[k] })),
      };
      notify(this,"admin","application",u.id,"New driver application",u.name+" · "+["Car","Motorcycle","Pedicab"][v]+" · Pending verification",null,Date.now()+DAY,u.check.revision);
      u.vehicle = v;
      u.online = false;
      clearMatching(u);
      delete u.photoTag;
      this.add("DELETE FROM media WHERE driver=?", u.id);
    }
  }
  async act(token, q, ip) {
    // Only a password sign-in with explicit consent issues a trusted digest.
    // A modified public selector cannot upgrade a legacy or temporary session.
    const lookup = async prefix => {
      this.session = await sign(this.env.MW_PEPPER, prefix + token);
      return this.first(
        "SELECT a.id,a.profile,a.rev,a.role,s.expires AS sessionExpiry FROM sessions s JOIN accounts a ON a.id=s.owner WHERE s.digest=? AND s.expires>?",
        this.session, Date.now());
    };
    const trustedRow = this.browser?.persistent && await lookup("trusted-session:");
    this.trusted = !!trustedRow;
    const row = trustedRow || await lookup("session:");
    check(row, "Sign in again.", 401);
    const u = await this.checkedUser(row),
      driver = u.role === "driver",
      { op } = q;
    this.actor = u.id;
    check(!u.disabled, "Sign in again.", 401);
    check(
      q.role === u.role || (op.startsWith("live") && q.role == null && driver),
    );
    if (this.trusted && op === "get" && q.renewTrusted === true) {
      const now = Date.now();
      const expires = now + TRUST_WINDOW;
      if (row.sessionExpiry <= expires - TRUST_REFRESH_INTERVAL) {
        // Never reinsert a revoked session. Keep the same selector for other
        // open tabs, the Android GPS service, and the current profile proof.
        this.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?",u.id,u.rev);
        this.add("UPDATE sessions SET expires=MAX(expires,?) WHERE digest=? AND owner=? AND expires>?",
          expires,this.session,u.id,now);
        this.add("UPDATE alert_devices SET until_ms=MAX(until_ms,?) WHERE session=? AND owner=? AND until_ms>?",
          expires,this.session,u.id,now);
        await this.commit();
        try { await this.sql("UPDATE session_meta SET last_seen_at=? WHERE digest=?", now, this.session).run(); } catch {}
        row.sessionExpiry = expires;
        this.cookies.push(browserCookie(this.browser.selector,token.slice(32),TRUST_WINDOW / 1000));
      }
    }
    if (op === "securitySummary") return handleSecuritySummary(this, u);
    if (op === "emailSendOtp") return handleEmailSendOtp(this, u, q, ip);
    if (op === "emailVerifyOtp") return handleEmailVerifyOtp(this, u, q, ip, this.userAgent);
    if (op === "emailChangeRequest") return handleEmailChangeRequest(this, u, q, ip);
    if (op === "emailChangeConfirm") return handleEmailChangeConfirm(this, u, q, ip, this.userAgent);
    if (op === "changePassword") return handleChangePassword(this, u, q, ip, this.userAgent);
    if (op === "revokeSession") return handleRevokeSession(this, u, q, ip, this.userAgent);
    if (op === "securityPrefs") return handleSecurityPrefs(this, u, q);
    if (op === "createRecoveryAuth") return handleAuthenticatedCreateRecovery(this, u, q, ip, this.userAgent);
    if (op === "deleteAccount") {
      const result = await handleDeleteAccount(this, u, q, ip);
      if (this.browser) this.cookies.push(browserCookie(this.browser.selector, "", 0));
      return result;
    }
    if (op === "passkeyList") return { passkeys: await listPasskeys(this, u.id) };
    if (op === "passkeyRegisterBegin") return beginPasskeyRegistration(this, u, this.requestUrl, this.official, this.userAgent);
    if (op === "passkeyRegisterComplete") {
      const added = await completePasskeyRegistration(this, u, q, this.requestUrl, this.official, this.userAgent);
      await this.recordAuthEvent(u.id, "passkey_added", { method: "webauthn", ip });
      await sendAccountSecurityEmail(this, {
        owner: u.id, role: u.role, name: u.name, event: "passkey_added",
        deviceLabel: parseDeviceLabel(this.userAgent), detailText: added.label, critical: true,
      });
      return added;
    }
    if (op === "passkeyRename") return renamePasskey(this, u.id, q.passkeyId, q.label);
    if (op === "passkeyRevoke") {
      const revoked = await revokePasskey(this, u.id, q.passkeyId);
      await this.recordAuthEvent(u.id, "passkey_revoked", { method: "webauthn", ip });
      await sendAccountSecurityEmail(this, {
        owner: u.id, role: u.role, name: u.name, event: "passkey_revoked",
        deviceLabel: parseDeviceLabel(this.userAgent), detailText: revoked.label, critical: true,
      });
      return revoked;
    }
    if (op.startsWith("alert")) {
      check(this.alertsFor(u), "Alerts are not enabled for this account.", 403);
      return center(this,q,u.id,u.role,this.session,row.sessionExpiry);
    }
    if(op==="submitVerification") return submitReview(this,u,q);
    if(op==="locations") return publicLocationsDelta(this.db);
    if(op==="nearby") {
      check(!driver || approved(u),"Driver approval is required to view nearby drivers.",403);
      return this.nearby(u,q.point);
    }
    if(op==="suggestLocation") return submitLocationSuggestion(this,u,q);
    if(op==="partnerSpot"){
      check(!driver);
      if(!this.enabled)return {};
      const spot=await this.first("SELECT label FROM revenue_offers WHERE kind='Partner' AND active=1 AND used>0 AND ends>? ORDER BY random() LIMIT 1",Date.now());
      return {label:spot?.label||""};
    }
    if (["buyCredit","verifyCredit","subscribe","redeem"].includes(op)) return driverRevenue(this,u,q);
    if (op === "switchMode") {
      const result = await this.switchMode(u,q,ip,row.sessionExpiry);
      if (!this.browser) return result;
      this.cookies.push(browserCookie(this.browser.selector, "", 0));
      return this.bindBrowser(result, this.browser.persistent, row.sessionExpiry - Date.now());
    }
    // Grant missing welcome credits for previously approved drivers once.
    // Account revision and unique wallet event protect concurrent logins.
    if(this.controlled && driver && ["get","online"].includes(op) && approved(u) && !u.welcomeTestCreditAt){
      if(u.balance===0 && !await this.first("SELECT 1 FROM wallet WHERE driver=? LIMIT 1",u.id))
        this.money(u,50000,"Welcome test credits","welcome-test-"+u.id);
      u.welcomeTestCreditAt=Date.now();
      this.save(u);
      await this.commit();
      u.rev++;
    }
    let t = await this.active(u);
    if(!driver&&!t&&(op==="get"||op==="cancel")){
      const pending=await this.pendingSearch(u.id);
      if(pending&&op==="cancel"){
        check(q.id===pending.id&&q.s===1);
        this.removeSearch(pending);
        this.audit("cancelSearch",pending.id);
        await this.commit();
        return this.state(u);
      }
      if(pending&&pending.search.next<=Date.now()){
        await this.resumeSearch(pending);
        await this.commit();
        t=await this.active(u);
      }
    }
    if(op==="shiftFix"){
      const now=Date.now();
      if(!driver || !online(u) || t || u.shiftSession!==this.session ||
         !(u.shiftUntil>now) || u.matchingSource!=="gps")return {stop:true};
      const fix=matchingFix(q.matchingFix,now);
      const raw=q.matchingFix;
      const validOutside=raw && Array.isArray(raw.pos) && raw.pos.length===2 && raw.pos.every(Number.isFinite) &&
        Math.abs(raw.pos[0])<=90 && Math.abs(raw.pos[1])<=180 && Number.isFinite(raw.accuracy) &&
        raw.accuracy>0 && raw.accuracy<=50 && Number.isFinite(raw.time) && raw.time>=now-20000 && raw.time<=now+2000 &&
        !this.serves(raw.pos);
      if(validOutside){
        endParking(u);
        delete u.matchingAt;
        u.shiftUntil=now;
        this.save(u);await this.commit();
        return {stop:true};
      }
      // Locked phones may suspend GPS or send an expired reading. Neither is
      // a new location confirmation, nor a reason to erase the original hour.
      if(!fix)return {stop:false};
      if(plausible(u,fix) && fix.time>(u.matchingAt||0) && now-u.matchingWrittenAt>=MATCH_WRITE){
        storeMatching(u,fix,now);
        u.seen=now;
        // Update the public position inside the original foreground lease only.
        if(u.availableUntil>now)u.parkPoint=u.pin;
        this.save(u);await this.commit();
      }
      return {stop:false};
    }
    if(!driver && t?.groupId && (q.focus || q.id)){
      const requested=op==="get"?q.focus:q.id;
      if(typeof requested==="string" && requested!==t.id){
        const selected=trip(await this.first("SELECT * FROM rides WHERE p=? AND id=? AND stage<6",u.id,requested));
        if(selected?.groupId===t.groupId)t=selected;
      }
    }
    if(op==="sos" || op==="safe")return raise(this,t,u,q);
    if (op === "previewMap") {
      check((!t || t.s===1) && (!driver || approved(u)), "Map preview unavailable.",403);
      return navigationMapResource(this.db,this.env,{owner:u.id,session:this.session,ride:null},q.resource);
    }
    if (op === "navigationMap") {
      check(t && t.id === q.id && [2,3,4].includes(t.s), "Active ride required.", 403);
      return navigationMapResource(this.db, this.env,
        { owner: u.id, session: this.session, ride: t.id },
        q.resource === "style" ? navigationStyleURL : q.resource);
    }
    if (op === "route") {
      check(driver && t && q.id === t.id && q.s === t.s && [2, 4].includes(t.s),
        "Routing is available only to the assigned driver on the current ride leg.", 403);
      const heading = Number.isFinite(q.heading) && q.heading >= 0 && q.heading < 360 ? Math.round(q.heading) % 360 : null;
      return requestRoute(this.db, this.env, { trip: t, driver: u, session: this.session,
        consent: q.consent, reason: q.reason || "start", ...(heading !== null ? { heading } : {}) });
    }
    if (op === "selectRoute") {
      check(driver && t && q.id === t.id && q.s === t.s && [2, 4].includes(t.s),
        "Route selection is available only to the assigned driver on the current ride leg.", 403);
      return selectAlternativeRoute(this.db, this.env, { trip: t, driver: u, session: this.session,
        index: q.index, revision: q.revision });
    }
    if(t?.groupId && !driver && op==="get"){
      const cars=await this.members(t);
      for(const r of cars)if(r.s===1 && (r.expires<=Date.now() || !reachable(await this.user(r.d)))){
        await this.cancelAssignment(r);
        await this.commit();
        t=null;
        break;
      }
    }
    if (t?.s === 1) {
      const d = driver ? u : await this.user(t.d);
      if (
        !reachable(d) ||
        t.expires <= Date.now() ||
        (!t.direct && t.rotate <= Date.now())
      ) {
        await this.rotate(t, d);
        await this.commit();
        t = await this.active(u);
      }
    }
    if (op === "get") {
      if (t?.live && liveDeadline(t.live) <= Date.now()) {
        // Keep the timestamp for replay rejection, discard the stale coordinates.
        this.add(
          "UPDATE rides SET data=json_remove(data,'$.live'),rev=rev+1 WHERE id=? AND rev=?",
          t.id,
          t.rev,
        );
        await this.commit();
      }
      if (driver && u.online) {
        const now = Date.now();
        let changed = false;
        if(u.availableUntil && u.availableUntil<=now){
          endParking(u);
          changed=true;
        }
        if (!online(u)) {
          u.online = false;
          clearMatching(u);
          changed = true;
        } else {
          // A refreshed driver client can recognize appended destinations
          // without toggling their online shift. Legacy clients keep their
          // declared catalog limit so they never receive an unknown stop ID.
          if (!t && integer(q.locationCount, 6, points.length) && q.locationCount !== u.locationCount) {
            u.locationCount = q.locationCount;
            changed = true;
          }
          if (!Number.isFinite(u.seen) || now - u.seen >= 45000 || (u.shiftUntil && u.shiftUntil<=now)) {
            u.seen = now;
            changed = true;
          }
          // Use existing polls and limit writes to one per 15 seconds.
          // No passenger location is collected by this operation.
          const fix = !t && u.matchingSource === "gps" ? matchingFix(q.matchingFix, now) : null;
          if (fix && plausible(u,fix) && fix.time > (u.matchingAt || 0) &&
              now - (u.matchingWrittenAt || 0) >= MATCH_WRITE) {
            storeMatching(u, fix, now);
            changed = true;
          }
          if(!t && q.foreground===true && (!u.shiftSession || u.shiftSession===this.session || !(u.shiftUntil>now))
             && (u.matchingSource!=="gps" || u.matchingAt>now-30000)
             && (changed || !u.availableUntil || u.availableUntil<=now+HOUR-45000)){
            u.shiftSession=this.session;
            u.shiftUntil=Math.min(now+HOUR,row.sessionExpiry,u.check.expires);
            await this.renewAvailability(u,u.shiftUntil,now);
            changed=true;
          }
        }
        if (changed) {
          this.save(u);
          await this.commit();
        }
      }
      return this.state(u,t);
    }
    if (["request", "approvePickup", "offerPayment", "confirmPayment", "promote"].includes(op) && q.idempotencyKey) {
      const cached = await this.readIdempotency(u.id, op, q.idempotencyKey);
      if (cached) return cached;
    }
    if (op === "logout" || op === "logoutAll") {
      if (this.browser) this.cookies.push(browserCookie(this.browser.selector, "", 0));
      if (driver) {
        u.online = false;
        clearMatching(u);
        this.save(u);
        if (t) {
          delete t.weakGps;
          delete t.sid;
          delete t.lastFix;
          delete t.live;
          this.store(t);
        }
      }
      const endedDigest = this.session;
      this.add(op==="logoutAll"?"DELETE FROM alert_devices WHERE owner=?":"DELETE FROM alert_devices WHERE session=?",op==="logoutAll"?u.id:this.session);
      if (op === "logoutAll") {
        this.add("DELETE FROM sessions WHERE owner=?", u.id);
        notify(this, u.id, "security", u.id, "All devices signed out",
          "All sessions for this profile have ended.", null, Date.now()+DAY, id());
      }
      else this.add("DELETE FROM sessions WHERE digest=?", this.session);
      this.session = null;
      this.audit(op, u.id);
      await this.commit();
      try {
        if (op === "logoutAll") {
          await this.recordAuthEvent(u.id, "sessions_revoked", { method: "logout_all", ip, clearMeta: true });
          await sendAccountSecurityEmail(this, {
            owner: u.id, role: u.role, name: u.name, event: "sessions_revoked",
            deviceLabel: parseDeviceLabel(this.userAgent), critical: true,
          });
        } else if (endedDigest) {
          await this.sql("DELETE FROM session_meta WHERE digest=?", endedDigest).run();
        }
      } catch {}
      return {};
    }
    if (driver && ["submitCheck", "saveApplication"].includes(op)) {
      check(!t);
      this.guard(
        "SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE d=? AND stage<6)",
        u.id,
      );
      await this.application(u, q);
      this.save(u);
    } else if (
      driver &&
      [
        "online",
        "park",
        "offline",
        "vehiclePhoto",
        "ownPhoto",
        "promote",
        "withdrawAd",
      ].includes(op)
    ) {
      check(approved(u));
      if (op === "ownPhoto") return { jpeg: await this.readPhoto(u) };
      if (op === "promote") {
        check(!ad(u) && q.amount === 25 && u.balance >= 2500);
        u.ad = { id: id(), state: "pending", requestedAt: Date.now() };
      } else if (op === "withdrawAd") {
        check(u.ad?.state === "pending");
        delete u.ad;
      } else {
        check(!t);
        this.guard(
          "SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE d=? AND stage<6)",
          u.id,
        );
        if(op==="park"){
          check(this.serves(u.pin || points[u.zone]),"Matching is paused in this barangay.");
          this.guardArea();
          check(online(u),"Go online first.");
          if(q.stop===true)endParking(u);
          else {
            check(u.matchingSource==="manual" || matchingFix({pos:u.pin,time:u.matchingAt,accuracy:u.matchingAccuracy}),"Wait for a fresh GPS location and try again.");
            const now=Date.now();
            u.shiftSession=this.session;
            u.shiftUntil=Math.min(now+HOUR,row.sessionExpiry,u.check.expires);
            if(u.matchingSource==="manual")u.matchingConfirmedAt=now;
            await this.renewAvailability(u,u.shiftUntil,now);
          }
        } else if (op === "online") {
          check(integer(q.zone, 0, points.length - 1) && (q.pin == null || pin(q.pin)));
          const now = Date.now();
          const fix = q.matchingFix == null ? null : matchingFix(q.matchingFix, now);
          check(q.matchingFix == null || fix, "Fresh, accurate GPS is required. Retry or explicitly use a selected landmark.");
          check(this.serves(fix?.pos || q.pin || points[q.zone]),"Matching is paused in this barangay.");
          this.guardArea();
          clearMatching(u);
          Object.assign(u, { online: true, locationCount: integer(q.locationCount, 6, points.length) ? q.locationCount : 6, zone: q.zone, pin: q.pin || null,
            matchingSource: "manual", matchingConfirmedAt:now, seen: now });
          if(u.favoriteRequests!==false){
            const followers=await this.all("SELECT l.p,l.link FROM links l JOIN alert_preferences f ON f.owner=l.p WHERE l.d=? AND l.preferred=1 AND (f.muted & 2)=2 ORDER BY l.link LIMIT 12",u.id);
            for(const f of followers)notify(this,f.p,"favorite",f.link,"Favorite driver online","Check current availability before requesting a ride.",null,now+90000,Math.floor(now/DAY));
          }
          if (fix) storeMatching(u, fix, now);
          u.shiftSession=this.session;
          u.shiftUntil=Math.min(now+HOUR,row.sessionExpiry,u.check.expires);
          await this.renewAvailability(u,u.shiftUntil,now);
        } else if (op === "offline") {
          u.online = false;
          clearMatching(u);
        } else {
          check(!online(u) && q.revision === u.check.revision);
          if (q.remove === true) {
            delete u.photoTag;
            this.add("DELETE FROM media WHERE driver=?", u.id);
          } else {
            check(q.share === true);
            u.photoTag = id();
            const ciphertext = await photo(
              this.env.MW_MEDIA,
              u.photoTag,
              q.jpeg,
            );
            this.add(
              "INSERT INTO media VALUES(?,?,?) ON CONFLICT(driver) DO UPDATE SET tag=excluded.tag,ciphertext=excluded.ciphertext",
              u.id,
              u.photoTag,
              ciphertext,
            );
          }
        }
      }
      this.save(u);
    } else if (driver && op === "favoriteRequests") {
      check(typeof q.enabled === "boolean" && !t);
      this.guard("SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE d=? AND stage<6)", u.id);
      u.favoriteRequests = q.enabled;
      this.save(u);
    } else if (!driver && op === "previous") {
      const rows = await this.all(
        `SELECT a.id,a.role,a.rev,a.profile,l.link,l.preferred,${validBinding} AS bound,EXISTS(SELECT 1 FROM rides WHERE d=a.id AND stage<6) AS busy FROM links l JOIN accounts a ON l.d=a.id WHERE l.p=?`,
        Date.now(),Date.now(),u.id,
      );
      return {
        drivers: rows.map((r) => {
          const d = unpack(checkedProfile(r)),
            { color, model } = d.check.vehicle;
          return {
            driver: d.name,
            ref: d.ref,
            link: r.link,
            preferred: !!r.preferred,
            favoriteRequests: d.favoriteRequests !== false,
            color,
            model,
            v: d.vehicle,
            status: r.busy ? "Busy" : matchingReady(d) && this.serves(d.pin || points[d.zone]) ? "Online" : online(d) ? "Location paused" : "Offline",
          };
        }),
        favoritePolicy: FAVORITE_POLICY,
      };
    } else if (!driver && op === "prefer") {
      check(typeof q.on === "boolean");
      this.guard("SELECT 1 FROM links WHERE p=? AND link=?", u.id, q.id);
      if (q.on) {
        const count = await this.first("SELECT count(*) AS n FROM links WHERE p=? AND preferred=1 AND link<>?", u.id, q.id);
        check(count.n < FAVORITE_POLICY.maxFavorites, "You can save up to 10 favorite drivers. Remove one first.");
        this.guard("SELECT 1 WHERE (SELECT count(*) FROM links WHERE p=? AND preferred=1 AND link<>?)<?", u.id, q.id, FAVORITE_POLICY.maxFavorites);
      }
      this.add(
        "UPDATE links SET preferred=? WHERE p=? AND link=?",
        +q.on,
        u.id,
        q.id,
      );
    } else if (!driver && op === "reviewRide") {
      const r = trip(
        await this.first(
          "SELECT * FROM rides WHERE id=? AND p=? AND stage=6",
          q.id,
          u.id,
        ),
      );
      check(r && !r.stars && integer(q.stars, 1, 5));
      const d = await this.user(r.d);
      const ratedAt = Date.now();
      if(!r.testRide){
        d.votes++;
        d.sum += q.stars;
        recordCompletedRating(d, q.stars, ratedAt);
        this.save(d);
      }
      this.guard("SELECT 1 FROM rides WHERE id=? AND rev=?", r.id, r.rev);
      this.add(
        "UPDATE rides SET data=json_set(data,'$.stars',?,'$.ratedAt',?),rev=rev+1 WHERE id=?",
        q.stars,
        ratedAt,
        r.id,
      );
    } else if (!driver && !t && ["preview", "discover", "request", "fareQuote"].includes(op))
      return this.book(u, q);
    else {
      check(t && q.id === t.id);
      const d = driver ? u : await this.user(t.d),
        { s } = t;
      if (op === "message" || op === "shareNumber") {
        check(integer(s, 2, 5), "Chat requires an accepted ride.");
        check(typeof q.text === "string");
        if (op === "message") {
          sendMessage(t, u, q);
          notify(this,driver?t.p:t.d,"message",t.id,driver?"New driver message":"New passenger message","Open your ride conversation.",s,Date.now()+1800000,id());
        } else {
          t.contacts ||= {};
          if (q.text === "") delete t.contacts[u.role];
          else {
            const number = q.text.replace(/[ ()-]/g, "").replace(/^\+?63/, "0");
            check(
              /^09\d{9}$/.test(number) &&
                (await this.first(
                  "SELECT 1 FROM accounts WHERE id=? AND phone=?",
                  u.id,
                  await sign(this.env.MW_PEPPER, "phone:" + number),
                )),
              "Enter your sign-in mobile number.",
            );
            t.contacts[u.role] = "+63" + number.slice(1);
          }
        }
        this.store(t);
        await this.commit();
        return this.state(await this.user(u.id));
      }
      if (op === "tripPhoto" && !driver && s >= 2)
        return { jpeg: await this.readPhoto(d) };
      if (op.startsWith("live")) {
        let cue, acceptedAt;
        check(
          driver &&
            integer(s, 2, 4) &&
            typeof q.sid === "string" &&
            /^[0-9a-f]{32}$/.test(q.sid),
        );
        if (op === "liveStart") {
          if (q.sid === t.sid) return {};
          delete t.live;
          delete t.weakGps;
          t.sid = q.sid;
          t.lastFix = 0;
        } else {
          check(q.sid === t.sid);
          if (op === "liveStop") {
            delete t.live;
            delete t.weakGps;
            delete t.sid;
            delete t.lastFix;
          } else if (op === "liveFix") {
            const now = Date.now();
            check(
              pin(q.pos) &&
                Number.isFinite(q.accuracy) &&
                q.accuracy >= 0 &&
                q.accuracy <= 100 &&
                Number.isFinite(q.time) &&
                q.time >= now - 30000 &&
                q.time <= now + 5000 &&
                q.time >= t.lastFix,
            );
            const roundedPos = q.pos.map((coord) => Math.round(coord * 100000) / 100000);
            // A retry after a lost response acknowledges the saved observation
            // without extending its lifetime or repeating route and safety effects.
            if (q.time === t.lastFix) {
              check(t.live?.time === q.time && t.live.accuracy === q.accuracy &&
                roundedPos.every((coord, i) => coord === t.live.pos[i]));
              return {acceptedAt: q.time};
            }
            let derivedCourse = null;
            if (t.live && Number.isFinite(t.live.time) && q.time > t.live.time) {
              const dt = (q.time - t.live.time) / 1000;
              const distMeters = distance(t.live.pos, roundedPos) * 1000;
              const maxAllowed = Math.max(120, dt * 45 + q.accuracy + (t.live.accuracy || 0) + 40);
              if (distMeters > maxAllowed) {
                await recordNavTelemetry(this.db, "gps", "jump_rejected", now);
                check(false, "GPS jump rejected. Waiting for steady signal.");
              }
              if (dt <= 15 && q.accuracy <= 30 && (t.live.accuracy || 100) <= 30 && distMeters >= 8) {
                const lat1 = t.live.pos[0] * Math.PI / 180, lat2 = roundedPos[0] * Math.PI / 180;
                const dLon = (roundedPos[1] - t.live.pos[1]) * Math.PI / 180;
                const y = Math.sin(dLon) * Math.cos(lat2);
                const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
                derivedCourse = Math.round(((Math.atan2(y, x) * 180 / Math.PI + 360) % 360) * 10) / 10;
              }
            }
            const nextFix = {
              pos: roundedPos,
              accuracy: q.accuracy,
              time: q.time,
              at: now,
            };
            if (Number.isFinite(q.heading) && q.heading >= 0 && q.heading <= 360)
              nextFix.heading = Math.round(q.heading * 10) / 10;
            else if (derivedCourse !== null)
              nextFix.course = derivedCourse;
            if (Number.isFinite(q.speed) && q.speed >= 0 && q.speed <= 45)
              nextFix.speed = Math.round(q.speed * 10) / 10;
            const routeProgress = await routeProgressForFix(this.db,t,nextFix,now);
            if (routeProgress) nextFix.routeProgress = routeProgress;
            cue=proximity(this,t,d,nextFix);
            const reason=detect(t,nextFix,distance);
            if(reason)record(this,t.id,reason,now);
            t.live = nextFix;
            delete t.weakGps;
            t.lastFix = acceptedAt = q.time;
            if (!t.gpsTelemetryAt || now - t.gpsTelemetryAt >= 30000) {
              t.gpsTelemetryAt = now;
              await recordNavTelemetry(this.db, "gps", q.accuracy <= 15 ? "strong" : q.accuracy <= 35 ? "good" : "weak", now);
            }
          } else {
            check(op === "liveCheck");
            if (q.weak !== true || t.weakGps) return {};
            // Only a quality flag. No inaccurate coordinates are uploaded.
            t.weakGps = true;
            this.store(t);
            await this.commit();
            await recordNavTelemetry(this.db, "gps", "weak_flag", Date.now());
            return {};
          }
        }
        this.store(t);
        if (op !== "liveFix") this.audit(op, t.id);
        await this.commit();
        return op === "liveFix" ? {acceptedAt, ...(cue ? {cue} : {})} : {};
      }
      if (op === "offerPayment" && q.paymentRef != null && String(q.paymentRef).trim() !== "") {
        const ref = String(q.paymentRef).trim();
        check(PAYMENT_REF_RE.test(ref), "Enter a valid 4–24 character payment reference.");
        q.paymentRef = ref;
      }
      if(this.controlled && ["accept","advance"].includes(op)){
        check(t.testRide && t.method==="Test" && !t.monetized && driver,"Only test rides are available.",403);
        if(op==="accept"||t.s<=3){
          check(approved(d)&&d.balance>=feeFor(t),"Driver approval or test credits unavailable.",403);
          this.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?",d.id,d.rev);
        }
      }
      if(t.groupId && op==="advance"){
        this.guard("SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE p=? AND stage=1)",t.p);
        check(!(await this.members(t)).some(r=>r.s===1),"Wait for all drivers to accept.");
      }
      if(t.pool&&op==="roadside"){
        check(driver && s===4 && [1,-1].includes(q.delta) && q.previous===(t.roadside||0));
        const peers=await this.members(t);
        const occupied=peers.reduce((sum,r)=>sum+r.n+(r.roadside||0),0);
        check(q.previous+q.delta>=0 && occupied+q.delta<=d.check.vehicle.seats,"Check remaining seats.");
        t.roadside=q.previous+q.delta;
        this.store(t);
        this.audit(op,t.id,{count:t.roadside});
        await this.commit();
        return this.state(u);
      }
      if(t.pool&&driver&&op==="advance"){
        const peers=await this.members(t);
        check(peers.every(r=>r.s===s),"Accept or decline pending riders before leaving.");
        this.guard("SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE d=? AND stage=1)",d.id);
        for(const peer of peers){
          if(peer.id===t.id)continue;
          transition(peer,d,true,q);
          if(this.controlled && peer.s===5){
            this.close(peer,d,true,(await this.user(peer.p)).name,true);
            continue;
          }
          if(peer.s===5){
            this.add("INSERT INTO payment_intents(id,ride,method,provider,amount_cents,receipt_code,status,metadata,created_at,updated_at) VALUES(?,?,?,'manual',?,?,'pending','{}',?,?)",
             id(),peer.id,peer.method,Math.round(peer.fare*100),peer.receiptCode,Date.now(),Date.now());
          }
          this.store(peer); status(this,peer,d);
        }
      }
      if(driver && op==="accept" && t.s===1 && (t.confirmLocation || needsFix(d))){
        const fix=matchingFix(q.matchingFix);
        const waiting=d.parkPoint || d.pin || points[d.zone];
        const fixed=!fix && d.matchingSource==="manual" && pin(q.confirmWaitingPoint) &&
          distance(waiting,q.confirmWaitingPoint)<=0.025;
        const confirmed=fix?.pos || (fixed?waiting:null);
        check(confirmed && this.serves(confirmed) &&
          (!t.search||distance(confirmed,t.pin||t.pickupPos||points[t.a])<=radius(t.search)) &&
          distance(waiting,confirmed)<=0.25,
          "Confirm your current location near your waiting point or decline this request.");
        if(fix)storeMatching(d,fix);
        else d.matchingConfirmedAt=Date.now();
        d.seen=Date.now();
      }
      const prevStage = t.s;
      const result = transition(t, d, driver, q);
      if(prevStage===1 && t.s===2 && (d.availableUntil || d.shiftUntil)){
        endParking(d);
        this.save(d);
      }
      const finishTest=this.controlled && op==="advance" && prevStage===4 && t.s===5;
      if(t.s!==prevStage&&!finishTest)status(this,t,d);
      if (op === "approvePickup") {
        t.receiptCode = await receiptCodeFor(this.env.MW_PEPPER, t.id, t.fare, t.method);
      }
      if (op === "offerPayment" && q.paymentRef) {
        t.paymentRef = q.paymentRef;
      }
      if (finishTest || result === "settle") this.close(t, d, true, (await this.user(t.p)).name);
      else if (result === "cancel") await this.cancelAssignment(t);
      else if (result === "skip") await this.rotate(t, d);
      else {
        const now = Date.now();
        if (prevStage === 4 && t.s === 5) {
          const rc = t.receiptCode || await receiptCodeFor(this.env.MW_PEPPER, t.id, t.fare, t.method);
          t.receiptCode = rc;
          this.add(
            `INSERT INTO payment_intents(id,ride,method,provider,amount_cents,receipt_code,status,metadata,created_at,updated_at)
             VALUES(?,?,?,'manual',?,?,'pending','{}',?,?)
             ON CONFLICT(ride) DO UPDATE SET amount_cents=excluded.amount_cents,updated_at=excluded.updated_at`,
            id(), t.id, t.method, Math.round(t.fare * 100), rc, now, now,
          );
        } else if (op === "offerPayment") {
          const rc = t.receiptCode || await receiptCodeFor(this.env.MW_PEPPER, t.id, t.fare, t.method);
          t.receiptCode = rc;
          this.add(
            `INSERT INTO payment_intents(id,ride,method,provider,amount_cents,receipt_code,status,metadata,created_at,updated_at)
             VALUES(?,?,?,'manual',?,?,'offered',?,?,?)
             ON CONFLICT(ride) DO UPDATE SET status=CASE WHEN payment_intents.status IN ('paid','settled') THEN payment_intents.status ELSE 'offered' END,
             metadata=json_set(payment_intents.metadata,'$.paymentRef',?),updated_at=excluded.updated_at`,
            id(), t.id, t.method, Math.round(t.fare * 100), rc,
            json({ paymentRef: t.paymentRef || null }),
            now, now,
            t.paymentRef || null,
          );
        }
        this.store(t);
      }
    }
    this.audit(op, /^[a-f0-9]{32}$/.test(q.id) ? q.id : u.id, {
      amount: q.amount,
      stars: q.stars,
      stage: q.s,
    });
    await this.commit();
    const outState = await this.state(await this.user(u.id));
    if (["approvePickup", "offerPayment", "confirmPayment", "promote"].includes(op) && q.idempotencyKey && IDEM_RE.test(q.idempotencyKey)) {
      this.saveIdempotency(u.id, op, q.idempotencyKey, outState);
      await this.commit();
    }
    return outState;
  }
  async report(options = {}) {
    if(this.roadFares) await refreshFuel(this.db);
    const now = Date.now();
    const driverLimit = integer(options.driverLimit, 1, 500) ? options.driverLimit : 200;
    const driverOffset = integer(options.driverOffset, 0, 1000000) ? options.driverOffset : 0;
    const accountLimit = integer(options.accountLimit, 1, 500) ? options.accountLimit : 200;
    const accountOffset = integer(options.accountOffset, 0, 1000000) ? options.accountOffset : 0;
    const driverQuery = typeof options.driverQuery === "string" ? options.driverQuery.trim().slice(0, 64) : "";
    const accountQuery = typeof options.accountQuery === "string" ? options.accountQuery.trim().slice(0, 64) : "";
    const accountRole = ["driver", "passenger"].includes(options.accountRole) ? options.accountRole : "";
    const likeTerm = (s) => "%" + s.replace(/[\\%_]/g, "\\$&").toLowerCase() + "%";

    const driverWhere = ["role='driver'", "coalesce(json_extract(profile,'$.deleted'),0)=0"];
    const driverParams = [];
    if (driverQuery) {
      const term = likeTerm(driverQuery);
      driverWhere.push("(lower(coalesce(json_extract(profile,'$.name'),'')) LIKE ? ESCAPE '\\' OR lower(id) LIKE ? ESCAPE '\\' OR lower(coalesce(json_extract(profile,'$.check.vehicle.number'),'')) LIKE ? ESCAPE '\\')");
      driverParams.push(term, term, term);
    }
    const rows = await this.all(
      `SELECT id,rev,role,profile FROM accounts WHERE ${driverWhere.join(" AND ")}
       ORDER BY CASE
         WHEN json_extract(profile,'$.check.state')='pending' THEN 0
         WHEN json_extract(profile,'$.ad.state')='pending' THEN 1
         WHEN json_extract(profile,'$.online')=1 THEN 2
         ELSE 3 END, id ASC
       LIMIT ? OFFSET ?`,
      ...driverParams, driverLimit, driverOffset,
    );
    const [roleRows, driverStats, sponsorshipRows, filteredDriverCount] = await Promise.all([
      this.all("SELECT role, count(*) AS n FROM accounts WHERE coalesce(json_extract(profile,'$.deleted'),0)=0 GROUP BY role"),
      this.first(
        `SELECT
           count(*) AS totalDrivers,
           coalesce(sum(CASE WHEN coalesce(json_extract(profile,'$.disabled'),0)=0 AND json_extract(profile,'$.check.state')='approved' AND json_extract(profile,'$.check.expires')>? AND json_extract(profile,'$.online')=1 THEN 1 ELSE 0 END), 0) AS onlineDrivers,
           coalesce(sum(CASE WHEN json_extract(profile,'$.check.state')='pending' AND (coalesce(json_extract(profile,'$.check.privateReview'),0)=0 OR json_extract(profile,'$.check.deadline')>?) THEN 1 ELSE 0 END), 0) AS pendingReviews,
           coalesce(sum(CASE WHEN json_extract(profile,'$.ad.state')='pending' THEN 1 ELSE 0 END), 0) AS pendingAds
         FROM accounts WHERE role='driver' AND coalesce(json_extract(profile,'$.deleted'),0)=0`,
        now, now,
      ),
      this.sponsorshipRows(),
      driverQuery
        ? this.first(`SELECT count(*) AS n FROM accounts WHERE ${driverWhere.join(" AND ")}`, ...driverParams)
        : Promise.resolve(null),
    ]);
    const roleMap = Object.fromEntries(roleRows.map((r) => [r.role, r.n]));
    const driverTotal = driverStats?.totalDrivers ?? (roleMap.driver || 0);
    const driverMatched = filteredDriverCount ? filteredDriverCount.n : driverTotal;
    const passengers = roleMap.passenger || 0;
    const accountTotal = driverTotal + passengers;
    const drivers = rows.map((r) => {
      const u = unpack(r),
        { id, name, balance, check, votes, sum, rev } = u;
      delete check.draft;
      if (this.publicReview && !check.privateReview) {
        delete check.fields;
        delete check.documents;
        check.legacy = check.state !== "registered";
      }
      if (check.privateReview && check.state==="pending" && check.deadline<=now)check.state="expired";
      if (check.state === "approved" && check.expires <= now)
        check.state = "expired";
      return {
        id,
        name,
        balance,
        check,
        votes,
        rating: votes ? +(sum / votes).toFixed(2) : 0,
        rev,
        ad: ad(u),
        vehicle: u.vehicle,
        sponsorship: this.sponsorshipSummary(u.vehicle, u.id, sponsorshipRows),
        online: online(u),
        reachable: reachable(u),
      };
    });
    const rides = (await this.all("SELECT * FROM rides WHERE stage<6 ORDER BY stamp DESC LIMIT 200")).map(
      (row) => {
        const { id, p, d, s, fare, extra, method, offered, rev, expires } = trip(row);
        // Expose only the unaccepted offer's expiry, never location or chat.
        return { id, p, d, s, fare, extra, method, offered, rev,
          ...(s === 1 && Number.isFinite(expires) ? { expires } : {}) };
      },
    );
    const activeCountRow = rides.length >= 200
      ? await this.first("SELECT count(*) AS n FROM rides WHERE stage<6")
      : null;
    const totals = await this.first(
      "SELECT count(*) AS n, coalesce(sum(CASE WHEN json_extract(data,'$.monetized')=1 THEN 0 ELSE json_extract(data,'$.fare') END),0) AS gross,coalesce(sum(CASE WHEN json_extract(data,'$.monetized')=1 THEN 0 ELSE coalesce(json_extract(data,'$.feeCents'),round(json_extract(data,'$.fare')*json_extract(data,'$.rate'))) END),0) AS fees FROM rides WHERE stage=6 AND coalesce(json_extract(data,'$.testRide'),0)=0",
    );
    const generatedAt = Date.now();
    const today = Math.floor((generatedAt + PHT_OFFSET) / DAY);
    const firstDay = today - OVERVIEW_DAYS + 1;
    const counts = await this.all(
      `SELECT CAST((stamp + ?) / ? AS INTEGER) AS day,
              sum(stage=6) AS settled, sum(stage=7) AS cancelled
       FROM rides
       WHERE stage>=6 AND coalesce(json_extract(data,'$.testRide'),0)=0 AND stamp>=? AND stamp<=?
       GROUP BY day`,
      PHT_OFFSET, DAY, firstDay * DAY - PHT_OFFSET, generatedAt,
    );
    const countsByDay = new Map(counts.map((row) => [row.day, row]));
    const rideActivity = Array.from({ length: OVERVIEW_DAYS }, (_, i) => {
      const day = firstDay + i;
      const { settled = 0, cancelled = 0 } = countsByDay.get(day) ?? {};
      return { date: new Date(day * DAY).toISOString().slice(0, 10), settled, cancelled };
    });
    const recent = (
      await this.all(
        "SELECT * FROM rides WHERE stage>=6 ORDER BY stamp DESC, id DESC LIMIT 30",
      )
    ).map((r) => {
      const t = trip(r);
      return [
        r.id.slice(0, 8),
        t.s,
        t.fare,
        t.s === 6 ? feeFor(t) : 0,
        t.method,
        t.extra,
        t.stars,
        r.stamp,
      ];
    });
    const events = await this.all(
      "SELECT * FROM audit ORDER BY seq DESC LIMIT 60",
    );
    const wallet = await this.all(
      "SELECT * FROM wallet ORDER BY at DESC LIMIT 60",
    );
    const acctWhere = ["coalesce(json_extract(profile,'$.deleted'),0)=0"];
    const acctParams = [];
    if (accountRole) {
      acctWhere.push("role=?");
      acctParams.push(accountRole);
    }
    if (accountQuery) {
      const term = likeTerm(accountQuery);
      acctWhere.push("(lower(coalesce(json_extract(profile,'$.name'),'')) LIKE ? ESCAPE '\\' OR lower(id) LIKE ? ESCAPE '\\')");
      acctParams.push(term, term);
    }
    const [accounts, filteredAccountCount] = await Promise.all([
      this.all(
        `SELECT id,role,rev,json_extract(profile,'$.name') AS name,coalesce(json_extract(profile,'$.disabled'),0) AS disabled
         FROM accounts WHERE ${acctWhere.join(" AND ")}
         ORDER BY role,name LIMIT ? OFFSET ?`,
        ...acctParams, accountLimit, accountOffset,
      ),
      accountRole || accountQuery
        ? this.first(`SELECT count(*) AS n FROM accounts WHERE ${acctWhere.join(" AND ")}`, ...acctParams)
        : Promise.resolve(null),
    ]);
    const accountMatched = filteredAccountCount ? filteredAccountCount.n : accountTotal;
    // Resolve display names for active rides, wallet entries, and recent audit logs even when lists are paged.
    const loadedIds = new Set([...accounts.map((a) => a.id), ...drivers.map((d) => d.id)]);
    const missingIds = [...new Set([
      ...rides.flatMap((r) => [r.p, r.d]),
      ...wallet.map((w) => w.driver),
      ...events.flatMap((e) => [e.actor, e.target]),
    ])].filter((x) => typeof x === "string" && x.length >= 2 && x.length <= 64 && !loadedIds.has(x) && !["admin", "console", "commission", "settings", "dispatch", "paymongo", "doe-mati"].includes(x)).slice(0, 100);
    const names = {};
    if (missingIds.length) {
      const found = await this.all(
        `SELECT id, json_extract(profile,'$.name') AS name FROM accounts WHERE id IN (${missingIds.map(() => "?").join(",")})`,
        ...missingIds,
      );
      for (const row of found) if (row.name) names[row.id] = row.name;
    }
    return {
      drivers, alertsAvailable:true,
      safetyPending:await pending(this),
      discoveryPolicy,
      favoritePolicy: FAVORITE_POLICY,
      tariffPolicies: await tariffReport(this.db,Date.now(),this.roadFares),
      sponsorshipCapacity: [0, 1, 2].map((vehicle) => {
        const { queuePosition, ...capacity } = this.sponsorshipSummary(vehicle, null, sponsorshipRows);
        return capacity;
      }),
      accounts,
      names,
      counts: {
        drivers: driverTotal,
        passengers,
        accounts: accountTotal,
        onlineDrivers: driverStats?.onlineDrivers || 0,
        pendingReviews: driverStats?.pendingReviews || 0,
        pendingAds: driverStats?.pendingAds || 0,
      },
      pagination: {
        driverLimit,
        driverOffset,
        driverTotal: driverMatched,
        driverQuery,
        driversTruncated: driverOffset + drivers.length < driverMatched,
        accountLimit,
        accountOffset,
        accountTotal: accountMatched,
        accountQuery,
        accountRole,
        accountsTruncated: accountOffset + accounts.length < accountMatched,
      },
      rides,
      wallet,
      events,
      passengers,
      active: activeCountRow ? activeCountRow.n : rides.length,
      rate: this.rate,
      monetization: this.enabled,
      serviceArea: {barangays:globalThis.matiArea.barangays(),paused:[...(this.paused||[])],rev:this.areaRev},
      rev: this.settingRev,
      totals: [totals.n, totals.gross, totals.fees],
      recent,
      rideActivity,
      generatedAt,
      routingUsage: await this.usage(),
      emailUsage: await emailMonitoringReport(this.db, this.env, generatedAt),
      recoveryPending: await this.first("SELECT count(*) AS n FROM admin_recovery_requests WHERE status='pending'").then((r) => r?.n || 0).catch(() => 0),
      ...(await adminLocationsReport(this.db)),
    };
  }
  async admin(q) {
    const { op, id: k } = q;
    if(op==="list") {
      this.add("DELETE FROM driver_reviews WHERE deadline<=?",Date.now());
      await this.commit();
      return this.report(q);
    }
    if(op==="safetyCount")return {count:await pending(this)};
    if(["safety","respond","compliance"].includes(op))return consoleSafety(this,q,liveDeadline);
    if (op === "recoveryList") return handleAdminRecoveryList(this);
    if (op === "recoveryVerify") return handleAdminRecoveryVerify(this, q);
    if (op === "recoveryApprove") return handleAdminRecoveryApprove(this, q);
    if (op === "recoveryReject") return handleAdminRecoveryReject(this, q);
    if (op === "emailStatus") return { emailUsage: await emailMonitoringReport(this.db, this.env) };
    if (op === "finance") return finance(this,q);
    if (op === "routingUsage") return { routingUsage: await this.usage() };
    if (["saveLocation", "toggleLocation", "verifyLocation", "reviewSuggestion", "exportLocations", "importLocations", "saveNavConfig", "restoreRevision"].includes(op)) {
      return handleAdminLocationOp(this, q);
    }
    if (op === "ledgerExport") {
      const rows = await this.all(
        `SELECT pi.id,pi.ride,pi.method,pi.provider,pi.provider_ref,pi.amount_cents,pi.receipt_code,pi.status,pi.created_at,pi.updated_at,
         COALESCE(w.delta,e.credit,0) AS commission_delta_cents
         FROM payment_intents pi LEFT JOIN wallet w ON w.event=pi.ride LEFT JOIN revenue_entries e ON e.event=pi.ride
         ORDER BY pi.updated_at DESC LIMIT 500`,
      );
      const escape = (v) => {
        const s = String(v ?? "");
        const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
        return `"${safe.replaceAll('"', '""')}"`;
      };
      const header = "intent_id,ride_id,method,provider,provider_ref,amount_cents,commission_cents,receipt_code,status,updated_at";
      const lines = rows.map((r) => [
        r.id, r.ride, r.method, r.provider, r.provider_ref || "", r.amount_cents,
        Math.abs(r.commission_delta_cents || 0), r.receipt_code, r.status, new Date(r.updated_at).toISOString(),
      ].map(escape).join(","));
      const summary = rows.reduce((acc, r) => {
        acc[r.status] = (acc[r.status] || 0) + 1;
        if (r.status === "settled") {
          acc.settledAmountCents += r.amount_cents;
          acc.settledCommissionCents += Math.abs(r.commission_delta_cents || 0);
        }
        return acc;
      }, { total: rows.length, settledAmountCents: 0, settledCommissionCents: 0 });
      return { summary, csv: [header, ...lines].join("\n"), generatedAt: Date.now() };
    }
    if (["credit", "approve"].includes(op) && q.idempotencyKey) {
      const cached = await this.readIdempotency("admin", op, q.idempotencyKey);
      if (cached) return cached;
    }
    let detail = {};
    if(op==="coverage"){
      const ids=new Set(globalThis.matiArea.barangays().map(row=>row.id));
      check(q.rev===this.areaRev,"Coverage changed. Refresh before saving.");
      check(Array.isArray(q.paused) && q.paused.length<ids.size &&
        new Set(q.paused).size===q.paused.length && q.paused.every(id=>ids.has(id)),
        "Choose valid barangays and leave at least one active.");
      this.guardArea();
      const beforePaused = [...this.paused];
      this.add("INSERT INTO service_area(id,paused,rev) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET paused=excluded.paused,rev=excluded.rev",
        JSON.stringify(q.paused),this.areaRev+1);
      this.audit("coverage","Mati",{before:beforePaused,after:q.paused});
      await this.commit();
      try {
        await this.db.prepare(
          "INSERT INTO location_revisions(id,kind,summary,snapshot_json,actor,created_at) VALUES(?,?,?,?,?,?)",
        ).bind(id(), "coverage", `Updated service area (${ids.size - q.paused.length}/${ids.size} active)`, json({ paused: beforePaused }), this.actor || "admin", Date.now()).run();
      } catch {}
      this.paused=new Set(q.paused);
      this.areaRev++;
      return this.report();
    }
    if (op === "tariffDraft" || op === "tariffApprove") {
      check(q.rev===this.settingRev,"Settings changed. Refresh and review again.");
      this.guard("SELECT 1 FROM settings WHERE rev=?",q.rev);
      if (op==="tariffDraft") {
        detail=validateDraft(q);
        if(this.roadFares)validatePilotPolicy(detail);
        this.audit("tariffDraft",id(),detail);
      } else {
        check(q.attest===true && typeof k==="string","Confirm the official authority and charging rules before approval.");
        const row=await this.first("SELECT detail FROM audit WHERE action='tariffDraft' AND target=?",k);
        check(row,"Tariff draft not found.");
        this.guard("SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM audit WHERE action='tariffApprove' AND target=?)",k);
        detail=validateDraft(JSON.parse(row.detail));
        if(this.roadFares)validatePilotPolicy(detail);
        if (!detail.effectiveAt) detail.effectiveAt=Math.floor(Date.now()/1000)*1000;
        this.audit("tariffApprove",k,detail);
      }
      this.add("UPDATE settings SET rev=rev+1 WHERE id=1");
      this.settingRev++;
      await this.commit();
      return this.report();
    } else if (op === "rate") {
      check(integer(q.rate, 0, 100) && q.rev === this.settingRev);
      this.guard("SELECT 1 FROM settings WHERE rev=?", q.rev);
      this.add("UPDATE settings SET rate=?,rev=rev+1 WHERE id=1", q.rate);
      detail = { from: this.rate, to: q.rate };
      this.rate = q.rate;
      this.settingRev++;
    } else if (["disable", "enable", "signOut"].includes(op)) {
      check(typeof q.note === "string" && q.note.trim().length >= 3);
      const u = await this.user(k);
      check(!u.deleted, "Deleted accounts cannot be modified or reactivated.");
      check(u.rev === q.rev);
      this.guard(
        "SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE (p=? OR d=?) AND stage<6)",
        k,
        k,
      );
      if (op !== "signOut") {
        check(!!u.disabled === (op === "enable"));
        u.disabled = op === "disable";
        notify(this,k,"account",k,u.disabled?"Account suspended":"Account reactivated","Review your account status.",null,Date.now()+DAY,u.rev);
      }
      if (u.role === "driver") {
        u.online = false;
        clearMatching(u);
      }
      this.save(u);
      this.add("DELETE FROM sessions WHERE owner=?", k);
      detail = { note: q.note.slice(0, 160) };
    } else if (op === "releaseExpiredOffer") {
      const t = trip(await this.first("SELECT * FROM rides WHERE id=?", k));
      check(t && t.rev === q.rev && t.s === 1 &&
        Number.isFinite(t.expires) && t.expires <= Date.now(),
        "Only expired, unaccepted offers may be released here. Refresh the ride.");
      detail = { stage: 1, reason: "Expired unaccepted offer" };
      await this.cancelAssignment(t);
    } else if (op === "cancelRide") {
      const t = trip(await this.first("SELECT * FROM rides WHERE id=?", k));
      check(
        t &&
          t.rev === q.rev &&
          t.s < 4 &&
          typeof q.note === "string" &&
          q.note.trim().length >= 3,
      );
      detail = { note: q.note.slice(0, 160), stage: t.s };
      await this.cancelAssignment(t);
    } else if (op === "resolveRide") {
      const t = trip(await this.first("SELECT * FROM rides WHERE id=?", k));
      const outcome = q.outcome;
      check(
        t &&
          t.rev === q.rev &&
          integer(t.s, 4, 5) &&
          ["cancel", "settle"].includes(outcome) &&
          typeof q.note === "string" &&
          q.note.trim().length >= 3 &&
          q.note.trim().length <= 200,
        "Refresh the ride and provide a resolution outcome and reason (3–200 characters).",
      );
      const note = q.note.trim().slice(0, 160);
      if (outcome === "settle") {
        check(
          t.s === 5,
          "Only payment-pending rides (stage 5) can be force-completed. Use force-cancel for stage 4.",
        );
        const d = await this.user(t.d);
        const p = await this.user(t.p);
        const needed = t.monetized && t.waived ? 0 : feeFor(t);
        const available = t.monetized ? (d.serviceCents || 0) : d.balance;
        check(
          available >= needed,
          "Driver balance is below the commission required for settlement. Force-cancel without charge instead.",
        );
        this.close(t, d, true, p.name);
      } else {
        this.close(t, null, false);
      }
      detail = { outcome, stage: t.s, note };
    } else if (op !== "list") {
      const row = await this.first(
        "SELECT id,rev,role,profile FROM accounts WHERE id=? AND role='driver'",
        k,
      );
      check(row);
      const d = unpack(row),
        c = d.check;
      check(!d.deleted, "Deleted accounts cannot be modified.");
      if (op === "readReview") return readReview(this,d,q);
      if (op === "requestVerification") {
        check(!d.disabled && q.revision===c.revision && !d.online && c.state!=="suspended" &&
          !(c.state==="pending" && c.privateReview && c.deadline>Date.now()),"Review the current submission or wait until the driver is offline.");
        this.noTrip(k,k);
        c.requested=Date.now();
        notify(this,k,"decision",k,"Verification requested","Review your driver documents.",null,Date.now()+DAY,c.requested);
        c.revision++;
        detail={revision:c.revision};
      } else if (c.privateReview && ["verify","correction","rejectDriver"].includes(op)) {
        await decideReview(this,d,q);
        notify(this,d.id,"decision",d.id,{approved:"Application approved",rejected:"Application rejected",correction:"Additional documents needed"}[c.state],"Open your driver profile to review the decision.",null,Date.now()+DAY,c.revision);
        detail={revision:c.revision};
      } else if (["verify", "correction", "rejectDriver"].includes(op)) {
        check(!this.publicReview,"Request private verification before approval.");
        check(c.state === "pending" && c.revision === q.revision);
        if (op === "verify") {
          c.expires = Math.min(
            Date.now() + 90 * DAY,
            ...[c.fields.expiry, c.fields.insuredUntil, c.fields.permitUntil]
              .filter(Boolean)
              .map((x) => Date.parse(x + "T00:00:00+08:00") + DAY),
          );
          check(c.expires > Date.now());
          c.state = "approved";
        } else {
          c.state = op === "correction" ? "correction" : "rejected";
          c.note = String(q.note || "").slice(0, 160);
        }
        notify(this,d.id,"decision",d.id,{approved:"Application approved",rejected:"Application rejected",correction:"Additional documents needed"}[c.state],"Open your driver profile to review the decision.",null,Date.now()+DAY,c.revision);
        detail = { revision: c.revision, note: c.note };
      } else if (op === "credit") {
        check(
          q.rev === d.rev &&
            q.balance === d.balance &&
            integer(q.amount, 1, 10000),
        );
        this.money(d, q.amount * 100, "Admin test credit");
        detail = { amount: q.amount };
      } else if (op === "suspend") {
        check(
          d.rev === q.rev &&
            approved(d) &&
            typeof q.note === "string" &&
            q.note.trim().length >= 3,
        );
        this.guard(
          "SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE d=? AND stage<6)",
          k,
        );
        c.state = "suspended";
        notify(this,k,"account",k,"Driving access suspended","Open your profile to review the decision.",null,Date.now()+DAY,d.rev);
        c.note = q.note.slice(0, 160);
        d.online = false;
        clearMatching(d);
        delete d.ad;
        detail = { note: c.note };
      } else {
        const placement = ad(d);
        check(placement && placement.id === q.placement);
        if (op === "approve" && placement.state === "pending") {
          const activatedAt = Date.now();
          const capacity = this.sponsorshipSummary(d.vehicle, d.id,
            await this.sponsorshipRows(d.vehicle), activatedAt);
          const eligibility = capacity.eligibility;
          check(eligibility?.canApprove === true && approved(d) &&
            d.balance >= discoveryPolicy.sponsorshipTestCreditCost * 100,
            (sponsorshipMessages[eligibility?.blockers[0]] || "Eligibility changed. Refresh the sponsorship request.") +
              " The request stays pending and no test credits were charged.");
          this.guard(
            "SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE d=? AND stage<6)",
            k,
          );
          // These checks run inside the same atomic D1 batch as the charge
          // and activation. Parallel admin approvals cannot overbook a slot.
          this.guard(
            `SELECT 1 WHERE (SELECT count(*) FROM accounts WHERE role='driver'
             AND json_extract(profile,'$.vehicle')=?
             AND json_extract(profile,'$.ad.state')='active'
             AND json_extract(profile,'$.ad.ends')>?) < ?`,
            d.vehicle, activatedAt, discoveryPolicy.maxActivePerVehicle,
          );
          this.guard(
            `SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM accounts a WHERE a.role='driver'
             AND json_extract(a.profile,'$.vehicle')=?
             AND json_extract(a.profile,'$.ad.state')='pending'
             AND coalesce(json_extract(a.profile,'$.disabled'),0)=0
             AND json_extract(a.profile,'$.check.state')='approved'
             AND json_extract(a.profile,'$.check.expires')>?
             AND json_extract(a.profile,'$.balance')>=?
             AND NOT EXISTS(SELECT 1 FROM rides WHERE d=a.id AND stage<6)
             AND (coalesce(json_extract(a.profile,'$.ad.requestedAt'),0)<?
               OR (coalesce(json_extract(a.profile,'$.ad.requestedAt'),0)=? AND a.id<?)))`,
            d.vehicle, activatedAt, discoveryPolicy.sponsorshipTestCreditCost * 100,
            placement.requestedAt || 0, placement.requestedAt || 0, d.id,
          );
          this.money(d, -2500, "Sponsored placement", placement.id);
          placement.state = "active";
          placement.startedAt = activatedAt;
          placement.ends = activatedAt + DAY;
        } else if (
          (op === "reject" && placement.state === "pending") ||
          (op === "revoke" && placement.state === "active")
        )
          delete d.ad;
        else check(false);
        detail = { placement: q.placement };
      }
      this.save(d);
    }
    if (op !== "list") {
      this.audit(op, k || "commission", detail);
      await this.commit();
    }
    return this.report();
  }
  bindBrowser(result, persistent, remaining) {
    const selector = result.token.slice(0, 32);
    if (this.noticeCookie) this.cookies.push(this.noticeCookie);
    this.cookies.push(browserCookie(selector, result.token.slice(32),
      persistent ? Math.max(0, Math.floor(remaining / 1000)) : null));
    return {...result, token: (persistent ? "mwp." : "mwt.") + selector};
  }
  ownerSession(token) {
    if (this.env.dedicatedAdmin) return "admin:" + this.env.officialOwner + ":" + token;
    return token;
  }
  async route(request, path) {
    this.cookies = [];
    this.noticeCookies = request.headers.get("Cookie") || "";
    check(
      request.method === "POST" &&
        request.headers.get("Content-Type")?.split(";")[0] ===
          "application/json",
      "Use JSON POST.",
      405,
    );
    // HTTP/2 uploads can omit Content-Length. Apply the same cap while streaming.
    const limit = path === "/api/pilot/verification" ? 850000 : path.endsWith("/photo") ? 100000 : 8192;
    check(
      request.body && Number(request.headers.get("Content-Length")) <= limit,
      "Check request size.",
      413,
    );
    const reader = request.body.getReader();
    let length = 0,
      text = "";
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      check(length <= limit, "Check request size.", 413);
      text += decoder.decode(value, { stream: true });
    }
    const q = JSON.parse(text + decoder.decode());
    check(q?.id == null || (typeof q.id === "string" && q.id.length <= 64));
    check(q?.amount == null || Number.isSafeInteger(q.amount));
    check(q?.s == null || Number.isSafeInteger(q.s));
    check(q?.stars == null || Number.isSafeInteger(q.stars));
    check(q && typeof q.op === "string" && q.op.length < 32);
    // Keep legacy clients and payment operations fail-closed. Only an
    // explicit test request can reach the official dispatch path.
    if (this.controlled) {
      check(!disabledOperations.has(q.op) && !["proposePickup","roadside"].includes(q.op)
        && q.paymentRef == null, "Only test rides are available. No payments are accepted.", 403);
    }
    if (q.op === "requestTestRide") {
      check(this.controlled && path==="/api/pilot" && q.role==="passenger" &&
        q.method==="Test" && q.monetized==null && q.payment==null && q.provider==null &&
        q.payMode!=="each", "Choose a test ride without payment.", 403);
      q.op="request";
      if(q.target==null)q.progressive=true;
    }
    check((path === "/api/pilot/verification") === (q.op === "submitVerification"), "Use the driver verification form.");
    let token =
      request.headers
        .get("Authorization")
        ?.match(/^Bearer ([a-zA-Z0-9._-]+)$/)?.[1] || "";
    // Only the verified admin host maps /session to this internal route.
    if (this.env.dedicatedAdmin && this.env.dedicatedSession) {
      check(path === "/admin/placements" && this.env.ownerGateway &&
        ["unlock", "list", "ownerBegin", "ownerRegister", "safetyCount", "readReview", "verify", "correction", "rejectDriver"].includes(q.op) &&
        typeof q.sessionProof === "string" && /^[a-zA-Z0-9._-]*$/.test(q.sessionProof),
        "Owner sign-in required.", 403);
      token = q.sessionProof;
      delete q.sessionProof;
    }
    const ip = request.headers.get("CF-Connecting-IP") || "local";
    const { MW_ADMIN_KEY: key, MW_PEPPER: pepper, MW_MEDIA: media } = this.env;
    check(
      [key, pepper, media].every(
        (v) => typeof v === "string" && v.length >= 32,
      ) && new Set([key, pepper, media]).size === 3,
      "Service not configured.",
      503,
    );
    if (this.pair && !["previewMap","navigationMap","route","selectRoute","liveCheck","liveStart","liveStop","signin","signup"].includes(q.op)) {
      const members=await this.all("SELECT p.role,p.owner FROM alert_pilot p JOIN accounts a ON a.id=p.owner AND a.role=p.role");
      this.pair=Object.fromEntries(members.map(m=>[m.role,m.owner]));
      this.env={...this.env, alertPair:this.pair};
    }
    if(path==="/api/pilot"&&q.op==="alertClock"){
      const now=Date.now(), secret=this.env.MW_ALERT_CLOCK;
      check(secret?.length>=32 && Number.isSafeInteger(q.time) && Math.abs(now-q.time)<60000 &&
        token.length===64 && equal(token,await sign(secret,"clock:"+q.time)),"Unauthorized",403);
      const due=await this.all("SELECT * FROM rides WHERE stage=1 AND (json_extract(data,'$.expires')<=? OR (json_extract(data,'$.direct')=0 AND json_extract(data,'$.rotate')<=?)) ORDER BY stamp LIMIT 3",now,now);
      for(const row of due){
        if(this.pair && ((row.p===this.pair.passenger)!==(row.d===this.pair.driver)))continue;
        const pilot=new Pilot(this.env);
        pilot.pair=this.pair;
        const area=await pilot.first("SELECT paused,rev FROM service_area WHERE id=1");
        pilot.areaRev=area?.rev||0;
        pilot.paused=new Set(JSON.parse(area?.paused || "[]"));
        pilot.actor="dispatch";
        const config=await pilot.first("SELECT enabled FROM revenue_config WHERE id=1");
        pilot.enabled=!pilot.controlled && config?.enabled===1;
        try{
          await pilot.rotate(trip(row),await pilot.user(row.d));
          await pilot.commit();
        }catch(error){if(error.status!==409)throw error}
      }
      // Remove expired pickup coordinates even if the passenger never returns.
      await this.sql("DELETE FROM idempotency_keys WHERE rowid IN (SELECT rowid FROM idempotency_keys WHERE expires_at<=? AND op='dispatch' LIMIT 25)",now).run();
      // Bound background work on the free plan. Reuse the existing alert clock.
      if(new Date(now).getUTCMinutes()%15===0){
        const day=new Date(now).toISOString().slice(0,10);
        const limits=await capacity(this.db,day);
        for(const row of limits)if(row.warning>=75)
          notify(this,"admin","service",row.name,row.name+" at "+row.warning+"%","Review the daily usage estimate in Service status.",null,now+DAY,day+"-"+row.warning);
        const failed=await this.first("SELECT count(*) n FROM alert_jobs WHERE state='failed' AND due>?",now-900000);
        if(failed.n)notify(this,"admin","service","delivery","Push delivery failures","Check notification delivery and service status.",null,now+DAY,day);
        const repeated=await this.first("SELECT p FROM rides WHERE stage=7 AND stamp>? GROUP BY p HAVING count(distinct coalesce(json_extract(data,'$.groupId'),id))>=4 LIMIT 1",now-900000);
        if(repeated)notify(this,"admin","incident",repeated.p,"Repeated cancellations","Four or more cancelled requests in 15 minutes. Review account activity.",null,now+DAY,day);
        if(this.enabled || (await this.first("SELECT enabled FROM revenue_config WHERE id=1"))?.enabled===1){
          const mismatch=await this.first("SELECT a.id FROM accounts a LEFT JOIN revenue_entries e ON e.subject=a.id WHERE a.role='driver' GROUP BY a.id HAVING coalesce(sum(e.credit),0)<>coalesce(json_extract(a.profile,'$.serviceCents'),0) LIMIT 1");
          if(mismatch)notify(this,"admin","finance","ledger","Service credit mismatch","Review reconciliation in Revenue.",null,now+DAY,day);
        }
      }
      if(new Date(now).getUTCMinutes()%15===0){
      const expiring=await this.all(`SELECT id,json_extract(profile,'$.check.expires') expiry FROM accounts a
        WHERE role='driver' AND json_extract(profile,'$.check.state')='approved'
        AND json_extract(profile,'$.check.expires') BETWEEN ? AND ?
        AND NOT EXISTS(SELECT 1 FROM alerts WHERE owner=a.id AND kind='expiry' AND target=CAST(json_extract(a.profile,'$.check.expires') AS TEXT)) LIMIT 8`,now,now+7*DAY);
      for(const d of expiring) notify(this,d.id,"expiry",String(d.expiry),"Driver documents due soon","Check your verification expiry date in your profile.",null,d.expiry);
      await this.commit();
      }
      await drain(this.env);
      if(new Date(now).getUTCMinutes()===0)await cleanup(this.db);
      return this.first("SELECT count(*) queued, COALESCE(MAX(?-due),0) overdueMs,(SELECT count(*) FROM alert_jobs WHERE state='failed') failed FROM alert_jobs WHERE state='queued'",now);
    }
    if(path==="/api/pilot"&&q.op==="resolveTicket")return resolveTicket(this,q);
    if (path === "/admin/placements") {
      if (this.env.OFFICIAL_DB) {
        if (this.env.ownerGateway) {
          const identity = await pinned(this);
          check(this.env.dedicatedAdmin && identity === this.env.officialOwner,"Owner sign-in required.",403);
          this.env.officialOwner=identity;
          if(q.op==="ownerBegin" || q.op==="ownerRegister"){
            await this.throttle(ip);
            if(q.op==="ownerRegister"){
              const bucket=await this.throttleAccount("admin","owner-setup");
              if(!equal(key,token)){
                await this.recordAuthFailure(bucket);
                check(false,"Owner verification failed.",403);
              }
              this.clearAuthFailures(bucket);
              return ownerFinish(this,this.env.officialOwner,q);
            }
            return ownerBegin(this,this.env.officialOwner,q.code);
          }
        }
        const identity=this.env.officialOwner;
        check(identity && request.headers.get("X-MW-Browser")==="1" &&
          request.headers.get("Origin")===new URL(request.url).origin,"Owner sign-in required.",403);
        if (q.op !== "unlock") {
          check(/^mwa\.[a-f0-9]{32}$/.test(token) && await this.first(
            "SELECT 1 FROM audit WHERE action='ownerBootstrap' AND target=?",identity),
            "Owner sign-in required.",403);
        }
      }
      if (q.op === "unlock") {
        await this.throttle(ip);
        if (this.env.ownerGateway && q.credential) {
          await ownerFinish(this,this.env.officialOwner,q);
        } else {
          // The dedicated entry has already verified the Access JWT and pinned owner.
          // A backup login never creates or replaces a passkey.
          const backup = this.env.ownerGateway;
          if (backup) check(this.env.dedicatedAdmin && this.env.officialOwner &&
            q.credential === undefined && q.challenge === undefined,
            "Owner sign-in required.",403);
          const adminBucket = await this.throttleAccount("admin", backup ? "owner-backup" : "console");
          if (!equal(key, token)) {
            await this.recordAuthFailure(adminBucket);
            check(false, "Check your admin key.", 403);
          }
          this.clearAuthFailures(adminBucket);
          if (backup) this.audit("ownerBackupVerified", "console");
        }
        const session = id() + id();
        this.add(
          "INSERT INTO owners VALUES(?,?)",
          await sign(key,this.ownerSession(session)),
          Date.now() + 900000,
        );
        this.add("DELETE FROM owners WHERE expires<=?", Date.now());
        if(this.env.OFFICIAL_DB) {
          // Atomic with the session insert. A policy change cannot re-bootstrap a different owner.
          this.add("INSERT INTO audit(at,actor,action,target,detail) SELECT ?,'admin','ownerBootstrap',?,'{}' WHERE NOT EXISTS (SELECT 1 FROM audit WHERE action='ownerBootstrap')",Date.now(),this.env.officialOwner);
          this.guard("SELECT 1 FROM audit WHERE action='ownerBootstrap' AND target=?",this.env.officialOwner);
        }
        this.audit("unlock", "console");
        await this.commit();
        if (request.headers.get("X-MW-Browser") === "1") {
          const selector = session.slice(0,32);
          this.cookies.push(browserCookie("admin-" + selector,session.slice(32),null));
          return {token:"mwa." + selector};
        }
        return { token: session };
      }
      let selector;
      if (/^mwa\.[a-f0-9]{32}$/.test(token)) {
        selector = "admin-" + token.slice(4);
        const prefix = "__Host-mw-" + selector + "=";
        const secret = (request.headers.get("Cookie") || "").split(";")
          .map(part => part.trim()).find(part => part.startsWith(prefix))?.slice(prefix.length);
        check(/^[a-f0-9]{32}$/.test(secret || ""), "Unlock the console again.", 403);
        token = token.slice(4) + secret;
      }
      const digest = await sign(key,this.ownerSession(token));
      // Only a deliberate interaction renews access. Dashboard reads never do.
      if (selector && q.op === "activity") {
        const now = Date.now();
        const renewed = await this.first(
          "UPDATE owners SET expires=MAX(expires,?) WHERE digest=? AND expires>? RETURNING expires",
          now + 900000,digest,now);
        check(renewed,"Unlock the console again.",403);
        await this.sql("UPDATE alert_devices SET until_ms=? WHERE session=?",renewed.expires,digest).run();
        return {remaining:renewed.expires-now};
      }
      const owner = token.length === 64 && await this.first(
        "SELECT expires FROM owners WHERE digest=? AND expires>?",digest,Date.now());
      this.adminDigest = digest;
      this.adminExpiry = owner?.expires;
      check(
        owner,
        "Unlock the console again.",
        403,
      );
      if (q.op === "lock") {
        if (selector) this.cookies.push(browserCookie(selector,"",0));
        this.add("DELETE FROM alert_devices WHERE session=?",digest);
        this.add("DELETE FROM owners WHERE digest=?", digest);
        this.audit("lock", "console");
        await this.commit();
        return {};
      }
      if (q.op !== "list")
        this.guard(
          "SELECT 1 FROM owners WHERE digest=? AND expires>?",
          digest,
          Date.now(),
        );
      if(q.op==="ownerPair" && this.env.OFFICIAL_DB && (!this.env.ownerGateway || this.env.dedicatedAdmin === true))return issuePair(this);
      if(q.op.startsWith("alert")){

        return center(this,q,"admin","admin",digest,owner.expires);
      }
    } else {
      if (["createRecovery","resetPassword"].includes(q.op)) {
        if (this.env.OFFICIAL_DB) return this.recovery(q, ip);
        // Allow optional backup recovery codes in non-official environments when account_recovery exists.
        const hasTable = await this.first("SELECT 1 FROM sqlite_master WHERE type='table' AND name='account_recovery'").catch(() => null);
        if (hasTable) return this.recovery(q, ip);
      }
      if (q.op === "forgotPasswordRequest") return handleForgotPasswordRequest(this, q, ip);
      if (q.op === "forgotPasswordReset") return handleForgotPasswordReset(this, q, ip, this.userAgent);
      if (q.op === "adminRecoverySubmit") return handleAdminRecoverySubmit(this, q, ip, this.userAgent);
      if (q.op === "adminRecoverySendEmailOtp") return handleAdminRecoverySendEmailOtp(this, q, ip);
      if (q.op === "adminRecoveryComplete") return handleAdminRecoveryComplete(this, q, ip, this.userAgent);
      if (q.op === "passkeyAuthBegin") return beginPasskeyAuth(this, q, this.requestUrl, this.official, ip);
      this.browserSignIn = q.browserSession === true;
      if (q.op === "passkeyAuthComplete") {
        this.trusted = q.browserSession === true && q.remember === true && q.trustedDays === 30;
        const { account } = await completePasskeyAuth(this, q, this.requestUrl, this.official, ip);
        this.actor = account.id;
        const other = await this.first(
          "SELECT id,role,rev,json_extract(profile,'$.disabled') AS disabled FROM accounts WHERE phone=? AND role<>?",
          account.phone, account.role,
        );
        const expires = Date.now() + (this.trusted ? TRUST_WINDOW : DAY);
        const result = await this.issueMode(
          account,
          other && !other.disabled ? other : null,
          expires,
          "passkeySignin",
          { ip },
        );
        if (q.browserSession === true && result.token)
          return this.bindBrowser(result, q.remember === true, this.trusted ? TRUST_WINDOW : DAY);
        return result;
      }
      if (q.op === "link")
        check(false, "Legacy accounts remain on the original pilot.");
      if (["signup", "signin"].includes(q.op)) {
        // Older clients promised 24 hours. Honor that choice until a fresh opt-in.
        this.trusted = q.op === "signin" && q.browserSession === true &&
          q.remember === true && q.trustedDays === 30;
        const result = await this.auth(q, ip);
        if (q.browserSession === true && result.token)
          return this.bindBrowser(result, q.remember === true, this.trusted ? TRUST_WINDOW : DAY);
        return result;
      }
      if (/^mw[pt]\.[a-f0-9]{32}$/.test(token)) {
        const selector = token.slice(4);
        const prefix = "__Host-mw-" + selector + "=";
        const secret = (request.headers.get("Cookie") || "").split(";")
          .map(part => part.trim()).find(part => part.startsWith(prefix))?.slice(prefix.length);
        if (!secret) throw Response.json({error:"Sign in again.",code:"missing_cookie"},{status:401});
        check(/^[a-f0-9]{32}$/.test(secret), "Sign in again.", 401);
        this.browser = {selector, persistent: token.startsWith("mwp.")};
        token = selector + secret;
      }
      check(token.length === 64, "Sign in again.", 401);
    }
    if (path === "/api/pilot" && ["previewMap","navigationMap","liveFix","liveCheck","liveStop","liveStart","route","selectRoute"].includes(q.op))
      return this.act(token,q,ip);
    const settings = await this.first(
      `SELECT s.rate,s.rev,r.enabled,r.pass,c.paused,c.rev areaRev,
       ${q.op==="finance"||q.n>6||q.op==="get"&&q.role==="passenger"
         ? "(SELECT json_extract(detail,'$.percent') FROM audit WHERE action='groupDiscount' ORDER BY seq DESC LIMIT 1)" : "NULL"}
       groupPercent FROM settings s LEFT JOIN revenue_config r ON r.id=s.id LEFT JOIN service_area c ON c.id=s.id WHERE s.id=1`,
    );
    this.enabled = !this.env.OFFICIAL_DB && settings.enabled === 1;
    this.pass = settings.pass || 0;
    this.rate = settings.rate;
    this.groupPercent=settings.groupPercent??5;
    this.settingRev = settings.rev;
    this.paused = new Set(JSON.parse(settings.paused || "[]"));
    this.areaRev = settings.areaRev || 0;
    if (path !== "/admin/placements") return this.act(token, q, ip);
    const result = await this.admin(q);
    if (["credit", "approve"].includes(q.op) && q.idempotencyKey && IDEM_RE.test(q.idempotencyKey)) {
      this.saveIdempotency("admin", q.op, q.idempotencyKey, result);
      await this.commit();
    }
    return {...result, remaining:Math.max(0,this.adminExpiry-Date.now())};
  }
}

async function handlePaymentWebhook(request, env, headers) {
  check(request.method === "POST", "Use POST.", 405);
  check(Number(request.headers.get("Content-Length") || 0) <= 65536, "Webhook payload too large.", 413);
  const rawBody = await request.text();
  check(rawBody.length > 0 && rawBody.length <= 65536, "Invalid webhook payload.", 400);
  const now = Date.now();
  const paymongoSig = request.headers.get("Paymongo-Signature") || "";
  const xenditToken = request.headers.get("x-callback-token") || "";
  let provider, eventId, rideId, providerRef;
  let parsed;
  try { parsed = JSON.parse(rawBody); } catch { check(false, "Invalid JSON.", 400); }

  if (paymongoSig) {
    const secret = env.PAYMONGO_WEBHOOK_SECRET || "";
    check(secret.length >= 16, "Payment webhook not configured.", 503);
    const parts = Object.fromEntries(paymongoSig.split(",").map((p) => {
      const idx = p.indexOf("=");
      return idx > 0 ? [p.slice(0, idx).trim(), p.slice(idx + 1).trim()] : ["", ""];
    }));
    const ts = Number(parts.t);
    check(Number.isFinite(ts) && Math.abs(now - ts * 1000) <= 300000, "Expired webhook signature.", 401);
    const expected = await sign(secret, `${parts.t}.${rawBody}`);
    const supplied = parts.li || parts.te || parts.v1 || "";
    check(supplied && equal(expected, supplied), "Invalid webhook signature.", 401);
    if(parsed?.data?.attributes?.type==="checkout_session.payment.paid"){
      const session=parsed.data.attributes.data?.id;
      if(typeof session==="string" && await env.DB.prepare("SELECT 1 FROM revenue_orders WHERE session=?").bind(session).first()){
        const p=new Pilot(env);
        p.actor="paymongo";
        return Response.json(await verifyOrder(p,session),{headers});
      }
      return Response.json({ignored:true},{headers});
    }
    provider = "paymongo";
    eventId = String(parsed?.data?.id || "");
    const attrs = parsed?.data?.attributes?.data?.attributes || {};
    rideId = String(attrs?.metadata?.ride_id || attrs?.reference_number || "");
    providerRef = String(parsed?.data?.attributes?.data?.id || eventId);
  } else if (xenditToken) {
    const secret = env.XENDIT_CALLBACK_TOKEN || "";
    check(secret.length >= 16, "Payment webhook not configured.", 503);
    check(equal(secret, xenditToken), "Invalid webhook token.", 401);
    provider = "xendit";
    eventId = String(parsed?.id || parsed?.external_id || "");
    rideId = String(parsed?.metadata?.ride_id || parsed?.external_id || "");
    providerRef = String(parsed?.payment_id || parsed?.id || eventId);
  } else {
    check(false, "Missing webhook signature.", 401);
  }

  check(eventId.length >= 4 && eventId.length <= 128, "Invalid webhook event ID.", 400);
  const payloadHash = await sign(env.MW_PEPPER || "webhook", rawBody);
  const db = env.DB;
  const dup = await db.prepare(
    "SELECT 1 FROM payment_webhook_events WHERE provider=? AND event_id=?",
  ).bind(provider, eventId).first();
  if (dup) return Response.json({ ok: true, duplicate: true }, { headers });

  const stmts = [
    db.prepare(
      "INSERT INTO payment_webhook_events(provider,event_id,ride,received_at,payload_hash) VALUES(?,?,?,?,?)",
    ).bind(provider, eventId, rideId || null, now, payloadHash),
  ];
  if (rideId && /^[a-f0-9]{32}$/.test(rideId)) {
    stmts.push(
      db.prepare(
        `UPDATE payment_intents SET status='paid',provider=?,provider_ref=?,updated_at=?,
         metadata=json_set(metadata,'$.webhookEventId',?)
         WHERE ride=? AND status IN ('pending','offered')`,
      ).bind(provider, providerRef || null, now, eventId, rideId),
    );
    stmts.push(
      db.prepare(
        "INSERT INTO audit(at,actor,action,target,detail) VALUES(?,?,?,?,?)",
      ).bind(now, "webhook:" + provider, "paymentWebhook", rideId, json({ eventId, providerRef })),
    );
  }
  await db.batch(stmts);
  return Response.json({ ok: true, provider, eventId }, { headers });
}

export default {
  async fetch(request, env, ctx) {
    const official = typeof __MW_OFFICIAL__ !== 'undefined' && __MW_OFFICIAL__;
    env = await isolate(request,env,official);
    if (env instanceof Response) return env;
    const url = new URL(request.url);
    let path = official ? url.pathname.replace(/^\/api\/app(?=\/|$)/,'/api/pilot') : url.pathname;
    const appDomain = url.hostname === "app.matiwheels.com";
    // Only the dedicated admin entry and the protected recovery origin handle owner operations.
    if (official && appDomain && path.startsWith('/api/owner'))
      return new Response(null,{status:404,headers:{'Cache-Control':'private, no-store'}});
    if (appDomain && (path.startsWith("/admin") || path === "/api/v2/webhooks/payment"))
      return new Response("Not found", { status: 404 });
    if (official && env.officialOwner && path==="/admin/readiness") {
      const status=await env.DB.prepare("SELECT (SELECT count(*) FROM audit WHERE action='ownerBootstrap') owners, (SELECT count(*) FROM account_recovery) recovery, (SELECT coalesce(r.enabled,0) FROM settings s LEFT JOIN revenue_config r ON r.id=s.id WHERE s.id=1) enabled").first();
      const safe=status && status.enabled===0 && status.owners<=1 && Number.isInteger(status.recovery);
      return Response.json({ready:!!safe,ownerConfigured:status?.owners===1},{status:safe?200:503,headers:{"Cache-Control":"private, no-store"}});
    }
    if (path.startsWith("/api/mati/")) return matiTile(request, env.MATI_MAPS);
    if (path === "/api/locations") {
      if (request.method !== "GET") return Response.json({ error: "Use GET." }, { status: 405 });
      if (url.hostname.endsWith(".pages.dev") && url.origin !== (typeof __MW_OFFICIAL__ !== "undefined" && __MW_OFFICIAL__ ? null : "https://matiwheels-pilot.pages.dev"))
        return Response.json({ error: "Preview access disabled." }, { status: 403 });
      const data = await publicLocationsDelta(env.DB);
      return Response.json(data, {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=60",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
        },
      });
    }
    if (!["/api/pilot", "/api/pilot/photo", "/api/pilot/verification", "/admin/placements", "/api/v2/webhooks/payment"].includes(path))
      return env.ASSETS.fetch(request);
    const headers = {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    };
    try {
      if (__MW_DEVICE_TEST__) {
        check(url.origin === "https://matiwheels-alert-test.pages.dev" &&
          env.TEST_DB && !env.DB && env.MW_PRODUCTION_MODE !== "true" &&
          path !== "/api/v2/webhooks/payment", "Isolated test configuration required.", 403);
        env = { ...env, DB: env.TEST_DB, MW_ROAD_FARES: "true" };
      } else if (!official && url.hostname.endsWith(".pages.dev"))
        check(url.origin === (typeof __MW_OFFICIAL__ !== "undefined" && __MW_OFFICIAL__ ? null : "https://matiwheels-pilot.pages.dev"), "Preview access disabled.", 403);
      if (path === "/api/v2/webhooks/payment")
        return await handlePaymentWebhook(request, env, headers);
      const secFetchSite = (request.headers.get("Sec-Fetch-Site") || "").toLowerCase();
      check(!secFetchSite || secFetchSite !== "cross-site", "Cross-site request denied.", 403);
      const origin = request.headers.get("Origin");
      check(!origin || origin === url.origin, "Origin denied.", 403);
      const pilot = new Pilot(env);
      pilot.ctx=ctx;
      pilot.requestUrl=request.url;
      pilot.userAgent=request.headers.get("User-Agent") || "";
      pilot.official=official;
      // Fail closed on remote deployments. Only local fixtures and the
      // separate device-test build exercise unrestricted delivery.
      if (!__MW_DEVICE_TEST__ && !["localhost","127.0.0.1","example.test"].includes(url.hostname)) pilot.pair={};
      pilot.publicReview = appDomain || url.hostname.endsWith(".pages.dev") || url.hostname==="matiwheels.ph" || url.hostname.endsWith(".matiwheels.ph");
      pilot.roadFares = appDomain || url.origin === (typeof __MW_OFFICIAL__ !== "undefined" && __MW_OFFICIAL__ ? null : "https://matiwheels-pilot.pages.dev") || env.MW_ROAD_FARES === "true";
      const started=Date.now();
      pilot.sample = ctx?.waitUntil && sampleCapacity();
      let result;
      try { result=await pilot.route(request,path); }
      finally {
        if(pilot.sample)ctx.waitUntil(pilot.sample.save(env.DB,started).catch(()=>{}));
      }
      if (result instanceof Response) return result;
      const response = Response.json(result, { headers });
      for (const cookie of pilot.cookies) response.headers.append("Set-Cookie", cookie);
      return response;
    } catch (e) {
      if (e instanceof Response)
        return new Response(e.body, { status: e.status, headers });
      const invalid =
        e instanceof TypeError ||
        e instanceof SyntaxError ||
        e.name === "InvalidCharacterError";
      return Response.json(
        {
          error: invalid
            ? "Invalid input."
            : "Service unavailable. Please refresh.",
        },
        { status: invalid ? 409 : 503, headers },
      );
    }
  },
};
