// Optional Chromium interaction check. Uses a separately installed Playwright; no repo
// dependency changes. GPS is emulated, not a physical device or actual road journey.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createLabServer } from "./serve.mjs";
const { chromium } = await import(
  process.env.MATI_PLAYWRIGHT_MODULE || "playwright"
);
const server = createLabServer();
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.MATI_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.MATI_CHROMIUM_EXECUTABLE }
      : {}),
    ...(process.env.MATI_CHROMIUM_NO_SANDBOX === "1"
      ? { args: ["--no-sandbox", "--disable-dev-shm-usage"] }
      : {}),
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage(),
    errors = [],
    requests = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  context.on("request", (req) => requests.push(req.url()));
  await page.goto(`${origin}/maps/navigation-lab/`);
  const text = (id) => page.locator(`#${id}`).innerText();
  const waitRoute = (status) =>
    page.waitForFunction(
      (s) => document.getElementById("route-message").classList.contains(s),
      status,
      { timeout: 30000 },
    );
  const waitStatus = (status) =>
    page.waitForFunction(
      (s) => document.getElementById("guidance-status").textContent === s,
      status,
      { timeout: 15000 },
    );
  const preset = async (id, expected = "success") => {
    await page.selectOption("#preset", id);
    await page.click("#calculate");
    await waitRoute(expected);
  };
  const screenshots = process.env.MATI_LAB_SCREENSHOTS;
  const shot = async (name) => {
    if (screenshots) {
      await mkdir(screenshots, { recursive: true });
      await page.screenshot({
        path: resolve(screenshots, `${name}.png`),
        fullPage: true,
      });
    }
  };
  await waitRoute("success");
  assert.equal(await text("distance"), "7.00 km");
  assert.equal(await text("step-count"), "14");
  assert.match(await text("data-status"), /65,735/);
  await shot("desktop");
  await preset("market");
  assert.equal(await text("distance"), "409 m");
  await page.selectOption("#speed", "4");
  await page.click("#simulate");
  await waitStatus("ON ROUTE");
  await page.locator("details summary").first().click();
  await page.click("#weak-fix");
  await waitStatus("GPS UNAVAILABLE");
  await page.click("#simulate");
  await waitStatus("ON ROUTE");
  await page.click("#off-route");
  await waitStatus("OFF ROUTE");
  await page.selectOption("#speed", "32");
  await page.click("#simulate");
  await waitStatus("ARRIVED");
  assert.equal(await page.locator("#progress").getAttribute("value"), "100");
  await page.click("#stop");
  await preset("dahican", "error");
  assert.match(await text("route-message"), /60 m/);
  assert.equal(await text("distance"), "—");
  await preset("dahican-amihan-turnoff");
  assert.equal(await text("distance"), "12.9 km");
  assert.match(await text("route-caution"), /not a stopping place/);
  assert.ok(await page.locator("#gps-start").isEnabled());
  await preset("dahican-amihan-lane");
  assert.equal(await text("distance"), "13.1 km");
  assert.match(await text("route-caution"), /Simulation only/);
  assert.ok(await page.locator("#gps-start").isDisabled());
  assert.ok(await page.locator("#simulate").isEnabled());
  // A user switch to custom coordinates must not remove a review-only guard.
  await page.fill("#to-lat", "6.9238987");
  await page.fill("#to-lon", "126.2800486");
  assert.equal(await page.locator("#to-place").inputValue(), "custom");
  await page.click("#calculate");
  await waitRoute("success");
  assert.ok(await page.locator("#gps-start").isDisabled());
  await preset("dahican-approach");
  assert.equal(await text("distance"), "12.5 km");
  assert.match(await text("route-caution"), /not a verified public entrance/);
  assert.equal(await page.locator("#to-place").inputValue(), "wp:dahican");
  await preset("cabuaya", "error");
  assert.match(await text("route-message"), /No permitted connected road/);
  await preset("cabuaya-approach");
  assert.equal(await text("distance"), "128.0 km");
  assert.match(await text("route-caution"), /Simulation-only/);
  assert.ok(await page.locator("#gps-start").isDisabled());
  assert.ok(await page.locator("#simulate").isEnabled());
  await page.locator('input[value="motorcycle"] + span').click();
  await preset("market");
  assert.equal(await text("distance"), "409 m");
  // Only emulated location data: explicit permission, local watcher, off-route and manual reroute.
  await context.grantPermissions(["geolocation"], { origin });
  await context.setGeolocation({
    latitude: 6.95744,
    longitude: 126.20773,
    accuracy: 5,
  });
  await page.locator("#field-details summary").click();
  await page.selectOption("#field-device", "other");
  await page.click("#field-start");
  await page.click("#gps-start");
  await waitStatus("ON ROUTE");
  assert.ok(await page.locator("#use-fix").isEnabled());
  await context.setGeolocation({
    latitude: 6.95012,
    longitude: 126.21707,
    accuracy: 5,
  });
  await waitStatus("CHECKING POSITION");
  await context.setGeolocation({
    latitude: 6.95196,
    longitude: 126.21626,
    accuracy: 5,
  });
  await waitStatus("OFF ROUTE");
  assert.ok(await page.locator("#reroute").isEnabled());
  await page.click("#reroute");
  await waitRoute("success");
  await waitStatus("ON ROUTE");
  await page.click("#gps-stop");
  assert.equal(
    await text("gps-status"),
    "Location is off. Positions stay in this tab.",
  );
  assert.ok(await page.locator("#use-fix").isDisabled());
  await page.selectOption('[data-check="gps-stopped"]', "pass");
  await page.click("#field-stop");
  const downloaded = page.waitForEvent("download");
  await page.click("#field-download");
  const report = JSON.parse(
    await readFile(await (await downloaded).path(), "utf8"),
  );
  assert.equal(report.device, "other");
  assert.ok(report.fixes >= 3);
  assert.equal(report.checks["gps-stopped"], "pass");
  assert.doesNotMatch(
    JSON.stringify(report),
    /"(?:lat|lon|latitude|longitude|timestamp|coordinates)"\s*:/,
  );
  await page.locator("#field-details summary").click();
  // Narrow responsive layout: verify simulation status and next instruction alongside the map.
  await preset("market");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click("#fit");
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  await shot("mobile");
  await page.selectOption("#speed", "1");
  await page.check("#follow");
  await page.click("#simulate");
  await waitStatus("ON ROUTE");
  assert.ok(await page.locator("#mobile-guide").isVisible());
  await page.click("#mobile-guide-action");
  assert.match(await text("mobile-guide-status"), /PAUSED/);
  // Geographic marker and route stay aligned; zoom button does not mutate the navigation state.
  const before = await page.locator("#progress").getAttribute("value");
  await page.click("#zoom-in");
  assert.equal(await page.locator("#progress").getAttribute("value"), before);
  await shot("mobile-navigation");
  await page.click("#mobile-guide-action");
  assert.match(await text("mobile-guide-status"), /RUNNING/);
  await page.click("#stop");
  assert.deepEqual(errors, []);
  assert.ok(requests.length > 0);
  assert.deepEqual(
    requests.filter(
      (url) =>
        !url.startsWith(`${origin}/`) && !url.startsWith(`blob:${origin}/`),
    ),
    [],
  );
  console.log(
    "Chromium smoke passed: desktop/mobile layout, route/car/motorcycle, GPS fault recovery, arrival, original-pin rejection, explicit waypoint routes, preview-only Cabuaya, aggregate report export, emulated live GPS, manual reroute, zoom, no page errors or external requests.",
  );
} finally {
  if (browser) await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
