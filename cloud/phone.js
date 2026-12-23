// Philippine mobile normalization, email validation, password strength checks,
// field-level AES-GCM encryption, and human-readable device labeling.

const encode = (s) => new TextEncoder().encode(s);
const decode = (b) => new TextDecoder().decode(b);

const b64u = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

const fromB64u = (str) =>
  Uint8Array.from(
    atob(str.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );

/**
 * Normalize Philippine mobile numbers consistently to canonical `09XXXXXXXXX`.
 * Accepts: 09171234567, 9171234567, +639171234567, 639171234567, 00639171234567,
 * with spaces, hyphens, parentheses, or dots. Preserves exact compatibility with
 * existing accounts.phone HMACs ("phone:09XXXXXXXXX").
 */
export function normalizePHMobile(raw) {
  if (typeof raw !== "string") return null;
  let cleaned = raw.trim().replace(/[\s().-]+/g, "");
  if (cleaned.startsWith("+")) cleaned = cleaned.slice(1);
  if (cleaned.startsWith("0063")) cleaned = "0" + cleaned.slice(4);
  else if (cleaned.startsWith("6309") && cleaned.length === 13) cleaned = cleaned.slice(2);
  else if (cleaned.startsWith("639") && cleaned.length === 12) cleaned = "0" + cleaned.slice(2);
  else if (cleaned.startsWith("9") && cleaned.length === 10) cleaned = "0" + cleaned;
  return /^09\d{9}$/.test(cleaned) ? cleaned : null;
}

export function formatPHMobile(raw) {
  const canonical = normalizePHMobile(raw);
  if (!canonical) return "";
  return `${canonical.slice(0, 4)} ${canonical.slice(4, 7)} ${canonical.slice(7)}`;
}

export function maskPHMobile(raw) {
  const canonical = normalizePHMobile(raw);
  if (!canonical) return "";
  return `${canonical.slice(0, 4)} ••• ••${canonical.slice(9)}`;
}

const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function normalizeEmail(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254 || /[\r\n\t\s<>,"'\\]/.test(trimmed)) return null;
  if (trimmed.includes("..")) return null;
  const at = trimmed.indexOf("@");
  if (at <= 0 || at !== trimmed.lastIndexOf("@")) return null;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (local.startsWith(".") || local.endsWith(".") || domain.length > 253) return null;
  const tld = domain.slice(domain.lastIndexOf(".") + 1);
  if (tld.length < 2 || !/^[a-z]{2,63}$/.test(tld)) return null;
  return EMAIL_RE.test(trimmed) ? trimmed : null;
}

export function maskEmail(email) {
  const norm = normalizeEmail(email);
  if (!norm) return "";
  const [local, domain] = norm.split("@");
  const visibleStart = local.length <= 2 ? local[0] : local.slice(0, 2);
  const visibleEnd = local.length > 4 ? local.slice(-1) : "";
  const dotIdx = domain.lastIndexOf(".");
  const host = dotIdx > 0 ? domain.slice(0, dotIdx) : domain;
  const tld = dotIdx > 0 ? domain.slice(dotIdx) : "";
  const maskedHost = host.length <= 2 ? host[0] + "*" : host.slice(0, 2) + "***";
  return `${visibleStart}***${visibleEnd}@${maskedHost}${tld}`;
}

const COMMON_WEAK_PATTERNS = [
  /^(.)\1+$/,
  /^(?:0123456789|1234567890|9876543210|abcdefghij|qwertyuiop|password|matiwheels)+$/i,
];

/**
 * Evaluate new passwords against NIST-aligned passphrase strength rules while
 * remaining compatible with MatiWheels' 15–128 character passphrase standard.
 */
export function evaluatePasswordStrength(password, context = {}) {
  if (typeof password !== "string") {
    return { valid: false, score: 0, label: "Too short", error: "Use 15–128 characters." };
  }
  if (password.length < 15 || password.length > 128) {
    return { valid: false, score: 0, label: "Too short", error: "Use 15–128 characters." };
  }
  const trimmed = password.trim();
  if (trimmed.length < 15) {
    return { valid: false, score: 0, label: "Weak", error: "Avoid leading or trailing spaces only. Use at least 15 characters." };
  }
  const compact = trimmed.toLowerCase().replace(/\s+/g, "");
  if (COMMON_WEAK_PATTERNS.some((re) => re.test(compact))) {
    return { valid: false, score: 1, label: "Weak", error: "Choose a less predictable password or passphrase." };
  }
  const uniqueChars = new Set(trimmed).size;
  if (uniqueChars < 5) {
    return { valid: false, score: 1, label: "Weak", error: "Use more varied characters or unrelated words." };
  }
  if (context.phone) {
    const p = normalizePHMobile(context.phone);
    if (p && compact.includes(p)) {
      return { valid: false, score: 1, label: "Weak", error: "Do not include your mobile number in your password." };
    }
  }
  if (context.email) {
    const e = normalizeEmail(context.email);
    const local = e?.split("@")[0];
    if (local && local.length >= 5 && compact.includes(local)) {
      return { valid: false, score: 1, label: "Weak", error: "Do not include your email address in your password." };
    }
  }
  const classes = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /[0-9]/.test(password),
    /[^A-Za-z0-9\s]/.test(password),
    /\s/.test(trimmed),
  ].filter(Boolean).length;
  const words = trimmed.split(/\s+/).filter((w) => w.length >= 2).length;
  let score = 2;
  if (password.length >= 18 || classes >= 3 || words >= 3) score = 3;
  if ((password.length >= 20 && uniqueChars >= 10) || (classes >= 4 && password.length >= 16) || words >= 4) score = 4;
  const label = score >= 4 ? "Strong" : score === 3 ? "Good" : "Fair";
  return { valid: true, score, label, error: "" };
}

/**
 * Generate a cryptographically unbiased 6-digit OTP using rejection sampling.
 */
export function generateNumericOtp(digits = 6) {
  const mod = 10 ** digits;
  const maxUnbiased = Math.floor(0x100000000 / mod) * mod;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < maxUnbiased) {
      return String(buf[0] % mod).padStart(digits, "0");
    }
  }
}

/**
 * Domain-separated AES-GCM encryption for sensitive PII fields (emails, recovery phones).
 */
export async function sealField(mediaSecret, domain, aad, plaintext) {
  const key = await crypto.subtle.importKey(
    "raw",
    await crypto.subtle.digest("SHA-256", encode(domain + ":" + mediaSecret)),
    "AES-GCM",
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encode(aad) },
    key,
    encode(plaintext),
  );
  const combined = new Uint8Array(12 + ct.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ct), 12);
  return b64u(combined);
}

export async function openField(mediaSecret, domain, aad, sealed) {
  const key = await crypto.subtle.importKey(
    "raw",
    await crypto.subtle.digest("SHA-256", encode(domain + ":" + mediaSecret)),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  const bytes = fromB64u(sealed);
  if (bytes.byteLength <= 12) throw new Error("Invalid sealed value");
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: encode(aad) },
    key,
    bytes.slice(12),
  );
  return decode(pt);
}

export function parseDeviceLabel(userAgent) {
  const ua = typeof userAgent === "string" ? userAgent : "";
  if (!ua) return "Unknown device";
  const nativeMatch = ua.match(/\bMatiWheels\/(\d+)\b/);
  let os = "Device";
  if (/iPhone/i.test(ua)) os = "iPhone";
  else if (/iPad/i.test(ua)) os = "iPad";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Macintosh|Mac OS X/i.test(ua)) os = "Mac";
  else if (/Linux/i.test(ua)) os = "Linux";
  if (nativeMatch) return `${os} · MatiWheels App`;
  let browser = "Browser";
  if (/EdgA?|EdgiOS/i.test(ua)) browser = "Edge";
  else if (/CriOS|Chrome/i.test(ua) && !/OPR|Opera/i.test(ua)) browser = "Chrome";
  else if (/FxiOS|Firefox/i.test(ua)) browser = "Firefox";
  else if (/Safari/i.test(ua)) browser = "Safari";
  return `${os} · ${browser}`;
}

export function formatManilaTime(ms = Date.now()) {
  try {
    return (
      new Date(ms).toLocaleString("en-PH", {
        timeZone: "Asia/Manila",
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }) + " PHT"
    );
  } catch {
    return new Date(ms).toISOString();
  }
}
