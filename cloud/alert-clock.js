// No public fetch handler. Retry without waiting for a user to open an app.
import { sign } from "./security.js";
export default {
  async scheduled(event, env) {
    const time = Date.now();
    const token = await sign(env.MW_ALERT_CLOCK, "clock:" + time);
    const response = await fetch(
      "https://matiwheels-pilot.pages.dev/api/pilot",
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
    console.log(await response.json());
  },
};
