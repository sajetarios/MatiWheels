import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { capacity } from "../cloud/capacity.js";
const source = readFileSync("web/pilot.js", "utf8");
function client(name) {
  const start = source.indexOf("function " + name + "(");
  return runInNewContext(
    "(" + source.slice(start, source.indexOf("\n}", start) + 2) + ")",
  );
}
test("active rides, online drivers and pending approvals keep their cadence", () => {
  const delay = client("syncDelay");
  for (const state of [{ trip: {} }, { online: true }, { approved: 0 }])
    assert.equal(delay({ approved: 1, ...state }, 90000, 4), 5000);
  assert.equal(delay({ approved: 1 }, 0, 0), 10000);
  assert.equal(delay({ approved: 1 }, 60000, 0), 30000);
  assert.equal(delay({ approved: 1 }, 60000, 4), 60000);
});
test("stationary suppression ends for movement, better fixes, recovery and heartbeat", () => {
  const hold = client("holdStationary");
  const p = { pos: [6.95, 126.21], accuracy: 10 };
  const s = { delivered: p, sent: 1000 };
  assert.equal(hold(s, p, 9000), true);
  assert.equal(hold(s, p, 16000), false);
  for (const change of [
    { pos: [6.951, 126.21] },
    { speed: 4 },
    { accuracy: 4 },
  ])
    assert.equal(hold(s, { ...p, ...change }, 9000), false);
  assert.equal(hold({ ...s, weakReported: true }, p, 9000), false);
});
test("admin distinguishes missing samples from zero and reports threshold crossings", async () => {
  const db = {
    prepare() {
      return this;
    },
    bind(...keys) {
      this.keys = keys;
      return this;
    },
    async all() {
      return {
        results: [1500, 2250, 270].map((hits, i) => ({
          bucket: this.keys[i + 3],
          hits,
        })),
      };
    },
  };
  const rows = await capacity(db, "2026-12-19");
  assert.equal(rows[0].used, null);
  assert.deepEqual(
    rows.slice(3).map((r) => r.warning),
    [50, 75, 90],
  );
});

test("a silent or repeating watch requests a fresh fix without overlapping probes", () => {
  const due = client("needsNavigationFix");
  const s = {requested: 1000, changedAt: 1000, fix: {time: 1000}};
  assert.equal(due(s,3999),false);
  assert.equal(due(s,4000),true);
  s.fix.time=3900;
  assert.equal(due(s,4000),true);
  assert.equal(due({...s,pending:true},4000),false);
  assert.equal(due({...s,changedAt:3900},4000),false);
  assert.equal(due({...s,requested:4000},5000),false);
});

test("a driver without a reported speed can still use the moving upload cadence", () => {
  const moving=client("movingFix");
  const start={pos:[6.95,126.21],accuracy:4};
  assert.equal(moving({...start,pos:[6.9501,126.21]},start),true);
  assert.equal(moving({...start,pos:[6.95002,126.21]},start),false);
  assert.equal(moving({...start,pos:[6.9501,126.21],accuracy:29},start),false);
});

test("Idle clients conserve quota without delaying a booking or active shift", () => {
  const delay = client("syncDelay");
  assert.equal(delay({ approved: true }, 180000, 0), 60000);
  assert.equal(delay({ approved: true, online: true }, 180000, 0), 5000);
  assert.equal(delay({ trip: { s: 3 } }, 180000, 0), 3000);
  assert.equal(delay({ approved: true }, 0, 0), 10000);
});

test("A reconnect only refreshes the visible session, never replays a write", () => {
  const calls = [];
  const state = {
    navigator: {onLine: false}, document: {hidden: false}, busy: false,
    token: "synthetic", window: {mwAuthReady: true}, passengerReady: true,
    t: {trip: {s: 3}}, editingApplication: false, call: op => calls.push(op)
  };
  const start = source.indexOf("function refreshSession()");
  const refresh = runInNewContext("(" + source.slice(start, source.indexOf("\n}", start)+2) + ")", state);
  refresh();
  state.navigator.onLine = true;
  state.document.hidden = true;
  refresh();
  state.document.hidden = false;
  state.busy = true;
  refresh();
  state.busy = false;
  refresh();
  assert.deepEqual(calls, ["get"]);
});
