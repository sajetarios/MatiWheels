// Final cutover artifact only, after successful owner acceptance of the hosted build.
// Keep recovery on the protected admin host through the existing key and Access MFA.
import { cp, rm, writeFile, readFile } from "node:fs/promises";
import { build } from "esbuild";
import { gzipSync } from "node:zlib";
import { adminOrigin, ownerOrigin } from "./official-owner.js";
const dest = "out/single-admin";
const source = "out/hosted-admin";
const entry = `
  import hosted from "./out/hosted-admin/_worker.js";
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex, nofollow",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
  };
  export default {
    fetch(request, env, ctx) {
      const {origin, pathname} = new URL(request.url);
      if (origin === ${JSON.stringify(ownerOrigin)}) {
        if (["/admin", "/admin/"].includes(pathname) &&
            ["GET", "HEAD"].includes(request.method) &&
            !request.headers.has("Authorization") &&
            !request.headers.has("Proxy-Authorization") &&
            (!request.headers.has("Sec-Fetch-Mode") || request.headers.get("Sec-Fetch-Mode") === "navigate")) {
          return new Response(null, {status:302,headers:{...headers, Location:${JSON.stringify(adminOrigin + "/#")}}});
        }
        return new Response(null,{status:404,headers});
      }
      if (origin === "https://app.matiwheels.com" &&
          (pathname.startsWith("/admin") || pathname.startsWith("/api/owner")))
        return new Response(null,{status:404,headers});
      return hosted.fetch(request, env, ctx);
    }
  };`;
const result = await build({
  stdin: {contents:entry, resolveDir:process.cwd()}, bundle:true,
  format:"esm", minify:true, write:false
});
const worker = result.outputFiles[0].contents;
if (gzipSync(worker).length > 3000000) throw Error("Worker size exceeds release limit");
const allowedStaticExcludes = new Set([
  "/mati/*",
  "/maplibre-5.24.2/*",
  "/static/*",
  "/mati-login.webp",
  "/passenger/passenger-180.png",
  "/passenger/passenger-192.png",
  "/passenger/passenger-512.png",
  "/passenger/pedicab.webp",
  "/passenger/cityride.webp",
  "/driver/driver-180.png",
  "/driver/driver-192.png",
  "/driver/driver-512.png",
]);
const routes = JSON.parse(await readFile(source+"/_routes.json","utf8"));
if (
  routes.include.join() !== "/*" ||
  !Array.isArray(routes.exclude) ||
  routes.exclude.some((rule) => !allowedStaticExcludes.has(rule))
)
  throw Error("Worker must cover all dynamic, HTML, API and admin paths");
await rm(dest,{recursive:true,force:true});
await cp(source,dest,{recursive:true});
await rm(dest+"/admin",{recursive:true,force:true});
await writeFile(dest+"/_worker.js",worker);
