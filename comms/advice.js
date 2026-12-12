// Turns a moment of the CASCADE simulation into what a citizen should do.
// Input: simulator state at hour t ({ nodeId: { s, b, cap } }). Output: advice items the council signs
// and sends over the mesh, plus what each place on the offline map should show.
(function () {
  const OUT = ["down", "attacked", "restoring"];
  const START_H = 6; // scenario T+0 = 06:00, 12 Dec 2026

  function timeAt(t) {
    const d = new Date(Date.UTC(2026, 11, 12, START_H, 0, 0) + t * 3600e3);
    return d.toISOString().slice(0, 19) + "Z";
  }
  const fmtT = (t) => `T+${Math.floor(t)}h${t % 1 ? String(Math.round((t % 1) * 60)).padStart(2, "0") : ""}`;

  // Phones lose signal and data when both mast groups are out (the exchange only carries landlines and backhaul).
  function commsDead(st) { return ["mastN", "mastS"].every((id) => OUT.includes(st[id].s)); }

  // Each item: { key (one per service, newer advice replaces older), topic, priority (1 = life-safety), text, place (where to go), effects: { placeId: {closed, add:[kinds], note} } }
  function adviceFor(st) {
    const out = (id) => OUT.includes(st[id].s);
    const onBackup = (id) => st[id].s === "backup";
    const cap = (id) => (out(id) ? 0 : st[id].cap ?? 1);
    const items = [];
    const add = (o) => items.push({ effects: {}, ...o });

    // Comms
    if (commsDead(st) || out("alerts"))
      add({ key: "comms", topic: "comms", priority: 2, text: "Mobile phones, mobile data and emergency alerts are down. Official alerts now come through DEAD DROP. Only trust alerts with the green VERIFIED tick.", place: null });

    // Medical and 999
    if (out("hosp")) add({ key: "hosp", topic: "medical", priority: 1, text: "The Hospital has no power and is closed. For emergencies go to the first aid post at Town Hall.", place: "townhall", effects: { hospital: { closed: true, note: "Closed: no power." } } });
    else if (onBackup("hosp") || cap("hosp") < 1)
      add({ key: "hosp", topic: "medical", priority: 1, text: `The Hospital is open but working at ${Math.round(cap("hosp") * 100)}%${onBackup("hosp") ? " on its generator" : ""}. A&E is for emergencies only. Minor injuries: first aid post at Town Hall.`, place: "hospital", effects: { hospital: { note: `Open, ${Math.round(cap("hosp") * 100)}% capacity. Emergencies only.` } } });
    if (out("c999") || cap("c999") < 0.75)
      add({ key: "c999", topic: "999", priority: 1, text: "999 calls are not getting through. In an emergency send SOS to the Emergency post in this app, or go to the Fire Station or Town Hall in person.", place: "fire", effects: { fire: { add: ["medical"], note: "Emergency post: fire crew and first aid. SOS messages arrive here." } } });
    if (out("amb") || cap("amb") < 0.6)
      add({ key: "amb", topic: "999", priority: 1, text: `Ambulances are ${out("amb") ? "not running" : "badly delayed"}. If you can move a casualty safely, take them to the ${out("hosp") ? "Town Hall first aid post" : "Hospital"}.`, place: out("hosp") ? "townhall" : "hospital" });

    // Water
    if (out("wtw")) add({ key: "water", topic: "water", priority: 1, text: "Tap water is NOT safe to drink anywhere in the city. Boil it for one minute or use bottled water. Water bowser at Market Square.", place: "market", effects: { market: { add: ["water"], note: "Water bowser: bring containers." } } });
    else if (out("pump")) add({ key: "water", topic: "water", priority: 1, text: "Tap water in the South has stopped or is unsafe. Do not drink it. Water bowser at Market Square.", place: "market", effects: { market: { add: ["water"], note: "Water bowser: bring containers." } } });
    else if (onBackup("pump") || onBackup("wtw")) add({ key: "water", topic: "water", priority: 2, text: "Water pumps are on backup power. Tap water is still safe: fill bottles and containers now.", place: null });

    // Power, heat, charging
    const north = out("subN"), south = out("subS");
    if (north || south) {
      const where = north && south ? "across the city" : north ? "in the North" : "in the South";
      add({ key: "power", topic: "power", priority: 2, text: `No power ${where}. Rest centres with heat and phone charging: Town Hall (North) and St Anne's School (South).`, place: "@shelter", effects: { townhall: { add: ["shelter"] }, school: { add: ["shelter"] } } });
    }

    // Money, food, fuel, travel
    if (out("pay") && out("atm")) add({ key: "money", topic: "money", priority: 3, text: "Card payments and cash machines are down. Shops that are open take cash only.", place: null });
    else if (out("pay")) add({ key: "money", topic: "money", priority: 3, text: "Card payments are down. Shops take cash only.", place: null });
    if (out("shops")) add({ key: "food", topic: "food", priority: 2, text: "Supermarkets are closed. Food and hot drinks are available at the rest centres.", place: "@shelter" });
    else if (cap("shops") < 0.8) add({ key: "food", topic: "food", priority: 3, text: "Supermarkets are open but short of stock and taking cash only. Buy only what you need.", place: null });
    if (out("petrol")) add({ key: "petrol", topic: "travel", priority: 3, text: "Petrol stations have no fuel. Do not drive unless it is an emergency.", place: null });
    if (out("traffic")) add({ key: "traffic", topic: "travel", priority: 3, text: "Traffic lights are off. Treat every junction as give-way. Walk where you can.", place: null });
    if (out("rail")) add({ key: "rail", topic: "travel", priority: 3, text: "No trains are running.", place: null });

    if (!items.length) add({ key: "status", topic: "status", priority: 3, text: "All public services are working normally.", place: null });
    return items.sort((a, b) => a.priority - b.priority);
  }

  // Run the CASCADE engine for one scenario. Needs ../js/data.js and ../js/sim.js loaded first.
  function runScenario(id) {
    const D = window.CascadeData, S = window.CascadeSim;
    const sc = D.SCENARIOS.find((s) => s.id === id) || D.SCENARIOS[0];
    const r = S.simulate(D.NODES, S.resolveAttacks(sc, D.NODES), { hours: D.HOURS, dt: D.DT, fuelNode: D.FUEL_NODE, rechargeH: D.RECHARGE_H });
    const firstDark = r.states.findIndex(commsDead);
    return { scenario: sc, result: r, firstDark: firstDark < 0 ? null : r.times[firstDark], dt: D.DT, hours: D.HOURS, nodes: D.NODES };
  }
  function stateAt(run, t) { return run.result.states[Math.min(run.result.states.length - 1, Math.round(t / run.dt))]; }

  window.Advice = { adviceFor, runScenario, stateAt, commsDead, timeAt, fmtT, OUT };
})();
