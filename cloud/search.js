// Citywide defaults. A comma-separated list of PSGC codes can restrict
// extended pickups to selected barangays. Never override an area pause.
export function limitFor(point, env) {
  const area = globalThis.matiArea.locate(point);
  if (area == null) return 0;
  const list = env.MW_EXTENDED_BARANGAYS;
  if (list != null && !String(list).split(',').map(x=>x.trim()).includes(String(area))) return 5;
  const km = Number(env.MW_PICKUP_LIMIT_KM ?? 8);
  return Number.isFinite(km) ? Math.min(8,Math.max(5,km)) : 5;
}
export function radius(search,now=Date.now()) {
  const seconds=(now-search.started)/1000;
  return seconds<20?1:seconds<40?2:seconds<60?3:seconds<90?5:search.limit;
}
export function progress(search,waiting=false,now=Date.now()) {
  return {elapsed:Math.max(0,Math.floor((now-search.started)/1000)),radius:radius(search,now),waiting};
}
// A partial comparison would penalize a driver for a missing route.
// Keep the fair ordering when predicted pickup times are nearly equal.
export async function fastest(choices,estimate) {
  if(choices.length<2)return choices[0];
  const [a,b]=choices;
  try {
    // Space requests beyond the shared TomTom 250 ms start interval.
    const first=await estimate(a);
    if(!Number.isFinite(first)||first<=0)return a;
    await new Promise(resolve=>setTimeout(resolve,300));
    const times=[first,await estimate(b)];
    if(times.every(t=>Number.isFinite(t)&&t>0)&&times[1]+30<times[0])return b;
  } catch {}
  return a;
}
export function plausible(driver,fix){
  if(driver.matchingSource!=='gps'||!driver.pin||!driver.matchingAt)return true;
  const dt=(fix.time-driver.matchingAt)/1000;
  if(dt<=0)return false;
  const metres=1000*Math.hypot((driver.pin[0]-fix.pos[0])*111,(driver.pin[1]-fix.pos[1])*110.4);
  return metres<=dt*45+fix.accuracy+(driver.matchingAccuracy||0)+15;
}
