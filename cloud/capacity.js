// Samples are anonymous and expire at the UTC day boundary. Reuse the
// existing expiring counters so a measurement never requires a schema change.
const stride = 64;
export function sampleCapacity() {
  if (Math.random() >= 1 / stride) return null;
  const totals = [1, 0, 0];
  return {
    add(result) {
      totals[1] += result.meta?.rows_read || 0;
      totals[2] += result.meta?.rows_written || 0;
      return result;
    },
    async save(db, now) {
      const day = new Date(now).toISOString().slice(0, 10);
      const end = Date.parse(day + "T00:00:00Z") + 86400000;
      const jobs = totals
        .map(
          (value, i) =>
            value &&
            db
              .prepare(
                "INSERT INTO attempts VALUES(?,?,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+excluded.hits",
              )
              .bind("capacity:" + day + ":" + i, end, value),
        )
        .filter(Boolean);
      await db.batch(jobs);
    },
  };
}
export async function capacity(db, day) {
  const rows = [
    ["Worker requests", 100000],
    ["D1 rows read", 5000000],
    ["D1 rows written", 100000],
    ["Map requests", 3000, "map"],
    ["Traffic requests", 3000, "flow"],
    ["Map assets", 300, "asset"],
  ];
  const keys = rows.map(([, , kind], i) =>
    kind ? "mw-map:" + kind + ":d:" + day : "capacity:" + day + ":" + i,
  );
  const result = await db
    .prepare("SELECT bucket,hits FROM attempts WHERE bucket IN (?,?,?,?,?,?)")
    .bind(...keys)
    .all();
  const counts = new Map(result.results.map((r) => [r.bucket, r.hits]));
  return rows.map(([name, limit, kind], i) => {
    const used =
      !kind && !counts.has(keys[0])
        ? null
        : (counts.get(keys[i]) || 0) * (kind ? 1 : stride);
    const warning =
      [100, 90, 75, 50].find((level) => used * 100 >= level * limit) || 0;
    return { name, used, limit, warning, estimated: !kind };
  });
}
