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
    method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const j = await r.json();
  if (!r.ok || !j.success) throw new Error("Cloudflare D1 request failed: HTTP " + r.status + " " + JSON.stringify(j.errors || []));
  return j;
}
try {
  let found;
  // Cloudflare D1 API supports pagination. Limit the search before creating.
  for (let page=1; page<=100; page++) {
    const reply=await call("?page="+page+"&per_page=50");
    const records=reply.result || [];
    found=records.find(x=>x.name===name);
    if (found || records.length<50 || (reply.result_info?.total_pages && page>=reply.result_info.total_pages)) break;
    if (page===100) throw new Error("Too many pages to establish uniqueness; refusing to create a duplicate.");
  }
  if (!found) {
    const created=await call("", "POST", {name});
    found=created.result;
    console.log("Created a new empty production D1 database.");
  } else {
    console.log("Production D1 database already exists. No change made.");
  }
  if (!found?.uuid || found?.name!==name) throw new Error("Unexpected database response.");
  console.log("Database name: "+found.name);
  console.log("Database UUID: "+found.uuid);
  console.log("NOT DEPLOYED: The database is not bound to an application and has no application schema.");
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
