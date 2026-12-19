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
        !["trip","passenger"].includes(basis) || !Number.isInteger(riders) || riders < 1 || riders > 5) return null;
    const units = rounding === "started-km" ? Math.ceil(extraMeters/1000) :
      rounding === "completed-km" ? Math.floor(extraMeters/1000) : extraMeters/1000;
    const extraCents = Math.round(units * perKmCents);
    const multiplier = basis === "passenger" ? riders : 1;
    return { tier: index + 1, baseCents, perKmCents, extraMeters, extraCents,
      fareCents: (baseCents + extraCents) * multiplier };
  }
  // Rates are centavos. Round the combined distance charge once.
  function roadQuote(p, meters, minutes) {
    const {vehicle,baseCents,includedMeters,perKmCents,thresholdMeters,
      laterKmCents,minuteCents}=p;
    const valid=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
    if (![0,1].includes(vehicle) || !valid(meters,1,200000) || !valid(minutes,1,1440) ||
        !valid(baseCents,1,100000) || !valid(includedMeters,0,199999) ||
        !valid(perKmCents,1,100000) || !valid(minuteCents,0,100000) ||
        !valid(thresholdMeters,includedMeters+1,200000) || !valid(laterKmCents,1,100000)) return null;
    const first=Math.max(0,Math.min(meters,thresholdMeters)-includedMeters);
    const later=Math.max(0,meters-thresholdMeters);
    const extraCents=Math.round((first*perKmCents+later*laterKmCents)/1000);
    const timeCents=minutes*minuteCents;
    return {model:"road",baseCents,extraCents,timeCents,minutes,includedMeters,
      perKmCents,thresholdMeters,laterKmCents,minuteCents,fareCents:baseCents+extraCents+timeCents};
  }
  globalThis.MWTariffPreview = Object.freeze({ tiers, quote, validMatrix, roadQuote });
})();
