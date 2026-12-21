import { createHash } from "node:crypto";
import { build } from "esbuild";
import { readdir, cp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
const release = JSON.parse(await readFile("release.json", "utf8"));
if (!/^\d+\.\d+$/.test(release.version) || !Number.isSafeInteger(release.androidVersionCode))
  throw Error("Invalid shared release version");
let revision = "local";
try { revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
const devices = process.argv.includes("--device-test");
const official = process.argv.includes('--official');
if (official && devices) throw Error('Cannot combine official and test builds');
const output = official ? "out/official" : devices ? "out/device-test" : "out/pages";
await rm(output, { force: true, recursive: true });
await cp("web", output, { recursive: true });
if (!official && !devices) {
  for (const page of ['passenger/index.html','driver/index.html','join/index.html']) {
    const path = output+'/'+page;
    await writeFile(path,(await readFile(path,'utf8')).replace(/<body[^>]*>/i, '$&<strong role="status">TEST · Fictional data only</strong>'));
  }
}
if (official) {
  for (const file of await readdir(output, {recursive:true})) {
    if (!/\.(js|html|webmanifest)$/.test(file)) continue;
    const path = output+'/'+file;
    let body = (await readFile(path,'utf8')).replaceAll('/api/pilot','/api/app')
      .replaceAll('mw-device-v1','mw-official-device-v1')
      .replaceAll('mw.remember.', 'mw.official.remember.').replaceAll('mw.lastRole','mw.official.lastRole')
      .replaceAll('mwPilot:', 'mwOfficial:')
      .replaceAll('Pilot only · Enter fictional details. Real IDs, photos and uploads are disabled.',
        'Use the secure verification form for driver documents. Paid bookings are unavailable.');
    body=body.replaceAll('<small>Test pilot</small>','<small>Mati City</small>')
      .replaceAll('Controlled booking test only · No paid rides.', 'Paid rides are unavailable.')
    if(file==='auth.js'){
      body+='\n'+await readFile('cloud/official-login.js','utf8')
    }
    if(file.endsWith('index.html'))body=body.replace('<html ', '<html data-official="true" ')
      .replace(/<label id=oldBox hidden>.*?<\/label>/,'<div id=oldBox hidden><input id=previous type=hidden disabled></div>')
      .replace('<button type=button id=linkAccount>Link existing profile</button>','<button type=button id=linkAccount hidden disabled></button>')
    if(file==='alert-worker.js') body = body.replace('self.clients.claim()', 'caches.delete("mw-device-v1").then(()=>self.clients.claim())');
    if(body.includes('matiwheels-pilot.pages.dev')) throw Error('Pilot URL in '+file);
    await writeFile(path,body);
  }
}
const {buildMap}=await import('./build-map.js')
await buildMap(output)
// Load the pinned renderer and CSP worker locally only for eligible active rides.
const renderer = "/maplibre-5.24.2/";
await mkdir(output + renderer);
for (const asset of ["maplibre-gl-csp.js","maplibre-gl-csp-worker.js","maplibre-gl.css","LICENSE.txt"])
  await cp("node_modules/maplibre-gl/dist/" + asset, output + renderer + asset);
await mkdir(output + "/admin");
await cp("cloud/admin.html", output + "/admin/index.html");
await writeFile(output + "/release.json", JSON.stringify({ ...release, revision }) + "\n");
for (const path of ["passenger/index.html", "driver/index.html", "join/index.html", "admin/index.html"]) {
  const file = output + "/" + path;
  let html = (await readFile(file, "utf8"))
    .replace("</title>", '</title><script src="/alerts.js?v=1"></script><style>' + await readFile('web/alerts.css','utf8') + '</style>')
    .replace(/\?v=\d+/g, "?v=" + release.androidVersionCode)
    .replace("</title>", '</title><meta name="matiwheels-release" content="' + release.version + '">')
    .replace('<body>', devices ? '<body><strong role="status">Device test · Synthetic accounts only</strong>' : '<body>')
    .replace("<footer>", '<footer><p class="releaseVersion">MatiWheels v' + release.version + '</p>');
  // Only immutable, content-addressed public assets get a long lifetime.
  for (const [url, name] of html.matchAll(/"\/([a-z-]+\.(?:js|css))\?v=\d+"/g)) {
    const bytes = await readFile(output + "/" + name);
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 24);
    const dir = "/static/" + hash;
    await mkdir(output + dir, { recursive: true });
    await writeFile(output + dir + "/" + name, bytes);
    html = html.replaceAll(url, '"' + dir + '/' + name + '"');
  }
  await writeFile(file, html);
}
await writeFile(
  output + "/_routes.json",
  JSON.stringify({
    version: 1,
    include: devices ? ["/*"] : ["/api/*", "/admin*"],
    exclude: [],
  }),
);
// Serve the unified entry at the root. Keep the old URL and installed app ID valid.
await cp(output + "/passenger/index.html", output + "/index.html");
await writeFile(output + "/_redirects", "/passenger/ / 302\n");
for (const role of ["passenger", "driver"]) {
  const file = output + "/" + role + "/manifest.webmanifest";
  const manifest = JSON.parse(await readFile(file, "utf8"));
  manifest.start_url = "/";
  if (official) { manifest.scope='/'; manifest.id='/'; manifest.name='MatiWheels'; manifest.short_name='MatiWheels'; }
  await writeFile(file, JSON.stringify(manifest) + "\n");
}
if (official) {
  await mkdir(output + "/.well-known", { recursive: true });
  await writeFile(
    output + "/.well-known/assetlinks.json",
    JSON.stringify(
      [
        {
          relation: [
            "delegate_permission/common.handle_all_urls",
            "delegate_permission/common.get_login_creds",
          ],
          target: {
            namespace: "android_app",
            package_name: "ph.matiwheels.pilot.passenger",
            sha256_cert_fingerprints: [
              "7B:F4:E4:7B:E0:DD:B5:68:56:B6:C0:11:99:3F:A9:57:E2:D8:EB:C5:99:36:92:55:69:2C:65:38:BC:B3:26:03",
            ],
          },
        },
      ],
      null,
      2,
    ) + "\n",
  );
}
await writeFile(
  output + "/_headers",
  `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=(self), publickey-credentials-get=(self), publickey-credentials-create=(self)
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tiles.openfreemap.org; connect-src 'self' https://tiles.openfreemap.org; font-src 'self' https://tiles.openfreemap.org; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
/.well-known/assetlinks.json
  Cache-Control: public, max-age=300
/admin/*
  Cache-Control: no-store
  Content-Security-Policy: default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
/static/*
  Cache-Control: public, max-age=31536000, immutable
/driver/manifest.webmanifest
  Cache-Control: no-cache
/passenger/manifest.webmanifest
  Cache-Control: no-cache
/join/
  Cache-Control: no-cache
/alert-worker.js
  Cache-Control: no-cache
/release.json
  Cache-Control: no-store
/
  Cache-Control: no-cache
/passenger/
  Cache-Control: no-cache
/driver/
  Cache-Control: no-cache
`,
);
if(official) {
  await build({entryPoints:["cloud/owner-login.js"],outfile:output+"/admin/owner-login.js",bundle:true,format:"iife",minify:true});
}
await cp("cloud/admin.js", output + "/admin/admin.js");
await cp("cloud/revenue-ui.js", output + "/admin/revenue-ui.js");
// Share the pilot's exact application field validation without shipping DOM code.
const source = await readFile("web/pilot.js", "utf8");
const start = source.indexOf("function appSpec("),
  end = source.indexOf("function startEnrollment(");
if (start < 0 || end <= start)
  throw Error("Verify v0.14 validation boundaries");
await build({
  entryPoints: [devices ? "cloud/device-gate.js" : "cloud/worker.js"],
  define: { __MW_OFFICIAL__: JSON.stringify(official), __MW_DEVICE_TEST__: JSON.stringify(devices) },
  minifySyntax: official,
  outfile: output + "/_worker.js",
  bundle: true,
  format: "esm",
  plugins: [
    {
      name: "application-validator",
      setup(b) {
        b.onResolve({ filter: /^mw-validator$/ }, () => ({
          path: "validator",
          namespace: "mw",
        }));
        b.onLoad({ filter: /.*/, namespace: "mw" }, () => ({
          contents: source.slice(start, end) + "\nexport {checkApplication}",
        }));
      },
    },
  ],
});

// Lazy-loaded by the admin console only. No pilot API client in this bundle.
await build({entryPoints:["cloud/simulation-ui.js"],outfile:output+"/admin/simulation.js",bundle:true,format:"esm"});

if (official && (await readFile(output+'/_worker.js','utf8')).includes('matiwheels-pilot.pages.dev'))
  throw Error('Pilot origin in official backend');
