// Package only owner assets. The Worker must intercept every path including /static.
import { build } from "esbuild";
import { mkdir, rm, readFile, writeFile, copyFile } from "node:fs/promises";
const out = "out/admin";
await rm(out, { recursive: true, force: true });
await mkdir(out + "/admin", { recursive: true });
const read = (path) => readFile(path, "utf8");
const html = (await read("cloud/admin.html"))
  .replace("<!-- MW_PORTAL_THEME -->", "<style>" + (await read("web/portal-theme.css")) + "</style>")
  .replace("Pilot operations", "MatiWheels operations")
  .replace(
    "</title>",
    '</title><meta name="robots" content="noindex,nofollow"><script src="/alerts.js"></script><style>' +
      (await read("web/alerts.css")) +
      "</style>",
  )
  .replace("</html>", '<script src="/admin/owner-login.js"></script></html>');

await writeFile(
  out + "/_routes.json",
  JSON.stringify({ version: 1, include: ["/*"], exclude: [] }),
);
for (const name of [
  "coverage",
  "locations",
  "tariff-preview",
  "alerts",
  "sessions",
  "appearance",
])
  await copyFile("web/" + name + ".js", out + "/" + name + ".js");
for (const name of ["admin", "revenue-ui"])
  await copyFile("cloud/" + name + ".js", out + "/admin/" + name + ".js");
await build({
  entryPoints: ["cloud/owner-login.js"],
  outfile: out + "/admin/owner-login.js",
  bundle: true,
  format: "iife",
  minify: true,
});
await build({
  entryPoints: ["cloud/simulation-ui.js"],
  outfile: out + "/admin/simulation.js",
  bundle: true,
  format: "esm",
});
// Deliver the login in one authenticated response. Block submission until both
// handlers load, including when a browser extension blocks a required script.
let page = html.replace('id="key"', 'id="key" disabled')
  .replace('<button class="primary">Unlock</button>', '<button class="primary" disabled>Unlock</button>')
  .replace("Authorized administrators only.", "Loading secure sign-in… If this stays visible, reload the page.");
for (const [tag, path] of html.matchAll(/<script src="(\/[a-z/-]+\.js)(?:\?[^"]*)?"><\/script>/g)) {
  const source = await read(out + path);
  if (/<\/script/i.test(source)) throw Error("Unsafe inline script");
  page = page.replace(tag, () => '<script nonce="MW_REQUEST_NONCE">' + source + '</script>');
}
if (page.includes('<script src=')) throw Error("Unpackaged sign-in script");
await writeFile(out + "/index.html", page);
const source = await readFile("web/pilot.js", "utf8");
const start = source.indexOf("function appSpec("),
  end = source.indexOf("function startEnrollment(");
if (start < 0 || end <= start)
  throw Error("Verify v0.14 validation boundaries");
await build({
  entryPoints: ["cloud/admin-entry.js"],
  define: { __MW_OFFICIAL__: "true", __MW_DEVICE_TEST__: "false" },
  minifySyntax: true,
  outfile: out + "/_worker.js",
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
