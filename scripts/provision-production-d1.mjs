#!/usr/bin/env node
/**
 * Non-destructive Cloudflare D1 production database provisioning.
 * No credentials, records, or pilot database bindings are copied.
 * Requires CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.
 * This script ONLY creates/locates a D1 database; it does not bind or deploy
 * the current hosted backend, whose configuration is not in this repository.
 */
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const name = "matiwheels-production";
if (!account || !token) {
  console.error("Missing Cloudflare account ID or API token; no changes made.");
  process.exit(2);
}
const base = "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(account) + "/d1/database";
async function call(path, method="GET", body) {
  const r = await fetch(base + path, {
    redirect: "error", method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const j = await r.json();
  if (!r.ok || !j.success) throw new Error("Cloudflare D1 request failed: HTTP " + r.status);
  return j;
}
try {
  let found;
  // Cloudflare D1 API supports pagination. Limit the search before creating.
  for (let page=1; page<=100; page++) {
    const reply=await call("?page="+page+"&per_page=50");
    const records=reply.result;
    if (!Array.isArray(records)) throw new Error("Invalid inventory.");
    found=records.find(x=>x.name===name);
    if (found || (reply.result_info?.total_pages != null ? page>=reply.result_info.total_pages : records.length<50)) break;
    if (page===100) throw new Error("Too many pages to establish uniqueness; refusing to create a duplicate.");
  }
  if (!found) {
    const created=await call("", "POST", {name});
    found=created.result;

  } else {
    console.log("Production D1 database already exists. No change made.");
  }
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(found?.uuid) || found?.name!==name) throw new Error("Unexpected database response.");
  const check = await call("/"+found.uuid+"/query", "POST", {
    sql: "SELECT COUNT(*) AS objects FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND name <> '_cf_KV'"
  });
  const result = check.result?.[0];
  if (result?.success !== true || result.results?.[0]?.objects !== 0)
    throw new Error("Cannot certify a blank database. Stop for independent review.");
  console.log("Verified blank D1 schema. Bindings have not been checked.");
  console.log("Database name: "+found.name);
  console.log("Database UUID: "+found.uuid);
  console.log("NOT DEPLOYED: No bindings or schema changes performed.");
} catch (error) {
  console.error(error.message.startsWith("Cannot certify") ? error.message : "D1 provisioning or validation failed. Verify inventory before retrying.");
  process.exit(1);
}
