// Cascade engine: time-stepped dependency simulation. No DOM, so it runs in Node tests too.
(function (root) {
  function resolveAttacks(scenario, nodes) {
    if (typeof scenario.attacks === "string" && scenario.attacks.startsWith("comp:")) {
      const comp = scenario.attacks.slice(5);
      return nodes.filter(n => (n.comps || []).includes(comp)).map(n => ({ id: n.id, at: 0 }));
    }
    return scenario.attacks.slice();
  }

  function isAttacked(attacks, id, t) {
    return attacks.some(a => a.id === id && t >= a.at && (a.restoreAt == null || t < a.restoreAt));
  }

  function isStarved(node, functional) {
    return node.deps.some(group => !group.some(dep => functional[dep]));
  }

  // Returns per-step states, transition events and summary series.
  function simulate(nodes, attacks, opts) {
    const hours = opts.hours, dt = opts.dt, fuelNode = opts.fuelNode;
    const backupLeft = {};
    for (const n of nodes) backupLeft[n.id] = n.backupH;

    const times = [], states = [], events = [], downSeries = [], backupSeries = [];
    let prev = null;

    for (let step = 0; step * dt <= hours + 1e-9; step++) {
      const t = +(step * dt).toFixed(4);
      const attacked = {}, functional = {};
      for (const n of nodes) {
        attacked[n.id] = isAttacked(attacks, n.id, t);
        functional[n.id] = !attacked[n.id];
      }
      // Greatest fixpoint: knock out nodes that are starved and have no backup left,
      // until nothing else falls. Handles instant chains and dependency cycles.
      let changed = true;
      while (changed) {
        changed = false;
        for (const n of nodes) {
          if (functional[n.id] && isStarved(n, functional) && backupLeft[n.id] <= 1e-9) {
            functional[n.id] = false;
            changed = true;
          }
        }
      }

      const state = {};
      let down = 0, onBackup = 0;
      for (const n of nodes) {
        let s;
        if (!functional[n.id]) s = attacked[n.id] ? "attacked" : "down";
        else if (isStarved(n, functional)) s = "backup";
        else s = "up";
        state[n.id] = { s, b: backupLeft[n.id] };
        if (s === "down" || s === "attacked") down++;
        if (s === "backup") onBackup++;
        if (prev && prev[n.id].s !== s) events.push({ t, id: n.id, from: prev[n.id].s, to: s });
      }

      // Burn backup for nodes running on it; refuelable generators don't burn while fuel flows.
      for (const n of nodes) {
        if (state[n.id].s !== "backup") continue;
        const fuelled = n.refuel && fuelNode && n.id !== fuelNode && functional[fuelNode];
        if (!fuelled) backupLeft[n.id] = Math.max(0, backupLeft[n.id] - dt);
      }

      times.push(t); states.push(state); downSeries.push(down); backupSeries.push(onBackup);
      prev = state;
    }
    return { times, states, events, downSeries, backupSeries };
  }

  // Knock out each node alone (permanently) and measure the outage it causes elsewhere.
  function criticality(nodes, opts) {
    return nodes.map(n => {
      const r = simulate(nodes, [{ id: n.id, at: 0 }], opts);
      let nodeHours = 0;
      for (const st of r.states)
        for (const id in st) if (id !== n.id && st[id].s === "down") nodeHours += opts.dt;
      const last = r.states[r.states.length - 1];
      const reach = Object.keys(last).filter(id => id !== n.id && last[id].s === "down").length;
      return { id: n.id, nodeHours, reach };
    }).sort((a, b) => b.nodeHours - a.nodeHours);
  }

  // Nodes ordered into columns by dependency depth, for a left-to-right layout.
  function depthLayers(nodes) {
    const byId = Object.fromEntries(nodes.map(n => [n.id, n]));
    const depth = {};
    const visit = (id, seen) => {
      if (depth[id] != null) return depth[id];
      if (seen.has(id)) return 0; // cycle guard
      seen.add(id);
      const n = byId[id];
      let d = 0;
      for (const g of n.deps) for (const dep of g) d = Math.max(d, visit(dep, seen) + 1);
      seen.delete(id);
      return (depth[id] = d);
    };
    nodes.forEach(n => visit(n.id, new Set()));
    return depth;
  }

  const api = { resolveAttacks, simulate, criticality, depthLayers, isStarved };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CascadeSim = api;
})(typeof window !== "undefined" ? window : globalThis);
