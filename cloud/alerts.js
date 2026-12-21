import { buildPushPayload } from "@block65/webcrypto-web-push";
import { check, sign, id } from "./security.js";
import "../web/locations.js";
const day = 86400000,
  encode = (s) => new TextEncoder().encode(s);
const b64 = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const raw = (s) =>
  Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );

export async function vault(env, device, value, open = false) {
  const key = await crypto.subtle.importKey(
    "raw",
    await crypto.subtle.digest("SHA-256", encode("push-v1:" + env.MW_MEDIA)),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  const bytes = open ? raw(value) : null;
  const iv = open
    ? bytes.slice(0, 12)
    : crypto.getRandomValues(new Uint8Array(12));
  const opts = { name: "AES-GCM", iv, additionalData: encode(device) };
  if (open)
    return JSON.parse(
      new TextDecoder().decode(
        await crypto.subtle.decrypt(opts, key, bytes.slice(12)),
      ),
    );
  return b64([
    ...iv,
    ...new Uint8Array(
      await crypto.subtle.encrypt(opts, key, encode(JSON.stringify(value))),
    ),
  ]);
}
export function notify(
  p,
  owner,
  kind,
  target,
  title,
  body,
  stage = null,
  expires = Date.now() + day,
  revision = "",
  delay = 0,
) {
  if (!owner) return;
  const event = [owner, kind, target, stage, revision].join("."),
    now = Date.now();
  p.add(
    "INSERT OR IGNORE INTO alerts(event,owner,kind,target,title,body,created,expires,stage) SELECT ?,?,?,?,?,?,?,?,? WHERE (?!='message' OR NOT EXISTS (SELECT 1 FROM alerts WHERE owner=? AND target=? AND kind='message' AND cleared=0 AND seen=0 AND created>?)) AND (?!='safety' OR EXISTS(SELECT 1 FROM safety_cases WHERE id=?))",
    event,
    owner,
    kind,
    target,
    title,
    body,
    now,
    expires,
    stage, kind, owner, target, now-60000,kind,target,
  );
  p.add(
    `INSERT OR IGNORE INTO alert_jobs(ticket,event,device,proof,due)
 SELECT lower(hex(randomblob(24))),?,device,proof,? FROM alert_devices
 WHERE owner=? AND until_ms>? AND EXISTS(SELECT 1 FROM alerts WHERE event=? AND seen=0 AND cleared=0) AND (? NOT IN ('update','earnings','favorite') OR NOT EXISTS(SELECT 1 FROM alert_preferences WHERE owner=? AND (muted & 1)=1))`,
    event,
    now+delay,
    owner,
    now,
    event,
    kind,
    owner,
  );
  p.wake = true;
}
export function offer(p, t) {
  const name = (i) => globalThis.matiLocations[i]?.[0] || "Map pin";
  const expires = t.direct ? t.expires : Math.min(t.expires, t.rotate);
  notify(
    p,
    t.d,
    "offer",
    t.id,
    t.favorite ? "Favorite driver request" : t.direct ? "Direct ride request" : "New ride request",
    (t.pin ? "Pinned pickup near " + name(t.a) : name(t.a)) +
      " → " +
      name(t.b) +
      " · ₱" +
      t.fare +
      " · " +
      t.n +
      " rider(s)" +
      (t.groupId ? " · Car " + (t.carIndex + 1) + " of " + t.carCount : ""),
    1,
    expires,
  );
}
export function status(p, t, driver) {
  const label = [
    "",
    "",
    "Driver accepted",
    "Driver waiting at pickup",
    "Trip started",
    "Test trip finished",
    "Test payment confirmed",
    "Ride cancelled",
  ][t.s];
  if (!label) return;
  for (const owner of [t.p, t.d])
    if ((owner !== p.actor || t.s===6) && !(t.s===6 && owner===t.d))
      notify(
        p,
        owner,
        t.s === 7 ? "cancel" : t.s === 3 ? "waiting" : t.s===2 ? "accepted" : "update",
        t.id,
        t.s === 3 && owner === t.d ? "At pickup" : label,
        (t.s === 3 && driver
          ? driver.name +
            " · " +
            [
              driver.check.vehicle.color,
              driver.check.vehicle.make,
              driver.check.vehicle.number,
            ]
              .filter(Boolean)
              .join(" ") +
            " · "
          : "") +
          globalThis.matiLocations[t.a]?.[0] +
          " → " +
          globalThis.matiLocations[t.b]?.[0] +
          " · ₱" +
          t.fare,
        t.s,
      );
}
export function proximity(p, t, d, fix) {
  const m = fix.routeProgress,
    now = Date.now();
  if (
    !m ||
    m.fixTime !== fix.time ||
    fix.time < now - 15000 ||
    fix.accuracy > 30 ||
    m.stage !== t.s ||
    !Number.isFinite(m.meters) ||
    !Number.isFinite(m.seconds)
  )
    return;
  let bands = [
    [500, 240],
    [200, 120],
    [30, 35],
  ];
  try {
    const custom = JSON.parse(p.env.MW_APPROACH_BANDS || "null");
    if (
      Array.isArray(custom) &&
      custom.length === 3 &&
      custom.every(
        (b, i) =>
          Array.isArray(b) &&
          b.length === 2 &&
          b.every((v) => Number.isFinite(v) && v > 0) &&
          b[0] <= bands[i][0] * 1.2,
      )
    )
      bands = custom;
  } catch {
    console.warn("Invalid approach configuration");
  }
  let level = 0;
  bands.forEach(([distance, eta], i) => {
    if (
      m.meters <= distance &&
      m.seconds <= eta &&
      (i < 2 || (fix.accuracy <= 20 && m.gap <= 20))
    )
      level = i + 1;
  });
  const key = "leg" + t.s;
  const prev = t[key] || 0;
  if (level <= prev) return;
  t[key] = level;
  if(t.s===2 || t.s===4)
    notify(p,t.d,"approach",t.id,t.s===2?"Approaching pickup":"Approaching destination",
      Math.round(m.meters)+" m remaining on your route.",t.s,now+60000,level);
  if (t.s === 2) {
    const car = d.check.vehicle;
    notify(
      p,
      t.p,
      "near",
      t.id,
      ["", "Driver approaching", "Driver is close", "Driver arriving"][level],
      d.name +
        " · " +
        [car.color, car.make, car.model, car.number].filter(Boolean).join(" ") +
        " · " +
        Math.round(m.meters) +
        " m · " +
        Math.ceil(m.seconds / 60) +
        " min",
      2,
      now + 60000,
      level,
    );
  }
  return { level, stage: t.s, meters: m.meters };
}
export function validateSubscription(s) {
  const u = new URL(s.endpoint);
  check(
    u.protocol === "https:" &&
      !u.port &&
      !u.username &&
      !u.password &&
      !u.hash &&
      u.pathname.length > 2 &&
      s.endpoint.length < 2048 &&
      /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)?push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/.test(
        u.hostname,
      ) &&
      /^[\w-]{87}$/.test(s.keys?.p256dh) &&
      /^[\w-]{22}$/.test(s.keys?.auth),
  );
}
export async function center(p, q, owner, role, session, expiry) {
  const now = Date.now(),
    env = p.env;
  const paired = p.pair && p.pair[role] === owner;
  if(q.op==="alertPartnerCheck" || q.op==="alertDeviceCheck")
    check(paired || (q.op==="alertDeviceCheck" && env.MW_RESTRICTED_TEST===true),"Private test only.",403);
  if (q.op==="alertPartnerCheck" && paired) {
    const otherRole=role==="driver"?"passenger":"driver";
    const recipient=p.pair[otherRole];
    check(recipient && await p.first("SELECT 1 FROM alert_devices d JOIN sessions s ON s.digest=d.session AND s.owner=d.owner WHERE d.owner=? AND d.role=? AND d.until_ms>? AND s.expires>?", recipient,otherRole,now,now),
      "Ask your test partner to enable push first.");
    const recent="SELECT 1 FROM alerts WHERE owner=? AND kind='partnerCheck' AND created>?";
    check(!await p.first(recent,recipient,now-60000),"Wait one minute before sending another test.",429);
    p.guard("SELECT 1 WHERE NOT EXISTS ("+recent+")",recipient,now-60000);
    notify(p,recipient,"partnerCheck",id(),"MatiWheels · Test alert",
      otherRole==="driver"?"Simulated ride request. No booking was created.":"Simulated driver update. No booking was created.",null,now+300000);
    await p.commit();
    return {queued:true};
  }
  if(q.op==="alertDeviceCheck" && (paired || env.MW_RESTRICTED_TEST===true)) {
    const channel=q.channel==="android"?"android":"web";
    const device=await p.first("SELECT device FROM alert_devices WHERE session=? AND owner=? AND channel=? AND until_ms>?",session,owner,channel,now+420000)
    check(device,"Enable push on this device first. Sign in again if your session is expiring.",409)
    const event="test."+id(), due=now+300000, until=due+300000;
    const prior=await p.first("SELECT 1 FROM alerts WHERE owner=? AND kind='deviceCheck' AND created>? LIMIT 1",owner,now-300000)
    check(!prior,"A device check was already requested. Wait five minutes before scheduling another.",429)
    p.guard("SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM alerts WHERE owner=? AND kind='deviceCheck' AND created>?)",owner,now-300000)
    p.add("INSERT INTO alerts(event,owner,kind,target,title,body,created,expires) VALUES(?,?,'deviceCheck',?,?,?,?,?)",
       event,owner,event,"MatiWheels · Test ride","Mati Baywalk → City Hall · Simulated request · "+event.slice(-6),now,until)
    p.add("INSERT INTO alert_jobs(ticket,event,device,proof,due) SELECT lower(hex(randomblob(24))),?,device,proof,? FROM alert_devices WHERE session=? AND owner=? AND device=? AND until_ms>?",event,due,session,owner,device.device,now+420000)
    p.guard("SELECT 1 FROM alert_jobs WHERE event=?",event)
    await p.commit()
    return {due,checkId:event.slice(-6)}
  }
  if (q.op === "alerts") {
    const items = await p.all(
      "SELECT * FROM alerts WHERE owner=? AND cleared=0 AND (kind!='safety' OR EXISTS(SELECT 1 FROM safety_cases WHERE id=alerts.target AND (source IN ('driver','passenger') OR opened<=? AND (closed IS NULL OR closed>=opened+60000)))) ORDER BY created DESC,rowid DESC LIMIT 80",
      owner,now-60000,
    );
    const decision=role==="driver" && items.find(item=>item.kind==="decision");
    if(decision){
      const delivery=await p.first(
        "SELECT j.state,j.fetched FROM alert_jobs j JOIN alert_devices d ON d.device=j.device AND d.proof=j.proof WHERE j.event=? AND d.owner=? AND d.session=? ORDER BY j.due DESC LIMIT 1",
        decision.event,owner,session);
      decision.pushState=delivery?.fetched?"fetched":delivery?.state||"unavailable";
    }
    const prefs = await p.first(
      "SELECT muted FROM alert_preferences WHERE owner=?",
      owner,
    );
    const admin =
      role === "admin"
        ? await p.first(
            `SELECT count(*) pending FROM accounts WHERE role='driver' AND json_extract(profile,'$.check.state')='pending'`,
          )
        : {};
    if (role === "admin")
      admin.delivery = await p.first(
        "SELECT count(*) queued,MAX(0,COALESCE(?-MIN(due),0)) delay,(SELECT count(*) FROM alert_jobs WHERE state='failed') failures FROM alert_jobs WHERE state='queued'",
        now,
      );
    return {
      partnerCheckEnabled:!!paired,
      ...(paired || env.MW_RESTRICTED_TEST===true?{deviceCheckEnabled:true,deviceCheck:await p.first(
         "SELECT substr(a.event,-6) checkId,a.created+300000 due,a.expires,j.state,j.status,j.attempts,j.sent,j.fetched,a.seen FROM alerts a JOIN alert_jobs j ON j.event=a.event JOIN alert_devices d ON j.device=d.device AND d.proof=j.proof WHERE a.kind='deviceCheck' AND a.owner=? AND d.session=? AND a.cleared=0 ORDER BY a.created DESC LIMIT 1",owner,session)}:{}),
      items,
      muted: !!(prefs?.muted & 1),
      favorites: !!(prefs?.muted & 2),
      ...admin,
      publicKey: (env.VAPID_PRIVATE_KEY && env.VAPID_PUBLIC_KEY) || "",
      registered: !!(await p.first(
        "SELECT 1 FROM alert_devices WHERE session=? AND until_ms>?",
        session,
        now,
      )),
    };
  }
  if (q.op === "alertRegister") {
    const native = q.channel === "android" || q.channel === "ios",
      s = q.subscription;
    if (native)
      check(
        env.FCM_SERVICE_ACCOUNT &&
          role !== "admin" &&
          typeof s === "string" &&
          /^[\w:-]{40,2048}$/.test(s),
        "Native notifications are unavailable.",
        503,
      );
    else {
      check(
        env.VAPID_PRIVATE_KEY && env.VAPID_PUBLIC_KEY,
        "Web Push is unavailable.",
        503,
      );
      validateSubscription(s);
    }
    const device = await sign(
      env.MW_PEPPER,
      "device:" + (native ? s : s.endpoint),
    );
    const secret = id() + id(),
      proof = await sign(env.MW_PEPPER, "proof:" + secret);
    p.add(
      "DELETE FROM alert_devices WHERE session=? AND channel=?",
      session,
      native ? "android" : "web",
    );
    p.add(
      "INSERT OR REPLACE INTO alert_devices VALUES(?,?,?,?,?,?,?,?)",
      device,
      owner,
      role,
      session,
      native ? "android" : "web",
      await vault(env, device, s),
      proof,
      Math.min(expiry, now + 30 * day),
    );
    await p.commit();
    return { secret };
  }
  if (q.op === "alertRemove")
    p.add("DELETE FROM alert_devices WHERE session=?", session);
  else if(q.op==="alertFavorites"){
    check(role==="passenger" && typeof q.enabled==="boolean");
    p.add("INSERT INTO alert_preferences VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET muted=(muted & 1) | excluded.muted",owner,q.enabled?2:0);
  }
  else if (q.op === "alertMute")
    p.add(
      "INSERT INTO alert_preferences VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET muted=(muted & 2) | excluded.muted",
      owner,
      q.muted === true ? 1 : 0,
    );
  else if(q.op==="alertDeleteRead")
    p.add("UPDATE alerts SET cleared=1 WHERE owner=? AND seen=1 AND cleared=0",owner);
  else if (q.op === "alertRead" || q.op === "alertClear") {
    check(q.event === null || typeof q.event === "string");
    p.add(
      "UPDATE alerts SET seen=1,cleared=MAX(cleared,?) WHERE owner=? AND (? IS NULL OR event=?)",
      q.op === "alertClear" ? 1 : 0,
      owner,
      q.event,
      q.event,
    );
  } else check(false);
  await p.commit();
  return {};
}
// Provider messages contain only an opaque ticket. Resolve it against the
// current registration, live session and assignment even after offline delay.
const valid = ` FROM alert_jobs j JOIN alerts a ON a.event=j.event
 JOIN alert_devices d ON d.device=j.device AND d.proof=j.proof AND d.owner=a.owner
 LEFT JOIN rides r ON r.id=a.target
 WHERE a.expires>?1 AND d.until_ms>?1 AND a.cleared=0 AND a.seen=0 AND (a.kind NOT IN ('update','earnings','favorite') OR NOT EXISTS(SELECT 1 FROM alert_preferences WHERE owner=a.owner AND (muted & 1)=1))
 AND ((d.role='admin' AND EXISTS(SELECT 1 FROM owners WHERE digest=d.session AND expires>?1))
 OR EXISTS(SELECT 1 FROM sessions s JOIN accounts u ON u.id=s.owner WHERE s.digest=d.session AND s.owner=d.owner AND s.expires>?1 AND u.role=d.role AND COALESCE(json_extract(u.profile,'$.disabled'),0)=0))
 AND (a.stage IS NULL OR (r.stage=a.stage AND (r.d=d.owner OR r.p=d.owner)))
 AND (a.kind!='offer' OR (r.d=d.owner AND json_extract(r.data,'$.extra') IS NULL AND EXISTS(
 SELECT 1 FROM accounts u WHERE u.id=r.d AND json_extract(u.profile,'$.online')=1
 AND json_extract(u.profile,'$.check.state')='approved' AND json_extract(u.profile,'$.check.expires')>?1
 AND (json_extract(u.profile,'$.seen')>?1-90000 OR json_extract(u.profile,'$.availableUntil')>?1))))
 AND (a.kind!='favorite' OR EXISTS(SELECT 1 FROM alert_preferences WHERE owner=a.owner AND (muted & 2)=2))
 AND (a.kind NOT IN ('near','approach') OR (json_extract(r.data,'$.live.time')>?1-30000 AND NOT EXISTS(SELECT 1 FROM alerts newer WHERE newer.target=a.target AND newer.kind=a.kind AND newer.owner=a.owner AND newer.created>a.created)))
 AND (a.kind!='safety' OR EXISTS(SELECT 1 FROM safety_cases sc WHERE sc.id=a.target AND sc.closed IS NULL))
 AND (a.kind!='application' OR EXISTS(SELECT 1 FROM accounts u WHERE u.id=a.target AND json_extract(u.profile,'$.check.state')='pending'
 AND a.event LIKE '%.'||json_extract(u.profile,'$.check.revision')))`;
export async function resolveTicket(p, q) {
  check(
    /^[a-f0-9]{48}$/.test(q.ticket) && /^[a-f0-9]{64}$/.test(q.secret),
    "Expired alert",
    403,
  );
  const now = Date.now();
  const row = await p.first(
    `SELECT a.*,d.role,CASE WHEN a.kind IN ('near','waiting') AND json_extract(r.data,'$.live.time')>?1-30000 THEN json_extract(r.data,'$.live.pos') END AS location` +
      valid +
      " AND j.ticket=?2 AND d.proof=?3 AND j.fetched IS NULL",
    now,
    q.ticket,
    await sign(p.env.MW_PEPPER, "proof:" + q.secret),
  );
  check(row && (!p.pair || !["deviceCheck","partnerCheck"].includes(row.kind) || p.pair[row.role]===row.owner), "Expired alert", 410);
  check(
    await p.first(
      "UPDATE alert_jobs SET fetched=? WHERE ticket=? AND fetched IS NULL RETURNING ticket",
      now,
      q.ticket,
    ),
    "Expired alert",
    410,
  );
  // Keep route coordinates, names and vehicle details off the lock screen.
  if(p.pair && !["partnerCheck","deviceCheck"].includes(row.kind)){
    delete row.location;
    row.body="Open MatiWheels to view the details.";
  }
  return row;
}
let auth;
async function fcm(account, token, ticket, ttl) {
  const config = JSON.parse(account),
    now = Math.floor(Date.now() / 1000);
  if (!auth || auth.email !== config.client_email || auth.until < now) {
    const url = "https://oauth2.googleapis.com/token";
    const jwt = [
      { alg: "RS256", typ: "JWT" },
      {
        iss: config.client_email,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: url,
        iat: now,
        exp: now + 3600,
      },
    ]
      .map((v) => b64(encode(JSON.stringify(v))))
      .join(".");
    const key = await crypto.subtle.importKey(
      "pkcs8",
      raw(config.private_key.replace(/-----[^-]+-----|\s/g, "")),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const assertion =
      jwt +
      "." +
      b64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encode(jwt)));
    const result = await fetch(url, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });
    if (!result.ok) throw Error("FCM authentication");
    auth = {
      email: config.client_email,
      until: now + 3300,
      token: (await result.json()).access_token,
    };
  }
  return fetch(
    "https://fcm.googleapis.com/v1/projects/" +
      encodeURIComponent(config.project_id) +
      "/messages:send",
    {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
      headers: {
        Authorization: "Bearer " + auth.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: {
          token,
          data: { ticket },
          android: { priority: "high", ttl: ttl + "s" },
          apns: {
            headers: {"apns-push-type":"alert","apns-priority":"10","apns-collapse-id":ticket,
              "apns-expiration":String(Math.floor(Date.now()/1000)+ttl)},
            payload:{aps:{alert:{title:"MatiWheels",body:"Open your inbox to review a new notification."},sound:"default"}},
          },
        },
      }),
    },
  );
}
export async function drain(env) {
  const db = env.DB,
    now = Date.now();
  const jobs = await db
    .prepare(
      `UPDATE alert_jobs SET attempts=attempts+1,due=? WHERE ticket IN (SELECT ticket FROM alert_jobs WHERE state='queued' AND due<=? ORDER BY due LIMIT 8) RETURNING ticket,attempts`,
    )
    .bind(now + 30000, now)
    .all();
  let retry = false;
  await Promise.all(
    jobs.results.map(async ({ ticket, attempts }) => {
      const row = await db
        .prepare("SELECT d.*,a.expires,a.kind" + valid + " AND j.ticket=?2")
        .bind(Date.now(), ticket)
        .first();
      let status = 0,
        state = "obsolete",
        dead = false;
      if (row && (!env.alertPair || !["deviceCheck","partnerCheck"].includes(row.kind) || env.alertPair[row.role]===row.owner))
        try {
          const sub = await vault(env, row.device, row.sealed, true),
            ttl = Math.max(1, Math.floor((row.expires - Date.now()) / 1000));
          let res;
          if (row.channel === "web") {
            validateSubscription(sub);
            const payload = await buildPushPayload(
              { data: JSON.stringify({ ticket }), options: { ttl } },
              sub,
              {
                subject:
                  env.VAPID_SUBJECT || "https://matiwheels-pilot.pages.dev",
                privateKey: env.VAPID_PRIVATE_KEY,
                publicKey: env.VAPID_PUBLIC_KEY,
              },
            );
            const headers = new Headers(payload.headers);
            headers.set("Urgency", "high");
            res = await fetch(sub.endpoint, {
              ...payload,
              headers,
              redirect: "manual",
              signal: AbortSignal.timeout(5000),
            });
            dead = [404, 410].includes(res.status);
          } else {
            res = await fcm(env.FCM_SERVICE_ACCOUNT, sub, ticket, ttl);
            dead =
              res.status === 404 && (await res.text()).includes("UNREGISTERED");
          }
          status = res.status;
          state = res.ok
            ? "accepted"
            : dead
              ? "gone"
              : status === 429 || status >= 500 || status === 408
                ? "queued"
                : "failed";
        } catch {
          state = "queued";
        }
      if (attempts >= 6 && state === "queued") state = "failed";
      if (dead || (state === "failed" && row?.kind === "offer"))
        await db
          .prepare("DELETE FROM alert_devices WHERE device=? AND proof=?")
          .bind(row.device, row.proof)
          .run();
      await db
        .prepare(
          "UPDATE alert_jobs SET state=?,status=?,sent=?,due=? WHERE ticket=? AND attempts=?",
        )
        .bind(
          state,
          status,
          state === "accepted" ? Date.now() : null,
          Date.now() + Math.min(300000, 2000 * 2 ** attempts),
          ticket,
          attempts,
        )
        .run();
      if (state === "queued" && attempts === 1) retry = true;
      if (state === "failed" || state === "queued")
        console.warn("Push delivery", state, status, attempts);
    }),
  );
  return retry;
}
export async function dispatch(env) {
  if (await drain(env)) {
    await new Promise((resolve) => setTimeout(resolve, 4200));
    await drain(env);
  }
}
export async function cleanup(db) {
  const now = Date.now();
  await db.batch([
    db
      .prepare(
        "DELETE FROM alert_devices WHERE until_ms<=? OR (session NOT IN (SELECT digest FROM owners) AND session NOT IN (SELECT digest FROM sessions))",
      )
      .bind(now),
    db
      .prepare(
        "DELETE FROM alert_jobs WHERE event IN (SELECT event FROM alerts WHERE created<?)",
      )
      .bind(now - 30 * day),
    db.prepare("DELETE FROM alerts WHERE created<?").bind(now - 30 * day),
  ]);
}
