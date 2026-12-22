// Only the separate admin build uses this entry. No network hop to the public app.
import { Pilot } from "./worker.js";
import { adminOrigin, ownerIdentity } from "./official-owner.js";
import { productionBindings } from "./isolation.js";
import { pinned } from "./owner-passkey.js";

const policy = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "same-origin",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy":
    "camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'",
};
const deny = (status) =>
  Response.json(
    { error: "Access unavailable. Sign in again." },
    { status, headers: policy },
  );
const assets = new Set([
  "/",
  "/alerts.js",
  "/locations.js",
  "/coverage.js",
  "/sessions.js",
  "/tariff-preview.js",
  "/admin/admin.js",
  "/admin/owner-login.js",
  "/admin/revenue-ui.js",
  "/admin/simulation.js",
]);

async function handle(request, env, ctx) {
  const url = new URL(request.url),
    h = request.headers;
  if (
    url.origin !== adminOrigin ||
    (h.has("Origin") && h.get("Origin") !== adminOrigin)
  )
    return deny(403);
  const session = url.pathname === "/session";
  const action = session || url.pathname === "/admin/placements";
  if (session && h.has("Authorization")) return deny(403);
  if (!action && !assets.has(url.pathname) && url.pathname !== "/robots.txt")
    return deny(404);
  if (
    action &&
    (request.method !== "POST" ||
      url.search ||
      h.get("Origin") !== adminOrigin ||
      h.get("X-MW-Browser") !== "1" ||
      (h.has("Sec-Fetch-Site") && h.get("Sec-Fetch-Site") !== "same-origin") ||
      h.get("Content-Type")?.split(";")[0] !== "application/json")
  )
    return deny(403);
  if (!action && !["GET", "HEAD"].includes(request.method)) return deny(405);
  const owner = await ownerIdentity(
    request,
    undefined,
    {},
    env.ADMIN_ACCESS_AUD,
  );
  if (!owner) return deny(403);
  const bindings = await productionBindings(env, owner, deny);
  if (bindings instanceof Response) return bindings;
  const p = new Pilot({
    ...bindings,
    ownerGateway: true,
    dedicatedAdmin: true,
    dedicatedSession: session,
  });
  if ((await pinned(p)) !== owner) return deny(403);
  if (!action) {
    if (url.pathname === "/robots.txt")
      return new Response(
        request.method === "HEAD" ? null : "User-agent: *\nDisallow: /\n",
        { headers: policy },
      );
    const file = await env.ASSETS.fetch(
      new Request(url.origin + url.pathname, { method: request.method }),
    );
    const mime = file.headers.get("Content-Type") || "";
    if (
      file.status !== 200 ||
      !(
        url.pathname === "/"
          ? /^text\/html\b/i
          : /^(application|text)\/javascript\b/i
      ).test(mime)
    )
      return deny(404);
    // Only the authenticated owner gets this hint. Never send a credential ID.
    let body = file.body;
    const headers = { ...policy, "Content-Type": mime };
    if (url.pathname === "/" && request.method === "GET") {
      const enrolled = await p.first(
        "SELECT 1 FROM official_owner_key WHERE slot=1 AND owner=?", owner,
      );
      const nonce = crypto.randomUUID().replaceAll("-", "");
      headers["Content-Security-Policy"] = policy["Content-Security-Policy"].replace(
        "script-src 'self'", "script-src 'self' 'nonce-" + nonce + "'",
      );
      body = (await file.text()).replaceAll("MW_REQUEST_NONCE", nonce).replace(
        '<form id="adminLogin">',
        '<form id="adminLogin" data-passkey="' + (enrolled ? "ready" : "none") + '">',
      );
    }
    return new Response(body, { headers });
  }
  p.ctx = ctx;
  p.official = p.publicReview = p.roadFares = true;
  p.requestUrl = request.url;
  p.userAgent = h.get("User-Agent") || "";
  const result = await p.route(request, "/admin/placements");
  if (result instanceof Response) return deny(503);
  const response = Response.json(result, { headers: policy });
  for (const value of p.cookies) response.headers.append("Set-Cookie", value);
  return response;
}
export default {
  async fetch(request, env, ctx) {
    try {
      return await handle(request, env, ctx);
    } catch (error) {
      if (
        error instanceof Response &&
        error.status >= 400 &&
        error.status < 500
      )
        return new Response(error.body, {
          status: error.status,
          headers: { ...policy, "Content-Type": "application/json" },
        });
      return deny(503);
    }
  },
};
