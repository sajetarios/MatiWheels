// Free-tier Resend transactional email integration with strict hard caps
// below Resend's Free plan quotas (100/day, 3,000/month), branded MatiWheels
// HTML/text templates, zero paid overages, and Super Admin usage monitoring.

import { id } from "./security.js";
import { formatManilaTime } from "./phone.js";

// Verified Resend Free plan limits: 100 emails/day (UTC), 3,000 emails/month (UTC), $0/month.
// Hard MatiWheels caps stay strictly below the free ceiling so zero billing can ever occur.
export const RESEND_FREE_PROVIDER_LIMITS = Object.freeze({
  daily: 100,
  monthly: 3000,
});

export const EMAIL_HARD_LIMITS = Object.freeze({
  daily: 85,
  monthly: 2500,
  warningPercent: 70,
  criticalPercent: 85,
  reservePercent: 95,
});

export const OFFICIAL_SENDER_EMAIL = "security@matiwheels.com";
export const OFFICIAL_SENDER_HEADER = `MatiWheels Security <${OFFICIAL_SENDER_EMAIL}>`;

const RESEND_ENDPOINT = "https://api.resend.com/emails";

export const QUOTA_EXHAUSTED_MESSAGE =
  "Email delivery is temporarily paused because today's free MatiWheels security email limit has been reached. Please try again later, use a saved backup recovery code, or request Super Admin account recovery.";

export const EMAIL_UNCONFIGURED_MESSAGE =
  "Security email delivery is currently being configured. You can continue using your account, use a saved recovery code, or request Super Admin recovery assistance.";

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function utcPeriods(now = Date.now()) {
  const iso = new Date(now).toISOString();
  return { day: iso.slice(0, 10), month: iso.slice(0, 7) };
}

function configuredHardLimits(env) {
  const parseBound = (raw, hardMax, fallback) => {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1) return fallback;
    // Never allow an env var to exceed Resend's free-tier ceiling.
    return Math.min(n, hardMax);
  };
  return {
    daily: parseBound(env?.MW_EMAIL_DAILY_LIMIT, RESEND_FREE_PROVIDER_LIMITS.daily - 1, EMAIL_HARD_LIMITS.daily),
    monthly: parseBound(env?.MW_EMAIL_MONTHLY_LIMIT, RESEND_FREE_PROVIDER_LIMITS.monthly - 10, EMAIL_HARD_LIMITS.monthly),
  };
}

function configuredSender(env) {
  const raw = typeof env?.MW_EMAIL_FROM === "string" ? env.MW_EMAIL_FROM.trim() : "";
  if (raw && /<security@matiwheels\.com>$|^security@matiwheels\.com$/i.test(raw)) {
    return raw.includes("<") ? raw : `MatiWheels Security <${raw}>`;
  }
  return OFFICIAL_SENDER_HEADER;
}

/**
 * Branded, soft-palette MatiWheels security email layout (no neon glow, dark/light legible).
 */
function renderBrandedEmail({ preheader, title, greeting, intro, otpCode, details = [], footerNote }) {
  const logoUrl = "https://app.matiwheels.com/passenger/passenger-192.png";
  const detailRowsHtml = details
    .map(
      ([k, v]) =>
        `<tr><td style="padding:7px 0;color:#555d54;font-size:13px;border-bottom:1px solid #e6eae1;">${escapeHtml(k)}</td><td style="padding:7px 0;color:#17191c;font-size:13px;font-weight:600;text-align:right;border-bottom:1px solid #e6eae1;">${escapeHtml(v)}</td></tr>`,
    )
    .join("");

  const otpHtml = otpCode
    ? `<div style="margin:22px 0;padding:18px 16px;background:#eef4dc;border:1px solid #cfe0a2;border-radius:14px;text-align:center;">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#3d4d16;margin-bottom:8px;">One-Time Verification Code</div>
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;font-weight:800;letter-spacing:0.24em;color:#17191c;line-height:1.2;">${escapeHtml(otpCode)}</div>
        <div style="font-size:12px;color:#4a562a;margin-top:8px;">Expires in 5 minutes · Single use only</div>
      </div>`
    : "";

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#f4f5f1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#17191c;">
  <span style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;">${escapeHtml(preheader)}</span>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f5f1;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#ffffff;border:1px solid #e1e5dc;border-radius:20px;overflow:hidden;">
          <tr>
            <td style="background:#17191c;padding:20px 24px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align:middle;width:44px;">
                    <img src="${logoUrl}" alt="MatiWheels" width="36" height="36" style="display:block;border-radius:9px;border:1px solid #30343a;">
                  </td>
                  <td style="vertical-align:middle;padding-left:10px;">
                    <span style="font-size:21px;font-weight:800;font-style:italic;letter-spacing:-0.03em;color:#f5f6f7;">Mati<span style="color:#b5d94c;">Wheels</span></span>
                    <div style="font-size:11px;color:#aeb4b0;margin-top:1px;">Mati City · Account Security</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:26px 24px 20px;">
              <h1 style="margin:0 0 10px;font-size:21px;line-height:1.25;letter-spacing:-0.02em;color:#17191c;">${escapeHtml(title)}</h1>
              <p style="margin:0 0 12px;font-size:15px;line-height:1.55;color:#2c322d;">${escapeHtml(greeting)}</p>
              <p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#3d443e;">${escapeHtml(intro)}</p>
              ${otpHtml}
              ${detailRowsHtml ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:14px 0 16px;">${detailRowsHtml}</table>` : ""}
              <p style="margin:14px 0 0;font-size:13px;line-height:1.55;color:#555d54;">${escapeHtml(footerNote)}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px;background:#f7f8f4;border-top:1px solid #e6eae1;font-size:12px;line-height:1.5;color:#626a61;">
              Sent by MatiWheels Security (<a href="https://app.matiwheels.com" style="color:#3d5410;text-decoration:none;font-weight:600;">app.matiwheels.com</a>). MatiWheels will never ask for your password or OTP by phone, SMS, or chat.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines = [
    `MatiWheels Account Security — ${title}`,
    "",
    greeting,
    "",
    intro,
    ...(otpCode ? ["", `Verification code: ${otpCode}`, "This code expires in 5 minutes and can only be used once."] : []),
    ...(details.length ? ["", ...details.map(([k, v]) => `${k}: ${v}`)] : []),
    "",
    footerNote,
    "",
    "MatiWheels Security · https://app.matiwheels.com",
    "Never share your password or verification code with anyone.",
  ];

  return { html, text: textLines.join("\n") };
}

export function buildOtpEmail({ action, code, role, name, maskedMobile, now = Date.now() }) {
  const roleLabel = role === "driver" ? "Driver" : "Passenger";
  const displayName = name ? `Hi ${name},` : "Hello,";
  const specs = {
    verify_email: {
      subject: "Verify your MatiWheels email address",
      preheader: "Use this 6-digit code to verify your MatiWheels email address.",
      title: "Verify your email address",
      intro: `Enter this 6-digit verification code in MatiWheels to verify your email for your ${roleLabel} account. A verified email allows you to reset your password securely.`,
      footer: "If you did not request this code, you can safely ignore this message.",
    },
    change_email: {
      subject: "Confirm your new MatiWheels email address",
      preheader: "Confirm your new MatiWheels recovery email address with this 6-digit code.",
      title: "Confirm your new email",
      intro: `Enter this 6-digit code in MatiWheels to confirm this email address as the new verified email for your ${roleLabel} account.`,
      footer: "If you did not request an email change, ignore this message and review your MatiWheels Security settings.",
    },
    password_reset: {
      subject: "MatiWheels password reset code",
      preheader: "Your 6-digit MatiWheels password reset code expires in 5 minutes.",
      title: "Reset your MatiWheels password",
      intro: `We received a password reset request for your MatiWheels ${roleLabel} account. Enter this 6-digit code in the app to create a new password.`,
      footer: "If you did not request a password reset, you can safely ignore this email. Your password will not change without this code.",
    },
    admin_recovery_email: {
      subject: "Complete your MatiWheels account recovery",
      preheader: "Verify your new email address to finish MatiWheels account recovery.",
      title: "Verify your recovery email",
      intro: `Your Super Admin-assisted recovery request for your ${roleLabel} account is ready. Enter this 6-digit code along with your recovery token to verify this email and set a new password.`,
      footer: "If you did not request MatiWheels account recovery, do not share this code and contact MatiWheels support immediately.",
    },
  };
  const spec = specs[action] || specs.verify_email;
  const details = [
    ["Account type", roleLabel],
    ...(maskedMobile ? [["Mobile number", maskedMobile]] : []),
    ["Requested", formatManilaTime(now)],
  ];
  const { html, text } = renderBrandedEmail({
    preheader: spec.preheader,
    title: spec.title,
    greeting: displayName,
    intro: spec.intro,
    otpCode: code,
    details,
    footerNote: spec.footer,
  });
  return { subject: spec.subject, html, text };
}

export function buildSecurityNoticeEmail({ event, role, name, deviceLabel, detailText, now = Date.now() }) {
  const roleLabel = role === "driver" ? "Driver" : "Passenger";
  const displayName = name ? `Hi ${name},` : "Hello,";
  const specs = {
    password_changed: {
      subject: "Your MatiWheels password was changed",
      preheader: "Your MatiWheels password was updated and previous sessions were signed out.",
      title: "Password updated",
      intro: `The password for your MatiWheels ${roleLabel} account was recently changed. Previous login sessions have been signed out to protect your account.`,
      footer: "If you made this change, no further action is needed. If you did not, reset your password immediately or request Super Admin recovery.",
    },
    email_changed_old: {
      subject: "Your MatiWheels email address was changed",
      preheader: "The verified email address on your MatiWheels account was changed.",
      title: "Verified email address changed",
      intro: `The verified email address for your MatiWheels ${roleLabel} account was changed to a new address${detailText ? ` (${detailText})` : ""}. Future recovery codes and security alerts will be sent to the new address.`,
      footer: "If you did not authorize this change, sign in immediately, sign out of all devices, change your password, or contact MatiWheels support.",
    },
    email_changed_new: {
      subject: "Your new MatiWheels email address is verified",
      preheader: "This email address is now verified on your MatiWheels account.",
      title: "New email address verified",
      intro: `This email address is now verified as the recovery and security email for your MatiWheels ${roleLabel} account.`,
      footer: "If you did not authorize this change, contact MatiWheels support immediately.",
    },
    passkey_added: {
      subject: "A new passkey was added to your MatiWheels account",
      preheader: "A Face ID, fingerprint, or device passkey was enrolled on your MatiWheels account.",
      title: "New passkey enrolled",
      intro: `A new passkey (${detailText || "Device passkey"}) was added to your MatiWheels ${roleLabel} account.`,
      footer: "If you did not add this passkey, open Profile → Security & Login to revoke it and change your password.",
    },
    passkey_revoked: {
      subject: "A passkey was removed from your MatiWheels account",
      preheader: "A passkey was revoked from your MatiWheels account.",
      title: "Passkey removed",
      intro: `A passkey (${detailText || "Device passkey"}) was removed from your MatiWheels ${roleLabel} account.`,
      footer: "If you did not make this change, sign out of all devices and update your password.",
    },
    admin_recovery_approved: {
      subject: "MatiWheels Super Admin account recovery approved",
      preheader: "An identity-verified account recovery was approved and active sessions were ended.",
      title: "Account recovery approved",
      intro: `Following identity verification, MatiWheels Super Admin approved an account recovery request (${detailText || "reference on file"}) for your ${roleLabel} account. All active sessions have been signed out.`,
      footer: "If you did not request account recovery, contact MatiWheels support immediately.",
    },
    admin_recovery_completed: {
      subject: "MatiWheels account recovery completed",
      preheader: "Your MatiWheels account recovery is complete and all prior sessions were revoked.",
      title: "Account recovery completed",
      intro: `Your MatiWheels ${roleLabel} account recovery was completed with a new verified email and password. All previous sessions have been signed out.`,
      footer: "If you did not complete this recovery, contact MatiWheels support immediately.",
    },
    trusted_device: {
      subject: "New device trusted on MatiWheels",
      preheader: "A new browser or app can stay signed in.",
      title: "New trusted device",
      intro: `Your ${roleLabel} account can now stay signed in on this device for 30 days, renewed with use.`,
      footer: "If this wasn’t you, open Security & Login, sign out of all devices and change your password.",
    },
    suspicious_attempt: {
      subject: "MatiWheels blocked a sign-in after repeated failed attempts",
      preheader: "Review your account security.",
      title: "Sign-in blocked",
      intro: `A correct password was entered for your ${roleLabel} account after several failed attempts. No session was created.`,
      footer: "If this wasn’t you, change your password immediately. Otherwise use a passkey or account recovery.",
    },
    sessions_revoked: {
      subject: "All devices were signed out of your MatiWheels account",
      preheader: "All active MatiWheels sessions were signed out.",
      title: "Signed out of all devices",
      intro: `All active sessions on your MatiWheels ${roleLabel} account were revoked.`,
      footer: "If you did not request this, change your password from a trusted device.",
    },
  };
  const spec = specs[event] || specs.password_changed;
  const details = [
    ["Account type", roleLabel],
    ["Time", formatManilaTime(now)],
    ...(deviceLabel ? [["Device", deviceLabel]] : []),
  ];
  const { html, text } = renderBrandedEmail({
    preheader: spec.preheader,
    title: spec.title,
    greeting: displayName,
    intro: spec.intro,
    details,
    footerNote: spec.footer,
  });
  return { subject: spec.subject, html, text };
}

/**
 * Atomically check and reserve one email slot strictly beneath Resend's free quota.
 */
async function reserveQuota(db, provider, limits, now) {
  const { day, month } = utcPeriods(now);
  await db.batch([
    db.prepare(
      "INSERT INTO email_usage(provider,kind,period,sent,failed,quota_blocked) VALUES(?, 'day', ?, 0, 0, 0) ON CONFLICT(provider,kind,period) DO NOTHING",
    ).bind(provider, day),
    db.prepare(
      "INSERT INTO email_usage(provider,kind,period,sent,failed,quota_blocked) VALUES(?, 'month', ?, 0, 0, 0) ON CONFLICT(provider,kind,period) DO NOTHING",
    ).bind(provider, month),
  ]);
  const rows = (
    await db
      .prepare(
        "SELECT kind,sent FROM email_usage WHERE provider=? AND ((kind='day' AND period=?) OR (kind='month' AND period=?))",
      )
      .bind(provider, day, month)
      .all()
  ).results;
  const dayUsed = rows.find((r) => r.kind === "day")?.sent ?? 0;
  const monthUsed = rows.find((r) => r.kind === "month")?.sent ?? 0;
  if (dayUsed >= limits.daily || monthUsed >= limits.monthly) {
    await db.batch([
      db.prepare("UPDATE email_usage SET quota_blocked=quota_blocked+1 WHERE provider=? AND kind='day' AND period=?").bind(provider, day),
      db.prepare("UPDATE email_usage SET quota_blocked=quota_blocked+1 WHERE provider=? AND kind='month' AND period=?").bind(provider, month),
    ]);
    return { allowed: false, day, month, dayUsed, monthUsed };
  }
  // Atomic guarded reservation so concurrent Workers cannot overshoot the hard cap.
  try {
    await db.batch([
      db.prepare(
        "INSERT INTO stale SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM email_usage WHERE provider=? AND kind='day' AND period=? AND sent<?)",
      ).bind(provider, day, limits.daily),
      db.prepare(
        "INSERT INTO stale SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM email_usage WHERE provider=? AND kind='month' AND period=? AND sent<?)",
      ).bind(provider, month, limits.monthly),
      db.prepare(
        "UPDATE email_usage SET sent=sent+1 WHERE provider=? AND kind='day' AND period=?",
      ).bind(provider, day),
      db.prepare(
        "UPDATE email_usage SET sent=sent+1 WHERE provider=? AND kind='month' AND period=?",
      ).bind(provider, month),
    ]);
    return { allowed: true, day, month, dayUsed: dayUsed + 1, monthUsed: monthUsed + 1 };
  } catch (e) {
    if (/stale_revision/.test(e?.message || "")) {
      await db.batch([
        db.prepare("UPDATE email_usage SET quota_blocked=quota_blocked+1 WHERE provider=? AND kind='day' AND period=?").bind(provider, day),
        db.prepare("UPDATE email_usage SET quota_blocked=quota_blocked+1 WHERE provider=? AND kind='month' AND period=?").bind(provider, month),
      ]);
      return { allowed: false, day, month, dayUsed, monthUsed };
    }
    throw e;
  }
}

async function logDelivery(db, { provider, kind, owner, status, providerId = null, errorCode = null, now = Date.now() }) {
  try {
    await db
      .prepare(
        "INSERT INTO email_delivery_log(id,provider,kind,owner,status,provider_id,error_code,created_at) VALUES(?,?,?,?,?,?,?,?)",
      )
      .bind(id(), provider, kind, owner || null, status, providerId, errorCode, now)
      .run();
    // Prune older delivery log entries to stay lightweight on D1 free tier.
    await db
      .prepare("DELETE FROM email_delivery_log WHERE created_at<?")
      .bind(now - 32 * 86400000)
      .run();
  } catch {
    // Non-fatal logging failure should not crash an already-completed auth action.
  }
}

/**
 * Send a transactional security email via Resend Free Tier with hard quota caps.
 * Never logs raw recipient email addresses or OTP codes in D1 or console.
 */
export async function sendTransactionalEmail(
  db,
  env,
  { to, subject, html, text, kind, owner = null, idempotencyKey = null, now = Date.now(), fetchImpl = fetch },
) {
  const apiKey = typeof env?.RESEND_API_KEY === "string" ? env.RESEND_API_KEY.trim() : "";
  const testSink = typeof env?.MW_EMAIL_TEST_SINK === "function" ? env.MW_EMAIL_TEST_SINK : null;
  const provider = apiKey ? "resend" : testSink ? "local" : "resend";
  const limits = configuredHardLimits(env);

  if (!apiKey && !testSink) {
    await logDelivery(db, { provider, kind, owner, status: "unconfigured", errorCode: "missing_api_key", now });
    return {
      sent: false,
      unconfigured: true,
      quotaExhausted: false,
      friendlyMessage: EMAIL_UNCONFIGURED_MESSAGE,
    };
  }

  // Optional notices share the same atomic counters with a lower ceiling.
  // Leave the final 15% for codes and critical security events.
  if (kind === "notice_trusted_device") {
    for (const period of ["daily", "monthly"])
      limits[period] = Math.min(limits[period]-1, Math.ceil(limits[period] * EMAIL_HARD_LIMITS.criticalPercent / 100));
  }
  let reservation;
  try {
    reservation = await reserveQuota(db, provider, limits, now);
  } catch {
    return {
      sent: false,
      quotaExhausted: false,
      friendlyMessage: "Email service is temporarily unavailable. Please try again shortly.",
    };
  }

  if (!reservation.allowed) {
    await logDelivery(db, { provider, kind, owner, status: "quota_blocked", errorCode: "free_quota_cap", now });
    return {
      sent: false,
      quotaExhausted: true,
      friendlyMessage: QUOTA_EXHAUSTED_MESSAGE,
    };
  }

  const from = configuredSender(env);
  if (testSink && !apiKey) {
    try {
      const sinkResult = await testSink({ from, to, subject, html, text, kind, owner, replyTo: OFFICIAL_SENDER_EMAIL });
      const providerId = sinkResult?.id || "local-" + id().slice(0, 12);
      await logDelivery(db, { provider: "local", kind, owner, status: "sent", providerId, now });
      return { sent: true, provider: "local", providerId, quotaExhausted: false };
    } catch (err) {
      await db.batch([
        db.prepare("UPDATE email_usage SET sent=MAX(0,sent-1), failed=failed+1 WHERE provider=? AND kind='day' AND period=?").bind(provider, reservation.day),
        db.prepare("UPDATE email_usage SET sent=MAX(0,sent-1), failed=failed+1 WHERE provider=? AND kind='month' AND period=?").bind(provider, reservation.month),
      ]);
      await logDelivery(db, { provider: "local", kind, owner, status: "failed", errorCode: err?.code || "sink_error", now });
      return { sent: false, quotaExhausted: false, friendlyMessage: "Could not send verification email. Please try again." };
    }
  }

  try {
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    };
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    const response = await fetchImpl(RESEND_ENDPOINT, {
      method: "POST",
      headers,
      body: JSON.stringify({
        from,
        to: [to],
        reply_to: OFFICIAL_SENDER_EMAIL,
        subject,
        html,
        text,
      }),
      // Older Workers runtimes reject "error". Never forward a bearer token to a redirect target.
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    });

    if (response.status >= 300 && response.status < 400) throw new Error("Unexpected Resend redirect");
    const data = await response.json().catch(() => null);
    if (response.ok && data?.id) {
      await logDelivery(db, { provider: "resend", kind, owner, status: "sent", providerId: String(data.id).slice(0, 64), now });
      return { sent: true, provider: "resend", providerId: String(data.id), quotaExhausted: false };
    }

    const errName = String(data?.name || data?.error || `http_${response.status}`).slice(0, 48);
    const isQuota = response.status === 429 && /quota|daily|monthly|limit/i.test(JSON.stringify(data || ""));
    if (isQuota) {
      await db.batch([
        db.prepare("UPDATE email_usage SET sent=MAX(0,sent-1), quota_blocked=quota_blocked+1 WHERE provider='resend' AND kind='day' AND period=?").bind(reservation.day),
        db.prepare("UPDATE email_usage SET sent=MAX(0,sent-1), quota_blocked=quota_blocked+1 WHERE provider='resend' AND kind='month' AND period=?").bind(reservation.month),
      ]);
      await logDelivery(db, { provider: "resend", kind, owner, status: "quota_blocked", errorCode: errName, now });
      return { sent: false, quotaExhausted: true, friendlyMessage: QUOTA_EXHAUSTED_MESSAGE };
    }

    await db.batch([
      db.prepare("UPDATE email_usage SET sent=MAX(0,sent-1), failed=failed+1 WHERE provider='resend' AND kind='day' AND period=?").bind(reservation.day),
      db.prepare("UPDATE email_usage SET sent=MAX(0,sent-1), failed=failed+1 WHERE provider='resend' AND kind='month' AND period=?").bind(reservation.month),
    ]);
    await logDelivery(db, { provider: "resend", kind, owner, status: "failed", errorCode: errName, now });
    return {
      sent: false,
      quotaExhausted: false,
      friendlyMessage: "We could not deliver the verification email right now. Please try again in a moment.",
    };
  } catch {
    await db.batch([
      db.prepare("UPDATE email_usage SET sent=MAX(0,sent-1), failed=failed+1 WHERE provider='resend' AND kind='day' AND period=?").bind(reservation.day),
      db.prepare("UPDATE email_usage SET sent=MAX(0,sent-1), failed=failed+1 WHERE provider='resend' AND kind='month' AND period=?").bind(reservation.month),
    ]);
    await logDelivery(db, { provider: "resend", kind, owner, status: "failed", errorCode: "network_error", now });
    return {
      sent: false,
      quotaExhausted: false,
      friendlyMessage: "We could not reach the email delivery service right now. Please try again shortly.",
    };
  }
}

/**
 * Super Admin email delivery status and free-tier quota telemetry.
 * Never returns API keys, raw recipient emails, or OTP codes.
 */
export async function emailMonitoringReport(db, env, now = Date.now(), { summaryOnly = false } = {}) {
  const { day, month } = utcPeriods(now);
  const limits = configuredHardLimits(env);
  const configured = typeof env?.RESEND_API_KEY === "string" && env.RESEND_API_KEY.trim().length > 0;
  const sender = configuredSender(env);
  try {
    const usageRows = (
      await db
        .prepare(
          "SELECT provider,kind,period,sent,failed,quota_blocked FROM email_usage WHERE (kind='day' AND period=?) OR (kind='month' AND period=?)",
        )
        .bind(day, month)
        .all()
    ).results;
    const sumKind = (kind) =>
      usageRows
        .filter((r) => r.kind === kind)
        .reduce(
          (acc, r) => ({
            sent: acc.sent + (r.sent || 0),
            failed: acc.failed + (r.failed || 0),
            quotaBlocked: acc.quotaBlocked + (r.quota_blocked || 0),
          }),
          { sent: 0, failed: 0, quotaBlocked: 0 },
        );
    const daily = sumKind("day");
    const monthly = sumKind("month");
    if (summaryOnly) return {
      configured,
      daily: { remaining: Math.max(0, limits.daily - daily.sent) },
      monthly: { remaining: Math.max(0, limits.monthly - monthly.sent) },
    };
    const recent = (
      await db
        .prepare(
          "SELECT id,provider,kind,status,provider_id,error_code,created_at FROM email_delivery_log ORDER BY created_at DESC LIMIT 25",
        )
        .all()
    ).results;
    const verifiedEmailsRow = await db
      .prepare("SELECT COUNT(*) AS verified, (SELECT COUNT(*) FROM account_emails WHERE verified=0) AS pending FROM account_emails WHERE verified=1")
      .first();

    const byPurpose = (await db.prepare(
      "SELECT kind,COUNT(*) AS total FROM email_delivery_log WHERE status='sent' AND created_at>=? AND created_at<=? GROUP BY kind ORDER BY total DESC,kind"
    ).bind(Date.parse(month + "-01T00:00:00Z"), now).all()).results;
    const dailyPercent = Math.min(100, Math.floor((daily.sent / limits.daily) * 100));
    const monthlyPercent = Math.min(100, Math.floor((monthly.sent / limits.monthly) * 100));
    const peak = Math.max(dailyPercent, monthlyPercent);
    const threshold = [EMAIL_HARD_LIMITS.reservePercent, EMAIL_HARD_LIMITS.criticalPercent,
      EMAIL_HARD_LIMITS.warningPercent].find(level => peak >= level) || 0;
    const state = !configured
      ? "unconfigured"
      : daily.sent >= limits.daily || monthly.sent >= limits.monthly
        ? "quota_paused"
        : dailyPercent >= EMAIL_HARD_LIMITS.criticalPercent || monthlyPercent >= EMAIL_HARD_LIMITS.criticalPercent
          ? "critical"
          : dailyPercent >= EMAIL_HARD_LIMITS.warningPercent || monthlyPercent >= EMAIL_HARD_LIMITS.warningPercent
            ? "warning"
            : "healthy";

    return {
      provider: "Resend (Free tier · $0/mo)",
      configured,
      sender,
      state, threshold, byPurpose,
      utcDay: day,
      utcMonth: month,
      providerLimits: RESEND_FREE_PROVIDER_LIMITS,
      hardLimits: limits,
      daily: {
        ...daily,
        limit: limits.daily,
        remaining: Math.max(0, limits.daily - daily.sent),
        percent: dailyPercent,
      },
      monthly: {
        ...monthly,
        limit: limits.monthly,
        remaining: Math.max(0, limits.monthly - monthly.sent),
        percent: monthlyPercent,
      },
      verifiedEmails: verifiedEmailsRow?.verified || 0,
      pendingEmails: verifiedEmailsRow?.pending || 0,
      recent,
      generatedAt: now,
    };
  } catch {
    return {
      provider: "Resend (Free tier · $0/mo)",
      configured,
      sender,
      state: "migration_pending",
      utcDay: day,
      utcMonth: month,
      providerLimits: RESEND_FREE_PROVIDER_LIMITS,
      hardLimits: limits,
      daily: { sent: 0, failed: 0, quotaBlocked: 0, limit: limits.daily, remaining: limits.daily, percent: 0 },
      monthly: { sent: 0, failed: 0, quotaBlocked: 0, limit: limits.monthly, remaining: limits.monthly, percent: 0 },
      verifiedEmails: 0,
      pendingEmails: 0,
      recent: [],
      generatedAt: now,
    };
  }
}
