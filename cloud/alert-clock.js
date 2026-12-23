// No public fetch handler. Retry without waiting for a user to open an app.
import { sign } from "./security.js";
export function clock(deviceTest) {
  return {
    async scheduled(event, env) {
      if (
        typeof env.MW_ALERT_CLOCK !== "string" ||
        env.MW_ALERT_CLOCK.length < 32
      )
        throw Error("Missing clock credential");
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
