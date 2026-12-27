import { sign, equal } from "./security.js";
import { parseDeviceLabel } from "./phone.js";

// This marker is never accepted as a credential. Ordinary logout deletes
// the session, while explicit revocation invalidates all markers for the owner.
export async function recognizeBrowser(pilot, owner, windowMs, now = Date.now()) {
  const label = parseDeviceLabel(pilot.userAgent);
  const pepper = pilot.env.MW_PEPPER;
  const name = "__Host-mw-notice-" + (await sign(pepper, "notice-owner:" + owner)).slice(0, 24);
  const values = (pilot.noticeCookies || "").split(";").map(s => s.trim())
    .filter(s => s.startsWith(name + "=")).map(s => s.slice(name.length + 1));
  const cookie = (value, age) => name + "=" + value +
    "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + age;
  if (label === "Unknown device") {
    if (values.length) pilot.noticeCookie = cookie("", 0);
    return false;
  }
  // Password changes rotate the salt. Audit sequence numbers distinguish
  // revocations even when two operations share a millisecond.
  const state = await pilot.first(
    `SELECT salt, (SELECT COALESCE(MAX(seq),0) FROM audit WHERE target=?
      AND action IN ('revokeSession','logoutAll','signOut','disable','deleteAccount','resetPassword',
        'changePassword','forgotPasswordReset','emailChange','passkeyRevoke')) AS epoch
      FROM accounts WHERE id=?`, owner, owner);
  if (!state?.salt || !Number.isSafeInteger(state.epoch)) return false;
  // Preserve existing v1 trusted markers. The r. form only records that a
  // browser was seen. Neither form can authorize a session or renew it.
  const mac = (until, recognitionOnly) => sign(pepper, JSON.stringify([
    recognitionOnly ? "notice-only-v1" : "notice-v1", owner, state.salt, state.epoch, label, until
  ]));
  const match = values.length === 1 && /^(r\.)?(\d{13})\.([a-f0-9]{64})$/.exec(values[0]);
  const known = !!match && +match[2] > now && +match[2] <= now + windowMs &&
    !pilot.recentFailures && equal(match[3], await mac(+match[2], !!match[1]));
  // A later opt-in can send a trusted-device email without another bell alert.
  const upgrade = known && pilot.trusted && !!match[1];
  if (known && !upgrade && +match[2] - now > windowMs / 4) return true;
  pilot.noticeRenewal = known && !upgrade;
  const until = now + windowMs;
  const prefix = pilot.trusted || (known && !match[1]) ? "" : "r.";
  pilot.noticeCookie = cookie(prefix + until + "." + await mac(until, !pilot.trusted), Math.floor(windowMs / 1000));
  return known;
}
