import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Simulation, position } from "../cloud/simulation.js";
import { legs } from "../cloud/test-road.js";

for (const speed of [1, 10]) {
  test("Bot driver, passenger controls at " + speed + "×", () => {
    const sim = new Simulation({ role: "passenger", speed, random: () => 0 });
    sim.perform("passenger", "request");
    sim.tick(4 / speed);
    assert.equal(sim.trip.s, 1);
    sim.tick(2 / speed);
    assert.equal(sim.trip.s, 2);
    sim.chat("passenger", "Hello");
    assert.equal(sim.log.length, 2);
    sim.paused = true;
    sim.tick(1000);
    assert.equal(sim.time, 6);
    sim.paused = false;
    sim.tick(300 / speed);
    assert.equal(sim.trip.s, 5);
    assert.throws(() => sim.perform("driver", "confirmPayment"));
    sim.perform("passenger", "offerPayment");
    sim.tick(5 / speed);
    assert.equal(sim.trip.receipt.driver, "Bot driver");
    sim.perform("passenger", "review", 4);
    assert.equal(sim.trip.stars, 4);
    assert.throws(() => sim.perform("passenger", "review"));
  });
  test("Bot passenger, driver controls at " + speed + "×", () => {
    const sim = new Simulation({ role: "driver", speed });
    sim.tick(16 / speed);
    assert.equal(sim.trip.s, 1);
    sim.perform("driver", "accept");
    assert.throws(() => sim.perform("driver", "advance"));
    sim.tick(101 / speed);
    sim.perform("driver", "advance");
    sim.perform("driver", "advance");
    sim.tick(160 / speed);
    sim.perform("driver", "advance");
    sim.tick(6 / speed);
    sim.perform("driver", "confirmPayment");
    sim.tick(6 / speed);
    assert.equal(sim.trip.stars, 5);
    assert.equal(sim.trip.receipt.passenger, "Bot passenger");
  });
}
test("Heavy traffic, isolated cancellations and simulated unavailability", () => {
  const heavy = new Simulation({ scenario: "traffic" });
  heavy.tick(320);
  assert.equal(heavy.trip.s, 4);
  for (const [scenario, s] of [
    ["cancel", 7],
    ["none", 8],
    ["normal", 6],
  ]) {
    for (const v of [0, 1, 2]) {
      const sim = new Simulation({ scenario, v });
      sim.tick(600);
      assert.equal(sim.trip.s, s);
      assert.equal(sim.next, null);
      assert.equal(!!sim.trip.receipt, s === 6);
    }
  }
  const sim = new Simulation({ role: "driver", scenario: "cancel" });
  sim.tick(20);
  sim.perform("driver", "accept");
  sim.tick(13);
  assert.equal(sim.trip.s, 7);
  assert.equal(heavy.trip.s, 4);
  for (const i of [0, 1]) {
    assert.deepEqual(position(i, 0), legs[i][0]);
    assert.deepEqual(position(i, 1), legs[i].at(-1));
  }
});
test("Simulator bundle has no API, persistent storage, payment or device adapters", () => {
  const js = readFileSync("out/pages/admin/simulation.js", "utf8");
  assert.doesNotMatch(
    js,
    /fetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|indexedDB|geolocation|PaymentRequest|\/api\/pilot|\/admin\/placements|document\.cookie/,
  );
  for (const role of ["passenger", "driver"])
    assert.doesNotMatch(
      readFileSync("out/pages/" + role + "/index.html", "utf8"),
      /simulation\.js/,
    );
});
