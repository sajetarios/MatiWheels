import { readFile, stat } from "node:fs/promises";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
const get = (path) => readFile(new URL(path, root), "utf8");
const html = await get("index.html");
const privacy = await get("privacy/index.html");
const css = await get("styles.css");
const js = await get("site.js");
for (const name of ["styles.css","site.js","favicon.svg","_headers","robots.txt","sitemap.xml","assets/car.webp","assets/pedicab.webp","assets/app-icon.png","privacy/index.html","404.html"])
  assert((await stat(new URL(name, root))).isFile(), "missing " + name);
for (const route of ["https://app.matiwheels.com/?signup=1", "https://app.matiwheels.com/driver/?signup=1", "https://app.matiwheels.com/?login=1"])
  assert(html.includes(route), "missing working PWA link " + route);
assert(html.includes("Paid rides and payments are not yet available"), "prelaunch disclosure is required");
assert(!html.includes("grab.com") && !html.includes("Grab®"), "do not use competitor intellectual property");
assert(html.includes('id="main"') && html.includes('href="#main"'), "skip link/landmark required");
assert(html.includes('aria-expanded="false"') && js.includes("Escape"), "accessible mobile nav required");
assert(!/<form\b/i.test(html) && !/<form\b/i.test(privacy), "no unverified contact-data collection");
assert(!/https?:\/\/[^"'\s>]+(?:\.js|\.css)/i.test(html), "no external scripts or styles");
assert(!/<script(?![^>]+src=)/i.test(html), "no inline scripts");
assert(!/style="/i.test(html), "CSP does not permit inline styles");
assert(!/url\(\s*https?:/i.test(css), "no third-party style assets");
assert(!/mailto:/i.test(html + privacy), "avoid unconfigured email addresses");
assert(html.includes('href="#partners"') && html.includes('id="partners"'));
console.log("MatiWheels website smoke tests passed");
assert(!/pilot|testing|ahead of launch|official launch|illustrative service/i.test(html))
assert(html.match(/href="#install" data-android/g)?.length >= 2)
assert(!html.includes('.apk') && html.includes('id="android-status"'))
assert((await get('_headers')).includes('/downloads/MatiWheels.apk'))
assert((await get('_headers')).includes('application/vnd.android.package-archive'))
assert((await get('assets/motorcycle.svg')).includes('viewBox="0 0 184 96"'))
assert(css.includes('#b5d94c') && css.includes('#17191c'))
