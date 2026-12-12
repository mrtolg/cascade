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

test("restore: services restart in order after power returns, not all at once", () => {
  const r = sim.simulate(data.NODES, [{ id: "grid", at: 0, restoreAt: 36 }], opts);
  assert.equal(at(r, 30).traffic.s, "down");
  assert.equal(at(r, 36).grid.s, "restoring");   // grid itself needs 1h to re-energise
  assert.equal(at(r, 36).traffic.s, "down");
  assert.equal(at(r, 37).subN.s, "restoring");
  assert.equal(at(r, 38).subN.s, "up");
  assert.equal(at(r, 40).traffic.s, "up");
});

test("traffic lights out only slows fuel deliveries", () => {
  const r = sim.simulate(data.NODES, [{ id: "traffic", at: 0 }], opts);
  assert.equal(at(r, 24).tanker.s, "degraded");
  assert.ok(Math.abs(at(r, 24).tanker.cap - 0.7) < 1e-9);
});

test("refuel: generators burn backup once fuel deliveries stop", () => {
  const r = sim.simulate(data.NODES, [{ id: "grid", at: 0 }, { id: "fuelterm", at: 0 }], opts);
  // tankers run on the fuel they carry for 12h, then generators start burning their own stock
  assert.equal(at(r, 11.75).tanker.s, "backup");
  assert.equal(at(r, 12).tanker.s, "down");
  assert.equal(at(r, 19.75).exch.s, "backup");  // 8h of its own fuel
  assert.equal(at(r, 20).exch.s, "down");
});

test("batteries recharge on mains, so a second outage is survived as long as the first", () => {
  const r = sim.simulate(data.NODES, [{ id: "subS", at: 0, restoreAt: 2 }, { id: "subS", at: 11 }], opts);
  // subS back at T+3 after restart; mastS used 3h of 4h, then recharges 4h over 8h
  assert.equal(at(r, 14.75).mastS.s, "backup");
  assert.equal(at(r, 15).mastS.s, "down");
});

test("supply-chain scenario hits every node with the shared component", () => {
  const sc = data.SCENARIOS.find(s => s.id === "vendor");
  const ids = sim.resolveAttacks(sc, data.NODES).map(a => a.id).sort();
  assert.deepEqual(ids, ["pump", "subN", "subS", "wtw"]);
});

test("soft dependency: exchange flood slows the hospital instead of stopping it", () => {
  const r = sim.simulate(data.NODES, [{ id: "exch", at: 0 }], opts);
  // masts lose the exchange (hard dep): North dies after 1h, South after 4h.
  // While either mast group works the hospital is at full service; then it drops to 80%.
  assert.equal(at(r, 1).mastN.s, "down");
  assert.equal(at(r, 3.75).hosp.s, "up");
  const s = at(r, 4);
  assert.equal(s.mastS.s, "down");
  assert.equal(s.hosp.s, "degraded");
  assert.ok(Math.abs(s.hosp.cap - 0.8) < 1e-9);
});

test("soft losses multiply: hospital without masts, traffic lights and ambulances", () => {
  const r = sim.simulate(data.NODES, [{ id: "mastN", at: 0 }, { id: "mastS", at: 0 }, { id: "traffic", at: 0 }, { id: "amb", at: 0 }], opts);
  assert.ok(Math.abs(at(r, 0).hosp.cap - 0.8 * 0.85 * 0.75) < 1e-9);
});

test("degraded nodes count towards criticality as partial outage", () => {
  const rank = sim.criticality(data.NODES, opts);
  const traffic = rank.find(r => r.id === "traffic");
  // traffic lights take down tankers (hard) and slow hospital + ambulances (soft)
  assert.ok(traffic.nodeHours > 0);
  assert.equal(sim.serviceLoss({ s: "degraded", cap: 0.7 }).toFixed(2), "0.30");
});

test("ambulance is a capability: losing 999 slows it, losing fuel stops it", () => {
  const no999 = sim.simulate(data.NODES, [{ id: "c999", at: 0 }], opts);
  assert.equal(at(no999, 1).amb.s, "degraded");
  assert.ok(Math.abs(at(no999, 1).amb.cap - 0.4) < 1e-9);
  // petrol stations alone out: crews refuel from tanker-filled bunkers, a bit slower
  const noPetrol = sim.simulate(data.NODES, [{ id: "petrol", at: 0 }], opts);
  assert.equal(at(noPetrol, 24).amb.s, "degraded");
  assert.ok(Math.abs(at(noPetrol, 24).amb.cap - 0.9) < 1e-9);
  // tankers alone out: forecourts still sell fuel
  assert.notEqual(at(sim.simulate(data.NODES, [{ id: "tanker", at: 0 }], opts), 24).amb.s, "down");
  // both out: vehicles run on what is in their tanks, then stop
  const noFuel = sim.simulate(data.NODES, [{ id: "tanker", at: 0 }, { id: "petrol", at: 0 }], opts);
  assert.equal(at(noFuel, 5.75).amb.s, "backup");
  assert.equal(at(noFuel, 6).amb.s, "down");
});

test("every node carries an evidence status", () => {
  for (const n of data.NODES) assert.ok(["verified", "partial", "assumed"].includes(n.ev.status), n.id);
  assert.equal(data.NODES.find(n => n.id === "hosp").backupH, 200);
});

test("N-2: the two redundant substations are the most dangerous pair", () => {
  const r = sim.pairAnalysis(data.NODES, opts);
  const n = data.NODES.length;
  assert.equal(r.pairs.length, (n * (n - 1)) / 2);
  const top = r.pairs[0];
  assert.deepEqual([top.a, top.b].sort(), ["subN", "subS"]);
  assert.ok(top.extra > 0); // together far worse than the two failures added up
  const i = r.ids.indexOf("subN"), j = r.ids.indexOf("subS");
  assert.equal(r.matrix[i][j], r.matrix[j][i]);
});

test("impact weighting: an hour without the hospital costs more than without traffic lights", () => {
  const byId = Object.fromEntries(data.NODES.map(n => [n.id, n]));
  assert.ok(sim.weight(byId.hosp) > sim.weight(byId.traffic) * 3);
  const r = sim.simulate(data.NODES, [{ id: "traffic", at: 0 }], opts);
  // impact at T+0 = traffic lights fully lost + the soft slow-downs it causes
  const expected = data.NODES.reduce((h, n) => h + sim.serviceLoss(at(r, 0)[n.id]) * sim.weight(n), 0);
  assert.ok(Math.abs(r.impactSeries[0] - expected) < 1e-6);
});

test("harden: measures change a copy of the model, never the original", () => {
  const hard = sim.applyMeasures(data.NODES, data.MEASURES);
  const byId = Object.fromEntries(hard.map(n => [n.id, n]));
  assert.equal(byId.mastN.backupH, 12);
  assert.equal(byId.hosp.soft.find(g => g.on[0] === "pump").loss, 0.1);
  assert.equal(data.NODES.find(n => n.id === "mastN").backupH, 1);
  assert.equal(data.NODES.find(n => n.id === "hosp").soft.find(g => g.on[0] === "pump").loss, 0.5);
});

test("harden: a second SCADA vendor stops the vendor attack reaching the water works", () => {
  const vendor = data.SCENARIOS.find(s => s.id === "vendor");
  const m = data.MEASURES.find(x => x.id === "scada-2nd");
  const hard = sim.applyMeasures(data.NODES, [m]);
  const hitAfter = sim.resolveAttacks(vendor, hard).map(a => a.id);
  assert.ok(!hitAfter.includes("wtw") && !hitAfter.includes("pump"));
  const r = sim.rankMeasures(data.NODES, vendor, data.MEASURES, opts).find(x => x.id === "scada-2nd");
  assert.ok(r.saving > 0);
});

test("harden: longer mast batteries cut the harm of the substation cyber attack", () => {
  const sc = data.SCENARIOS.find(s => s.id === "subN-cyber");
  const r = sim.rankMeasures(data.NODES, sc, data.MEASURES, opts).find(x => x.id === "mast-batt");
  assert.ok(r.after < r.base);
});

test("scorecard: blackout recovers, storm does not, and recovery waits on power", () => {
  const card = id => {
    const sc = data.SCENARIOS.find(s => s.id === id), a = sim.resolveAttacks(sc, data.NODES);
    return sim.scorecard(data.NODES, sim.simulate(data.NODES, a, opts), a, opts);
  };
  const blackout = card("blackout"), storm = card("storm");
  assert.ok(blackout.mttr > 12 && blackout.mttr < 48); // some out from T+0, others fail late and recover sooner
  assert.equal(blackout.notRecovered, 0);
  assert.equal(storm.mttr, null);
  assert.ok(storm.availability < blackout.availability);
  assert.ok(blackout.recoveryDependency > 0.5);  // most downtime is waiting for power, not own restart
  assert.equal(blackout.hub.id, "grid");
  assert.equal(blackout.sharedComp.name, "SCADA-VX");
});

test("fuel chain: a long blackout drains the terminal, then tankers, then generators", () => {
  const r = sim.simulate(data.NODES, [{ id: "grid", at: 0 }], opts);
  assert.equal(at(r, 12).fuelterm.s, "down");
  assert.equal(at(r, 24).tanker.s, "down");
  assert.equal(at(r, 32).exch.s, "down");      // 8h of its own fuel after deliveries stop
});

test("generator fuel does not refill from mains while tankers are out", () => {
  // power back at T+36, fuel terminal stays out: exchange is on mains but its tank stays empty
  const r = sim.simulate(data.NODES, [{ id: "grid", at: 0, restoreAt: 36 }, { id: "fuelterm", at: 0 }], opts);
  assert.equal(at(r, 48).exch.s, "up");
  assert.ok(at(r, 48).exch.b < 1e-9);
});

test("criticality ranks the grid supply point first", () => {
  const rank = sim.criticality(data.NODES, opts);
  assert.equal(rank[0].id, "grid");
  assert.ok(rank[0].nodeHours > rank[rank.length - 1].nodeHours);
});
