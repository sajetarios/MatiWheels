import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
export const graphPath = new URL("./mati-osm.json.gz", import.meta.url);
export function loadMatiDataset() {
  const bytes = readFileSync(graphPath);
  const dataset = JSON.parse(
    gunzipSync(bytes, { maxOutputLength: 16 * 1024 * 1024 }),
  );
  if (
    dataset.source?.license !== "ODbL-1.0" ||
    dataset.source?.attribution !== "© OpenStreetMap contributors" ||
    !/^[0-9a-f]{64}$/.test(dataset.source?.sha256 || "") ||
    !dataset.source?.url?.startsWith("https://") ||
    !Number.isFinite(Date.parse(dataset.source?.snapshot))
  )
    throw Error("Dataset provenance missing");
  return { dataset, sha256: createHash("sha256").update(bytes).digest("hex") };
}
