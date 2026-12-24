// Standalone Cloudflare dashboard Worker. Leave MW_ALERT_TARGET unset to preserve
// the existing pilot scheduler; switch to "official" only after Pages activates
// its matching MW_ALERT_CLOCK secret. Do not copy secrets into source.
export default {
  async scheduled(event, env) {
    if (env.MW_ALERTS_ENABLED !== "true") return;
    const target = env.MW_ALERT_TARGET || "pilot";
    if (!["pilot", "official"].includes(target)) throw Error("Invalid alert dispatcher target");
    const official = target === "official";
    const secret = official ? env.MW_OFFICIAL_ALERT_CLOCK : env.MW_ALERT_CLOCK;
    if (typeof secret !== "string" || secret.length < 32) throw Error("Missing clock credential");
    const time = Date.now();
    const bytes = v => new TextEncoder().encode(v);
    const key = await crypto.subtle.importKey("raw", bytes(secret), {name:"HMAC", hash:"SHA-256"}, false, ["sign"]);
    const token = Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes("clock:" + time))), v => v.toString(16).padStart(2,"0")).join("");
    const response = await fetch(official ? "https://app.matiwheels.com/api/app" : "https://matiwheels-pilot.pages.dev/api/pilot", {
      method:"POST", headers:{"Content-Type":"application/json", Authorization:"Bearer " + token},
      redirect:"manual", body:JSON.stringify({op:"alertClock",time})
    });
    if (!response.ok) throw Error("Alert dispatcher returned " + response.status);
    console.log(await response.json());
  }
};
