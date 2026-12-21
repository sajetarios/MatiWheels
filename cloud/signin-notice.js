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
  if (!pilot.trusted || label === "Unknown device") {
    if (values.length) pilot.noticeCookie = cookie("", 0);
    return false;
  }
  // Password changes rotate the salt. Audit sequence numbers distinguish
  // revocations even when two operations share a millisecond.
  const state = await pilot.first(
    `SELECT salt, (SELECT COALESCE(MAX(seq),0) FROM audit WHERE target=?
      AND action IN ('revokeSession','logoutAll','signOut','disable','resetPassword',
        'changePassword','forgotPasswordReset','emailChange','passkeyRevoke')) AS epoch
      FROM accounts WHERE id=?`, owner, owner);
  if (!state?.salt || !Number.isSafeInteger(state.epoch)) return false;
  const mac = until => sign(pepper, JSON.stringify([
    "notice-v1", owner, state.salt, state.epoch, label, until
  ]));
  const match = values.length === 1 && /^(\d{13})\.([a-f0-9]{64})$/.exec(values[0]);
  if (match && +match[1] > now && +match[1] <= now + windowMs &&
      !pilot.recentFailures && equal(match[2], await mac(+match[1]))) return true;
  const until = now + windowMs;
  pilot.noticeCookie = cookie(until + "." + await mac(until), Math.floor(windowMs / 1000));
  return false;
}
