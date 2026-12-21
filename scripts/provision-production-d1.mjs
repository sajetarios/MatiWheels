#!/usr/bin/env node
// Provisioning completed in Cloudflare. Only check the reviewed target.
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const uuid = '90795bf4-afd4-4bfb-b9a1-730f14c92f23';
const tables = [
  "accounts",
  "account_recovery",
  "sessions",
  "attempts",
  "rides",
  "links",
  "wallet",
  "media",
  "audit",
  "stale",
  "owners",
  "routing_usage",
  "routing_provider_state",
  "routing_jobs",
  "routing_routes",
  "routing_abort",
  "idempotency_keys",
  "payment_intents",
  "payment_webhook_events",
  "routing_v2_usage",
  "routing_v2_state",
  "fare_distance_cache",
  "revenue_config",
  "revenue_entries",
  "revenue_offers",
  "revenue_orders",
  "safety_cases",
  "driver_reviews",
  "service_area",
  "alert_devices",
  "alerts",
  "alert_preferences",
  "alert_jobs",
  "alert_pilot",
  "location_overrides",
  "location_suggestions",
  "location_revisions",
  "nav_config",
  "nav_telemetry"
];
const sql = `SELECT
 (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*') AS tables_total,
 (SELECT count(*) FROM sqlite_schema WHERE type='index' AND tbl_name NOT GLOB '_cf_*') AS indexes_total,
 (SELECT count(*) FROM settings) AS settings_rows,
 (SELECT environment FROM mw_official_identity) AS marker,
 (SELECT count(*) FROM pragma_foreign_key_check) AS fk_errors,
 (SELECT quick_check FROM pragma_quick_check LIMIT 1) AS integrity_check,
 (SELECT count(*) FROM pragma_foreign_key_list('account_recovery') WHERE "table"='accounts' AND "from"='owner' AND "to"='id' AND on_delete='CASCADE') AS recovery_reference,
 (SELECT count(*) FROM pragma_table_info('account_recovery') WHERE
   (name='owner' AND type='TEXT' AND pk=1) OR
   (name='digest' AND type='TEXT' AND "notnull"=1) OR
   (name='expires' AND type='INTEGER' AND "notnull"=1)) AS recovery_fields,
 ${tables.map(t => '(SELECT count(*) FROM '+t+')').join('+')} AS all_other_rows`;
async function request(query) {
  const url = 'https://api.cloudflare.com/client/v4/accounts/'+encodeURIComponent(account)+'/d1/database/'+uuid;
  const response = await fetch(url+(query?'/query':''), {
    method: query?'POST':'GET', redirect:'error', signal:AbortSignal.timeout(30000),
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body: query?JSON.stringify({sql:query}):undefined
  });
  if (!response.ok) throw Error();
  const data = await response.json();
  if (data.success !== true) throw Error();
  return data.result;
}
try {
  if (!account || !token) throw Error();
  const db = await request();
  if (db.uuid !== uuid || db.name !== 'matiwheels-production') throw Error();
  const [result] = await request(sql);
  const row = result?.results?.[0];
  if (result?.success !== true || row?.tables_total !== 39 || row.indexes_total !== 67 ||
      row.settings_rows !== 1 || row.all_other_rows !== 0) throw Error();
  console.log('Verified pre-launch counts on matiwheels-production. Bindings require separate review.');
} catch {
  console.error('Cannot verify clean pre-launch D1 state. No changes attempted.');
  process.exitCode = 1;
}
