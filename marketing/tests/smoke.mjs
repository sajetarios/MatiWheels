import { readFile, stat } from "node:fs/promises";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
const get = (path) => readFile(new URL(path, root), "utf8");
const html = await get("index.html");
const privacy = await get("privacy/index.html");
const terms = await get("terms/index.html");
const support = await get("support/index.html");
const delPage = await get("delete-account/index.html");
const css = await get("styles.css");
const js = await get("site.js");
for (const name of ["styles.css","site.js","favicon.svg","_headers","robots.txt","sitemap.xml","assets/car.webp","assets/pedicab.webp","assets/app-icon.png","privacy/index.html","terms/index.html","support/index.html","delete-account/index.html","404.html"])
  assert((await stat(new URL(name, root))).isFile(), "missing " + name);
for (const route of ["https://app.matiwheels.com/?signup=1", "https://app.matiwheels.com/driver/?signup=1", "https://app.matiwheels.com/?login=1"])
  assert(html.includes(route), "missing working PWA link " + route);
assert(html.includes("Paid rides and payments are not yet available"), "prelaunch disclosure is required");
assert(!html.includes("grab.com") && !html.includes("Grab®"), "do not use competitor intellectual property");
assert(html.includes('id="main"') && html.includes('href="#main"'), "skip link/landmark required");
assert(html.includes('aria-expanded="false"') && js.includes("Escape"), "accessible mobile nav required");
for (const doc of [html, privacy, terms, support, delPage]) {
  assert(!/<form\b/i.test(doc), "no unverified contact-data collection");
  assert(!/mailto:/i.test(doc), "avoid unconfigured email addresses");
  assert(!/style="/i.test(doc), "CSP does not permit inline styles");
  assert(!/<script(?![^>]+src=)/i.test(doc), "no inline scripts");
}
assert(!/https?:\/\/[^"'\s>]+(?:\.js|\.css)/i.test(html), "no external scripts or styles");
assert(!/url\(\s*https?:/i.test(css), "no third-party style assets");
assert(delPage.includes("https://app.matiwheels.com/?delete-account=1") && delPage.includes("https://app.matiwheels.com/driver/?delete-account=1"), "delete-account page must link direct passenger and driver deletion routes");
assert(privacy.includes("Republic Act No. 10173") && privacy.includes("/delete-account/"), "privacy policy must include RA 10173 and deletion link");
for (const legalRoute of ["/privacy/", "/terms/", "/support/", "/delete-account/"]) {
  assert(html.includes(`href="${legalRoute}"`), "footer missing " + legalRoute);
  assert((await get("sitemap.xml")).includes("https://matiwheels.com" + legalRoute), "sitemap missing " + legalRoute);
}
assert(html.includes('href="#partners"') && html.includes('id="partners"'));
console.log("MatiWheels website smoke tests passed");
assert(!/pilot|testing|ahead of launch|official launch|illustrative service/i.test(html))
assert(html.match(/href="#install" data-android/g)?.length >= 2)
assert(!html.includes('.apk') && html.includes('id="android-status"'))
assert((await get('_headers')).includes('/downloads/MatiWheels.apk'))
assert((await get('_headers')).includes('application/vnd.android.package-archive'))
assert((await get('assets/motorcycle.svg')).includes('viewBox="0 0 184 96"'))
assert(css.includes('#b5d94c') && css.includes('#17191c'))

// Verify the actual packaging entry point as well as the source HTML.
const { mkdtemp, rm, writeFile } = await import('node:fs/promises')
const { join } = await import('node:path')
const { tmpdir } = await import('node:os')
const { fileURLToPath } = await import('node:url')
const { spawnSync } = await import('node:child_process')
const dir = await mkdtemp(join(tmpdir(), 'mw-distribution-'))
try {
  const script = fileURLToPath(new URL('tests/package.py', root))
  const archive = join(dir, 'site.zip')
  const candidate = join(dir,'unapproved.apk')
  await writeFile(candidate, 'invalid')
  const run = (...args) => spawnSync('python', [script, ...args], {encoding:'utf8'})
  assert.equal(run(candidate, archive).status, 1, 'unapproved binary must be refused')
  const pin = await get('android-release.json').catch(error=>{
    if(error.code!=='ENOENT')throw error
    return null
  })
  if (pin===null) {
    const result=run(archive)
    assert.equal(result.status,0,result.stderr)
    const files=spawnSync('unzip',['-Z1',archive],{encoding:'utf8'})
    assert.equal(files.status,0)
    assert(files.stdout.includes('index.html') && !/downloads\/|\.apk/i.test(files.stdout))
  } else {
    const info=JSON.parse(pin)
    assert(Number.isSafeInteger(info.code) && info.code>=59 && /^[0-9a-f]{64}$/.test(info.sha256))
    assert.notEqual(info.sha256,'6e02680c38c0a72b186ed4de722e665a6150e14246e40bea70beae83a88cb5ce')
    assert.notEqual(run(archive).status,0)
  }
} finally {await rm(dir,{force:true,recursive:true})}
await import('./rate-sync.mjs')
const guides = [...html.matchAll(/class="trip-card" href="(\/[^"]+\/)"[^>]*>\s*<img src="([^"]+)"/g)];
assert.equal(new Set(guides.map(m=>m[1])).size,10);
for (const [,route,image] of guides) {
  assert((await get(route.slice(1)+"index.html")).includes('class="shore" src="'+image+'"'));
  assert((await get("sitemap.xml")).includes("https://matiwheels.com"+route));
}

assert.equal(guides.length,10);
const titles = new Set(), descriptions = new Set(), articles = new Set();
const routes = new Set(guides.map(m=>m[1]));
const packageSource = await get("tests/package.py");
for (const [,route] of guides) {
  const page = await get(route.slice(1)+"index.html");
  const title = page.match(/<title>([^<]+)<\/title>/)?.[1];
  const description = page.match(/<meta name="description" content="([^"]+)">/)?.[1];
  const article = page.match(/<ol class="route-list">([\s\S]*?)<\/ol>/)?.[1];
  assert(title && description && article && !titles.has(title) && !descriptions.has(description) && !articles.has(article), "unique guide content and metadata: "+route);
  titles.add(title); descriptions.add(description); articles.add(article);
  assert(page.includes('rel="canonical" href="https://matiwheels.com'+route+'"'));
  assert(page.includes('class="guide-sources"'));
  assert(page.includes('Paid rides and payments are not yet available'));
  assert(packageSource.includes('"'+route.slice(1)+'index.html"'));
  assert(!/<img[^>]+src="https?:/i.test(page), "guide image must be local");
  for (const m of page.matchAll(/href="(\/[a-z0-9-]+\/)"/g)) assert(routes.has(m[1]),"Unknown route: "+m[1]);
}

await import("./admin-route.mjs");
