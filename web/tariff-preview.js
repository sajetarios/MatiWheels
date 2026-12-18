// Shared eight-tier fare arithmetic. A matrix is not an approved tariff until reviewed and activated.
(() => {
  "use strict";
  const tiers = Object.freeze([
    [5000, 5999, 1500, 200],
    [6000, 7999, 2000, 300],
    [8000, 8999, 2000, 400],
    [9000, 9999, 2000, 500],
    [10000, 12499, 2000, 600],
    [12500, 14999, 2000, 700],
    [15000, 17499, 2500, 800],
    [17500, 20000, 3000, 900],
  ].map(row => Object.freeze(row)));
  function validMatrix(rows) {
    return Array.isArray(rows) && rows.length===8 && rows.every((r,i)=>
      Array.isArray(r) && r.length===4 && r.every(x=>Number.isSafeInteger(x)&&x>=0&&x<=100000) &&
      r[0]>0 && r[0]<=r[1] && r[2]>0 && (i===0 || r[0]===rows[i-1][1]+1));
  }
  function quote(fuelCents, meters, rules = {}) {
    if (!Number.isSafeInteger(fuelCents) || !Number.isSafeInteger(meters) ||
        meters <= 0 || meters > 500000) return null;
    const rows=rules.matrix??tiers;
    if(!validMatrix(rows))return null;
    const index = rows.findIndex(([lo, hi]) => fuelCents >= lo && fuelCents <= hi);
    if (index < 0) return null;
    const [, , baseCents, perKmCents] = rows[index];
    const extraMeters = Math.max(0, meters - 3000);
    // Calculate in integer centavos, with the explicitly approved distance rule.
    const rounding = rules.rounding || "prorate", basis = rules.basis || "trip", riders = rules.riders ?? 1;
    if (!["prorate","started-km","completed-km"].includes(rounding) ||
        !["trip","passenger"].includes(basis) || !Number.isInteger(riders) || riders < 1 || riders > 4) return null;
    const units = rounding === "started-km" ? Math.ceil(extraMeters/1000) :
      rounding === "completed-km" ? Math.floor(extraMeters/1000) : extraMeters/1000;
    const extraCents = Math.round(units * perKmCents);
    const multiplier = basis === "passenger" ? riders : 1;
    return { tier: index + 1, baseCents, perKmCents, extraMeters, extraCents,
      fareCents: (baseCents + extraCents) * multiplier };
  }
  globalThis.MWTariffPreview = Object.freeze({ tiers, quote, validMatrix });
})();
