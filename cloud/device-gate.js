// Test build only. No tester credential, cookie or route in the production bundle.
import app from "./worker.js";
import { sign } from "./security.js";

const origin = "https://matiwheels-alert-test.pages.dev";
const cookie = "__Host-mw_device_test";
const week = 7 * 86400;
const headers = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  // Preserve Origin on our own form POST, while withholding referrers off-site.
  "Referrer-Policy": "same-origin",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
};
function locked(native = false, error = "") {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MatiWheels · Private device test</title>
 <style>*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui;color:#fff;background:#101112;display:grid;place-items:center;min-height:100svh}main{width:min(100%,430px);padding:28px}b{color:#ebff68;font-size:24px}input,button{border:0;border-radius:14px;padding:14px;font:inherit;width:100%;margin:8px 0}button{background:#ebff68;color:#111;font-weight:bold}small{color:#ccd1ca}</style>
 <main><b>MatiWheels</b><h1>Private device test</h1><p>Use made-up details only. No real bookings or payments.</p>
 ${error ? '<p role="alert">' + error + "</p>" : ""}
 <form action="/test-access${native ? "?android=1" : ""}" method="post"><label>Tester code<input type="password" name="code" required maxlength="64" autocomplete="off"></label><button>Open test app</button></form>
 <small>Access lasts seven days on this device. Use a dedicated test phone.</small></main></html>`,
    {
      status: error ? 403 : 200,
      headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
    },
  );
}
const deny = () =>
  new Response("Private device test", { status: 403, headers });
async function matches(key, value, expected) {
  const enc = new TextEncoder();
  const hmac = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return (
    /^[a-f0-9]{64}$/.test(expected) &&
    crypto.subtle.verify(
      "HMAC",
      hmac,
      Uint8Array.from(expected.match(/../g), (x) => parseInt(x, 16)),
      enc.encode(value),
    )
  );
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url),
      path = url.pathname,
      key = env.MW_TEST_PASS;
    if (
      url.origin !== origin ||
      env.DB ||
      !env.TEST_DB ||
      env.MW_PRODUCTION_MODE === "true" ||
      path === "/api/v2/webhooks/payment"
    )
      return deny();
    const native = path === "/test-android";
    // A scheduled retry must also pass the normal backend HMAC validation.
    if (
      path === "/api/pilot" &&
      request.method === "POST" &&
      /^Bearer [a-f0-9]{64}$/.test(
        request.headers.get("Authorization") || "",
      ) &&
      Number(request.headers.get("Content-Length") || Infinity) < 128
    ) {
      const body = await request
        .clone()
        .json()
        .catch(() => null);
      if (body?.op === "alertClock") return app.fetch(request, env, ctx);
    }
    if (typeof key !== "string" || key.length < 20 || key.length > 64)
      return deny();
    const now = Math.floor(Date.now() / 1000);
    if (path === "/test-access" && request.method === "POST") {
      const android = url.searchParams.get("android") === "1";
      if (
        request.headers.get("Origin") !== origin ||
        !request.headers
          .get("Content-Type")
          ?.startsWith("application/x-www-form-urlencoded") ||
        Number(request.headers.get("Content-Length") || Infinity) > 1024
      )
        return locked(
          android,
          "This request was blocked. Open the private test site directly and try again.",
        );
      const code = new URLSearchParams(await request.text()).get("code");
      if (
        !code ||
        !(await matches(
          key,
          "tester:" + code,
          await sign(key, "tester:" + key),
        ))
      )
        return locked(android, "Check the code and try again.");
      const token = now + week + "." + crypto.randomUUID();
      return new Response(null, {
        status: 303,
        headers: {
          ...headers,
          Location: android ? "/test-android" : "/",
          "Set-Cookie":
            cookie +
            "=" +
            token +
            "." +
            (await sign(key, "session:" + token)) +
            "; Max-Age=" +
            week +
            "; Secure; HttpOnly; Path=/; SameSite=Strict",
        },
      });
    }
    const raw =
      (request.headers.get("Cookie") || "")
        .split(/;\s*/)
        .find((x) => x.startsWith(cookie + "="))
        ?.slice(cookie.length + 1) || "";
    const [expires, nonce, proof, extra] = raw.split(".");
    if (
      extra !== undefined ||
      !nonce ||
      !(Number(expires) > now && Number(expires) <= now + week) ||
      !(await matches(key, "session:" + expires + "." + nonce, proof || ""))
    ) {
      return request.method === "GET" &&
        (native ||
          path === "/" ||
          request.headers.get("Sec-Fetch-Mode") === "navigate")
        ? locked(native)
        : deny();
    }
    if (native) return new Response("Test device confirmed", { headers });
    const result = await app.fetch(request, env, ctx);
    const response = new Response(result.body, result);
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  },
};
