// Optional common deployment when the existing Pages secrets cannot be duplicated.
// Package both freshly built Workers, with no new secret values or network proxy.
import { build } from "esbuild";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { adminOrigin, ownerOrigin } from "./official-owner.js";
const output = "out/hosted-admin";
const read = path => readFile(path,"utf8");
const files = {};
for (const path of ["/", "/alerts.js", "/coverage.js", "/locations.js",
  "/sessions.js", "/appearance.js", "/tariff-preview.js", "/admin/admin.js", "/admin/owner-login.js",
  "/admin/revenue-ui.js", "/admin/simulation.js"]) {
  files[path] = await read("out/admin" + (path === "/" ? "/index.html" : path));
}
const recovery = Array.from((await read("out/official/admin/index.html"))
  .matchAll(/src="(\/static\/[a-f0-9]+\/[a-z-]+\.js)"/g), m=>m[1]);
if (!recovery.length) throw Error("Check recovery dependencies");
const entry = `
  import app from "./out/official/_worker.js";
  import admin from "./out/admin/_worker.js";
  const files = ${JSON.stringify(files)};
  const assets = {
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (!Object.hasOwn(files,path)) return new Response(null,{status:404});
      return new Response(request.method === "HEAD" ? null : files[path], {
        headers: {"Content-Type": (path === "/" ? "text/html" : "application/javascript") + "; charset=utf-8"}
      });
    }
  };
  export default {
    fetch(request,env,ctx) {
      const { origin, pathname } = new URL(request.url);
      if (origin === ${JSON.stringify(adminOrigin)})
        return admin.fetch(request,{...env, ASSETS:assets},ctx);
      if (origin === "https://app.matiwheels.com") {
        if (pathname.startsWith("/api/") || pathname.startsWith("/admin"))
          return app.fetch(request,env,ctx);
        return env.ASSETS.fetch(request);
      }
      if (origin === ${JSON.stringify(ownerOrigin)} && pathname.startsWith("/admin/"))
        return app.fetch(request,env,ctx);
      // The private recovery HTML also loads these shared scripts.
      if (origin === ${JSON.stringify(ownerOrigin)} &&
          ["GET","HEAD"].includes(request.method) &&
          ${JSON.stringify(recovery)}.includes(pathname))
        return env.ASSETS.fetch(request);
      return new Response(null,{status:403,headers:{"Cache-Control":"no-store"}});
    }
  };`;
const {outputFiles} = await build({
  stdin:{contents:entry,resolveDir:process.cwd()}, bundle:true, format:"esm", minify:true, write:false,
});
const worker = outputFiles[0].contents;
if (gzipSync(worker).length > 3_000_000) throw Error("Check Worker size before release");
await rm(output,{force:true,recursive:true});
await cp("out/official",output,{recursive:true});
await writeFile(output+"/_worker.js",worker);
// Public, non-HTML static assets bypass _worker.js so map tiles, MapLibre and
// hashed bundles serve from Pages' free static CDN without consuming Worker quota.
const staticExcludes = [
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
];
await writeFile(
  output + "/_routes.json",
  JSON.stringify({ version: 1, include: ["/*"], exclude: staticExcludes }),
);
