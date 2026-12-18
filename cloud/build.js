import { build } from "esbuild";
import { cp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
const output = "out/pages";
await rm(output, { force: true, recursive: true });
await cp("web", output, { recursive: true });
await mkdir(output + "/admin");
await cp("cloud/admin.html", output + "/admin/index.html");
await writeFile(
  output + "/_routes.json",
  JSON.stringify({
    version: 1,
    include: ["/api/*", "/admin/placements"],
    exclude: [],
  }),
);
await writeFile(output + "/_redirects", "/ /passenger/ 302\n");
await writeFile(
  output + "/_headers",
  `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=(self)
/admin/*
  Cache-Control: no-store
  Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
`,
);
await cp("cloud/admin.js", output + "/admin/admin.js");
// Share the pilot's exact application field validation without shipping DOM code.
const source = await readFile("web/pilot.js", "utf8");
const start = source.indexOf("function appSpec("),
  end = source.indexOf("function startEnrollment(");
if (start < 0 || end <= start)
  throw Error("Verify v0.14 validation boundaries");
await build({
  entryPoints: ["cloud/worker.js"],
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
