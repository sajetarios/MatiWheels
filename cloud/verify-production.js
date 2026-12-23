import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export async function verifyProduction({ project, release, fetchImpl = fetch }) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(project || "") || !/^[a-f0-9]{40}$/.test(release?.revision || "") || !/^\d+\.\d+$/.test(release?.version || ""))
    throw new Error("Invalid expected production release.");
  const origin = `https://${project}.pages.dev`;
  const options = { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000) };
  const response = await fetchImpl(origin + "/release.json?revision=" + release.revision, options);
  if (!response.ok) throw new Error("Production release metadata is unavailable.");
  const actual = await response.json();
  if (actual.revision !== release.revision || actual.version !== release.version || actual.androidVersionCode !== release.androidVersionCode)
    throw new Error("Production has not confirmed the checked release.");
  for (const path of ["/", "/driver/"]) {
    const page = await fetchImpl(origin + path, { ...options, signal: AbortSignal.timeout(15000) });
    const html = page.ok ? await page.text() : "";
    if (!page.ok || !html.includes(`name="matiwheels-release" content="${release.version}"`))
      throw new Error("A production role page does not match the checked release.");
    const assets = [...new Set([...html.matchAll(/(?:src|href)="(\/static\/[a-f0-9]+\/[a-z-]+\.(?:js|css))"/g)].map((m) => m[1]))];
    for (const assetPath of assets) {
      const asset = await fetchImpl(origin + assetPath, { ...options, redirect: "manual", signal: AbortSignal.timeout(15000) });
      const loc = asset.headers?.get?.("location") || "";
      if (asset.status !== 200 || loc.includes("cloudflareaccess.com"))
        throw new Error(`Public static asset ${assetPath} is not directly reachable (status ${asset.status}).`);
    }
  }
  return { origin, version: release.version, revision: release.revision };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const release = JSON.parse(await readFile(new URL("../out/pages/release.json", import.meta.url), "utf8"));
  let verified = false;
  // GET requests only. Allow edge publication to settle without replaying writes.
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      const result = await verifyProduction({ project: process.env.CF_PROJECT, release });
      console.log(`Production v${result.version} and both role pages verified at commit ${result.revision}.`);
      verified = true;
      break;
    } catch {
      if (attempt < 11) await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
  if (!verified) {
    console.error("Production publication could not be verified. Inspect the Pages deployment before retrying; no automatic rollback was performed.");
    process.exitCode = 1;
  }
}
