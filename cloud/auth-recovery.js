// Account email verification, OTP password recovery, change password,
// active session & login activity management, security preferences, and
// Super Admin-assisted account recovery with identity verification.

import { check, id, sign, verify, equal } from "./security.js";
import { notify } from "./alerts.js";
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
  parseDeviceLabel,
} from "./phone.js";
import {
  buildOtpEmail,
  buildSecurityNoticeEmail,
  sendTransactionalEmail,
  emailMonitoringReport,
} from "./email.js";
import { listPasskeys } from "./webauthn.js";

const DAY = 86400000;
const HOUR = 3600000;
const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds resend cooldown
const OTP_MAX_ATTEMPTS = 5;
const ADMIN_RECOVERY_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes short-lived single-use

const EMAIL_DOMAIN = "email-v1";
const PHONE_DOMAIN = "recovery-phone-v1";

export const GENERIC_RECOVERY_RESPONSE =
  "If an eligible account with a verified email exists, a 6-digit verification code has been sent. Please check your inbox and spam folder.";

async function shortIpHash(pepper, ip) {
  return (await sign(pepper, "activity-ip:" + (ip || "local"))).slice(0, 16);
}

export async function recordLoginActivity(pilot, owner, event, { method = "", userAgent = "", ip = "", status = "success", now = Date.now() } = {}) {
  try {
    const ipHash = await shortIpHash(pilot.env.MW_PEPPER, ip);
    pilot.add(
      "INSERT INTO login_activity(id,owner,event,method,device_label,ip_hash,status,created_at) VALUES(?,?,?,?,?,?,?,?)",
      id(),
      owner,
      event,
      method,
      parseDeviceLabel(userAgent),
      ipHash,
      status,
      now,
    );
    // Keep table lean for D1 free tier (prune > 90 days).
    pilot.add("DELETE FROM login_activity WHERE owner=? AND created_at<?", owner, now - 90 * DAY);
  } catch {
    // Non-fatal if migration not yet applied in minimal unit fixture.
  }
}

export function recordSessionMeta(pilot, digest, owner, { method = "password", userAgent = "", trusted = false, now = Date.now() } = {}) {
  pilot.add(
    "INSERT OR REPLACE INTO session_meta(digest,owner,method,device_label,trusted,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
    digest,
    owner,
    method,
    parseDeviceLabel(userAgent),
    trusted ? 1 : 0,
    now,
    now,
  );
}

async function otpHash(pepper, otpId, owner, role, action, targetHash, code) {
  return sign(pepper, `otp:${otpId}:${owner}:${role}:${action}:${targetHash}:${code}`);
}

async function checkRateBucket(pilot, key, maxHits, windowMs, message) {
  const now = Date.now();
  const bucket = await sign(pilot.env.MW_PEPPER, "rl:" + key);
  const row = await pilot.first(
    "INSERT INTO attempts VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN until_ms<=? THEN 1 ELSE hits+1 END,until_ms=CASE WHEN until_ms<=? THEN excluded.until_ms ELSE until_ms END RETURNING hits,until_ms",
    bucket,
    now + windowMs,
    now,
    now,
  );
  check(row.hits <= maxHits, message, 429);
}

async function readEmailRow(pilot, owner) {
  try {
    return await pilot.first(
      "SELECT owner,email_hash,email_encrypted,masked_email,verified,verified_at,pending_email_hash,pending_email_encrypted,pending_masked_email,security_notify,updated_at FROM account_emails WHERE owner=?",
      owner,
    );
  } catch {
    return null;
  }
}

export async function getEmailSummaryForState(pilot, owner) {
  const row = await readEmailRow(pilot, owner);
  if (!row) {
    return {
      status: "missing",
      maskedEmail: "",
      pendingMaskedEmail: "",
      verifiedAt: null,
      securityNotify: true,
    };
  }
  return {
    status: row.verified ? "verified" : "unverified",
    maskedEmail: row.masked_email || "",
    pendingMaskedEmail: row.pending_masked_email || "",
    verifiedAt: row.verified_at || null,
    securityNotify: row.security_notify !== 0,
  };
}

/**
 * Send a security notification email if the account has a verified email (or an explicit target email).
 * Critical security changes (password changed, email changed, admin recovery) always notify even if
 * optional alerts are muted, to prevent silent account takeover.
 */
export async function sendAccountSecurityEmail(
  pilot,
  { owner, role, name, event, toOverride = null, deviceLabel = "", detailText = "", critical = false, now = Date.now() },
) {
  try {
    let recipient = toOverride;
    if (!recipient) {
      const row = await readEmailRow(pilot, owner);
      if (!row || !row.verified) return { sent: false, skipped: true };
      if (!critical && row.security_notify === 0) return { sent: false, skipped: true };
      recipient = await openField(pilot.env.MW_MEDIA, EMAIL_DOMAIN, owner, row.email_encrypted);
    }
    if (!recipient) return { sent: false, skipped: true };
    // Concurrent retries must not consume two slots. Never coalesce distinct
    // credential changes, recovery operations or OTP deliveries.
    if (["trusted_device", "suspicious_attempt", "sessions_revoked"].includes(event)) {
      const key = await sign(pilot.env.MW_PEPPER, JSON.stringify(["mail", owner, event, deviceLabel]));
      const claimed = await pilot.sql(
        "INSERT INTO attempts(bucket,until_ms,hits) VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET until_ms=excluded.until_ms WHERE attempts.until_ms<=?",
        key, now + (event === "trusted_device" ? HOUR : 5 * 60000), now,
      ).run();
      if (!claimed.meta.changes) return { sent: false, skipped: true };
    }
    const { subject, html, text } = buildSecurityNoticeEmail({
      event,
      role,
      name,
      deviceLabel,
      detailText,
      now,
    });
    return await sendTransactionalEmail(pilot.db, pilot.env, {
      to: recipient,
      subject,
      html,
      text,
      kind: `notice_${event}`,
      owner,
      now,
      fetchImpl: pilot.env.MW_FETCH || fetch,
    });
  } catch {
    return { sent: false, skipped: true };
  }
}

/**
 * Issue a cryptographically secure 6-digit OTP bound to (owner, role, action, targetEmail).
 * Atomically invalidates prior active OTPs for the same (owner, action) and enforces
 * a persistent 60-second cooldown and hourly/daily caps.
 */
async function issueOtp(pilot, { owner, role, name, maskedMobile, action, targetEmail, ip, now = Date.now(), skipAccountRate = false }) {
  await checkRateBucket(pilot, `otp-ip-hr:${ip}`, 15, HOUR, "Too many verification requests from this connection. Try again later.");
  if (!skipAccountRate) {
    await checkRateBucket(pilot, `otp-acct-hr:${owner}:${action}`, 5, HOUR, "Too many code requests for this account. Try again in an hour.");
    await checkRateBucket(pilot, `otp-acct-day:${owner}`, 10, DAY, "Daily verification code limit reached for this account. Try again tomorrow.");
  }

  const latest = await pilot.first(
    "SELECT created_at FROM email_otps WHERE owner=? AND action=? AND invalidated_at IS NULL ORDER BY created_at DESC LIMIT 1",
    owner,
    action,
  );
  if (latest && now - latest.created_at < OTP_COOLDOWN_MS) {
    const waitSeconds = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - (now - latest.created_at)) / 1000));
    throw new Response(
      JSON.stringify({
        error: `Please wait ${waitSeconds} seconds before requesting a new code.`,
        cooldownSeconds: waitSeconds,
      }),
      { status: 429 },
    );
  }

  const code = generateNumericOtp(6);
  const otpId = id();
  const targetHash = await sign(pilot.env.MW_PEPPER, "email:" + targetEmail);
  const hashed = await otpHash(pilot.env.MW_PEPPER, otpId, owner, role, action, targetHash, code);

  // Invalidate any previous unconsumed OTP for this account + action.
  pilot.add(
    "UPDATE email_otps SET invalidated_at=? WHERE owner=? AND action=? AND consumed_at IS NULL AND invalidated_at IS NULL",
    now,
    owner,
    action,
  );
  pilot.add("DELETE FROM email_otps WHERE expires_at<=?", now - DAY);
  pilot.add(
    "INSERT INTO email_otps(id,owner,role,action,target_hash,otp_hash,attempts,max_attempts,created_at,expires_at) VALUES(?,?,?,?,?,?,0,?,?,?)",
    otpId,
    owner,
    role,
    action,
    targetHash,
    hashed,
    OTP_MAX_ATTEMPTS,
    now,
    now + OTP_TTL_MS,
  );
  await pilot.commit();

  const { subject, html, text } = buildOtpEmail({ action, code, role, name, maskedMobile, now });
  const delivery = await sendTransactionalEmail(pilot.db, pilot.env, {
    to: targetEmail,
    subject,
    html,
    text,
    kind: `otp_${action}`,
    owner,
    idempotencyKey: `otp-${otpId}`,
    now,
    fetchImpl: pilot.env.MW_FETCH || fetch,
  });

  if (!delivery.sent) {
    // Do not leave a live OTP dangling if email could not be delivered.
    await pilot.sql("UPDATE email_otps SET invalidated_at=? WHERE id=?", now, otpId).run();
  }
  return { otpId, delivery, cooldownSeconds: 60, expiresInSeconds: 300 };
}

/**
 * Verify a 6-digit OTP bound to (owner, role, action, targetHash) with max-5-attempt
 * lockout. Returns the verified OTP row so caller can consume it atomically inside
 * the same D1 batch as the sensitive account mutation!
 */
async function validateOtpForRedemption(pilot, { owner, role, action, targetHash, code, now = Date.now() }) {
  const cleanCode = String(code || "").replace(/\s+/g, "");
  check(/^\d{6}$/.test(cleanCode), "Enter the 6-digit verification code.", 400);

  const otp = await pilot.first(
    "SELECT id,target_hash,otp_hash,attempts,max_attempts,expires_at,consumed_at,invalidated_at FROM email_otps WHERE owner=? AND role=? AND action=? AND consumed_at IS NULL AND invalidated_at IS NULL ORDER BY created_at DESC LIMIT 1",
    owner,
    role,
    action,
  );
  check(otp && otp.expires_at > now, "Verification code is invalid or has expired. Request a new code.", 401);
  check(otp.attempts < otp.max_attempts, "Too many incorrect attempts. Request a new verification code.", 429);
  if (targetHash && !equal(otp.target_hash, targetHash)) {
    check(false, "Verification code does not match this email address.", 401);
  }

  const candidate = await otpHash(pilot.env.MW_PEPPER, otp.id, owner, role, action, otp.target_hash, cleanCode);
  if (!equal(candidate, otp.otp_hash)) {
    const nextAttempts = otp.attempts + 1;
    const exhausted = nextAttempts >= otp.max_attempts;
    await pilot.sql(
      "UPDATE email_otps SET attempts=attempts+1, invalidated_at=CASE WHEN attempts+1>=max_attempts THEN ? ELSE invalidated_at END WHERE id=? AND consumed_at IS NULL",
      now,
      otp.id,
    ).run();
    const remaining = Math.max(0, otp.max_attempts - nextAttempts);
    check(
      false,
      exhausted
        ? "Maximum verification attempts reached. Please request a new 6-digit code."
        : `Incorrect verification code. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`,
      exhausted ? 429 : 401,
    );
  }
  return otp;
}

/**
 * Called right after signup when an email was supplied during registration.
 */
export async function attachSignupEmail(pilot, { owner, role, name, maskedMobile, rawEmail, ip, now = Date.now() }) {
  const email = normalizeEmail(rawEmail);
  check(email, "Enter a valid email address.", 400);
  const emailHash = await sign(pilot.env.MW_PEPPER, "email:" + email);
  const sealed = await sealField(pilot.env.MW_MEDIA, EMAIL_DOMAIN, owner, email);
  const masked = maskEmail(email);

  pilot.add(
    `INSERT INTO account_emails(owner,email_hash,email_encrypted,masked_email,verified,verified_at,security_notify,updated_at)
     VALUES(?,?,?,?,0,NULL,1,?)
     ON CONFLICT(owner) DO UPDATE SET email_hash=excluded.email_hash,email_encrypted=excluded.email_encrypted,masked_email=excluded.masked_email,verified=0,verified_at=NULL,updated_at=excluded.updated_at`,
    owner,
    emailHash,
    sealed,
    masked,
    now,
  );
  await pilot.commit();

  try {
    const { delivery, cooldownSeconds } = await issueOtp(pilot, {
      owner,
      role,
      name,
      maskedMobile,
      action: "verify_email",
      targetEmail: email,
      ip,
      now,
      skipAccountRate: true,
    });
    return {
      required: true,
      maskedEmail: masked,
      sent: delivery.sent,
      quotaExhausted: !!delivery.quotaExhausted,
      unconfigured: !!delivery.unconfigured,
      message: delivery.sent
        ? `We sent a 6-digit verification code to ${masked}.`
        : delivery.friendlyMessage,
      cooldownSeconds,
    };
  } catch {
    return {
      required: true,
      maskedEmail: masked,
      sent: false,
      quotaExhausted: false,
      message: "Account created. You can send a verification code from Profile → Security & Login.",
      cooldownSeconds: 60,
    };
  }
}

/**
 * Authenticated user: add an unverified email (or resend verification OTP for unverified email).
 */
export async function handleEmailSendOtp(pilot, u, q, ip) {
  const now = Date.now();
  const existing = await readEmailRow(pilot, u.id);
  let targetEmail;
  let masked;

  if (existing && existing.verified) {
    check(false, "Your email is already verified. Use Change email with your current password to update it.", 409);
  }

  if (typeof q.email === "string" && q.email.trim()) {
    targetEmail = normalizeEmail(q.email);
    check(targetEmail, "Enter a valid email address.", 400);
    const emailHash = await sign(pilot.env.MW_PEPPER, "email:" + targetEmail);
    const sealed = await sealField(pilot.env.MW_MEDIA, EMAIL_DOMAIN, u.id, targetEmail);
    masked = maskEmail(targetEmail);
    pilot.add(
      `INSERT INTO account_emails(owner,email_hash,email_encrypted,masked_email,verified,verified_at,security_notify,updated_at)
       VALUES(?,?,?,?,0,NULL,1,?)
       ON CONFLICT(owner) DO UPDATE SET email_hash=excluded.email_hash,email_encrypted=excluded.email_encrypted,masked_email=excluded.masked_email,verified=0,verified_at=NULL,updated_at=excluded.updated_at`,
      u.id,
      emailHash,
      sealed,
      masked,
      now,
    );
    await pilot.commit();
  } else {
    check(existing && existing.email_encrypted, "Enter an email address first.", 400);
    targetEmail = await openField(pilot.env.MW_MEDIA, EMAIL_DOMAIN, u.id, existing.email_encrypted);
    masked = existing.masked_email;
  }

  const { delivery, cooldownSeconds } = await issueOtp(pilot, {
    owner: u.id,
    role: u.role,
    name: u.name,
    maskedMobile: u.maskedPhone || "",
    action: "verify_email",
    targetEmail,
    ip,
    now,
  });

  if (!delivery.sent) {
    return {
      sent: false,
      maskedEmail: masked,
      quotaExhausted: !!delivery.quotaExhausted,
      unconfigured: !!delivery.unconfigured,
      message: delivery.friendlyMessage,
    };
  }

  return {
    sent: true,
    maskedEmail: masked,
    cooldownSeconds,
    message: `Verification code sent to ${masked}. It expires in 5 minutes.`,
  };
}

/**
 * Authenticated user: verify email OTP (initial verification).
 */
export async function handleEmailVerifyOtp(pilot, u, q, ip, userAgent) {
  const now = Date.now();
  await pilot.throttle(ip);
  const existing = await readEmailRow(pilot, u.id);
  check(existing && !existing.verified, "No pending email verification found.", 400);

  const otp = await validateOtpForRedemption(pilot, {
    owner: u.id,
    role: u.role,
    action: "verify_email",
    targetHash: existing.email_hash,
    code: q.code,
    now,
  });

  pilot.guard("SELECT 1 FROM email_otps WHERE id=? AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at>?", otp.id, now);
  pilot.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?", u.id, u.rev);
  pilot.add("UPDATE email_otps SET consumed_at=? WHERE id=? AND consumed_at IS NULL", now, otp.id);
  pilot.add("UPDATE account_emails SET verified=1,verified_at=?,updated_at=? WHERE owner=?", now, now, u.id);
  pilot.add("UPDATE accounts SET rev=rev+1 WHERE id=?", u.id);
  await recordLoginActivity(pilot, u.id, "email_verified", { method: "email_otp", userAgent, ip, now });
  pilot.audit("emailVerify", u.id);
  await pilot.commit();

  return { verified: true, maskedEmail: existing.masked_email, verifiedAt: now };
}

/**
 * Authenticated user: change an existing verified email.
 * REQUIRES reauthentication via current password before sending OTP to new email.
 */
export async function handleEmailChangeRequest(pilot, u, q, ip) {
  const now = Date.now();
  await pilot.throttle(ip);
  const existing = await readEmailRow(pilot, u.id);
  check(existing && existing.verified, "Add and verify an email address first.", 400);

  const newEmail = normalizeEmail(q.email);
  check(newEmail, "Enter a valid new email address.", 400);
  check(typeof q.currentPassword === "string" && q.currentPassword.length >= 15 && q.currentPassword.length <= 128, "Enter your current password to change your verified email.", 401);

  const acct = await pilot.first("SELECT salt,verifier,rev FROM accounts WHERE id=?", u.id);
  const bucket = await pilot.throttleAccount("reauth:" + u.role, u.id);
  const candidate = await verify(q.currentPassword, acct.salt, pilot.env.MW_PEPPER);
  if (!equal(candidate, acct.verifier)) {
    await pilot.recordAuthFailure(bucket);
    check(false, "Current password is incorrect.", 401);
  }
  pilot.clearAuthFailures(bucket);

  const newHash = await sign(pilot.env.MW_PEPPER, "email:" + newEmail);
  check(!equal(newHash, existing.email_hash), "Enter a different email address than your current verified email.", 400);

  const sealed = await sealField(pilot.env.MW_MEDIA, EMAIL_DOMAIN, u.id, newEmail);
  const masked = maskEmail(newEmail);

  pilot.add(
    "UPDATE account_emails SET pending_email_hash=?,pending_email_encrypted=?,pending_masked_email=?,updated_at=? WHERE owner=?",
    newHash,
    sealed,
    masked,
    now,
    u.id,
  );
  await pilot.commit();

  const { delivery, cooldownSeconds } = await issueOtp(pilot, {
    owner: u.id,
    role: u.role,
    name: u.name,
    maskedMobile: u.maskedPhone || "",
    action: "change_email",
    targetEmail: newEmail,
    ip,
    now,
  });

  if (!delivery.sent) {
    return {
      sent: false,
      pendingMaskedEmail: masked,
      quotaExhausted: !!delivery.quotaExhausted,
      unconfigured: !!delivery.unconfigured,
      message: delivery.friendlyMessage,
    };
  }

  return {
    sent: true,
    pendingMaskedEmail: masked,
    cooldownSeconds,
    message: `Confirmation code sent to ${masked}. Enter it to finish updating your email.`,
  };
}

/**
 * Authenticated user: confirm pending email change with 6-digit OTP and notify
 * the PREVIOUS verified email address!
 */
export async function handleEmailChangeConfirm(pilot, u, q, ip, userAgent) {
  const now = Date.now();
  await pilot.throttle(ip);
  const existing = await readEmailRow(pilot, u.id);
  check(existing && existing.verified && existing.pending_email_hash && existing.pending_email_encrypted, "No pending email change found.", 400);

  const otp = await validateOtpForRedemption(pilot, {
    owner: u.id,
    role: u.role,
    action: "change_email",
    targetHash: existing.pending_email_hash,
    code: q.code,
    now,
  });

  const previousEmail = await openField(pilot.env.MW_MEDIA, EMAIL_DOMAIN, u.id, existing.email_encrypted);
  const newEmail = await openField(pilot.env.MW_MEDIA, EMAIL_DOMAIN, u.id, existing.pending_email_encrypted);
  const newMasked = existing.pending_masked_email;

  pilot.guard("SELECT 1 FROM email_otps WHERE id=? AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at>?", otp.id, now);
  pilot.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?", u.id, u.rev);
  pilot.add("UPDATE email_otps SET consumed_at=? WHERE id=? AND consumed_at IS NULL", now, otp.id);
  pilot.add(
    `UPDATE account_emails
     SET email_hash=pending_email_hash,email_encrypted=pending_email_encrypted,masked_email=pending_masked_email,
         verified=1,verified_at=?,pending_email_hash=NULL,pending_email_encrypted=NULL,pending_masked_email=NULL,updated_at=?
     WHERE owner=?`,
    now,
    now,
    u.id,
  );
  pilot.add("UPDATE accounts SET rev=rev+1 WHERE id=?", u.id);
  await recordLoginActivity(pilot, u.id, "email_changed", { method: "password+email_otp", userAgent, ip, now });
  notify(pilot, u.id, "security", u.id, "Verified email updated", `Your account email was updated to ${newMasked}.`, null, now + DAY, `email-${now}`);
  pilot.audit("emailChange", u.id);
  await pilot.commit();

  const deviceLabel = parseDeviceLabel(userAgent);
  // Notify the PREVIOUS verified email address (Section 2 requirement) + confirm on new email.
  await sendAccountSecurityEmail(pilot, {
    owner: u.id,
    role: u.role,
    name: u.name,
    event: "email_changed_old",
    toOverride: previousEmail,
    deviceLabel,
    detailText: newMasked,
    critical: true,
    now,
  });
  await sendAccountSecurityEmail(pilot, {
    owner: u.id,
    role: u.role,
    name: u.name,
    event: "email_changed_new",
    toOverride: newEmail,
    deviceLabel,
    critical: true,
    now,
  });

  return { changed: true, maskedEmail: newMasked, verifiedAt: now };
}

/**
 * Unauthenticated Step 1 of Forgot Password:
 * User selects Driver or Passenger and enters registered mobile number.
 * Sends 6-digit OTP to verified email WITHOUT enumerating whether the account exists.
 */
export async function handleForgotPasswordRequest(pilot, q, ip) {
  const now = Date.now();
  check(["driver", "passenger"].includes(q.role), "Select Driver or Passenger.", 400);
  const number = normalizePHMobile(q.phone);
  check(number, "Enter a valid Philippine mobile number.", 400);

  await pilot.throttle(ip);
  await checkRateBucket(pilot, `fp-ip-hr:${ip}`, 15, HOUR, "Too many recovery requests. Try again later.");

  const phoneHash = await sign(pilot.env.MW_PEPPER, "phone:" + number);
  // Uniform 60-second resend cooldown keyed by (role, phoneHash) BEFORE account lookup
  // so existing and non-existing accounts exhibit identical cooldown behavior (zero enumeration).
  const cdBucket = await sign(pilot.env.MW_PEPPER, `fp-cd:${q.role}:${phoneHash}`);
  const cdRow = await pilot.first("SELECT until_ms FROM attempts WHERE bucket=?", cdBucket);
  if (cdRow && cdRow.until_ms > now) {
    const waitSeconds = Math.max(1, Math.ceil((cdRow.until_ms - now) / 1000));
    throw new Response(
      JSON.stringify({
        error: `Please wait ${waitSeconds} seconds before requesting a new code.`,
        cooldownSeconds: waitSeconds,
      }),
      { status: 429 },
    );
  }
  await checkRateBucket(pilot, `fp-acct-hr:${q.role}:${phoneHash}`, 5, HOUR, "Too many recovery requests for this account. Try again later.");

  // Check global email service readiness / free quota before revealing anything about an account.
  const mailStatus = await emailMonitoringReport(pilot.db, pilot.env, now, { summaryOnly: true });
  if (!mailStatus.configured && typeof pilot.env?.MW_EMAIL_TEST_SINK !== "function") {
    throw new Response(
      JSON.stringify({
        error: "Security email delivery is currently being configured. Use a saved backup recovery code or request Super Admin account recovery.",
        unconfigured: true,
      }),
      { status: 503 },
    );
  }
  if (mailStatus.daily.remaining <= 0 || mailStatus.monthly.remaining <= 0) {
    throw new Response(
      JSON.stringify({
        error: "Email delivery is temporarily paused because today's free MatiWheels security email limit has been reached. Please try again later, use a saved backup recovery code, or request Super Admin account recovery.",
        quotaExhausted: true,
      }),
      { status: 503 },
    );
  }

  // Record uniform cooldown immediately for both existing and unknown numbers.
  await pilot
    .sql(
      "INSERT INTO attempts(bucket,until_ms,hits) VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET until_ms=excluded.until_ms,hits=1",
      cdBucket,
      now + OTP_COOLDOWN_MS,
    )
    .run();

  const row = await pilot.first(
    `SELECT a.id,a.role,a.profile,e.email_encrypted,e.masked_email,e.verified
     FROM accounts a LEFT JOIN account_emails e ON e.owner=a.id
     WHERE a.role=? AND a.phone=?`,
    q.role,
    phoneHash,
  );

  // Generic anti-enumeration response when account doesn't exist, is disabled, or has no verified email.
  if (!row) {
    return { ok: true, cooldownSeconds: 60, message: GENERIC_RECOVERY_RESPONSE };
  }
  const profile = JSON.parse(row.profile || "{}");
  if (profile.disabled || !row.verified || !row.email_encrypted) {
    return { ok: true, cooldownSeconds: 60, message: GENERIC_RECOVERY_RESPONSE };
  }

  let verifiedEmail;
  try {
    verifiedEmail = await openField(pilot.env.MW_MEDIA, EMAIL_DOMAIN, row.id, row.email_encrypted);
  } catch {
    return { ok: true, cooldownSeconds: 60, message: GENERIC_RECOVERY_RESPONSE };
  }

  const { delivery, cooldownSeconds } = await issueOtp(pilot, {
    owner: row.id,
    role: row.role,
    name: profile.name || "",
    maskedMobile: maskPHMobile(number),
    action: "password_reset",
    targetEmail: verifiedEmail,
    ip,
    now,
    skipAccountRate: true,
  });

  if (delivery.quotaExhausted) {
    throw new Response(
      JSON.stringify({
        error: delivery.friendlyMessage,
        quotaExhausted: true,
      }),
      { status: 503 },
    );
  }
  if (delivery.unconfigured) {
    throw new Response(
      JSON.stringify({
        error: delivery.friendlyMessage,
        unconfigured: true,
      }),
      { status: 503 },
    );
  }

  return {
    ok: true,
    cooldownSeconds,
    message: GENERIC_RECOVERY_RESPONSE,
  };
}

/**
 * Unauthenticated Step 2 of Forgot Password:
 * Verify 6-digit OTP + set new strong password + revoke all previous sessions + notify!
 */
export async function handleForgotPasswordReset(pilot, q, ip, userAgent) {
  const now = Date.now();
  check(["driver", "passenger"].includes(q.role), "Select Driver or Passenger.", 400);
  const number = normalizePHMobile(q.phone);
  check(number, "Enter a valid Philippine mobile number.", 400);

  const strength = evaluatePasswordStrength(q.password, { phone: number });
  check(strength.valid, strength.error, 400);

  const cleanCode = String(q.code || "").replace(/\s+/g, "");
  check(/^\d{6}$/.test(cleanCode), "Enter the 6-digit verification code.", 400);

  await pilot.throttle(ip);
  const phoneHash = await sign(pilot.env.MW_PEPPER, "phone:" + number);
  const acctBucket = await pilot.throttleAccount("reset:" + q.role, phoneHash);

  const row = await pilot.first(
    `SELECT a.id,a.role,a.rev,a.profile,e.email_hash,e.email_encrypted,e.verified
     FROM accounts a LEFT JOIN account_emails e ON e.owner=a.id
     WHERE a.role=? AND a.phone=?`,
    q.role,
    phoneHash,
  );
  const profile = row ? JSON.parse(row.profile || "{}") : {};
  if (!row || profile.disabled || !row.verified || !row.email_hash) {
    await pilot.recordAuthFailure(acctBucket);
    check(false, "Verification code is invalid or has expired.", 401);
  }

  let otp;
  try {
    otp = await validateOtpForRedemption(pilot, {
      owner: row.id,
      role: row.role,
      action: "password_reset",
      targetHash: row.email_hash,
      code: cleanCode,
      now,
    });
  } catch (err) {
    await pilot.recordAuthFailure(acctBucket);
    throw err;
  }

  const newSalt = id();
  const newVerifier = await verify(q.password, newSalt, pilot.env.MW_PEPPER);
  profile.maskedPhone = maskPHMobile(number);

  pilot.actor = row.id;
  // Atomic single-use redemption + password update + full session revocation.
  pilot.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?", row.id, row.rev);
  pilot.guard("SELECT 1 FROM email_otps WHERE id=? AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at>?", otp.id, now);
  pilot.add("UPDATE email_otps SET consumed_at=? WHERE id=? AND consumed_at IS NULL", now, otp.id);
  pilot.add("UPDATE email_otps SET invalidated_at=? WHERE owner=? AND action='password_reset' AND id<>? AND consumed_at IS NULL AND invalidated_at IS NULL", now, row.id, otp.id);
  pilot.add("UPDATE accounts SET salt=?,verifier=?,profile=?,rev=rev+1 WHERE id=?", newSalt, newVerifier, JSON.stringify(profile), row.id);
  pilot.add("DELETE FROM sessions WHERE owner=?", row.id);
  pilot.add("DELETE FROM session_meta WHERE owner=?", row.id);
  pilot.add("DELETE FROM alert_devices WHERE owner=?", row.id);
  pilot.clearAuthFailures(acctBucket);
  await recordLoginActivity(pilot, row.id, "password_reset_otp", { method: "email_otp", userAgent, ip, now });
  notify(pilot, row.id, "security", row.id, "Password reset", "Your password was reset and all previous sessions were signed out.", null, now + DAY, `pw-${now}`);
  pilot.audit("forgotPasswordReset", row.id);
  await pilot.commit();

  await sendAccountSecurityEmail(pilot, {
    owner: row.id,
    role: row.role,
    name: profile.name || "",
    event: "password_changed",
    deviceLabel: parseDeviceLabel(userAgent),
    critical: true,
    now,
  });

  return { reset: true };
}

/**
 * Authenticated user: change password with current password verification.
 */
export async function handleChangePassword(pilot, u, q, ip, userAgent) {
  const now = Date.now();
  await pilot.throttle(ip);
  check(typeof q.currentPassword === "string" && q.currentPassword.length >= 15 && q.currentPassword.length <= 128, "Enter your current password.", 401);
  const strength = evaluatePasswordStrength(q.newPassword);
  check(strength.valid, strength.error, 400);
  check(q.newPassword !== q.currentPassword, "Choose a new password different from your current password.", 400);

  const acct = await pilot.first("SELECT id,salt,verifier,rev FROM accounts WHERE id=?", u.id);
  const bucket = await pilot.throttleAccount("chpw:" + u.role, u.id);
  const candidate = await verify(q.currentPassword, acct.salt, pilot.env.MW_PEPPER);
  if (!equal(candidate, acct.verifier)) {
    await pilot.recordAuthFailure(bucket);
    check(false, "Current password is incorrect.", 401);
  }
  pilot.clearAuthFailures(bucket);

  const newSalt = id();
  const newVerifier = await verify(q.newPassword, newSalt, pilot.env.MW_PEPPER);

  pilot.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?", u.id, acct.rev);
  pilot.add("UPDATE accounts SET salt=?,verifier=?,rev=rev+1 WHERE id=?", newSalt, newVerifier, u.id);
  // Revoke all other sessions on password change; keep current session active unless user asks to sign out everywhere.
  if (q.signOutOthers !== false) {
    pilot.add("DELETE FROM sessions WHERE owner=? AND digest<>?", u.id, pilot.session);
    pilot.add("DELETE FROM session_meta WHERE owner=? AND digest<>?", u.id, pilot.session);
    pilot.add("DELETE FROM alert_devices WHERE owner=? AND session<>?", u.id, pilot.session);
  }
  await recordLoginActivity(pilot, u.id, "password_changed", { method: "password", userAgent, ip, now });
  notify(pilot, u.id, "security", u.id, "Password updated", "Your MatiWheels password was changed and other devices were signed out.", null, now + DAY, `chpw-${now}`);
  pilot.audit("changePassword", u.id);
  await pilot.commit();

  await sendAccountSecurityEmail(pilot, {
    owner: u.id,
    role: u.role,
    name: u.name,
    event: "password_changed",
    deviceLabel: parseDeviceLabel(userAgent),
    critical: true,
    now,
  });

  return { changed: true };
}

/**
 * Authenticated user: load complete Security & Login settings snapshot.
 * Strictly isolated to the authenticated account owner (u.id).
 */
export async function handleSecuritySummary(pilot, u) {
  const now = Date.now();
  const email = await getEmailSummaryForState(pilot, u.id);
  const passkeys = await listPasskeys(pilot, u.id).catch(() => []);

  const sessions = (
    await pilot.all(
      `SELECT s.digest,s.expires,m.method,m.device_label,m.trusted,m.created_at,m.last_seen_at
       FROM sessions s LEFT JOIN session_meta m ON m.digest=s.digest
       WHERE s.owner=? AND s.expires>?
       ORDER BY coalesce(m.last_seen_at, s.expires) DESC LIMIT 20`,
      u.id,
      now,
    )
  ).map((s) => ({
    id: s.digest.slice(0, 16),
    current: equal(s.digest, pilot.session),
    method: s.method || "password",
    deviceLabel: s.device_label || "Active browser session",
    trusted: !!s.trusted,
    createdAt: s.created_at || null,
    lastSeenAt: s.last_seen_at || null,
    expiresAt: s.expires,
  }));

  const activity = await pilot
    .all(
      "SELECT id,event,method,device_label,status,created_at FROM login_activity WHERE owner=? ORDER BY created_at DESC LIMIT 20",
      u.id,
    )
    .catch(() => []);

  let recoveryCode = { configured: false, expiresAt: null };
  try {
    const rec = await pilot.first("SELECT expires FROM account_recovery WHERE owner=? AND expires>?", u.id, now);
    if (rec) recoveryCode = { configured: true, expiresAt: rec.expires };
  } catch {
    // Table optional in non-official fixtures.
  }

  let recoveryRequest = null;
  try {
    const req = await pilot.first(
      "SELECT reference_no,status,identity_status,created_at,updated_at FROM admin_recovery_requests WHERE owner=? ORDER BY created_at DESC LIMIT 1",
      u.id,
    );
    if (req) {
      recoveryRequest = {
        referenceNo: req.reference_no,
        status: req.status,
        identityStatus: req.identity_status,
        createdAt: req.created_at,
        updatedAt: req.updated_at,
      };
    }
  } catch {}

  return {
    role: u.role,
    maskedMobile: u.maskedPhone || "",
    email,
    passkeys,
    recoveryCode,
    sessions,
    activity: activity.map((a) => ({
      id: a.id,
      event: a.event,
      method: a.method,
      deviceLabel: a.device_label,
      status: a.status,
      createdAt: a.created_at,
    })),
    recoveryRequest,
  };
}

/**
 * Authenticated user: revoke a single active session (by 16-char digest prefix).
 */
export async function handleRevokeSession(pilot, u, q, ip, userAgent) {
  const now = Date.now();
  check(typeof q.sessionId === "string" && /^[a-f0-9]{16}$/.test(q.sessionId), "Invalid session selection.", 400);
  const rows = await pilot.all("SELECT digest FROM sessions WHERE owner=? AND expires>?", u.id, now);
  const target = rows.find((r) => r.digest.slice(0, 16) === q.sessionId);
  check(target, "Session not found or already ended.", 404);
  check(!equal(target.digest, pilot.session), "Use Sign out to end your current session.", 400);

  pilot.add("DELETE FROM sessions WHERE digest=? AND owner=?", target.digest, u.id);
  pilot.add("DELETE FROM session_meta WHERE digest=? AND owner=?", target.digest, u.id);
  pilot.add("DELETE FROM alert_devices WHERE session=? AND owner=?", target.digest, u.id);
  await recordLoginActivity(pilot, u.id, "session_revoked", { method: "manual", userAgent, ip, now });
  pilot.audit("revokeSession", u.id);
  await pilot.commit();
  return { revoked: true };
}

/**
 * Authenticated user: update security email notification preferences.
 */
export async function handleSecurityPrefs(pilot, u, q) {
  const now = Date.now();
  check(typeof q.securityNotify === "boolean", "Invalid preference.", 400);
  const existing = await readEmailRow(pilot, u.id);
  check(existing, "Add an email address first to manage email security notifications.", 400);
  pilot.add("UPDATE account_emails SET security_notify=?,updated_at=? WHERE owner=?", q.securityNotify ? 1 : 0, now, u.id);
  pilot.audit("securityPrefs", u.id, { securityNotify: q.securityNotify });
  await pilot.commit();
  return { securityNotify: q.securityNotify };
}

/**
 * Authenticated user: generate or replace backup recovery code from Security settings
 * (requires current password reauthentication).
 */
export async function handleAuthenticatedCreateRecovery(pilot, u, q, ip, userAgent) {
  const now = Date.now();
  await pilot.throttle(ip);
  check(typeof q.currentPassword === "string" && q.currentPassword.length >= 15 && q.currentPassword.length <= 128, "Enter your current password to create a backup recovery code.", 401);

  const acct = await pilot.first("SELECT id,role,phone,salt,verifier,rev FROM accounts WHERE id=?", u.id);
  const bucket = await pilot.throttleAccount("rec:" + u.role, u.id);
  const candidate = await verify(q.currentPassword, acct.salt, pilot.env.MW_PEPPER);
  if (!equal(candidate, acct.verifier)) {
    await pilot.recordAuthFailure(bucket);
    check(false, "Current password is incorrect.", 401);
  }
  pilot.clearAuthFailures(bucket);

  const code = id() + id();
  const digest = await sign(pilot.env.MW_PEPPER, "recovery:" + acct.role + ":" + acct.phone + ":" + code);
  const expires = now + 365 * DAY;

  pilot.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?", u.id, acct.rev);
  pilot.add("INSERT OR REPLACE INTO account_recovery(owner,digest,expires) VALUES(?,?,?)", u.id, digest, expires);
  await recordLoginActivity(pilot, u.id, "recovery_code_created", { method: "password", userAgent, ip, now });
  pilot.audit("createRecovery", u.id);
  await pilot.commit();

  return { code, expiresAt: expires };
}

/**
 * Authenticated user: permanently delete their own account and erase personal data.
 * Preserves anonymized tombstone + financial/ride referential integrity while freeing
 * the mobile number for future registration and revoking all sessions/credentials.
 */
export async function handleDeleteAccount(pilot, u, q, ip) {
  const now = Date.now();
  await pilot.throttle(ip);
  check(!u.deleted, "This account has already been deleted.", 410);
  check(
    typeof q.confirm === "string" && q.confirm.trim().toUpperCase() === "DELETE",
    "Type DELETE to confirm permanent account deletion.",
    400,
  );
  check(
    typeof q.currentPassword === "string" &&
      q.currentPassword.length >= 15 &&
      q.currentPassword.length <= 128,
    "Enter your current password to confirm account deletion.",
    401,
  );

  const acct = await pilot.first("SELECT id,role,salt,verifier,rev FROM accounts WHERE id=?", u.id);
  check(acct && acct.salt && acct.verifier, "Account is unavailable.", 403);
  const bucket = await pilot.throttleAccount("delacct:" + u.role, u.id);
  const candidate = await verify(q.currentPassword, acct.salt, pilot.env.MW_PEPPER);
  if (!equal(candidate, acct.verifier)) {
    await pilot.recordAuthFailure(bucket);
    check(false, "Current password is incorrect.", 401);
  }
  pilot.clearAuthFailures(bucket);

  const activeRide = await pilot.active(u);
  check(!activeRide, "Finish or resolve your active ride before deleting your account.", 409);

  const optionalTables = [
    "rental_details", "rental_terms", "rental_images", "rental_requests", "rental_cars", "rental_hosts",
    "driver_reviews",
    "alert_jobs",
    "alert_devices",
    "alerts",
    "alert_preferences",
    "alert_pilot",
    "account_emails",
    "email_otps",
    "passkeys",
    "webauthn_challenges",
    "session_meta",
    "login_activity",
    "admin_recovery_requests",
    "account_recovery",
  ];
  const existing = new Set(
    (
      await pilot.all(
        `SELECT name FROM sqlite_master WHERE type='table' AND name IN (${optionalTables.map(() => "?").join(",")})`,
        ...optionalTables,
      )
    ).map((r) => r.name),
  );

  const tombstone = {
    name: "Deleted account",
    deleted: true,
    deletedAt: now,
    disabled: true,
    ...(u.role === "driver"
      ? {
          balance: Number.isFinite(u.balance) ? u.balance : 0,
          vehicle: u.vehicle,
          online: false,
          check: { state: "deleted", revision: (u.check?.revision || 1) + 1 },
        }
      : {}),
  };

  if (pilot.session) {
    pilot.guard("SELECT 1 FROM sessions WHERE digest=? AND expires>?", pilot.session, now);
  }
  pilot.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?", u.id, acct.rev);
  pilot.noTrip(u.id, u.id);

  // Core tables (0001.sql)
  pilot.add("DELETE FROM sessions WHERE owner=?", u.id);
  pilot.add("DELETE FROM media WHERE driver=?", u.id);
  pilot.add("DELETE FROM links WHERE p=? OR d=?", u.id, u.id);

  // Optional migration tables (erased atomically in the same D1 batch when present)
  if (existing.has("rental_terms")) pilot.add("DELETE FROM rental_terms WHERE booking IN (SELECT id FROM rental_requests WHERE renter=? OR car IN (SELECT id FROM rental_cars WHERE owner=?))",u.id,u.id);
  if (existing.has("rental_images")) pilot.add("DELETE FROM rental_images WHERE car IN (SELECT id FROM rental_cars WHERE owner=?)",u.id);
  if (existing.has("rental_details")) pilot.add("DELETE FROM rental_details WHERE car IN (SELECT id FROM rental_cars WHERE owner=?)",u.id);
  if (existing.has("rental_requests")) pilot.add("DELETE FROM rental_requests WHERE renter=? OR car IN (SELECT id FROM rental_cars WHERE owner=?)", u.id, u.id);
  if (existing.has("rental_hosts")) pilot.add("DELETE FROM rental_hosts WHERE owner=?", u.id);
  if (existing.has("rental_cars")) pilot.add("DELETE FROM rental_cars WHERE owner=?", u.id);
  if (existing.has("driver_reviews")) pilot.add("DELETE FROM driver_reviews WHERE driver=?", u.id);
  if (existing.has("alert_jobs")) {
    const clauses = [];
    const args = [];
    if (existing.has("alert_devices")) {
      clauses.push("device IN (SELECT device FROM alert_devices WHERE owner=?)");
      args.push(u.id);
    }
    if (existing.has("alerts")) {
      clauses.push("event IN (SELECT event FROM alerts WHERE owner=?)");
      args.push(u.id);
    }
    if (clauses.length) pilot.add(`DELETE FROM alert_jobs WHERE ${clauses.join(" OR ")}`, ...args);
  }
  if (existing.has("alert_devices")) pilot.add("DELETE FROM alert_devices WHERE owner=?", u.id);
  if (existing.has("alerts")) pilot.add("DELETE FROM alerts WHERE owner=?", u.id);
  if (existing.has("alert_preferences")) pilot.add("DELETE FROM alert_preferences WHERE owner=?", u.id);
  if (existing.has("alert_pilot")) pilot.add("DELETE FROM alert_pilot WHERE owner=?", u.id);
  if (existing.has("account_emails")) pilot.add("DELETE FROM account_emails WHERE owner=?", u.id);
  if (existing.has("email_otps")) pilot.add("DELETE FROM email_otps WHERE owner=?", u.id);
  if (existing.has("passkeys")) pilot.add("DELETE FROM passkeys WHERE owner=?", u.id);
  if (existing.has("webauthn_challenges")) pilot.add("DELETE FROM webauthn_challenges WHERE owner=?", u.id);
  if (existing.has("session_meta")) pilot.add("DELETE FROM session_meta WHERE owner=?", u.id);
  if (existing.has("login_activity")) pilot.add("DELETE FROM login_activity WHERE owner=?", u.id);
  if (existing.has("admin_recovery_requests")) pilot.add("DELETE FROM admin_recovery_requests WHERE owner=?", u.id);
  if (existing.has("account_recovery")) pilot.add("DELETE FROM account_recovery WHERE owner=?", u.id);

  pilot.add(
    "UPDATE accounts SET phone=?,salt='',verifier='',profile=?,rev=rev+1 WHERE id=?",
    "deleted:" + u.id,
    JSON.stringify(tombstone),
    u.id,
  );
  pilot.session = null;
  pilot.audit("deleteAccount", u.id, { role: u.role });
  await pilot.commit();

  return { deleted: true, deletedAt: now };
}

// ---------------------------------------------------------------------------
// Super Admin-Assisted Account Recovery (Section 6)
// ---------------------------------------------------------------------------

function makeReferenceNo(now = Date.now()) {
  const day = new Date(now + 8 * HOUR).toISOString().slice(0, 10).replaceAll("-", "");
  const bytes = crypto.getRandomValues(new Uint8Array(3));
  const suffix = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `MWR-${day}-${suffix}`;
}

function accountVerificationLabel(role, profile) {
  if (profile.disabled) return "Disabled";
  if (role === "passenger") return "Passenger (registered)";
  const st = profile.check?.state || "registered";
  const map = {
    approved: "Verified driver (approved)",
    pending: "Driver verification pending",
    correction: "Driver corrections requested",
    rejected: "Driver verification rejected",
    suspended: "Driver suspended",
    registered: "Driver (not yet verified)",
    new: "Driver (not yet verified)",
  };
  return map[st] || `Driver (${st})`;
}

/**
 * Unauthenticated user submits a Super Admin-assisted recovery request when they
 * forgot their password AND lost access to their verified email.
 * Never approves automatically; never reveals whether a mobile number exists.
 */
export async function handleAdminRecoverySubmit(pilot, q, ip, userAgent) {
  const now = Date.now();
  check(["driver", "passenger"].includes(q.role), "Select Driver or Passenger.", 400);
  const number = normalizePHMobile(q.phone);
  check(number, "Enter a valid Philippine mobile number.", 400);
  const reason = typeof q.reason === "string"
    ? q.reason.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 240)
    : "";

  await pilot.throttle(ip);
  await checkRateBucket(pilot, `adrec-ip:${ip}`, 5, HOUR, "Too many recovery assistance requests. Try again later.");
  const phoneHash = await sign(pilot.env.MW_PEPPER, "phone:" + number);
  await checkRateBucket(pilot, `adrec-acct:${q.role}:${phoneHash}`, 3, DAY, "A recovery assistance request was already submitted recently. Wait for Super Admin review.");

  const acct = await pilot.first("SELECT id,role,profile FROM accounts WHERE role=? AND phone=?", q.role, phoneHash);
  const referenceNo = makeReferenceNo(now);

  // Anti-enumeration: always return a confirmation with reference number,
  // but only persist a queue record if a real non-duplicate account exists.
  if (acct) {
    const existingOpen = await pilot.first(
      "SELECT reference_no FROM admin_recovery_requests WHERE owner=? AND status IN ('pending','approved') AND (status='pending' OR token_expires_at>?) LIMIT 1",
      acct.id,
      now,
    );
    if (!existingOpen) {
      const profile = JSON.parse(acct.profile || "{}");
      const reqId = id();
      const masked = maskPHMobile(number);
      const sealedPhone = await sealField(pilot.env.MW_MEDIA, PHONE_DOMAIN, reqId, number);
      pilot.actor = acct.id;
      pilot.add(
        `INSERT INTO admin_recovery_requests(
          id,reference_no,owner,role,masked_phone,phone_encrypted,account_verification_status,
          identity_status,status,user_reason,created_at,updated_at
        ) VALUES(?,?,?,?,?,?,?,'unverified','pending',?,?,?)`,
        reqId,
        referenceNo,
        acct.id,
        acct.role,
        masked,
        sealedPhone,
        accountVerificationLabel(acct.role, profile),
        reason || "Lost access to password and verified email",
        now,
        now,
      );
      await recordLoginActivity(pilot, acct.id, "admin_recovery_requested", { method: "assistance", userAgent, ip, now });
      notify(pilot, "admin", "account", reqId, "Account recovery request", `${referenceNo} · ${acct.role} · Identity verification required`, null, now + 7 * DAY, reqId);
      pilot.audit("adminRecoveryRequest", reqId, { referenceNo, role: acct.role });
      await pilot.commit();
    }
  }

  return {
    submitted: true,
    referenceNo,
    message:
      "Your account recovery request has been submitted for MatiWheels Super Admin identity verification. Keep your reference number and wait for verification instructions.",
  };
}

/**
 * Super Admin lists recovery requests, audit history, and email delivery/quota telemetry.
 */
export async function handleAdminRecoveryList(pilot) {
  const now = Date.now();
  // Expire approved tokens whose 30-minute window has elapsed.
  try {
    await pilot
      .sql(
        "UPDATE admin_recovery_requests SET status='expired',updated_at=? WHERE status='approved' AND token_consumed_at IS NULL AND token_expires_at<=?",
        now,
        now,
      )
      .run();
  } catch {}

  const rows = await pilot
    .all(
      `SELECT r.id,r.reference_no,r.owner,r.role,r.masked_phone,r.phone_encrypted,
              r.account_verification_status,r.identity_status,r.identity_method,r.identity_evidence_note,
              r.status,r.user_reason,r.admin_remarks,r.token_expires_at,r.created_at,r.updated_at,r.reviewed_at,r.completed_at,
              json_extract(a.profile,'$.name') AS account_name,
              coalesce(json_extract(a.profile,'$.disabled'),0) AS account_disabled,
              e.masked_email,coalesce(e.verified,0) AS email_verified
       FROM admin_recovery_requests r
       LEFT JOIN accounts a ON a.id=r.owner
       LEFT JOIN account_emails e ON e.owner=r.owner
       ORDER BY CASE r.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, r.created_at DESC
       LIMIT 100`,
    )
    .catch(() => []);

  const requests = [];
  for (const r of rows) {
    let mobile = r.masked_phone;
    try {
      const decrypted = await openField(pilot.env.MW_MEDIA, PHONE_DOMAIN, r.id, r.phone_encrypted);
      mobile = formatPHMobile(decrypted) || decrypted;
    } catch {}
    requests.push({
      id: r.id,
      referenceNo: r.reference_no,
      owner: r.owner,
      accountName: r.account_name || "Unknown",
      role: r.role,
      mobile,
      maskedPhone: r.masked_phone,
      accountDisabled: !!r.account_disabled,
      accountVerificationStatus: r.account_verification_status,
      emailVerified: !!r.email_verified,
      maskedEmail: r.masked_email || "",
      identityStatus: r.identity_status,
      identityMethod: r.identity_method || "",
      identityEvidenceNote: r.identity_evidence_note || "",
      status: r.status,
      userReason: r.user_reason || "",
      adminRemarks: r.admin_remarks || "",
      tokenExpiresAt: r.token_expires_at || null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      reviewedAt: r.reviewed_at || null,
      completedAt: r.completed_at || null,
    });
  }

  const history = await pilot
    .all(
      "SELECT seq,at,actor,action,target,detail FROM audit WHERE action LIKE 'adminRecovery%' OR action IN ('forgotPasswordReset','resetPassword','emailChange') ORDER BY seq DESC LIMIT 60",
    )
    .catch(() => []);

  const emailUsage = await emailMonitoringReport(pilot.db, pilot.env, now);
  return { requests, history, emailUsage, generatedAt: now };
}

/**
 * Super Admin records identity verification before approval is allowed.
 */
export async function handleAdminRecoveryVerify(pilot, q) {
  const now = Date.now();
  check(typeof q.id === "string" && /^[a-f0-9]{32}$/.test(q.id), "Invalid recovery request.", 400);
  check(["in_review", "verified", "failed"].includes(q.identityStatus), "Select a valid identity verification status.", 400);
  const method = typeof q.identityMethod === "string" ? q.identityMethod.trim().slice(0, 80) : "";
  const note = typeof q.note === "string" ? q.note.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 240) : "";
  check(method.length >= 3, "Specify the identity verification method used.", 400);
  check(note.length >= 8, "Provide verification remarks (at least 8 characters).", 400);

  const req = await pilot.first("SELECT id,reference_no,owner,status FROM admin_recovery_requests WHERE id=?", q.id);
  check(req && req.status === "pending", "Only pending recovery requests can update identity verification.", 409);

  pilot.guard("SELECT 1 FROM admin_recovery_requests WHERE id=? AND status='pending'", req.id);
  pilot.add(
    "UPDATE admin_recovery_requests SET identity_status=?,identity_method=?,identity_evidence_note=?,updated_at=?,reviewed_by=? WHERE id=?",
    q.identityStatus,
    method,
    note,
    now,
    pilot.env.officialOwner ? "owner:" + pilot.env.officialOwner.slice(0, 12) : "admin",
    req.id,
  );
  pilot.audit("adminRecoveryIdentity", req.id, {
    referenceNo: req.reference_no,
    identityStatus: q.identityStatus,
    method,
    note,
  });
  await pilot.commit();
  return handleAdminRecoveryList(pilot);
}

/**
 * Super Admin approves recovery AFTER identity_status='verified' AND explicit
 * reauthentication with the Super Admin key. Generates a short-lived (30m)
 * single-use recovery token (stored only as keyed HMAC) and revokes all active sessions.
 */
export async function handleAdminRecoveryApprove(pilot, q) {
  const now = Date.now();
  check(typeof q.id === "string" && /^[a-f0-9]{32}$/.test(q.id), "Invalid recovery request.", 400);
  const remarks = typeof q.remarks === "string" ? q.remarks.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 240) : "";
  check(remarks.length >= 6, "Provide administrator remarks (at least 6 characters).", 400);

  // Additional authentication required for sensitive account recovery approval.
  check(
    typeof q.adminKeyConfirm === "string" && equal(q.adminKeyConfirm, pilot.env.MW_ADMIN_KEY),
    "Re-enter the Super Admin key to authorize account recovery approval.",
    403,
  );

  const req = await pilot.first(
    "SELECT id,reference_no,owner,role,status,identity_status FROM admin_recovery_requests WHERE id=?",
    q.id,
  );
  check(req && req.status === "pending", "Only pending recovery requests can be approved.", 409);
  check(req.identity_status === "verified", "Complete and mark identity verification as Verified before approving.", 400);

  const acct = await pilot.first("SELECT id,role,rev,profile FROM accounts WHERE id=?", req.owner);
  check(acct, "Target account not found.", 404);
  const profile = JSON.parse(acct.profile || "{}");

  // Short-lived (30 min), single-use recovery token; only keyed HMAC is stored.
  const recoveryToken = "MWRT-" + id().toUpperCase();
  const tokenHash = await sign(pilot.env.MW_PEPPER, `adrec-tok:${req.id}:${req.reference_no}:${req.owner}:${recoveryToken}`);
  const expiresAt = now + ADMIN_RECOVERY_TOKEN_TTL_MS;

  pilot.guard("SELECT 1 FROM admin_recovery_requests WHERE id=? AND status='pending' AND identity_status='verified'", req.id);
  pilot.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?", acct.id, acct.rev);
  pilot.add(
    "UPDATE admin_recovery_requests SET status='approved',admin_remarks=?,token_hash=?,token_expires_at=?,reviewed_at=?,updated_at=?,reviewed_by=? WHERE id=?",
    remarks,
    tokenHash,
    expiresAt,
    now,
    now,
    pilot.env.officialOwner ? "owner:" + pilot.env.officialOwner.slice(0, 12) : "admin",
    req.id,
  );
  // Immediately revoke all existing sessions and push bindings.
  pilot.add("DELETE FROM sessions WHERE owner=?", acct.id);
  pilot.add("DELETE FROM session_meta WHERE owner=?", acct.id);
  pilot.add("DELETE FROM alert_devices WHERE owner=?", acct.id);
  pilot.add("UPDATE accounts SET rev=rev+1 WHERE id=?", acct.id);
  await recordLoginActivity(pilot, acct.id, "admin_recovery_approved", { method: "super_admin", now });
  notify(pilot, acct.id, "security", acct.id, "Account recovery approved", `Reference ${req.reference_no} approved after identity verification. Active sessions ended.`, null, now + DAY, `adrec-${req.id}`);
  pilot.audit("adminRecoveryApprove", req.id, { referenceNo: req.reference_no, remarks });
  await pilot.commit();

  // Security notification to any previous verified email on file.
  await sendAccountSecurityEmail(pilot, {
    owner: acct.id,
    role: acct.role,
    name: profile.name || "",
    event: "admin_recovery_approved",
    detailText: req.reference_no,
    critical: true,
    now,
  });

  const report = await handleAdminRecoveryList(pilot);
  return {
    ...report,
    issuedToken: {
      requestId: req.id,
      referenceNo: req.reference_no,
      recoveryToken,
      expiresAt,
    },
  };
}

/**
 * Super Admin rejects a pending or approved (uncompleted) recovery request.
 */
export async function handleAdminRecoveryReject(pilot, q) {
  const now = Date.now();
  check(typeof q.id === "string" && /^[a-f0-9]{32}$/.test(q.id), "Invalid recovery request.", 400);
  const remarks = typeof q.remarks === "string" ? q.remarks.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 240) : "";
  check(remarks.length >= 6, "Provide a rejection reason (at least 6 characters).", 400);

  const req = await pilot.first("SELECT id,reference_no,owner,status FROM admin_recovery_requests WHERE id=?", q.id);
  check(req && ["pending", "approved"].includes(req.status), "This recovery request can no longer be rejected.", 409);

  pilot.guard("SELECT 1 FROM admin_recovery_requests WHERE id=? AND status IN ('pending','approved')", req.id);
  pilot.add(
    "UPDATE admin_recovery_requests SET status='rejected',admin_remarks=?,token_hash=NULL,token_expires_at=NULL,reviewed_at=?,updated_at=?,reviewed_by=? WHERE id=?",
    remarks,
    now,
    now,
    pilot.env.officialOwner ? "owner:" + pilot.env.officialOwner.slice(0, 12) : "admin",
    req.id,
  );
  await recordLoginActivity(pilot, req.owner, "admin_recovery_rejected", { method: "super_admin", now });
  pilot.audit("adminRecoveryReject", req.id, { referenceNo: req.reference_no, remarks });
  await pilot.commit();
  return handleAdminRecoveryList(pilot);
}

/**
 * User Step 1 after Super Admin approval: validate reference + single-use token and
 * send a 6-digit OTP to establish and verify their NEW email address.
 */
export async function handleAdminRecoverySendEmailOtp(pilot, q, ip) {
  const now = Date.now();
  await pilot.throttle(ip);
  const refNo = String(q.referenceNo || "").trim().toUpperCase();
  const token = String(q.recoveryToken || "").trim().toUpperCase();
  const newEmail = normalizeEmail(q.email);
  check(/^MWR-\d{8}-[A-F0-9]{6}$/.test(refNo), "Enter a valid recovery reference number.", 400);
  check(/^MWRT-[A-F0-9]{32}$/.test(token), "Enter the one-time recovery token issued by MatiWheels support.", 400);
  check(newEmail, "Enter a valid new email address.", 400);

  const bucket = await pilot.throttleAccount("adrec-use", refNo);
  const req = await pilot.first(
    "SELECT id,reference_no,owner,role,masked_phone,status,token_hash,token_expires_at,token_consumed_at FROM admin_recovery_requests WHERE reference_no=?",
    refNo,
  );
  const expected = req ? await sign(pilot.env.MW_PEPPER, `adrec-tok:${req.id}:${req.reference_no}:${req.owner}:${token}`) : "";
  if (!req || req.status !== "approved" || req.token_consumed_at || !(req.token_expires_at > now) || !req.token_hash || !equal(expected, req.token_hash)) {
    await pilot.recordAuthFailure(bucket);
    check(false, "Recovery reference or token is invalid or expired.", 401);
  }
  pilot.clearAuthFailures(bucket);

  const acct = await pilot.first("SELECT id,role,profile FROM accounts WHERE id=?", req.owner);
  check(acct, "Account unavailable.", 404);
  const profile = JSON.parse(acct.profile || "{}");

  const { delivery, cooldownSeconds } = await issueOtp(pilot, {
    owner: acct.id,
    role: acct.role,
    name: profile.name || "",
    maskedMobile: req.masked_phone,
    action: "admin_recovery_email",
    targetEmail: newEmail,
    ip,
    now,
  });

  if (!delivery.sent) {
    throw new Response(
      JSON.stringify({
        error: delivery.friendlyMessage,
        quotaExhausted: !!delivery.quotaExhausted,
        unconfigured: !!delivery.unconfigured,
      }),
      { status: 503 },
    );
  }

  return {
    sent: true,
    maskedEmail: maskEmail(newEmail),
    cooldownSeconds,
    message: `Verification code sent to ${maskEmail(newEmail)}. Enter it with your new password to complete recovery.`,
  };
}

/**
 * User Step 2 after Super Admin approval: verify new email OTP + consume single-use
 * admin recovery token + bind new verified email + reset password + revoke all sessions.
 */
export async function handleAdminRecoveryComplete(pilot, q, ip, userAgent) {
  const now = Date.now();
  await pilot.throttle(ip);
  const refNo = String(q.referenceNo || "").trim().toUpperCase();
  const token = String(q.recoveryToken || "").trim().toUpperCase();
  const newEmail = normalizeEmail(q.email);
  check(/^MWR-\d{8}-[A-F0-9]{6}$/.test(refNo), "Enter a valid recovery reference number.", 400);
  check(/^MWRT-[A-F0-9]{32}$/.test(token), "Enter the one-time recovery token issued by MatiWheels support.", 400);
  check(newEmail, "Enter a valid new email address.", 400);
  const strength = evaluatePasswordStrength(q.password, { email: newEmail });
  check(strength.valid, strength.error, 400);

  const bucket = await pilot.throttleAccount("adrec-use", refNo);
  const req = await pilot.first(
    "SELECT id,reference_no,owner,role,status,token_hash,token_expires_at,token_consumed_at FROM admin_recovery_requests WHERE reference_no=?",
    refNo,
  );
  const expected = req ? await sign(pilot.env.MW_PEPPER, `adrec-tok:${req.id}:${req.reference_no}:${req.owner}:${token}`) : "";
  if (!req || req.status !== "approved" || req.token_consumed_at || !(req.token_expires_at > now) || !req.token_hash || !equal(expected, req.token_hash)) {
    await pilot.recordAuthFailure(bucket);
    check(false, "Recovery reference or token is invalid or expired.", 401);
  }

  const targetHash = await sign(pilot.env.MW_PEPPER, "email:" + newEmail);
  let otp;
  try {
    otp = await validateOtpForRedemption(pilot, {
      owner: req.owner,
      role: req.role,
      action: "admin_recovery_email",
      targetHash,
      code: q.code,
      now,
    });
  } catch (err) {
    await pilot.recordAuthFailure(bucket);
    throw err;
  }

  const acct = await pilot.first("SELECT id,role,rev,profile FROM accounts WHERE id=?", req.owner);
  check(acct, "Account unavailable.", 404);
  const profile = JSON.parse(acct.profile || "{}");

  const prevEmailRow = await readEmailRow(pilot, acct.id);
  let previousEmail = null;
  if (prevEmailRow?.verified && prevEmailRow.email_encrypted) {
    try {
      previousEmail = await openField(pilot.env.MW_MEDIA, EMAIL_DOMAIN, acct.id, prevEmailRow.email_encrypted);
    } catch {}
  }

  const newSalt = id();
  const newVerifier = await verify(q.password, newSalt, pilot.env.MW_PEPPER);
  const sealedEmail = await sealField(pilot.env.MW_MEDIA, EMAIL_DOMAIN, acct.id, newEmail);
  const maskedNew = maskEmail(newEmail);

  pilot.actor = acct.id;
  // Atomic transaction: claim admin token, claim OTP, set verified email, reset password, revoke all sessions.
  pilot.guard("SELECT 1 FROM admin_recovery_requests WHERE id=? AND status='approved' AND token_consumed_at IS NULL AND token_expires_at>?", req.id, now);
  pilot.guard("SELECT 1 FROM email_otps WHERE id=? AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at>?", otp.id, now);
  pilot.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?", acct.id, acct.rev);

  pilot.add(
    "UPDATE admin_recovery_requests SET status='completed',token_consumed_at=?,completed_at=?,updated_at=?,token_hash=NULL WHERE id=? AND token_consumed_at IS NULL",
    now,
    now,
    now,
    req.id,
  );
  pilot.add("UPDATE email_otps SET consumed_at=? WHERE id=? AND consumed_at IS NULL", now, otp.id);
  pilot.add(
    `INSERT INTO account_emails(owner,email_hash,email_encrypted,masked_email,verified,verified_at,pending_email_hash,pending_email_encrypted,pending_masked_email,security_notify,updated_at)
     VALUES(?,?,?,?,1,?,NULL,NULL,NULL,1,?)
     ON CONFLICT(owner) DO UPDATE SET
       email_hash=excluded.email_hash,email_encrypted=excluded.email_encrypted,masked_email=excluded.masked_email,
       verified=1,verified_at=excluded.verified_at,pending_email_hash=NULL,pending_email_encrypted=NULL,pending_masked_email=NULL,updated_at=excluded.updated_at`,
    acct.id,
    targetHash,
    sealedEmail,
    maskedNew,
    now,
    now,
  );
  pilot.add("UPDATE accounts SET salt=?,verifier=?,rev=rev+1 WHERE id=?", newSalt, newVerifier, acct.id);
  pilot.add("DELETE FROM sessions WHERE owner=?", acct.id);
  pilot.add("DELETE FROM session_meta WHERE owner=?", acct.id);
  pilot.add("DELETE FROM alert_devices WHERE owner=?", acct.id);
  pilot.clearAuthFailures(bucket);
  await recordLoginActivity(pilot, acct.id, "admin_recovery_completed", { method: "admin_token+email_otp", userAgent, ip, now });
  notify(pilot, acct.id, "security", acct.id, "Account recovery completed", `Your verified email (${maskedNew}) and password were updated.`, null, now + DAY, `adrec-done-${req.id}`);
  pilot.audit("adminRecoveryComplete", req.id, { referenceNo: req.reference_no });
  await pilot.commit();

  const deviceLabel = parseDeviceLabel(userAgent);
  if (previousEmail && previousEmail !== newEmail) {
    await sendAccountSecurityEmail(pilot, {
      owner: acct.id,
      role: acct.role,
      name: profile.name || "",
      event: "email_changed_old",
      toOverride: previousEmail,
      deviceLabel,
      detailText: maskedNew,
      critical: true,
      now,
    });
  }
  await sendAccountSecurityEmail(pilot, {
    owner: acct.id,
    role: acct.role,
    name: profile.name || "",
    event: "admin_recovery_completed",
    toOverride: newEmail,
    deviceLabel,
    critical: true,
    now,
  });

  return { completed: true, maskedEmail: maskedNew };
}
