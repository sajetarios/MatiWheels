// Entirely ephemeral. No session, network, storage, wallet or location adapter.
import {
  matchDrivers,
  transition,
  closedRide,
  sendMessage,
} from "./ride-rules.js";
import { priceFor, pilotPolicy, feeFor } from "./tariff.js";
import { recordCompletedRating } from "./discovery.js";
import { legs } from "./test-road.js";

const durations = [100.4, 158.2];
export const vehicles = ["Car", "Motorcycle", "Pedicab"];
const driver = "driver",
  passenger = "passenger";
export class Simulation {
  constructor({
    role = "watch",
    speed = 1,
    v = 0,
    scenario = "normal",
    rate = 10,
    policies = [],
    random = Math.random,
  } = {}) {
    if (
      ![1, 10].includes(speed) ||
      ![driver, passenger, "watch"].includes(role) ||
      !vehicles[v]
    )
      throw Error("Invalid test setup");
    this.speed = speed;
    this.role = role;
    this.scenario = scenario;
    this.time = 0;
    this.since = 0;
    this.paused = false;
    this.delay = 5 + Math.floor(random() * 11);
    const factor = (scenario === "traffic" ? 2 : 1) * (v === 2 ? 1.5 : 1);
    this.seconds = durations.map((x) => x * factor);
    const price = priceFor(
      policies.find((p) => p.vehicle === v) || pilotPolicy(v),
      1480,
      1,
      rate,
      Math.ceil(this.seconds[1] / 60),
    );
    const request = { a: 0, b: 1, n: 1, v };
    const profile = {
      ref: "test-d",
      name: role === driver ? "You" : "Bot driver",
      votes: 0,
      sum: 0,
      zone: 2,
      online: true,
      seen: Date.now(),
      balance: 100000,
      vehicle: v,
      check: {
        state: "approved",
        expires: Date.now() + 3600000,
        vehicle: { seats: 1, model: vehicles[v] },
      },
    };
    const rows =
      scenario === "none"
        ? []
        : [{ id: "test-d", role: driver, profile: JSON.stringify(profile) }];
    const [pick] = matchDrivers(
      rows,
      request,
      feeFor({ ...price, rate }),
      price,
    );
    this.d = pick?.d;
    this.p = role === passenger ? "You" : "Bot passenger";
    this.trip = {
      ...request,
      ...price,
      id: "TEST-" + crypto.randomUUID().slice(0, 8),
      rate,
      method: "Cash",
      s: 0,
      p: "test-p",
      d: this.d?.id,
      km: pick?.km,
    };
    this.log = [];
    this.plan();
  }
  get age() {
    return this.time - this.since;
  }
  get leg() {
    return this.trip.s >= 4 ? 1 : 0;
  }
  get fraction() {
    const s = this.trip.s;
    return [2, 4].includes(s)
      ? Math.min(1, this.age / this.seconds[this.leg])
      : s === 3 || s === 5 || s === 6
        ? 1
        : 0;
  }
  plan() {
    const { s, offered, stars } = this.trip;
    const step = [
      [passenger, "request", "Request ride", this.delay],
      [driver, "accept", "Accept ride", this.delay],
      [driver, "advance", "Arrive at pickup", this.seconds[0]],
      [driver, "advance", "Start trip", 8],
      [driver, "advance", "Finish trip", this.seconds[1]],
      offered
        ? [driver, "confirmPayment", "Confirm test cash", 5]
        : [passenger, "offerPayment", "Offer test cash", 5],
      stars ? null : [passenger, "review", "Rate driver", 5],
    ][s];
    this.next = null;
    if (!step) return;
    if (s === 1 && this.scenario === "cancel" && this.role !== driver)
      step.splice(1, 2, "skip", "Decline");
    if (s === 2 && this.scenario === "cancel" && this.role === driver)
      step.splice(0, 4, passenger, "cancel", "Cancel", 12);
    const [actor, op, label, delay] = step;
    this.next = {
      actor,
      op,
      label,
      auto: this.role !== actor,
      due: actor === this.role && ![2, 4].includes(s) ? 0 : delay,
    };
  }
  tick(seconds) {
    if (this.paused || !Number.isFinite(seconds) || seconds <= 0) return;
    let left = seconds * this.speed;
    while (left > 0 && this.next) {
      const { auto, due, op, actor } = this.next;
      if (!auto) {
        this.time += left;
        break;
      }
      const wait = Math.max(0, due - this.age);
      if (left < wait) {
        this.time += left;
        break;
      }
      this.time += wait;
      left -= wait;
      this.perform(actor, op);
    }
  }
  chat(actor, text) {
    if (this.paused || this.trip.s < 2 || this.trip.s > 5)
      throw Error("Chat unavailable");
    sendMessage(
      this.trip,
      { role: actor },
      { text },
      Math.round(this.time * 1000) + 1,
    );
    this.log.push({ ...this.trip.messages.at(-1) });
    this.log = this.log.slice(-40);
  }
  perform(actor, op, stars = 5) {
    const t = this.trip;
    if (
      (this.trip.s === 0 && op !== "request") ||
      this.paused ||
      !this.next ||
      ![driver, passenger].includes(actor)
    )
      throw Error("Inactive test");
    if (
      !["cancel", "skip"].includes(op) &&
      (actor !== this.next.actor ||
        op !== this.next.op ||
        this.age + 1e-6 < this.next.due)
    )
      throw Error("Wait for the next action");
    if (op === "request") {
      t.s = this.d ? 1 : 8;
    } else if (op === "review") {
      if (!Number.isInteger(stars) || stars < 1 || stars > 5)
        throw Error("Invalid rating");
      recordCompletedRating(this.d, stars);
      t.stars = stars;
    } else {
      const result = transition(
        t,
        this.d,
        actor === driver,
        { op, s: t.s },
        Math.round(this.time * 1000) + 1,
      );
      if (result !== "store")
        this.trip = closedRide(t, this.d, result === "settle", this.p);
    }
    this.since = this.time;
    if (this.trip.s === 2) {
      if (this.role !== driver)
        this.chat(driver, "I’m on my way to Mati Baywalk.");
      if (this.role !== passenger)
        this.chat(passenger, "I’ll wait at the pickup point.");
    }
    if (this.trip.s === 3 && this.role !== driver)
      this.chat(driver, "I’m here.");
    this.plan();
  }
}
export function position(leg, fraction) {
  const pts = legs[leg],
    lengths = pts
      .slice(1)
      .map(([x, y], i) => Math.hypot(x - pts[i][0], y - pts[i][1]));
  let remaining = fraction * lengths.reduce((a, b) => a + b, 0);
  for (const [i, len] of lengths.entries()) {
    if (len && remaining <= len)
      return pts[i].map((x, j) => x + ((pts[i + 1][j] - x) * remaining) / len);
    remaining -= len;
  }
  return pts.at(-1);
}
