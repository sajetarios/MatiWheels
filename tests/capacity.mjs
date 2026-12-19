import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { readFile, readdir } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { sign } from "../cloud/security.js";
import assert from "node:assert/strict";
const secret = () => randomBytes(32).toString("hex");
const bindings = {
  MW_PEPPER: secret(),
  MW_MEDIA: secret(),
  MW_ADMIN_KEY: secret(),
  MW_ROAD_FARES: "true",
};
const mf = new Miniflare({
  ...convertV4MiniflareOptions({
    cf: false,
    modules: true,
    scriptPath: "out/pages/_worker.js",
    compatibilityDate: "2026-06-01",
    d1Databases: ["DB"],
    bindings,
    outboundService: () => new Response(null, { status: 403 }),
  }),
});
try {
  const db = await mf.getD1Database("DB");
  for (const file of (await readdir("cloud/migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    for (const q of (await readFile("cloud/migrations/" + file, "utf8"))
      .replace(/^--.*$/gm, "")
      .split(";"))
      if (q.trim()) await db.prepare(q).run();
  }
  const users = [],
    expires = Date.now() + 3600000,
    sid = secret().slice(0, 32);
  const sql = (q, ...args) => db.prepare(q).bind(...args);
  for (let i = 0; i < 1000; i += 20) {
    const batch = [];
    for (let j = i; j < i + 20; j++) {
      const role = j % 2 ? "driver" : "passenger",
        name = "test" + j,
        token = secret(),
        id = "ride" + (j >> 1);
      const profile = {
        name,
        vehicle: 0,
        zone: 0,
        balance: 50000,
        check: { state: "approved", expires, vehicle: { model: "Test" } },
      };
      batch.push(
        sql(
          "INSERT INTO accounts VALUES(?,?,?,?,?,?,0)",
          name,
          role,
          String(j),
          "x",
          "x",
          JSON.stringify(profile),
        ),
        sql(
          "INSERT INTO sessions VALUES(?,?,?)",
          await sign(bindings.MW_PEPPER, "session:" + token),
          name,
          expires,
        ),
      );
      if (j % 2 && j % 4 === 1)
        batch.push(
          sql(
            "INSERT INTO rides VALUES(?,?,?,4,?,?,0)",
            id,
            "test" + (j - 1),
            name,
            Date.now(),
            JSON.stringify({ sid, lastFix: 0, a: 0, b: 1, method: "Cash" }),
          ),
        );
      users.push({ role, name, token, id, j });
    }
    await db.batch(batch);
  }
  for (const count of [100, 500, 1000]) {
    for (const mixed of [false, true]) {
      const start = performance.now();
      const results = await Promise.allSettled(
        users.slice(0, count).map(async ({ role, name, token, id, j }) => {
          const gps = mixed && j % 4 === 1;
          const body = JSON.stringify(
            gps
              ? {
                  op: "liveFix",
                  role,
                  id,
                  sid,
                  pos: [6.95, 126.21],
                  time: Date.now(),
                  accuracy: 6,
                }
              : { op: "get", role },
          );
          const r = await mf.dispatchFetch("https://example.test/api/pilot", {
            method: "POST",
            headers: {
              Authorization: "Bearer " + token,
              "Content-Type": "application/json",
            },
            body,
          });
          const data = await r.json();
          assert.equal(r.status, 200, JSON.stringify(data));
          if (!gps) {
            assert.equal(data.name, name);
            assert.equal(data.trip?.id, j % 4 < 2 ? id : undefined);
            assert.equal(data.trip?.sid, undefined);
          }
          return performance.now() - start;
        }),
      );
      const times = results
        .filter((r) => r.status === "fulfilled")
        .map((r) => r.value)
        .sort((a, b) => a - b);
      const errors = results.filter((r) => r.status === "rejected");
      console.log({
        count,
        mixed,
        errors: errors.length,
        p95ms: Math.ceil(times[Math.ceil(times.length * 0.95) - 1]),
        maxms: Math.ceil(times.at(-1)),
      });
      if (errors.length) {
        console.error(errors[0].reason);
        process.exitCode = 1;
      }
      if (mixed)
        assert.equal(
          (
            await db
              .prepare(
                "SELECT count(*) AS n FROM rides WHERE json_extract(data,'$.live.accuracy')=6",
              )
              .first()
          ).n,
          count / 4,
        );
    }
  }
} finally {
  await mf.dispose();
}
