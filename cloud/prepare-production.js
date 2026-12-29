// Run only after the full release checks. Never use the sample Wrangler DB live.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const ROUTING_TABLES = new Set([
  "routing_usage", "routing_provider_state", "routing_jobs", "routing_routes", "routing_abort",
]);
const BASE_TABLES = ["accounts", "rides", "settings"];

function tokens(sql) {
  const parts = sql.match(/--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|[A-Za-z_][A-Za-z_0-9]*|\d+|>=|<=|<>|!=|==|\|\||->>?|[^\s]/g) || [];
  return parts.filter((part) => !part.startsWith("--") && !part.startsWith("/*"))
    .map((part) => /^[A-Za-z_]/.test(part) ? part.toLowerCase() : part);
}

function canonical(sql) {
  const parts = tokens(sql);
  if (parts[1] === "unique" && parts.slice(3, 6).join(" ") === "if not exists") parts.splice(3, 3);
  else if (parts.slice(2, 5).join(" ") === "if not exists") parts.splice(2, 3);
  if (parts.at(-1) === ";") parts.pop();
  return parts.join(" ");
}

export function validateRoutingMigration(sql) {
  if (typeof sql !== "string" || !sql.trim() || Buffer.byteLength(sql) > 32768)
    throw new Error("Routing migration is empty or oversized; refusing deployment.");
  const statements = [];
  let current = [];
  for (const token of tokens(sql)) {
    if (token === ";") {
      if (current.length) statements.push(current);
      current = [];
    } else current.push(token);
  }
  if (current.length) throw new Error("Routing migration has an unterminated statement.");
  const objects = [];
  for (const parts of statements) {
    let type, name, table;
    if (parts.slice(0, 5).join(" ") === "create table if not exists" && ROUTING_TABLES.has(parts[5]) && parts[6] === "(" && parts.at(-1) === ")") {
      type = "table";
      name = table = parts[5];
    } else if (parts.slice(0, 5).join(" ") === "create index if not exists" && /^routing_[a-z_]+$/.test(parts[5]) && parts[6] === "on" && ROUTING_TABLES.has(parts[7]) && parts[8] === "(") {
      type = "index";
      name = parts[5];
      table = parts[7];
    } else throw new Error("Only reviewed, idempotent routing table and index creation is permitted.");
    if (parts.some((token) => ["select", "insert", "update", "delete", "drop", "alter", "attach", "detach", "pragma", "trigger"].includes(token)))
      throw new Error("Routing migration contains an unsupported operation.");
    if (objects.some((object) => object.name === name)) throw new Error("Routing migration repeats an object.");
    objects.push({ type, name, tbl_name: table, sql: parts.join(" ") });
  }
  if (objects.filter((object) => object.type === "table").length !== ROUTING_TABLES.size)
    throw new Error("Routing migration must contain all reviewed routing tables.");
  return objects;
}

export function deploymentTarget(env) {
  const account = env.CLOUDFLARE_ACCOUNT_ID || "";
  const project = env.CF_PROJECT || "";
  const branch = env.CF_BRANCH || "";
  const database = env.CF_DB_ID || "";
  if (!/^[a-fA-F0-9]{32}$/.test(account)) throw new Error("Invalid account ID.");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(project)) throw new Error("Invalid project name.");
  if (!branch || branch.length > 255 || /[\r\n\x00]/.test(branch)) throw new Error("Invalid production branch.");
  if (!/^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$/.test(database)) throw new Error("Invalid expected D1 ID.");
  if (!env.CLOUDFLARE_API_TOKEN) throw new Error("Missing Cloudflare environment secret.");
  return { account, project, branch, database };
}

export function assertProjectTarget(project, target, requireNavigation = false) {
  if (!project || project.name !== target.project || project.production_branch !== target.branch)
    throw new Error("Production project or branch does not match; refusing deployment.");
  const production = project.deployment_configs?.production;
  if (production?.d1_databases?.DB?.id !== target.database)
    throw new Error("Production D1 binding does not match; refusing deployment.");
  if (production?.env_vars?.TOMTOM_API_KEY?.type !== "secret_text")
    throw new Error("Production TOMTOM_API_KEY must be a Cloudflare secret before deployment.");
  for (const name of ["ORS_API_KEY", "GEOAPIFY_API_KEY", "PAYMONGO_SECRET_KEY", "PAYMONGO_WEBHOOK_SECRET", "XENDIT_CALLBACK_TOKEN", "RESEND_API_KEY"]) {
    if (production?.env_vars?.[name] && production.env_vars[name].type !== "secret_text")
      throw new Error(`Production ${name} must be a Cloudflare secret before deployment.`);
  }
  if (requireNavigation) {
    const vars = production?.env_vars || {};
    // This opt-in is an operator attestation, not evidence of a live route by
    // itself. Never set it automatically or publish a map-disabled release.
    if (vars.MW_NAVIGATION_MAP_READY?.type !== "plain_text" ||
        vars.MW_NAVIGATION_MAP_READY.value !== "true" ||
        vars.MW_NAVIGATION_DISABLED?.type === "secret_text" ||
        vars.MW_NAVIGATION_DISABLED?.value === "true" ||
        vars.ROUTING_DISABLED?.type === "secret_text" ||
        vars.ROUTING_DISABLED?.value === "true")
      throw new Error("Navigation release blocked: verify live TomTom map, traffic and routing on the existing free account, then confirm production navigation readiness.");
  }
}

function assertSchema(rows, objects, complete) {
  if (!Array.isArray(rows)) throw new Error("Unable to verify the production schema.");
  for (const name of BASE_TABLES) {
    if (!rows.some((row) => row.type === "table" && row.name === name))
      throw new Error("Expected centralized database tables are missing; refusing migration.");
  }
  for (const expected of objects) {
    const row = rows.find((candidate) => candidate.name === expected.name);
    if (!row && !complete) continue;
    if (!row || row.type !== expected.type || row.tbl_name !== expected.tbl_name || canonical(row.sql || "") !== canonical(expected.sql))
      throw new Error("Routing schema conflicts with the reviewed migration; refusing deployment.");
  }
}

export async function prepareProduction({ env = process.env, migration, hardening = null, revenue = null, safety = null, reviews = null, coverage = null, alerts = null, locationsNav = null, authSecurity = null, scaleIndexes = null, rentals = null, rentalHosts = null, rentalCatalog = null, fetchImpl = fetch, log = console.log, requireNavigation = false }) {
  const target = deploymentTarget(env);
  const objects = [
    ...validateRoutingMigration(migration),
    ...(alerts ? validateTables(alerts,new Set(["alerts","alert_devices","alert_preferences","alert_jobs","alert_pilot"])) : []),
    ...(reviews ? validateTables(reviews,new Set(["driver_reviews"])) : []),
    ...(coverage ? validateTables(coverage,new Set(["service_area"])) : []),
    ...(safety ? validateTables(safety,new Set(["safety_cases"])) : []),
    ...(hardening ? validateHardeningMigration(hardening) : []),
    ...(revenue ? validateRevenueMigration(revenue) : []),
    ...(locationsNav ? validateLocationsNavMigration(locationsNav) : []),
    ...(authSecurity ? validateAuthSecurityMigration(authSecurity) : []),
    ...(scaleIndexes ? validateScaleIndexesMigration(scaleIndexes) : []),
    ...(rentalCatalog ? validateTables(rentalCatalog,new Set(["rental_catalog"])) : []),
    ...(rentalHosts ? validateTables(rentalHosts,new Set(["rental_hosts"])) : []),
    ...(rentals ? validateTables(rentals,new Set(["rental_cars","rental_requests"])) : []),
  ];
  const base = `https://api.cloudflare.com/client/v4/accounts/${target.account}`;
  async function api(path, body) {
    let response;
    try {
      response = await fetchImpl(base + path, {
        method: body ? "POST" : "GET",
        headers: { Authorization: "Bearer " + env.CLOUDFLARE_API_TOKEN, ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(30000),
        redirect: "error",
      });
    } catch {
      throw new Error("Cloudflare verification could not complete; deployment stopped. No automatic migration retry was attempted.");
    }
    if (!response.ok) throw new Error(`Cloudflare verification failed (HTTP ${response.status}); deployment stopped. Check the existing token's Pages and D1 permissions.`);
    let data;
    try { data = await response.json(); } catch { throw new Error("Cloudflare returned an invalid verification response; deployment stopped."); }
    if (data.success !== true) throw new Error("Cloudflare rejected verification or migration; deployment stopped. Inspect the account dashboard privately.");
    return data.result;
  }
  const project = await api(`/pages/projects/${target.project}`);
  assertProjectTarget(project, target, requireNavigation);
  if (alerts && (project.deployment_configs.production.env_vars?.MW_PRODUCTION_MODE?.value === "true" ||
      project.deployment_configs.production.env_vars?.MW_PRODUCTION_MODE?.type === "secret_text"))
    throw Error("The controlled alert pilot requires test payments only.");
  if(alerts)for(const key of ["VAPID_PRIVATE_KEY","VAPID_PUBLIC_KEY","FCM_SERVICE_ACCOUNT","MW_ALERT_CLOCK"])
    if(project.deployment_configs.production.env_vars?.[key]?.type!=="secret_text")throw Error("Missing push secret: "+key);
  const db = await api(`/d1/database/${target.database}`);
  if (db?.uuid !== target.database) throw new Error("D1 database identity does not match; refusing migration.");
  const queryPath = `/d1/database/${target.database}/query`;
  const names = [...BASE_TABLES, ...objects.map((object) => object.name)];
  const query = {
    sql: `SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name IN (${names.map(() => "?").join(",")})`,
    params: names,
  };
  async function schema() {
    const result = await api(queryPath, query);
    if (!Array.isArray(result) || result.length !== 1 || result[0]?.success !== true)
      throw new Error("Production schema query did not complete; refusing migration.");
    return result[0].results;
  }
  const before = await schema();
  assertSchema(before, objects, false);
  const missing = objects.filter((object) => !before.some((row) => row.name === object.name));
  if (missing.length) {
    // D1 executes the reviewed statements as one batch. A transport failure is
    // deliberately not retried: a later reviewed run first inspects the schema.
    const result = await api(queryPath, { sql: missing.map((object) => object.sql + ";").join("\n") });
    if (!Array.isArray(result) || result.length !== missing.length || result.some((row) => row.success !== true))
      throw new Error("Routing migration did not confirm every statement; deployment stopped. Inspect schema before retrying.");
  }
  assertSchema(await schema(), objects, true);
  const digest = createHash("sha256").update([migration,hardening,revenue,safety,reviews,coverage,alerts,locationsNav,authSecurity,scaleIndexes,rentals,rentalHosts,rentalCatalog].filter(Boolean).join("\n")).digest("hex");
  log(`Existing production project, branch and D1 binding verified. Routing${hardening ? " and hardening" : ""} schema ${missing.length ? "added" : "already present"} and verified (${digest}).`);
  return { target, migrationDigest: digest, createdObjects: missing.length };
}

const HARDENING_TABLES = new Set([
  "idempotency_keys", "payment_intents", "payment_webhook_events",
  "routing_v2_usage", "routing_v2_state", "fare_distance_cache",
]);
const LOCATIONS_NAV_TABLES = new Set([
  "location_overrides", "location_suggestions", "location_revisions", "nav_config", "nav_telemetry",
]);
const AUTH_SECURITY_TABLES = new Set([
  "account_emails", "email_otps", "email_usage", "email_delivery_log",
  "passkeys", "webauthn_challenges", "session_meta", "login_activity", "admin_recovery_requests",
]);
const SCALE_INDEX_TABLES = new Set(["accounts", "rides", "audit"]);
const SCALE_INDEX_NAMES = new Set([
  "accounts_online_drivers",
  "accounts_driver_ads",
  "accounts_driver_review_state",
  "rides_active_stage",
  "audit_action_seq",
]);

export function validateRevenueMigration(sql) {
  return validateTables(sql, new Set(["revenue_config","revenue_entries","revenue_offers","revenue_orders"]));
}
export function validateHardeningMigration(sql) {
  return validateTables(sql, HARDENING_TABLES);
}
export function validateLocationsNavMigration(sql) {
  return validateTables(sql, LOCATIONS_NAV_TABLES);
}
export function validateAuthSecurityMigration(sql) {
  return validateTables(sql, AUTH_SECURITY_TABLES);
}
export function validateScaleIndexesMigration(sql) {
  if (typeof sql !== "string" || !sql.trim() || Buffer.byteLength(sql) > 32768)
    throw new Error("Scale index migration is empty or oversized; refusing deployment.");
  const statements = [];
  let current = [];
  for (const token of tokens(sql)) {
    if (token === ";") {
      if (current.length) statements.push(current);
      current = [];
    } else current.push(token);
  }
  if (current.length) throw new Error("Scale index migration has an unterminated statement.");
  const objects = [];
  for (const parts of statements) {
    if (
      parts.slice(0, 5).join(" ") !== "create index if not exists" ||
      !SCALE_INDEX_NAMES.has(parts[5]) ||
      parts[6] !== "on" ||
      !SCALE_INDEX_TABLES.has(parts[7]) ||
      parts[8] !== "("
    )
      throw new Error("Only reviewed, idempotent scale index creation is permitted.");
    if (parts.some((token) => ["select", "insert", "update", "delete", "drop", "alter", "attach", "detach", "pragma", "trigger"].includes(token)))
      throw new Error("Scale index migration contains an unsupported operation.");
    const name = parts[5], table = parts[7];
    if (objects.some((object) => object.name === name)) throw new Error("Scale index migration repeats an object.");
    objects.push({ type: "index", name, tbl_name: table, sql: parts.join(" ") });
  }
  if (objects.length !== SCALE_INDEX_NAMES.size)
    throw new Error("Scale index migration must contain all reviewed scale indexes.");
  return objects;
}
function validateTables(sql, tables) {
  if (typeof sql !== "string" || !sql.trim() || Buffer.byteLength(sql) > 32768)
    throw new Error("Hardening migration is empty or oversized; refusing deployment.");
  const statements = [];
  let current = [];
  for (const token of tokens(sql)) {
    if (token === ";") {
      if (current.length) statements.push(current);
      current = [];
    } else current.push(token);
  }
  if (current.length) throw new Error("Hardening migration has an unterminated statement.");
  const objects = [];
  for (const parts of statements) {
    let type, name, table;
    if (parts.slice(0, 5).join(" ") === "create table if not exists" && tables.has(parts[5]) && parts[6] === "(" && parts.at(-1) === ")") {
      type = "table";
      name = table = parts[5];
    } else if (
      (parts.slice(0, 5).join(" ") === "create index if not exists" && parts[6] === "on" && tables.has(parts[7])) ||
      (parts.slice(0, 6).join(" ") === "create unique index if not exists" && parts[7] === "on" && tables.has(parts[8]))
    ) {
      const unique = parts[1] === "unique";
      type = "index";
      name = unique ? parts[6] : parts[5];
      table = unique ? parts[8] : parts[7];
    } else throw new Error("Only reviewed, idempotent hardening table and index creation is permitted.");
    if (parts.some((token) => ["select", "insert", "update", "delete", "drop", "alter", "attach", "detach", "pragma", "trigger"].includes(token)))
      throw new Error("Hardening migration contains an unsupported operation.");
    if (objects.some((object) => object.name === name)) throw new Error("Hardening migration repeats an object.");
    objects.push({ type, name, tbl_name: table, sql: parts.join(" ") });
  }
  if (objects.filter((object) => object.type === "table").length !== tables.size)
    throw new Error("Hardening migration must contain all reviewed hardening tables.");
  return objects;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "push" || process.env.GITHUB_REF !== "refs/heads/feature/central-pilot" || !/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA || ""))
      throw new Error("Production preparation requires the checked production workflow.");
    const release = JSON.parse(await readFile(new URL("../out/pages/release.json", import.meta.url), "utf8"));
    if (release.revision !== process.env.GITHUB_SHA) throw new Error("Built release does not match the checked commit.");
    const migration = await readFile(new URL("migrations/0002-routing.sql", import.meta.url), "utf8");
    const hardening = await readFile(new URL("migrations/0003-production-hardening.sql", import.meta.url), "utf8");
    // Any release from v0.41 onward contains the navigation migration.
    const [major, minor] = release.version.split(".").map(Number);
    const revenue = await readFile(new URL("migrations/0004-revenue.sql", import.meta.url), "utf8");
    const safety = await readFile(new URL("migrations/0005-safety.sql", import.meta.url), "utf8");
    const reviews = await readFile(new URL("migrations/0006-driver-reviews.sql", import.meta.url), "utf8");
    const coverage = await readFile(new URL("migrations/0007-service-area.sql", import.meta.url), "utf8");
    const alerts = await readFile(new URL("migrations/0008-alerts.sql", import.meta.url), "utf8");
    const locationsNav = await readFile(new URL("migrations/0009-locations-nav.sql", import.meta.url), "utf8");
    const authSecurity = await readFile(new URL("migrations/0010-auth-security.sql", import.meta.url), "utf8");
    const scaleIndexes = await readFile(new URL("migrations/0011-scale-indexes.sql", import.meta.url), "utf8");
    const rentalCatalog = await readFile(new URL("migrations/0014-rental-catalog.sql", import.meta.url), "utf8");
    const rentalHosts = await readFile(new URL("migrations/0013-rental-hosts.sql", import.meta.url), "utf8");
    const rentals = await readFile(new URL("migrations/0012-rentals.sql", import.meta.url), "utf8");
    await prepareProduction({ migration, hardening, revenue, safety, reviews, coverage, alerts, locationsNav, authSecurity, scaleIndexes, rentals, rentalHosts, rentalCatalog, requireNavigation: major > 0 || minor >= 41 });
  } catch (error) {
    // Controlled messages only: never print HTTP response bodies or credentials.
    console.error(error instanceof Error ? error.message : "Production preparation failed.");
    process.exitCode = 1;
  }
}
