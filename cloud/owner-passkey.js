import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { check, id, sign } from "./security.js";

import { adminOrigin } from "./official-owner.js";
const rpID = "matiwheels.com";
const verification = {
  expectedRPID: rpID,
  expectedOrigin: adminOrigin,
  requireUserVerification: true,
};
const encode = (bytes) => btoa(String.fromCharCode(...bytes));
const decode = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
const fail = "Owner verification failed. Please try again.";
const digest = (p, value, purpose) =>
  sign(
    p.env.MW_PEPPER,
    (p.env.dedicatedAdmin && purpose !== "pair"
      ? "admin-passkey:"
      : "owner-passkey:") + value,
  );
export async function pinned(p) {
  const row = await p.first(
    "SELECT min(target) AS identity FROM audit WHERE action='ownerBootstrap' HAVING count(*)=1",
  );
  check(/^[0-9a-f]{64}$/.test(row?.identity || ""), fail, 403);
  return row.identity;
}
async function issue(p, owner, purpose, value) {
  p.add("DELETE FROM official_owner_challenge WHERE expires<=?", Date.now());
  p.add(
    "INSERT INTO official_owner_challenge VALUES(?,?,?,?)",
    await digest(p, value, purpose),
    purpose,
    owner,
    Date.now() + (purpose === "pair" ? 300000 : 120000),
  );
  await p.commit();
}
async function consume(p, owner, purpose, value) {
  check(
    typeof value === "string" && /^[A-Za-z0-9_-]{32,128}$/.test(value),
    fail,
    403,
  );
  const row = await p.first(
    "DELETE FROM official_owner_challenge WHERE digest=? AND purpose=? AND owner=? AND expires>? RETURNING owner",
    await digest(p, value, purpose),
    purpose,
    owner,
    Date.now(),
  );
  check(row, fail, 403);
}
export async function issuePair(p) {
  const owner = await pinned(p);
  check(
    p.env.officialOwner === owner && (!p.env.ownerGateway || p.env.dedicatedAdmin === true) && p.adminDigest,
    fail,
    403,
  );
  check(
    !(await p.first("SELECT 1 FROM official_owner_key")),
    "A passkey is already registered.",
    409,
  );
  const code = id();
  p.add(
    "DELETE FROM official_owner_challenge WHERE purpose IN ('pair','register')",
  );
  p.audit("ownerPairIssued", "console");
  await issue(p, owner, "pair", code);
  return { code };
}
export async function ownerBegin(p, owner, code) {
  if (code) {
    await consume(p, owner, "pair", code);
    check(!(await p.first("SELECT 1 FROM official_owner_key")), fail, 403);
    const options = await generateRegistrationOptions({
      rpID,
      rpName: "MatiWheels Super Admin",
      userID: new TextEncoder().encode(owner),
      userName: "Super Admin",
      attestationType: "none",
      supportedAlgorithmIDs: [-7],
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        residentKey: "required",
        userVerification: "required",
      },
    });
    await issue(p, owner, "register", options.challenge);
    return options;
  }
  const enrolled = await p.first(
    "SELECT credential FROM official_owner_key WHERE slot=1 AND owner=?",
    owner,
  );
  const options = await generateAuthenticationOptions({
    ...(enrolled ? { allowCredentials: [{ id: enrolled.credential }] } : {}),
    rpID,
    userVerification: "required",
  });
  await issue(p, owner, "login", options.challenge);
  return options;
}
export async function ownerFinish(p, owner, q) {
  const register = q.op === "ownerRegister";
  await consume(p, owner, register ? "register" : "login", q.challenge);
  const response = q.credential;
  const opts = {
    ...verification,
    expectedChallenge: q.challenge,
    response,
  };
  if (register) {
    const result = await verifyRegistrationResponse({
      ...opts,
      supportedAlgorithmIDs: [-7],
    }).catch(() => null);
    check(result?.verified && result.registrationInfo?.userVerified, fail, 403);
    const c = result.registrationInfo.credential;
    p.add(
      "INSERT INTO official_owner_key VALUES(1,?,?,?,?,?)",
      owner,
      c.id,
      encode(c.publicKey),
      c.counter,
      Date.now(),
    );
    p.audit("ownerPasskeyRegistered", "console");
    await p.commit();
    return { registered: true };
  }
  const row = await p.first(
    "SELECT * FROM official_owner_key WHERE slot=1 AND owner=?",
    owner,
  );
  check(row && row.credential === response?.id, fail, 403);
  const result = await verifyAuthenticationResponse({
    ...opts,
    credential: {
      id: row.credential,
      publicKey: decode(row.public_key),
      counter: row.counter,
    },
  }).catch(() => null);
  check(result?.verified && result.authenticationInfo?.userVerified, fail, 403);
  p.guard(
    "SELECT 1 FROM official_owner_key WHERE owner=? AND credential=? AND counter=?",
    owner,
    row.credential,
    row.counter,
  );
  p.add(
    "UPDATE official_owner_key SET counter=? WHERE slot=1",
    result.authenticationInfo.newCounter,
  );
  p.audit("ownerPasskeyVerified", "console");
}
