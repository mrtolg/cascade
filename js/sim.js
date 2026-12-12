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

  // Soft dependencies don't stop a node, they slow it down: each soft group whose members
  // are all down removes its `loss` share of what is left. 1 = full service.
  function capacity(node, functional) {
    let cap = 1;
    for (const soft of node.soft || [])
      if (!soft.on.some(dep => functional[dep])) cap *= 1 - soft.loss;
    return cap;
  }

  // Returns per-step states, transition events and summary series.
  function simulate(nodes, attacks, opts) {
    const hours = opts.hours, dt = opts.dt, fuelNode = opts.fuelNode;
    const rechargeH = opts.rechargeH || 8;
    const backupLeft = {}, restartLeft = {};
    for (const n of nodes) backupLeft[n.id] = n.backupH;

    const times = [], states = [], events = [], downSeries = [], backupSeries = [], degradedSeries = [], impactSeries = [];
    let prev = null;
    const isOut = s => s === "down" || s === "attacked" || s === "restoring";

    for (let step = 0; step * dt <= hours + 1e-9; step++) {
      const t = +(step * dt).toFixed(4);
      const attacked = {}, functional = {};
      for (const n of nodes) {
        attacked[n.id] = isAttacked(attacks, n.id, t);
        // A node that was out stays out until its restart time has run down.
        const wasOut = prev && isOut(prev[n.id].s);
        const restarted = restartLeft[n.id] != null && restartLeft[n.id] <= 1e-9;
        functional[n.id] = !attacked[n.id] && (!wasOut || restarted);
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
      let down = 0, onBackup = 0, degraded = 0, impact = 0;
      for (const n of nodes) {
        let s, cap = 0;
        if (!functional[n.id]) s = attacked[n.id] ? "attacked" : !isStarved(n, functional) ? "restoring" : "down";
        else {
          cap = capacity(n, functional);
          if (isStarved(n, functional)) s = "backup";
          else s = cap < 1 - 1e-9 ? "degraded" : "up";
        }
        state[n.id] = { s, b: backupLeft[n.id], cap };
        impact += serviceLoss(state[n.id]) * weight(n);
        if (isOut(s)) down++;
        if (s === "backup") onBackup++;
        if (s === "degraded") degraded++;
        const p = prev && prev[n.id];
        if (p && (p.s !== s || Math.abs(p.cap - cap) > 1e-9))
          events.push({ t, id: n.id, from: p.s, to: s, cap });
      }

      for (const n of nodes) {
        const s = state[n.id].s;
        if (s === "backup") {
          // Burn backup; refuelable generators don't burn while fuel deliveries work.
          const fuelled = n.refuel && fuelNode && n.id !== fuelNode && functional[fuelNode];
          if (!fuelled) backupLeft[n.id] = Math.max(0, backupLeft[n.id] - dt);
        } else if ((s === "up" || s === "degraded") && !(n.refuel && fuelNode && n.id !== fuelNode && !functional[fuelNode])) {
          // On mains supply: batteries recharge over rechargeH hours. Generator fuel tanks
          // (refuel nodes) only refill while fuel deliveries are running.
          backupLeft[n.id] = Math.min(n.backupH, backupLeft[n.id] + dt * n.backupH / rechargeH);
        }
        // Restart clock: starts once an out node's supply is back, resets if it is lost again.
        if (functional[n.id]) delete restartLeft[n.id];
        else if (!attacked[n.id] && !isStarved(n, functional)) {
          if (restartLeft[n.id] == null) restartLeft[n.id] = n.restartH || 0;
          restartLeft[n.id] -= dt;
        } else delete restartLeft[n.id];
      }

      times.push(t); states.push(state); downSeries.push(down); backupSeries.push(onBackup);
      degradedSeries.push(degraded); impactSeries.push(impact);
      prev = state;
    }
    return { times, states, events, downSeries, backupSeries, degradedSeries, impactSeries };
  }

  // People who feel an hour of this service lost, scaled by how much it harms them.
  function weight(n) { return (n.pop || 0) * (n.sev ?? 1); }

  // Lost share of a node's service in one state: 1 when down, (1 - capacity) when degraded.
  function serviceLoss(st) {
    return st.s === "down" || st.s === "attacked" || st.s === "restoring" ? 1 : 1 - st.cap;
  }

  // Knock out each node alone (permanently) and measure the harm it causes elsewhere:
  // impact = weighted person-hours (ranking), nodeHours = unweighted service-hours.
  function criticality(nodes, opts) {
    const byId = Object.fromEntries(nodes.map(n => [n.id, n]));
    return nodes.map(n => {
      const r = simulate(nodes, [{ id: n.id, at: 0 }], opts);
      let nodeHours = 0, impact = 0;
      for (const st of r.states)
        for (const id in st) if (id !== n.id) {
          const l = opts.dt * serviceLoss(st[id]);
          nodeHours += l; impact += l * weight(byId[id]);
        }
      const last = r.states[r.states.length - 1];
      const reach = Object.keys(last).filter(id => id !== n.id && last[id].s === "down").length;
      return { id: n.id, nodeHours, impact, reach };
    }).sort((a, b) => b.impact - a.impact);
  }

  // Weighted person-hours lost per node for one run: { id: impact }.
  function lossByNode(nodes, attacks, opts) {
    const r = simulate(nodes, attacks, opts);
    const loss = {};
    for (const n of nodes) loss[n.id] = 0;
    for (const st of r.states) for (const n of nodes) loss[n.id] += opts.dt * serviceLoss(st[n.id]) * weight(n);
    return loss;
  }
  const sumExcept = (loss, skip) => Object.keys(loss).reduce((h, id) => (skip.has(id) ? h : h + loss[id]), 0);

  // Outage (weighted person-hours) a run causes, not counting the attacked nodes themselves.
  function outage(nodes, attacks, opts) {
    return sumExcept(lossByNode(nodes, attacks, opts), new Set(attacks.map(a => a.id)));
  }

  // N-2 analysis: knock out every pair together. `extra` compares like with like: the pair's
  // damage to everything else vs each single failure's damage to that same set of nodes.
  // > 0: together far worse than apart (redundancy hiding a shared weakness).
  // < 0: overlap, both failures take out the same services.
  function pairAnalysis(nodes, opts) {
    const ids = nodes.map(n => n.id);
    const singleLoss = ids.map(id => lossByNode(nodes, [{ id, at: 0 }], opts));
    const single = ids.map((id, i) => sumExcept(singleLoss[i], new Set([id])));
    const matrix = ids.map(() => ids.map(() => 0));
    const pairs = [];
    for (let i = 0; i < ids.length; i++) {
      matrix[i][i] = single[i];
      for (let j = i + 1; j < ids.length; j++) {
        const skip = new Set([ids[i], ids[j]]);
        const both = sumExcept(lossByNode(nodes, [{ id: ids[i], at: 0 }, { id: ids[j], at: 0 }], opts), skip);
        const apart = sumExcept(singleLoss[i], skip) + sumExcept(singleLoss[j], skip);
        matrix[i][j] = matrix[j][i] = both;
        pairs.push({ a: ids[i], b: ids[j], both, apart, extra: both - apart });
      }
    }
    pairs.sort((x, y) => y.extra - x.extra);
    return { ids, single, matrix, pairs };
  }

  // ---------- resilience scorecard ----------
  // Every service that depends on `id` through hard dependencies, directly or indirectly.
  function dependents(nodes, id) {
    const out = new Set(), stack = [id];
    while (stack.length) {
      const cur = stack.pop();
      for (const n of nodes) if (!out.has(n.id) && n.deps.some(g => g.includes(cur))) { out.add(n.id); stack.push(n.id); }
    }
    out.delete(id);
    return out;
  }

  // Metrics for one finished run (proposed by Ryan). `attacks` = the resolved attack list.
  function scorecard(nodes, r, attacks, opts) {
    const dt = opts.dt, ids = nodes.map(n => n.id), last = r.states.length - 1;
    const hit = new Set(attacks.map(a => a.id));
    const totalW = nodes.reduce((h, n) => h + weight(n), 0) || 1;
    const out = s => s === "down" || s === "attacked" || s === "restoring";

    const cumulative = r.impactSeries.reduce((h, v) => h + v * dt, 0);
    const availability = 1 - r.impactSeries.reduce((h, v) => h + v, 0) / (r.impactSeries.length * totalW);
    let degradeLoss = 0, waiting = 0, restarting = 0, peakCascade = 0, peakPeople = 0;
    for (const st of r.states) {
      let cascade = 0, people = 0;
      for (const n of nodes) {
        const s = st[n.id].s;
        if (!out(s) && st[n.id].cap < 1) degradeLoss += (1 - st[n.id].cap) * weight(n) * dt;
        if (out(s)) people = Math.max(people, n.pop || 0);
        if (hit.has(n.id)) continue;
        if (s === "down") { cascade++; waiting += dt; }
        if (s === "restoring") { cascade++; restarting += dt; }
      }
      peakCascade = Math.max(peakCascade, cascade);
      peakPeople = Math.max(peakPeople, people);
    }

    // Recovery times: each stretch a service was out that ended before the window closed.
    const recoveries = [];
    let notRecovered = 0;
    for (const id of ids) {
      let from = null;
      r.states.forEach((st, i) => {
        if (out(st[id].s) && from == null) from = r.times[i];
        else if (!out(st[id].s) && from != null) { recoveries.push(r.times[i] - from); from = null; }
      });
      if (from != null) notRecovered++;
    }
    const mttr = recoveries.length ? recoveries.reduce((a, b) => a + b, 0) / recoveries.length : null;

    // Dependency concentration: the single service most others hang on, and the most shared component.
    // (the power root always wins, so also report the biggest hub outside the power sector)
    let hub = null, hubOther = null;
    for (const n of nodes) {
      const d = dependents(nodes, n.id).size;
      if (!hub || d > hub.count) hub = { id: n.id, count: d };
      if (n.sector !== "power" && (!hubOther || d > hubOther.count)) hubOther = { id: n.id, count: d };
    }
    const compCount = {};
    for (const n of nodes) for (const c of n.comps || []) compCount[c] = (compCount[c] || 0) + 1;
    const comp = Object.entries(compCount).sort((a, b) => b[1] - a[1])[0];

    return {
      availability, cumulative, degradeShare: cumulative > 0 ? degradeLoss / cumulative : 0,
      mttr, recovered: recoveries.length, notRecovered,
      peakCascade, attacked: hit.size, total: ids.length, peakPeople,
      recoveryDependency: waiting + restarting > 0 ? waiting / (waiting + restarting) : null,
      hub, hubOther, sharedComp: comp ? { name: comp[0], count: comp[1] } : null,
    };
  }

  // ---------- resilience measures ----------
  // A copy of the model with the chosen measures applied; the original is never changed.
  function applyMeasures(nodes, measures) {
    const copy = nodes.map(n => ({ ...n, soft: (n.soft || []).map(x => ({ ...x })) }));
    const byId = Object.fromEntries(copy.map(n => [n.id, n]));
    for (const m of measures) for (const c of m.changes) {
      const n = byId[c.node];
      if (c.set) Object.assign(n, c.set);
      if (c.comps) n.comps = c.comps.slice();
      for (const key in c.soft || {}) {
        const g = n.soft.find(x => x.on[0] === key);
        if (g) g.loss = c.soft[key];
      }
    }
    return copy;
  }

  // Total harm of one run (service person-hours, weighted).
  function totalImpact(nodes, attacks, opts) {
    return simulate(nodes, attacks, opts).impactSeries.reduce((h, v) => h + v * opts.dt, 0);
  }

  // Saving from each measure on its own against one scenario. `scenario` is resolved
  // against the hardened model, so a measure can change which sites an attack reaches.
  function rankMeasures(nodes, scenario, measures, opts) {
    const base = totalImpact(nodes, resolveAttacks(scenario, nodes), opts);
    return measures.map(m => {
      const hard = applyMeasures(nodes, [m]);
      const after = totalImpact(hard, resolveAttacks(scenario, hard), opts);
      return { id: m.id, base, after, saving: base - after, share: base > 0 ? (base - after) / base : 0 };
    }).sort((a, b) => b.saving - a.saving);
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

  const api = { resolveAttacks, simulate, criticality, depthLayers, isStarved, capacity, serviceLoss, weight, outage, pairAnalysis, applyMeasures, totalImpact, rankMeasures, dependents, scorecard };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CascadeSim = api;
})(typeof window !== "undefined" ? window : globalThis);
