// Prepare a separate, minimal static directory for an authorized secure field preview.
// No deployment, hosting credentials or production build configuration.
import { mkdir, copyFile, writeFile } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { allow, CSP } from "./serve.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
export async function exportFieldPreview(destination) {
  const output = resolve(destination);
  await mkdir(output, { recursive: false }); // refuses existing directories instead of overwriting
  for (const [path] of allow) {
    const file = join(output, path);
    await mkdir(dirname(file), { recursive: true });
    await copyFile(join(root, path), file);
  }
  const entry =
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mati Maps field preview</title><h1>Mati Maps field preview</h1><p>Standalone development test only. <a href="./maps/navigation-lab/">Open Navigation Lab</a></p></html>\n';
  await writeFile(join(output, "index.html"), entry);
  // Header template for compatible static hosts; verify actual responses before testing.
  await writeFile(
    join(output, "_headers"),
    `/*\n  Cache-Control: no-store\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  Content-Security-Policy: ${CSP}\n  Permissions-Policy: geolocation=(self), microphone=(), camera=()\n  Cross-Origin-Resource-Policy: same-origin\n/maps/road-routing/mati-osm.json.gz\n  Content-Type: application/gzip\n/maps/navigation-lab/*.mjs\n  Content-Type: text/javascript; charset=utf-8\n/maps/road-routing/*.mjs\n  Content-Type: text/javascript; charset=utf-8\n`,
  );
  return output;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (!process.argv[2])
    throw Error(
      "Specify a new empty output path: node maps/navigation-lab/export-static.mjs /tmp/mati-field-preview",
    );
  console.log(
    `Protected static preview files prepared at ${await exportFieldPreview(process.argv[2])}; nothing deployed.`,
  );
}
