import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const sim = require("../js/sim.js");
const data = require("../js/data.js");

const opts = { hours: 72, dt: 0.25, fuelNode: data.FUEL_NODE };
const at = (r, hour) => r.states[Math.round(hour / opts.dt)];

test("instant chain: grid loss drops zero-backup dependants at T+0", () => {
  const r = sim.simulate(data.NODES, [{ id: "grid", at: 0 }], opts);
  const s = at(r, 0);
  assert.equal(s.grid.s, "attacked");
  assert.equal(s.subN.s, "down");
  assert.equal(s.traffic.s, "down");
  assert.equal(s.exch.s, "backup");
});

test("battery runs out: masts last 1h after Substation North fails", () => {
  const r = sim.simulate(data.NODES, [{ id: "subN", at: 0 }], opts);
  assert.equal(at(r, 0.75).mastN.s, "backup");
  assert.equal(at(r, 1).mastN.s, "down");
  assert.equal(at(r, 1).mastS.s, "up"); // South still has power
});

test("redundancy: exchange survives losing one substation", () => {
  const r = sim.simulate(data.NODES, [{ id: "subN", at: 0 }], opts);
  assert.equal(at(r, 10).exch.s, "up");
});

test("restore: services come back after power returns", () => {
  const r = sim.simulate(data.NODES, [{ id: "grid", at: 0, restoreAt: 36 }], opts);
  assert.equal(at(r, 30).traffic.s, "down");
  assert.equal(at(r, 36).traffic.s, "up");
  assert.equal(at(r, 36).subN.s, "up");
});

test("refuel: generators burn backup once fuel deliveries stop", () => {
  const r = sim.simulate(data.NODES, [{ id: "grid", at: 0 }], opts);
  // tanker needs traffic lights, which die instantly, so it runs on its own 12h backup.
  assert.equal(at(r, 11).tanker.s, "backup");
  assert.equal(at(r, 12).tanker.s, "down");
  // exchange was refuelled for 12h, then 8h of its own fuel => down at T+20
  assert.equal(at(r, 19.75).exch.s, "backup");
  assert.equal(at(r, 20).exch.s, "down");
});

test("supply-chain scenario hits every node with the shared component", () => {
  const sc = data.SCENARIOS.find(s => s.id === "vendor");
  const ids = sim.resolveAttacks(sc, data.NODES).map(a => a.id).sort();
  assert.deepEqual(ids, ["pump", "subN", "subS", "wtw"]);
});

test("criticality ranks the grid supply point first", () => {
  const rank = sim.criticality(data.NODES, opts);
  assert.equal(rank[0].id, "grid");
  assert.ok(rank[0].nodeHours > rank[rank.length - 1].nodeHours);
});
