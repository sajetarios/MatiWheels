// No public fetch handler. Retry without waiting for a user to open an app.
import { sign } from "./security.js";
const dispatchUrls = {
  pilot: "https://matiwheels-pilot.pages.dev/api/pilot",
  official: "https://app.matiwheels.com/api/pilot",
  deviceTest: "https://matiwheels-alert-test.pages.dev/api/pilot",
};
export function clock(deviceTest) {
  return {
    async scheduled(event, env) {
      if (
        typeof env.MW_ALERT_CLOCK !== "string" ||
        env.MW_ALERT_CLOCK.length < 32
      )
        throw Error("Missing clock credential");
      const target = deviceTest ? "deviceTest" : (env.MW_ALERT_TARGET || "pilot");
      if (!deviceTest && !["pilot", "official"].includes(target))
        throw Error("Invalid alert dispatcher target");
      const time = Date.now();
      const token = await sign(env.MW_ALERT_CLOCK, "clock:" + time);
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

