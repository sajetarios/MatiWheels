// Dynamic location catalog overrides, passenger/driver suggestions, revision
// history/restore, navigation provider policy, and anonymous operational telemetry.
import { check, id, integer } from "./security.js";
import "../web/locations.js";
import "../web/coverage.js";
const json = JSON.stringify;

const DYNAMIC_ID_START = 10000;
const ALLOWED_PROVIDERS = ["tomtom", "valhalla", "ors", "geoapify", "osrm"];
export const DEFAULT_NAV_CONFIG = Object.freeze({
  providerOrder: ["tomtom", "valhalla", "ors", "geoapify", "osrm"],
  fallbackEnabled: true,
  trafficRefreshMovingS: 90,
  trafficRefreshIdleS: 240,
  gpsMaxAccuracyM: 35,
  navMaxAccuracyM: 35,
  datasetVersion: "mati-700-osm-2026-12-20",
  rev: 0,
  updatedAt: 0,
});

const safeStr = (v, max = 140) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";

const normalize = (v) =>
  String(v || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const metres = (a, b) => Math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 110400);

function validPoint(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && globalThis.matiArea.contains([lat, lon]);
}

function parseAliases(input) {
  const list = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[,;\n]/g)
      : [];
  const out = [];
  for (const raw of list) {
    const clean = safeStr(raw, 80);
    if (clean && !out.includes(clean)) out.push(clean);
    if (out.length >= 10) break;
  }
  return out;
}

export async function loadOverrides(db) {
  try {
    const rows = (await db.prepare(
      "SELECT id,name,lat,lon,category,barangay_id,address,aliases_json,source,verified,active,updated_at,rev FROM location_overrides ORDER BY id ASC",
    ).all()).results || [];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      lat: r.lat,
      lon: r.lon,
      category: r.category,
      barangayId: r.barangay_id,
      barangay: globalThis.matiArea.name([r.lat, r.lon]) || "",
      address: r.address || "",
      aliases: (() => { try { return JSON.parse(r.aliases_json || "[]"); } catch { return []; } })(),
      source: r.source || "admin",
      verified: r.verified === 1,
      active: r.active === 1,
      updatedAt: r.updated_at || 0,
      rev: r.rev || 1,
    }));
  } catch {
    return [];
  }
}

export async function resolveLocationPoint(db, locId) {
  const num = Number(locId);
  if (!Number.isInteger(num) || num < 0) return null;
  try {
    const ov = await db.prepare(
      "SELECT id,name,lat,lon,category,active FROM location_overrides WHERE id=?",
    ).bind(num).first();
    if (ov) {
      if (ov.active !== 1) return null;
      return { id: ov.id, name: ov.name, point: [ov.lat, ov.lon], category: ov.category, dynamic: num >= globalThis.matiLocations.length };
    }
  } catch {}
  const row = globalThis.matiLocations[num];
  if (!row) return null;
  return { id: num, name: row[0], point: [row[1], row[2]], category: row[3] || "Landmark", dynamic: false };
}

export async function loadNavConfig(db) {
  try {
    const row = await db.prepare("SELECT * FROM nav_config WHERE id=1").first();
    if (!row) return { ...DEFAULT_NAV_CONFIG };
    const parsedOrder = (() => { try { return JSON.parse(row.provider_order_json); } catch { return null; } })();
    const providerOrder = Array.isArray(parsedOrder) && parsedOrder.length && parsedOrder.every((p) => ALLOWED_PROVIDERS.includes(p))
      ? [...new Set(parsedOrder)]
      : [...DEFAULT_NAV_CONFIG.providerOrder];
    return {
      providerOrder,
      fallbackEnabled: row.fallback_enabled !== 0,
      trafficRefreshMovingS: integer(row.traffic_refresh_moving_s, 30, 300) ? row.traffic_refresh_moving_s : 90,
      trafficRefreshIdleS: integer(row.traffic_refresh_idle_s, 60, 600) ? row.traffic_refresh_idle_s : 240,
      gpsMaxAccuracyM: integer(row.gps_max_accuracy_m, 15, 100) ? row.gps_max_accuracy_m : 35,
      navMaxAccuracyM: integer(row.nav_max_accuracy_m, 15, 100) ? row.nav_max_accuracy_m : 35,
      datasetVersion: safeStr(row.dataset_version, 64) || DEFAULT_NAV_CONFIG.datasetVersion,
      rev: row.rev || 1,
      updatedAt: row.updated_at || 0,
    };
  } catch {
    return { ...DEFAULT_NAV_CONFIG };
  }
}

export async function recordNavTelemetry(db, metric, bucket, now = Date.now()) {
  try {
    const day = new Date(now).toISOString().slice(0, 10);
    await db.prepare(
      `INSERT INTO nav_telemetry(day,metric,bucket,count) VALUES(?,?,?,1)
       ON CONFLICT(day,metric,bucket) DO UPDATE SET count=count+1`,
    ).bind(day, safeStr(metric, 32), safeStr(bucket, 48)).run();
  } catch {}
}

export async function loadNavTelemetry(db, now = Date.now()) {
  const empty = { days: 7, gps: {}, routingFailures: {}, traffic: {}, updatedAt: now };
  try {
    const since = new Date(now - 7 * 86400000).toISOString().slice(0, 10);
    const rows = (await db.prepare(
      "SELECT metric,bucket,SUM(count) AS total FROM nav_telemetry WHERE day>=? GROUP BY metric,bucket",
    ).bind(since).all()).results || [];
    for (const r of rows) {
      if (r.metric === "gps") empty.gps[r.bucket] = r.total;
      else if (r.metric === "route_fail") empty.routingFailures[r.bucket] = r.total;
      else if (r.metric === "traffic") empty.traffic[r.bucket] = r.total;
    }
    return empty;
  } catch {
    return empty;
  }
}

export function scanLocationQuality(overrides = []) {
  const ovMap = new Map(overrides.map((o) => [o.id, o]));
  const combined = [];
  globalThis.matiLocations.forEach(([name, lat, lon, category], idx) => {
    const ov = ovMap.get(idx);
    if (ov && !ov.active) return;
    combined.push({
      id: idx,
      name: ov?.name || name,
      lat: ov?.lat ?? lat,
      lon: ov?.lon ?? lon,
      category: ov?.category || category || "Landmark",
      verified: ov ? ov.verified : true,
      source: ov?.source || "osm-static",
    });
  });
  for (const ov of overrides) {
    if (ov.id >= globalThis.matiLocations.length && ov.active) {
      combined.push({
        id: ov.id, name: ov.name, lat: ov.lat, lon: ov.lon,
        category: ov.category, verified: ov.verified, source: ov.source,
      });
    }
  }
  const byBarangay = new Map(globalThis.matiArea.barangays().map((b) => [b.id, { id: b.id, name: b.name, count: 0, verified: 0 }]));
  const outside = [];
  const duplicates = [];
  const seenByNorm = new Map();
  for (const item of combined) {
    const bid = globalThis.matiArea.locate([item.lat, item.lon]);
    if (bid === null) {
      outside.push({ id: item.id, name: item.name, lat: item.lat, lon: item.lon, issue: "Outside Mati City boundary" });
    } else {
      const b = byBarangay.get(bid);
      if (b) { b.count++; if (item.verified) b.verified++; }
    }
    const baseNorm = normalize(item.name.split(" · ")[0]);
    const list = seenByNorm.get(baseNorm) || [];
    for (const prev of list) {
      const dist = Math.round(metres([item.lat, item.lon], [prev.lat, prev.lon]));
      if (dist <= 60 && prev.category === item.category) {
        duplicates.push({
          a: { id: prev.id, name: prev.name, lat: prev.lat, lon: prev.lon },
          b: { id: item.id, name: item.name, lat: item.lat, lon: item.lon },
          distanceMeters: dist,
          category: item.category,
        });
      }
    }
    list.push(item);
    seenByNorm.set(baseNorm, list);
  }
  return {
    staticCount: globalThis.matiLocations.length,
    activeCount: combined.length,
    overrideCount: overrides.length,
    deactivatedCount: overrides.filter((o) => !o.active).length,
    unverifiedCount: combined.filter((c) => !c.verified).length,
    barangayCounts: Array.from(byBarangay.values()).sort((a, b) => a.name.localeCompare(b.name)),
    duplicates: duplicates.slice(0, 50),
    outside: outside.slice(0, 50),
  };
}

export async function publicLocationsDelta(db) {
  const [overrides, navConfig] = await Promise.all([loadOverrides(db), loadNavConfig(db)]);
  return {
    staticCount: globalThis.matiLocations.length,
    datasetVersion: navConfig.datasetVersion,
    updatedAt: Math.max(navConfig.updatedAt || 0, ...overrides.map((o) => o.updatedAt || 0), 0),
    overrides: overrides.map((o) => ({
      id: o.id, name: o.name, lat: o.lat, lon: o.lon, category: o.category,
      barangayId: o.barangayId, address: o.address, aliases: o.aliases,
      verified: o.verified, active: o.active,
    })),
  };
}

export async function adminLocationsReport(db) {
  const [overrides, navConfig, navTelemetry] = await Promise.all([
    loadOverrides(db),
    loadNavConfig(db),
    loadNavTelemetry(db),
  ]);
  let suggestions = [], revisions = [];
  try {
    suggestions = ((await db.prepare(
      "SELECT id,role,name,lat,lon,category,barangay_id,address,note,status,reviewed_at,review_note,created_at FROM location_suggestions ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC LIMIT 80",
    ).all()).results || []).map((r) => ({
      id: r.id, role: r.role, name: r.name, lat: r.lat, lon: r.lon, category: r.category,
      barangayId: r.barangay_id, barangay: globalThis.matiArea.name([r.lat, r.lon]) || "",
      address: r.address, note: r.note, status: r.status,
      reviewedAt: r.reviewed_at, reviewNote: r.review_note, createdAt: r.created_at,
    }));
  } catch {}
  try {
    revisions = ((await db.prepare(
      "SELECT id,kind,summary,actor,created_at FROM location_revisions ORDER BY created_at DESC LIMIT 40",
    ).all()).results || []).map((r) => ({
      id: r.id, kind: r.kind, summary: r.summary, actor: r.actor, createdAt: r.created_at,
    }));
  } catch {}
  const quality = scanLocationQuality(overrides);
  return {
    locationsCatalog: {
      ...quality,
      overrides: overrides.slice(0, 200),
      datasetVersion: navConfig.datasetVersion,
    },
    locationSuggestions: suggestions,
    locationRevisions: revisions,
    navConfig,
    navTelemetry,
  };
}

async function saveRevision(pilot, kind, summary, snapshot) {
  const revId = id();
  pilot.add(
    "INSERT INTO location_revisions(id,kind,summary,snapshot_json,actor,created_at) VALUES(?,?,?,?,?,?)",
    revId, kind, safeStr(summary, 180), json(snapshot), pilot.actor || "admin", Date.now(),
  );
  return revId;
}

export async function submitLocationSuggestion(pilot, u, q) {
  const name = safeStr(q.name, 100);
  const category = safeStr(q.category || "Landmark", 48) || "Landmark";
  const address = safeStr(q.address || "", 140);
  const note = safeStr(q.note || "", 200);
  const lat = Number(q.lat), lon = Number(q.lon);
  check(name.length >= 2, "Enter a location name.");
  check(validPoint(lat, lon), "Select coordinates inside Mati City.");
  const barangayId = globalThis.matiArea.locate([lat, lon]);
  const now = Date.now();
  const recent = await pilot.first(
    "SELECT count(*) AS n FROM location_suggestions WHERE submitted_by=? AND created_at>?",
    u.id, now - 86400000,
  ).catch(() => ({ n: 0 }));
  check((recent?.n || 0) < 10, "Daily location suggestion limit reached. Try again tomorrow.");
  const sugId = id();
  pilot.add(
    "INSERT INTO location_suggestions(id,submitted_by,role,name,lat,lon,category,barangay_id,address,note,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?)",
    sugId, u.id, u.role, name, +lat.toFixed(6), +lon.toFixed(6), category, barangayId, address, note, now,
  );
  pilot.audit("suggestLocation", sugId, { barangayId, category });
  await pilot.commit();
  return { ok: true, id: sugId, barangay: globalThis.matiArea.name([lat, lon]) };
}

export async function handleAdminLocationOp(pilot, q) {
  const { op } = q;
  const now = Date.now();

  if (op === "saveLocation") {
    const name = safeStr(q.name, 110);
    const category = safeStr(q.category || "Landmark", 48) || "Landmark";
    const address = safeStr(q.address || "", 160);
    const aliases = parseAliases(q.aliases);
    const lat = Number(q.lat), lon = Number(q.lon);
    const verified = q.verified === false ? 0 : 1;
    const active = q.active === false ? 0 : 1;
    check(name.length >= 2, "Enter a valid location name (at least 2 characters).");
    check(validPoint(lat, lon), "Coordinates must be inside Mati City's 26 barangays.");
    const barangayId = globalThis.matiArea.locate([lat, lon]);
    const currentOverrides = await loadOverrides(pilot.db);
    let targetId;
    if (q.locId != null && q.locId !== "") {
      targetId = Number(q.locId);
      check(Number.isInteger(targetId) && targetId >= 0, "Invalid location ID.");
    } else {
      const maxDyn = currentOverrides.reduce((m, o) => Math.max(m, o.id), DYNAMIC_ID_START - 1);
      targetId = Math.max(DYNAMIC_ID_START, maxDyn + 1);
    }
    await saveRevision(pilot, "locations", `${q.locId != null && q.locId !== "" ? "Updated" : "Added"} location #${targetId}: ${name}`, { overrides: currentOverrides });
    pilot.add(
      `INSERT INTO location_overrides(id,name,lat,lon,category,barangay_id,address,aliases_json,source,verified,active,updated_at,rev)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name,lat=excluded.lat,lon=excluded.lon,category=excluded.category,
       barangay_id=excluded.barangay_id,address=excluded.address,aliases_json=excluded.aliases_json,
       verified=excluded.verified,active=excluded.active,updated_at=excluded.updated_at,rev=location_overrides.rev+1`,
      targetId, name, +lat.toFixed(6), +lon.toFixed(6), category, barangayId, address, json(aliases),
      safeStr(q.source || "admin", 32) || "admin", verified, active, now,
    );
    pilot.audit("saveLocation", String(targetId), { name, barangayId, active: active === 1, verified: verified === 1 });
    await pilot.commit();
    return pilot.report();
  }

  if (op === "toggleLocation" || op === "verifyLocation") {
    const targetId = Number(q.locId);
    check(Number.isInteger(targetId) && targetId >= 0, "Invalid location ID.");
    const currentOverrides = await loadOverrides(pilot.db);
    const existingOv = currentOverrides.find((o) => o.id === targetId);
    const baseRow = globalThis.matiLocations[targetId];
    check(existingOv || baseRow, "Location not found.");
    const name = existingOv?.name || baseRow[0];
    const lat = existingOv?.lat ?? baseRow[1];
    const lon = existingOv?.lon ?? baseRow[2];
    const category = existingOv?.category || baseRow[3] || "Landmark";
    const barangayId = globalThis.matiArea.locate([lat, lon]) || 1102509005;
    const address = existingOv?.address || "";
    const aliases = existingOv?.aliases || [];
    const verified = op === "verifyLocation" ? (q.verified ? 1 : 0) : (existingOv ? (existingOv.verified ? 1 : 0) : 1);
    const active = op === "toggleLocation" ? (q.active ? 1 : 0) : (existingOv ? (existingOv.active ? 1 : 0) : 1);
    await saveRevision(pilot, "locations", `${op === "verifyLocation" ? (verified ? "Verified" : "Unverified") : (active ? "Activated" : "Deactivated")} location #${targetId}: ${name}`, { overrides: currentOverrides });
    pilot.add(
      `INSERT INTO location_overrides(id,name,lat,lon,category,barangay_id,address,aliases_json,source,verified,active,updated_at,rev)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET verified=excluded.verified,active=excluded.active,updated_at=excluded.updated_at,rev=location_overrides.rev+1`,
      targetId, name, lat, lon, category, barangayId, address, json(aliases), existingOv?.source || "admin", verified, active, now,
    );
    pilot.audit(op, String(targetId), { active: active === 1, verified: verified === 1 });
    await pilot.commit();
    return pilot.report();
  }

  if (op === "reviewSuggestion") {
    const sugId = safeStr(q.id, 64);
    const decision = q.decision;
    check(sugId && ["approve", "reject"].includes(decision), "Choose approve or reject.");
    const row = await pilot.first("SELECT * FROM location_suggestions WHERE id=? AND status='pending'", sugId);
    check(row, "Suggestion already reviewed or not found.");
    const reviewNote = safeStr(q.note || "", 180);
    if (decision === "approve") {
      const name = safeStr(q.name || row.name, 110);
      const lat = Number(q.lat ?? row.lat), lon = Number(q.lon ?? row.lon);
      const category = safeStr(q.category || row.category, 48) || "Landmark";
      const address = safeStr(q.address ?? row.address, 160);
      check(name.length >= 2 && validPoint(lat, lon), "Approved location requires a name and valid Mati City coordinates.");
      const barangayId = globalThis.matiArea.locate([lat, lon]);
      const currentOverrides = await loadOverrides(pilot.db);
      const maxDyn = currentOverrides.reduce((m, o) => Math.max(m, o.id), DYNAMIC_ID_START - 1);
      const nextId = Math.max(DYNAMIC_ID_START, maxDyn + 1);
      await saveRevision(pilot, "locations", `Approved suggestion #${nextId}: ${name}`, { overrides: currentOverrides });
      pilot.add(
        "INSERT INTO location_overrides(id,name,lat,lon,category,barangay_id,address,aliases_json,source,verified,active,updated_at,rev) VALUES(?,?,?,?,?,?,?,'[]','suggestion',1,1,?,1)",
        nextId, name, +lat.toFixed(6), +lon.toFixed(6), category, barangayId, address, now,
      );
      pilot.add(
        "UPDATE location_suggestions SET status='approved',reviewed_at=?,review_note=? WHERE id=?",
        now, reviewNote || `Added as #${nextId}`, sugId,
      );
      pilot.audit("approveSuggestion", sugId, { locId: nextId, name, barangayId });
    } else {
      pilot.add(
        "UPDATE location_suggestions SET status='rejected',reviewed_at=?,review_note=? WHERE id=?",
        now, reviewNote, sugId,
      );
      pilot.audit("rejectSuggestion", sugId, { reviewNote });
    }
    await pilot.commit();
    return pilot.report();
  }

  if (op === "exportLocations") {
    const overrides = await loadOverrides(pilot.db);
    const ovMap = new Map(overrides.map((o) => [o.id, o]));
    const format = q.format === "csv" ? "csv" : "json";
    const rows = [];
    globalThis.matiLocations.forEach(([name, lat, lon, category], idx) => {
      const ov = ovMap.get(idx);
      const rLat = ov?.lat ?? lat, rLon = ov?.lon ?? lon;
      rows.push({
        id: idx, name: ov?.name || name, lat: rLat, lon: rLon,
        category: ov?.category || category,
        barangay: globalThis.matiArea.name([rLat, rLon]) || "",
        barangayId: globalThis.matiArea.locate([rLat, rLon]) || 0,
        address: ov?.address || "",
        aliases: ov?.aliases || [],
        verified: ov ? ov.verified : true,
        active: ov ? ov.active : true,
        source: ov?.source || "osm-static",
      });
    });
    for (const ov of overrides) {
      if (ov.id >= globalThis.matiLocations.length) {
        rows.push({
          id: ov.id, name: ov.name, lat: ov.lat, lon: ov.lon, category: ov.category,
          barangay: ov.barangay, barangayId: ov.barangayId, address: ov.address,
          aliases: ov.aliases, verified: ov.verified, active: ov.active, source: ov.source,
        });
      }
    }
    if (format === "csv") {
      const esc = (v) => {
        const s = String(v ?? "");
        const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
        return `"${safe.replaceAll('"', '""')}"`;
      };
      const header = "id,name,lat,lon,category,barangay,address,verified,active,source";
      const csv = [header, ...rows.map((r) => [r.id, r.name, r.lat, r.lon, r.category, r.barangay, r.address, r.verified ? 1 : 0, r.active ? 1 : 0, r.source].map(esc).join(","))].join("\n");
      return { format: "csv", count: rows.length, csv, generatedAt: now };
    }
    return { format: "json", count: rows.length, rows, generatedAt: now };
  }

  if (op === "importLocations") {
    check(Array.isArray(q.items) && q.items.length > 0 && q.items.length <= 200, "Provide 1 to 200 validated locations per import batch.");
    const currentOverrides = await loadOverrides(pilot.db);
    let nextDyn = Math.max(DYNAMIC_ID_START, currentOverrides.reduce((m, o) => Math.max(m, o.id), DYNAMIC_ID_START - 1) + 1);
    const validated = [];
    for (const item of q.items) {
      const name = safeStr(item?.name, 110);
      const lat = Number(item?.lat), lon = Number(item?.lon);
      const category = safeStr(item?.category || "Landmark", 48) || "Landmark";
      const address = safeStr(item?.address || "", 160);
      const aliases = parseAliases(item?.aliases);
      check(name.length >= 2 && validPoint(lat, lon), `Invalid location entry: ${name || "(unnamed)"}. Coordinates must lie inside Mati City.`);
      const locId = Number.isInteger(item?.id) && item.id >= 0 ? item.id : nextDyn++;
      validated.push({
        id: locId, name, lat: +lat.toFixed(6), lon: +lon.toFixed(6), category,
        barangayId: globalThis.matiArea.locate([lat, lon]), address, aliases,
        verified: item?.verified === false ? 0 : 1,
        active: item?.active === false ? 0 : 1,
      });
    }
    await saveRevision(pilot, "locations", `Imported ${validated.length} location records`, { overrides: currentOverrides });
    for (const v of validated) {
      pilot.add(
        `INSERT INTO location_overrides(id,name,lat,lon,category,barangay_id,address,aliases_json,source,verified,active,updated_at,rev)
         VALUES(?,?,?,?,?,?,?,?,'import',?,?,?,1)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name,lat=excluded.lat,lon=excluded.lon,category=excluded.category,
         barangay_id=excluded.barangay_id,address=excluded.address,aliases_json=excluded.aliases_json,
         verified=excluded.verified,active=excluded.active,updated_at=excluded.updated_at,rev=location_overrides.rev+1`,
        v.id, v.name, v.lat, v.lon, v.category, v.barangayId, v.address, json(v.aliases), v.verified, v.active, now,
      );
    }
    pilot.audit("importLocations", "Mati", { count: validated.length });
    await pilot.commit();
    return pilot.report();
  }

  if (op === "saveNavConfig") {
    const current = await loadNavConfig(pilot.db);
    check(q.rev === current.rev, "Navigation configuration changed. Refresh before saving.");
    const providerOrder = Array.isArray(q.providerOrder) ? [...new Set(q.providerOrder)] : current.providerOrder;
    check(providerOrder.length >= 1 && providerOrder.every((p) => ALLOWED_PROVIDERS.includes(p)), "Select valid routing providers.");
    const fallbackEnabled = q.fallbackEnabled !== false ? 1 : 0;
    const movingS = Number(q.trafficRefreshMovingS ?? current.trafficRefreshMovingS);
    const idleS = Number(q.trafficRefreshIdleS ?? current.trafficRefreshIdleS);
    const gpsAcc = Number(q.gpsMaxAccuracyM ?? current.gpsMaxAccuracyM);
    const navAcc = Number(q.navMaxAccuracyM ?? current.navMaxAccuracyM);
    const datasetVersion = safeStr(q.datasetVersion || current.datasetVersion, 64) || current.datasetVersion;
    check(integer(movingS, 30, 300) && integer(idleS, 60, 600) && integer(gpsAcc, 15, 100) && integer(navAcc, 15, 100),
      "Check refresh intervals (30–300s moving, 60–600s idle) and GPS accuracy bounds (15–100m).");
    await saveRevision(pilot, "nav_config", `Updated routing policy (${providerOrder.join(" -> ")})`, { navConfig: current });
    pilot.add(
      `INSERT INTO nav_config(id,provider_order_json,fallback_enabled,traffic_refresh_moving_s,traffic_refresh_idle_s,gps_max_accuracy_m,nav_max_accuracy_m,dataset_version,rev,updated_at)
       VALUES(1,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET provider_order_json=excluded.provider_order_json,fallback_enabled=excluded.fallback_enabled,
       traffic_refresh_moving_s=excluded.traffic_refresh_moving_s,traffic_refresh_idle_s=excluded.traffic_refresh_idle_s,
       gps_max_accuracy_m=excluded.gps_max_accuracy_m,nav_max_accuracy_m=excluded.nav_max_accuracy_m,
       dataset_version=excluded.dataset_version,rev=excluded.rev,updated_at=excluded.updated_at`,
      json(providerOrder), fallbackEnabled, movingS, idleS, gpsAcc, navAcc, datasetVersion, current.rev + 1, now,
    );
    pilot.audit("saveNavConfig", "Mati", { providerOrder, fallbackEnabled: fallbackEnabled === 1, movingS, idleS, gpsAcc });
    await pilot.commit();
    return pilot.report();
  }

  if (op === "restoreRevision") {
    const revId = safeStr(q.id, 64);
    check(revId, "Select a revision to restore.");
    const row = await pilot.first("SELECT * FROM location_revisions WHERE id=?", revId);
    check(row, "Revision not found.");
    const snap = JSON.parse(row.snapshot_json);
    if (row.kind === "locations" && Array.isArray(snap.overrides)) {
      const currentOverrides = await loadOverrides(pilot.db);
      await saveRevision(pilot, "locations", `Snapshot before restore of ${revId.slice(0, 8)}`, { overrides: currentOverrides });
      pilot.add("DELETE FROM location_overrides");
      for (const o of snap.overrides) {
        pilot.add(
          "INSERT INTO location_overrides(id,name,lat,lon,category,barangay_id,address,aliases_json,source,verified,active,updated_at,rev) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
          o.id, o.name, o.lat, o.lon, o.category, o.barangayId || globalThis.matiArea.locate([o.lat, o.lon]) || 1102509005,
          o.address || "", json(o.aliases || []), o.source || "restore", o.verified ? 1 : 0, o.active ? 1 : 0, now, (o.rev || 1) + 1,
        );
      }
      pilot.audit("restoreLocations", revId, { restoredCount: snap.overrides.length });
    } else if (row.kind === "nav_config" && snap.navConfig) {
      const current = await loadNavConfig(pilot.db);
      const nc = snap.navConfig;
      await saveRevision(pilot, "nav_config", `Snapshot before restore of ${revId.slice(0, 8)}`, { navConfig: current });
      pilot.add(
        `INSERT INTO nav_config(id,provider_order_json,fallback_enabled,traffic_refresh_moving_s,traffic_refresh_idle_s,gps_max_accuracy_m,nav_max_accuracy_m,dataset_version,rev,updated_at)
         VALUES(1,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET provider_order_json=excluded.provider_order_json,fallback_enabled=excluded.fallback_enabled,
         traffic_refresh_moving_s=excluded.traffic_refresh_moving_s,traffic_refresh_idle_s=excluded.traffic_refresh_idle_s,
         gps_max_accuracy_m=excluded.gps_max_accuracy_m,nav_max_accuracy_m=excluded.nav_max_accuracy_m,
         dataset_version=excluded.dataset_version,rev=excluded.rev,updated_at=excluded.updated_at`,
        json(nc.providerOrder || DEFAULT_NAV_CONFIG.providerOrder), nc.fallbackEnabled !== false ? 1 : 0,
        nc.trafficRefreshMovingS || 90, nc.trafficRefreshIdleS || 240, nc.gpsMaxAccuracyM || 35,
        nc.navMaxAccuracyM || 35, nc.datasetVersion || DEFAULT_NAV_CONFIG.datasetVersion, current.rev + 1, now,
      );
      pilot.audit("restoreNavConfig", revId, { providerOrder: nc.providerOrder });
    } else if (row.kind === "coverage" && Array.isArray(snap.paused)) {
      const before = [...(pilot.paused || [])];
      await saveRevision(pilot, "coverage", `Snapshot before restore of ${revId.slice(0, 8)}`, { paused: before });
      pilot.add(
        "INSERT INTO service_area(id,paused,rev) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET paused=excluded.paused,rev=excluded.rev",
        json(snap.paused), pilot.areaRev + 1,
      );
      pilot.paused = new Set(snap.paused);
      pilot.areaRev++;
      pilot.audit("restoreCoverage", revId, { before, after: snap.paused });
    } else {
      check(false, "Unsupported revision payload.");
    }
    await pilot.commit();
    return pilot.report();
  }

  return null;
}
