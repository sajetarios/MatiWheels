// No public fetch handler. Retry without waiting for a user to open an app.
import { sign } from "./security.js";
const dispatchUrls = {
  pilot: "https://matiwheels-pilot.pages.dev/api/pilot",
  official: "https://app.matiwheels.com/api/app",
  deviceTest: "https://matiwheels-alert-test.pages.dev/api/pilot",
};
export function clock(deviceTest) {
  return {
    async scheduled(event, env) {
      const target = deviceTest ? "deviceTest" : (env.MW_ALERT_TARGET || "pilot");
      if (!deviceTest && !["pilot", "official"].includes(target))
        throw Error("Invalid alert dispatcher target");
      // The official Pages deployment has a separate clock secret. Never
      // send a pilot credential to production or fall back to it.
      const secret = target === "official" ? env.MW_OFFICIAL_ALERT_CLOCK : env.MW_ALERT_CLOCK;
      if (typeof secret !== "string" || secret.length < 32)
        throw Error("Missing clock credential");
      const time = Date.now();
      const token = await sign(secret, "clock:" + time);
      const response = await fetch(
        dispatchUrls[target],
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + token,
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

