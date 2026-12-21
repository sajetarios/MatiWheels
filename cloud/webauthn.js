// Pure WebCrypto WebAuthn / Passkeys (FIDO2) server implementation for
// Cloudflare Workers & D1. Supports ES256 (-7) and RS256 (-257) authenticators
// (Face ID, Touch ID, Android fingerprint/face, Windows Hello, desktop browsers).
// Never collects, transmits, or stores biometric data or private keys.

import { check, id, sign, equal } from "./security.js";
import { normalizePHMobile, parseDeviceLabel } from "./phone.js";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const OFFICIAL_RP_ID = "app.matiwheels.com";
const OFFICIAL_ORIGIN = "https://app.matiwheels.com";
// SHA-256 base64url of the pinned official MatiWheels signing certificate (android/release.sh).
const OFFICIAL_ANDROID_APK_ORIGIN = "android:apk-key-hash:e_Tke-DdtWhWtsARmT-pV-LY68WZNpJVaSxlOLyzJgM";
const ALLOWED_TRANSPORTS = new Set(["internal", "hybrid", "usb", "nfc", "ble"]);

const encode = (s) => new TextEncoder().encode(s);
const decode = (b) => new TextDecoder().decode(b);

export function b64uEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function b64uDecode(str) {
  check(typeof str === "string" && /^[A-Za-z0-9_-]{1,16384}$/.test(str), "Invalid passkey payload.", 400);
  const pad = str.length % 4 ? "=".repeat(4 - (str.length % 4)) : "";
  const bin = atob(str.replaceAll("-", "+").replaceAll("_", "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesEqual(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) return false;
  if (typeof crypto?.subtle?.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// Compact, strict RFC 8949 CBOR decoder sufficient for WebAuthn attestationObject & COSE_Key.
export function decodeCbor(bytes, startOffset = 0, depth = 0) {
  check(depth < 16 && startOffset < bytes.length, "Malformed CBOR data.", 400);
  let offset = startOffset;
  const initial = bytes[offset++];
  const major = initial >> 5;
  const ai = initial & 0x1f;

  const readUint = () => {
    if (ai < 24) return ai;
    if (ai === 24) {
      check(offset + 1 <= bytes.length, "Truncated CBOR.", 400);
      return bytes[offset++];
    }
    if (ai === 25) {
      check(offset + 2 <= bytes.length, "Truncated CBOR.", 400);
      const v = (bytes[offset] << 8) | bytes[offset + 1];
      offset += 2;
      return v;
    }
    if (ai === 26) {
      check(offset + 4 <= bytes.length, "Truncated CBOR.", 400);
      const v =
        bytes[offset] * 0x1000000 +
        ((bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]);
      offset += 4;
      return v;
    }
    check(false, "Unsupported CBOR length encoding.", 400);
  };

  if (major === 0) return { value: readUint(), offset };
  if (major === 1) return { value: -1 - readUint(), offset };
  if (major === 2) {
    const len = readUint();
    check(offset + len <= bytes.length, "Truncated CBOR byte string.", 400);
    const value = bytes.slice(offset, offset + len);
    return { value, offset: offset + len };
  }
  if (major === 3) {
    const len = readUint();
    check(offset + len <= bytes.length, "Truncated CBOR text string.", 400);
    const value = decode(bytes.slice(offset, offset + len));
    return { value, offset: offset + len };
  }
  if (major === 4) {
    const len = readUint();
    check(len <= 128, "CBOR array too large.", 400);
    const arr = [];
    for (let i = 0; i < len; i++) {
      const item = decodeCbor(bytes, offset, depth + 1);
      arr.push(item.value);
      offset = item.offset;
    }
    return { value: arr, offset };
  }
  if (major === 5) {
    const len = readUint();
    check(len <= 64, "CBOR map too large.", 400);
    const map = new Map();
    for (let i = 0; i < len; i++) {
      const k = decodeCbor(bytes, offset, depth + 1);
      offset = k.offset;
      const v = decodeCbor(bytes, offset, depth + 1);
      offset = v.offset;
      map.set(k.value, v.value);
    }
    return { value: map, offset };
  }
  if (major === 7) {
    if (ai === 20) return { value: false, offset };
    if (ai === 21) return { value: true, offset };
    if (ai === 22 || ai === 23) return { value: null, offset };
  }
  check(false, "Unsupported CBOR type.", 400);
}

/**
 * Strict ASN.1 DER ECDSA signature to IEEE P1363 (64-byte raw r || s) for P-256.
 */
export function derToP1363(der) {
  check(der instanceof Uint8Array && der.length >= 8 && der.length <= 76 && der[0] === 0x30, "Invalid ECDSA signature.", 400);
  let offset = 1;
  let seqLen = der[offset++];
  if (seqLen & 0x80) {
    const count = seqLen & 0x7f;
    check(count === 1 && offset < der.length, "Invalid DER length.", 400);
    seqLen = der[offset++];
    check(seqLen >= 0x80, "Non-canonical DER length.", 400);
  }
  check(offset + seqLen === der.length, "DER sequence length mismatch.", 400);

  const readInt32 = () => {
    check(offset + 2 <= der.length && der[offset++] === 0x02, "Invalid DER integer.", 400);
    const len = der[offset++];
    check(len >= 1 && len <= 33 && offset + len <= der.length, "Invalid ECDSA component length.", 400);
    let slice = der.slice(offset, offset + len);
    offset += len;
    if (slice[0] === 0x00) {
      check(slice.length > 1 && (slice[1] & 0x80) !== 0, "Non-canonical DER integer.", 400);
      slice = slice.slice(1);
    } else {
      check((slice[0] & 0x80) === 0, "Negative DER integer.", 400);
    }
    check(slice.length <= 32, "ECDSA scalar overflow.", 400);
    const padded = new Uint8Array(32);
    padded.set(slice, 32 - slice.length);
    return padded;
  };

  const r = readInt32();
  const s = readInt32();
  check(offset === der.length, "Trailing bytes in DER signature.", 400);
  const out = new Uint8Array(64);
  out.set(r, 0);
  out.set(s, 32);
  return out;
}

export function resolveWebAuthnContext(requestUrl, official) {
  if (official) {
    return {
      rpId: OFFICIAL_RP_ID,
      rpName: "MatiWheels",
      expectedOrigin: OFFICIAL_ORIGIN,
    };
  }
  const parsed = new URL(requestUrl);
  return {
    rpId: parsed.hostname,
    rpName: "MatiWheels",
    expectedOrigin: parsed.origin,
  };
}

function parseAuthenticatorData(authData, requireAttested = false) {
  check(authData instanceof Uint8Array && authData.length >= 37, "Invalid authenticator data.", 400);
  const rpIdHash = authData.slice(0, 32);
  const flags = authData[32];
  const up = (flags & 0x01) !== 0;
  const uv = (flags & 0x04) !== 0;
  const be = (flags & 0x08) !== 0;
  const bs = (flags & 0x10) !== 0;
  const at = (flags & 0x40) !== 0;
  const signCount =
    ((authData[33] << 24) | (authData[34] << 16) | (authData[35] << 8) | authData[36]) >>> 0;

  if (!requireAttested) {
    return { rpIdHash, flags, up, uv, be, bs, at, signCount };
  }
  check(at && authData.length >= 55, "Missing attested credential data.", 400);
  const credIdLen = (authData[53] << 8) | authData[54];
  check(credIdLen >= 1 && credIdLen <= 1024 && 55 + credIdLen < authData.length, "Invalid credential ID length.", 400);
  const credentialId = authData.slice(55, 55 + credIdLen);
  const coseBytes = authData.slice(55 + credIdLen);
  const { value: coseMap } = decodeCbor(coseBytes, 0);
  check(coseMap instanceof Map, "Invalid COSE public key.", 400);

  const kty = coseMap.get(1);
  const alg = coseMap.get(3);
  let jwk;
  if (kty === 2 && alg === -7) {
    const crv = coseMap.get(-1);
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    check(crv === 1 && x instanceof Uint8Array && y instanceof Uint8Array && x.length === 32 && y.length === 32, "Unsupported EC passkey parameters.", 400);
    jwk = { kty: "EC", crv: "P-256", x: b64uEncode(x), y: b64uEncode(y), ext: true };
  } else if (kty === 3 && alg === -257) {
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    check(n instanceof Uint8Array && e instanceof Uint8Array && n.length >= 256 && e.length >= 1 && e.length <= 8, "Unsupported or weak RSA passkey parameters.", 400);
    jwk = { kty: "RSA", n: b64uEncode(n), e: b64uEncode(e), ext: true };
  } else {
    check(false, "Only ES256 and RS256 passkeys are supported.", 400);
  }
  return { rpIdHash, flags, up, uv, be, bs, at, signCount, credentialId, alg, jwk };
}

async function importPasskeyPublicKey(jwk, alg) {
  if (alg === -7) {
    return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  }
  if (alg === -257) {
    return crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  }
  check(false, "Unsupported passkey algorithm.", 400);
}

function allowedApkOrigins(env, official = false) {
  const configured =
    typeof env?.MW_ANDROID_APK_ORIGINS === "string"
      ? env.MW_ANDROID_APK_ORIGINS.split(",")
          .map((s) => s.trim())
          .filter((s) => /^android:apk-key-hash:[A-Za-z0-9_-]{42,44}$/.test(s))
      : [];
  if (official && !configured.includes(OFFICIAL_ANDROID_APK_ORIGIN)) {
    configured.unshift(OFFICIAL_ANDROID_APK_ORIGIN);
  }
  return configured;
}

function parseAndCheckClientData(clientDataB64u, expectedType, expectedChallenge, expectedOrigin, env, official = false) {
  const raw = b64uDecode(clientDataB64u);
  let parsed;
  try {
    parsed = JSON.parse(decode(raw));
  } catch {
    check(false, "Invalid passkey client data.", 400);
  }
  check(parsed && typeof parsed === "object", "Invalid passkey client data.", 400);
  check(parsed.type === expectedType, "Passkey ceremony type mismatch.", 400);
  check(typeof parsed.challenge === "string" && equal(parsed.challenge, expectedChallenge), "Passkey challenge mismatch.", 401);
  const permitted = [expectedOrigin, ...allowedApkOrigins(env, official)];
  check(typeof parsed.origin === "string" && permitted.includes(parsed.origin), "Passkey origin mismatch.", 403);
  check(parsed.crossOrigin !== true, "Cross-origin passkey ceremony denied.", 403);
  return { raw, parsed };
}

export async function beginPasskeyRegistration(pilot, u, requestUrl, official, userAgent) {
  const now = Date.now();
  const ctx = resolveWebAuthnContext(requestUrl, official);
  const existing = await pilot.all(
    "SELECT id,transports FROM passkeys WHERE owner=? AND revoked_at IS NULL",
    u.id,
  );
  check(existing.length < 10, "You can register up to 10 passkeys per account. Remove an old passkey first.", 400);

  const challengeBytes = crypto.getRandomValues(new Uint8Array(32));
  const challenge = b64uEncode(challengeBytes);
  const challengeId = id();

  pilot.add("DELETE FROM webauthn_challenges WHERE expires_at<=?", now);
  pilot.add(
    "INSERT INTO webauthn_challenges(id,challenge,kind,owner,role,rp_id,origin,created_at,expires_at) VALUES(?,?,'register',?,?,?,?,?,?)",
    challengeId,
    challenge,
    u.id,
    u.role,
    ctx.rpId,
    ctx.expectedOrigin,
    now,
    now + CHALLENGE_TTL_MS,
  );
  await pilot.commit();

  const roleLabel = u.role === "driver" ? "Driver" : "Passenger";
  const userName = u.maskedPhone
    ? `${u.maskedPhone} (${roleLabel})`
    : `${u.name} (${roleLabel})`;

  return {
    challengeId,
    suggestedLabel: parseDeviceLabel(userAgent),
    publicKey: {
      challenge,
      rp: { name: ctx.rpName, id: ctx.rpId },
      user: {
        id: b64uEncode(encode(u.id)),
        name: userName,
        displayName: `${u.name} · MatiWheels ${roleLabel}`,
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      timeout: CHALLENGE_TTL_MS,
      attestation: "none",
      authenticatorSelection: {
        residentKey: "required",
        requireResidentKey: true,
        userVerification: "required",
      },
      excludeCredentials: existing.map((row) => ({
        type: "public-key",
        id: row.id,
        transports: (() => {
          try {
            const t = JSON.parse(row.transports);
            return Array.isArray(t) ? t : [];
          } catch {
            return [];
          }
        })(),
      })),
    },
  };
}

export async function completePasskeyRegistration(pilot, u, q, requestUrl, official, userAgent) {
  const now = Date.now();
  check(typeof q.challengeId === "string" && /^[a-f0-9]{32}$/.test(q.challengeId), "Invalid passkey challenge.", 400);
  check(q.credential && typeof q.credential === "object", "Missing passkey response.", 400);
  const { id: credId, response, transports } = q.credential;
  check(typeof credId === "string" && /^[A-Za-z0-9_-]{8,1400}$/.test(credId), "Invalid passkey ID.", 400);
  check(response && typeof response.clientDataJSON === "string" && typeof response.attestationObject === "string", "Incomplete passkey data.", 400);

  const ch = await pilot.first(
    "SELECT id,challenge,rp_id,origin,expires_at,consumed_at FROM webauthn_challenges WHERE id=? AND kind='register' AND owner=? AND role=?",
    q.challengeId,
    u.id,
    u.role,
  );
  check(ch && !ch.consumed_at && ch.expires_at > now, "Passkey setup expired. Please try again.", 400);

  const ctx = resolveWebAuthnContext(requestUrl, official);
  check(ch.rp_id === ctx.rpId && ch.origin === ctx.expectedOrigin, "Passkey origin mismatch.", 403);

  parseAndCheckClientData(response.clientDataJSON, "webauthn.create", ch.challenge, ch.origin, pilot.env, official);

  const attBytes = b64uDecode(response.attestationObject);
  const { value: attObj } = decodeCbor(attBytes, 0);
  check(attObj instanceof Map, "Invalid attestation object.", 400);
  const authData = attObj.get("authData");
  check(authData instanceof Uint8Array, "Missing authenticator data.", 400);

  const parsed = parseAuthenticatorData(authData, true);
  const expectedRpHash = new Uint8Array(await crypto.subtle.digest("SHA-256", encode(ch.rp_id)));
  check(bytesEqual(parsed.rpIdHash, expectedRpHash), "Passkey domain mismatch.", 403);
  check(parsed.up, "User presence was not confirmed.", 401);
  check(parsed.uv, "Biometric or device PIN verification is required for MatiWheels passkeys.", 401);

  const encodedCredId = b64uEncode(parsed.credentialId);
  check(encodedCredId === credId, "Passkey credential ID mismatch.", 400);

  // Confirm the extracted JWK is cryptographically valid in WebCrypto before saving.
  await importPasskeyPublicKey(parsed.jwk, parsed.alg);

  const conflict = await pilot.first("SELECT owner,revoked_at FROM passkeys WHERE id=?", encodedCredId);
  check(!conflict, "This passkey is already registered.", 409);

  const cleanTransports = Array.isArray(transports)
    ? transports.filter((t) => typeof t === "string" && ALLOWED_TRANSPORTS.has(t)).slice(0, 5)
    : [];
  const rawLabel = typeof q.label === "string" ? q.label.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 48) : "";
  const label = rawLabel.length >= 2 ? rawLabel : parseDeviceLabel(userAgent);

  // Atomically consume the challenge and insert the passkey public key.
  pilot.guard("SELECT 1 FROM webauthn_challenges WHERE id=? AND consumed_at IS NULL AND expires_at>?", ch.id, now);
  pilot.add("UPDATE webauthn_challenges SET consumed_at=? WHERE id=? AND consumed_at IS NULL", now, ch.id);
  pilot.add(
    "INSERT INTO passkeys(id,owner,role,public_key_jwk,alg,sign_count,transports,backup_eligible,backup_state,label,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    encodedCredId,
    u.id,
    u.role,
    JSON.stringify(parsed.jwk),
    parsed.alg,
    parsed.signCount,
    JSON.stringify(cleanTransports),
    parsed.be ? 1 : 0,
    parsed.bs ? 1 : 0,
    label,
    now,
  );
  pilot.audit("passkeyAdd", u.id, { alg: parsed.alg, label });
  await pilot.commit();

  return {
    id: encodedCredId,
    label,
    createdAt: now,
    backupEligible: parsed.be,
    backupState: parsed.bs,
    transports: cleanTransports,
  };
}

export async function beginPasskeyAuth(pilot, q, requestUrl, official, ip) {
  const now = Date.now();
  await pilot.throttle(ip);
  const ctx = resolveWebAuthnContext(requestUrl, official);
  const requestedRole = ["passenger", "driver", "auto"].includes(q.role) ? q.role : "auto";
  const choice = ["passenger", "driver"].includes(q.choice) ? q.choice : null;
  const targetRole = choice || (requestedRole !== "auto" ? requestedRole : null);

  let allowCredentials = [];
  if (typeof q.phone === "string" && q.phone.trim()) {
    const number = normalizePHMobile(q.phone);
    if (number) {
      const phoneHash = await sign(pilot.env.MW_PEPPER, "phone:" + number);
      const rows = targetRole
        ? await pilot.all(
            "SELECT p.id,p.transports FROM passkeys p JOIN accounts a ON a.id=p.owner WHERE a.phone=? AND a.role=? AND coalesce(json_extract(a.profile,'$.disabled'),0)=0 AND p.revoked_at IS NULL",
            phoneHash,
            targetRole,
          )
        : await pilot.all(
            "SELECT p.id,p.transports FROM passkeys p JOIN accounts a ON a.id=p.owner WHERE a.phone=? AND coalesce(json_extract(a.profile,'$.disabled'),0)=0 AND p.revoked_at IS NULL",
            phoneHash,
          );
      allowCredentials = rows.map((row) => ({
        type: "public-key",
        id: row.id,
        transports: (() => {
          try {
            const t = JSON.parse(row.transports);
            return Array.isArray(t) ? t : [];
          } catch {
            return [];
          }
        })(),
      }));
    }
  }

  const challengeBytes = crypto.getRandomValues(new Uint8Array(32));
  const challenge = b64uEncode(challengeBytes);
  const challengeId = id();

  pilot.add("DELETE FROM webauthn_challenges WHERE expires_at<=?", now);
  pilot.add(
    "INSERT INTO webauthn_challenges(id,challenge,kind,owner,role,rp_id,origin,created_at,expires_at) VALUES(?,?,'authenticate',NULL,?,?,?,?,?)",
    challengeId,
    challenge,
    targetRole || "auto",
    ctx.rpId,
    ctx.expectedOrigin,
    now,
    now + CHALLENGE_TTL_MS,
  );
  await pilot.commit();

  return {
    challengeId,
    publicKey: {
      challenge,
      rpId: ctx.rpId,
      timeout: CHALLENGE_TTL_MS,
      userVerification: "required",
      ...(allowCredentials.length ? { allowCredentials } : {}),
    },
  };
}

export async function completePasskeyAuth(pilot, q, requestUrl, official, ip) {
  const now = Date.now();
  await pilot.throttle(ip);
  check(typeof q.challengeId === "string" && /^[a-f0-9]{32}$/.test(q.challengeId), "Invalid passkey challenge.", 400);
  check(q.credential && typeof q.credential === "object", "Missing passkey assertion.", 400);
  const { id: credId, response } = q.credential;
  check(typeof credId === "string" && /^[A-Za-z0-9_-]{8,1400}$/.test(credId), "Invalid passkey ID.", 400);
  check(
    response &&
      typeof response.clientDataJSON === "string" &&
      typeof response.authenticatorData === "string" &&
      typeof response.signature === "string",
    "Incomplete passkey assertion.",
    400,
  );

  const ch = await pilot.first(
    "SELECT id,challenge,role,rp_id,origin,expires_at,consumed_at FROM webauthn_challenges WHERE id=? AND kind='authenticate'",
    q.challengeId,
  );
  check(ch && !ch.consumed_at && ch.expires_at > now, "Passkey sign-in expired. Please try again.", 401);

  const ctx = resolveWebAuthnContext(requestUrl, official);
  check(ch.rp_id === ctx.rpId && ch.origin === ctx.expectedOrigin, "Passkey origin mismatch.", 403);

  const { raw: clientDataRaw } = parseAndCheckClientData(
    response.clientDataJSON,
    "webauthn.get",
    ch.challenge,
    ch.origin,
    pilot.env,
    official,
  );

  const authDataBytes = b64uDecode(response.authenticatorData);
  const parsed = parseAuthenticatorData(authDataBytes, false);
  const expectedRpHash = new Uint8Array(await crypto.subtle.digest("SHA-256", encode(ch.rp_id)));
  check(bytesEqual(parsed.rpIdHash, expectedRpHash), "Passkey domain mismatch.", 403);
  check(parsed.up, "User presence was not confirmed.", 401);
  check(parsed.uv, "Biometric or device verification is required.", 401);

  const passkey = await pilot.first(
    `SELECT p.id,p.owner,p.role,p.public_key_jwk,p.alg,p.sign_count,p.label,p.revoked_at,
            a.rev,a.phone,json_extract(a.profile,'$.disabled') AS disabled
     FROM passkeys p JOIN accounts a ON a.id=p.owner
     WHERE p.id=?`,
    credId,
  );
  check(passkey && !passkey.revoked_at, "Passkey is not recognized or has been revoked.", 401);
  check(!passkey.disabled, "Account suspended. Contact MatiWheels support.", 403);

  const requestedChoice = ["passenger", "driver"].includes(q.choice)
    ? q.choice
    : ["passenger", "driver"].includes(ch.role)
      ? ch.role
      : null;
  if (requestedChoice) {
    check(passkey.role === requestedChoice, "Selected passkey belongs to a different account type.", 401);
  }

  // Clone / replay counter check: synced passkeys may report signCount === 0 continuously,
  // but any non-zero stored or reported counter MUST strictly advance.
  if (passkey.sign_count > 0 || parsed.signCount > 0) {
    check(parsed.signCount > passkey.sign_count, "Passkey counter verification failed. Sign in with password and review your passkeys.", 401);
  }

  const clientDataHash = new Uint8Array(await crypto.subtle.digest("SHA-256", clientDataRaw));
  const signedData = new Uint8Array(authDataBytes.length + clientDataHash.length);
  signedData.set(authDataBytes, 0);
  signedData.set(clientDataHash, authDataBytes.length);

  const jwk = JSON.parse(passkey.public_key_jwk);
  const pubKey = await importPasskeyPublicKey(jwk, passkey.alg);
  const sigBytes = b64uDecode(response.signature);

  let verified = false;
  if (passkey.alg === -7) {
    const p1363 = derToP1363(sigBytes);
    verified = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pubKey, p1363, signedData);
  } else if (passkey.alg === -257) {
    verified = await crypto.subtle.verify({ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, pubKey, sigBytes, signedData);
  }
  check(verified, "Passkey signature verification failed.", 401);

  // Atomically consume the challenge, update sign_count, and verify account rev.
  pilot.guard("SELECT 1 FROM webauthn_challenges WHERE id=? AND consumed_at IS NULL AND expires_at>?", ch.id, now);
  pilot.guard("SELECT 1 FROM passkeys WHERE id=? AND revoked_at IS NULL AND sign_count=?", passkey.id, passkey.sign_count);
  pilot.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?", passkey.owner, passkey.rev);
  pilot.add("UPDATE webauthn_challenges SET consumed_at=? WHERE id=? AND consumed_at IS NULL", now, ch.id);
  pilot.add("UPDATE passkeys SET sign_count=?,last_used_at=? WHERE id=?", parsed.signCount, now, passkey.id);

  // Check if user has a peer role account on the same phone (for seamless switchMode proof if verified).
  return {
    account: { id: passkey.owner, role: passkey.role, rev: passkey.rev, phone: passkey.phone },
    passkeyLabel: passkey.label,
  };
}

export async function listPasskeys(pilot, owner) {
  const rows = await pilot.all(
    "SELECT id,label,alg,transports,backup_eligible,backup_state,created_at,last_used_at FROM passkeys WHERE owner=? AND revoked_at IS NULL ORDER BY created_at DESC",
    owner,
  );
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    alg: r.alg === -7 ? "ES256" : "RS256",
    transports: (() => {
      try {
        return JSON.parse(r.transports);
      } catch {
        return [];
      }
    })(),
    synced: !!r.backup_state,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at || null,
  }));
}

export async function renamePasskey(pilot, owner, passkeyId, rawLabel) {
  check(typeof passkeyId === "string" && passkeyId.length >= 8 && passkeyId.length <= 1400, "Invalid passkey.", 400);
  const label = typeof rawLabel === "string" ? rawLabel.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 48) : "";
  check(label.length >= 2, "Enter a passkey name (2–48 characters).", 400);
  const existing = await pilot.first("SELECT id FROM passkeys WHERE id=? AND owner=? AND revoked_at IS NULL", passkeyId, owner);
  check(existing, "Passkey not found.", 404);
  pilot.add("UPDATE passkeys SET label=? WHERE id=? AND owner=?", label, passkeyId, owner);
  pilot.audit("passkeyRename", owner, { label });
  await pilot.commit();
  return { id: passkeyId, label };
}

export async function revokePasskey(pilot, owner, passkeyId) {
  const now = Date.now();
  check(typeof passkeyId === "string" && passkeyId.length >= 8 && passkeyId.length <= 1400, "Invalid passkey.", 400);
  const existing = await pilot.first("SELECT id,label FROM passkeys WHERE id=? AND owner=? AND revoked_at IS NULL", passkeyId, owner);
  check(existing, "Passkey not found.", 404);
  pilot.add("UPDATE passkeys SET revoked_at=? WHERE id=? AND owner=?", now, passkeyId, owner);
  pilot.audit("passkeyRevoke", owner, { label: existing.label });
  await pilot.commit();
  return { revoked: true, id: passkeyId, label: existing.label };
}
