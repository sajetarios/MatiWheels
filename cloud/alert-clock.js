// No public fetch handler. Retry without waiting for a user to open an app.
import { sign } from "./security.js";

function accessHeaders(env) {
  const id = env.MW_ALERT_ACCESS_CLIENT_ID;
  const secret = env.MW_ALERT_ACCESS_CLIENT_SECRET;
  if (id === undefined && secret === undefined) return {};
  // Accept header-safe credentials without assuming a provider token format.
  // A partial/malformed pair must never silently become an anonymous request.
  if (![id, secret].every(value => typeof value === "string" &&
      value.length > 0 && value.length <= 4096 && /^[\x21-\x7e]+$/.test(value)))
    throw Error("Invalid clock Access configuration");
  return {
    "CF-Access-Client-Id": id,
    "CF-Access-Client-Secret": secret,
  };
}

export function clock(deviceTest) {
  return {
    async scheduled(event, env) {
      if (
        typeof env.MW_ALERT_CLOCK !== "string" ||
        env.MW_ALERT_CLOCK.length < 32
      )
        throw Error("Missing clock credential");
      const access = accessHeaders(env);
      const time = Date.now();
      const token = await sign(env.MW_ALERT_CLOCK, "clock:" + time);
      const response = await fetch(
        deviceTest
          ? "https://matiwheels-alert-test.pages.dev/api/pilot"
          : "https://matiwheels-pilot.pages.dev/api/pilot",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + token,
            ...access,
          },
          redirect: "manual",
          body: JSON.stringify({ op: "alertClock", time }),
        },
      );
      if (!response.ok)
        throw Error("Alert dispatcher returned " + response.status);
      const summary = await response.json();
      console.log(summary);
    },
  };
}
export default clock(false);
