// The audience identifies the dedicated, single-email Access policy. Never
// infer trust from the caller's hostname, email header or unverified JWT.
const issuer = "https://fragrant-wind-ab8e.cloudflareaccess.com";
const audience =
  "f0fc74d6bea362716e1fab658123c6da0f4e6dbc062b9b4b9251800407da5cf9";
export const ownerOrigin = "https://matiwheels-official-app.pages.dev";
const bytes = (part) =>
  Uint8Array.from(atob(part.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );
const parse = (part) => JSON.parse(new TextDecoder().decode(bytes(part)));
let cached;
async function keys() {
  if (cached?.until > Date.now()) return cached.keys;
  const response = await fetch(issuer + "/cdn-cgi/access/certs", {
    redirect: "error",
  });
  if (!response.ok) throw Error("Access keys unavailable");
  const { keys } = await response.json();
  if (!Array.isArray(keys)) throw Error("Invalid key set");
  cached = { keys, until: Date.now() + 300000 };
  return keys;
}
export async function ownerIdentity(request, getKeys = keys) {
  try {
    const token = request.headers.get("Cf-Access-Jwt-Assertion");
    if (
      !token ||
      token.length > 16384 ||
      new URL(request.url).origin !== ownerOrigin
    )
      return null;
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const { alg, kid } = parse(parts[0]);
    if (alg !== "RS256" || !kid) return null;
    const key = (await getKeys()).find((k) => k.kid === kid && k.kty === "RSA");
    if (!key) return null;
    const algorithm = "RSASSA-PKCS1-v1_5";
    const pub = await crypto.subtle.importKey(
      "jwk",
      key,
      { name: algorithm, hash: "SHA-256" },
      false,
      ["verify"],
    );
    const input = new TextEncoder().encode(parts[0] + "." + parts[1]);
    if (!(await crypto.subtle.verify(algorithm, pub, bytes(parts[2]), input)))
      return null;
    const { iss, aud, exp, nbf, iat, type, sub, email } = parse(parts[1]);
    const now = Date.now() / 1000;
    if (
      iss !== issuer ||
      !Array.isArray(aud) ||
      !aud.includes(audience) ||
      type !== "app" ||
      !Number.isSafeInteger(exp) ||
      exp <= now ||
      !Number.isSafeInteger(iat) ||
      iat > now + 30 ||
      (nbf !== undefined && (!Number.isSafeInteger(nbf) || nbf > now)) ||
      typeof email !== "string" ||
      !email.includes("@") ||
      typeof sub !== "string" ||
      !sub
    )
      return null;
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(iss + "|" + sub),
    );
    return Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  } catch {
    return null;
  }
}
