(function () {
  const { SECTORS, NODES, SCENARIOS, MEASURES, FUEL_NODE, HOURS, DT } = window.CascadeData;
  const Sim = window.CascadeSim;
  const opts = { hours: HOURS, dt: DT, fuelNode: FUEL_NODE };
  const byId = Object.fromEntries(NODES.map(n => [n.id, n]));
  const $ = id => document.getElementById(id);
  const SVGNS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs = {}, parent) => {
    const e = document.createElementNS(SVGNS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  const STATUS_LABEL = { up: "up", degraded: "slowed", backup: "on backup", restoring: "restarting", down: "DOWN", attacked: "ATTACKED" };
  const ON_FUEL = new Set(["tanker", "amb", "fuelterm"]); // backup is fuel, not batteries
  const pct = c => `${Math.round(c * 100)}%`;
  const EV_LABEL = { verified: "sourced", partial: "partly sourced", assumed: "assumption" };
  const TOTAL_WEIGHT = NODES.reduce((h, n) => h + Sim.weight(n), 0);
  const fmtM = v => `${(v / 1e6).toFixed(1)}M`; // service person-hours, in millions
  const fmtT = t => `T+${t.toFixed(t % 1 ? 2 : 1)}h`;

  let attacks = [], result = null, step = 0, timer = null, selected = null;
  // Harden mode: chosen measures give a modified copy of the model; baseResult is the same
  // scenario without them, for the before/after comparison.
  const chosen = new Set();
  let model = NODES, modelById = byId, baseResult = null, scenario = null;

  // ---------- layout: columns by dependency depth, rows grouped by sector ----------
  const depth = Sim.depthLayers(NODES);
  const maxDepth = Math.max(...Object.values(depth));
  const sectorOrder = Object.keys(SECTORS);
  const pos = {};
  for (let d = 0; d <= maxDepth; d++) {
    const col = NODES.filter(n => depth[n.id] === d)
      .sort((a, b) => sectorOrder.indexOf(a.sector) - sectorOrder.indexOf(b.sector));
    col.forEach((n, i) => {
      // Dense columns zig-zag left/right so neighbouring labels don't collide.
      const zig = col.length > 5 ? (i % 2 ? 38 : -38) : 0;
      pos[n.id] = { x: 80 + d * (800 / Math.max(1, maxDepth)) + zig, y: (640 / (col.length + 1)) * (i + 1) - 10 };
    });
  }

  // ---------- draw static graph ----------
  const svg = $("graph");
  const gEdges = el("g", {}, svg), gNodes = el("g", {}, svg);
  const edgeEls = [];
  for (const n of NODES) for (const group of n.deps) for (const dep of group) {
    const a = pos[dep], b = pos[n.id];
    const mx = (a.x + b.x) / 2;
    const path = el("path", { class: "edge", d: `M${a.x + 20},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x - 20},${b.y}` }, gEdges);
    edgeEls.push({ path, from: dep, to: n.id });
  }
  // Soft dependencies: thin dotted lines; they slow the target down rather than stop it.
  for (const n of NODES) for (const soft of n.soft || []) for (const dep of soft.on) {
    const a = pos[dep], b = pos[n.id];
    const mx = (a.x + b.x) / 2;
    const path = el("path", { class: "edge soft", d: `M${a.x + 20},${a.y} C${mx},${a.y + 30} ${mx},${b.y - 30} ${b.x - 20},${b.y}` }, gEdges);
    edgeEls.push({ path, from: dep, to: n.id, soft: true });
  }
  const nodeEls = {};
  for (const n of NODES) {
    const p = pos[n.id], color = SECTORS[n.sector].color;
    const g = el("g", { class: "node up", transform: `translate(${p.x},${p.y})` }, gNodes);
    g.dataset.ev = n.ev.status;
    el("circle", { class: "pulse", r: 20 }, g);
    el("circle", { class: "core", r: 20, stroke: color }, g);
    const icon = el("text", { class: "icon", y: 5, fill: color }, g);
    icon.textContent = SECTORS[n.sector].icon;
    const label = el("text", { class: "label", y: 36 }, g);
    label.textContent = n.name;
    const sub = el("text", { class: "sub", y: 49 }, g);
    g.addEventListener("click", () => { onNodeClick(n.id); showTab("node"); });
    nodeEls[n.id] = { g, sub };
  }
  $("legend").innerHTML = Object.values(SECTORS)
    .map(s => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join("") +
    `<span class="evkey"><b class="ring verified"></b>sourced <b class="ring partial"></b>partly sourced <b class="ring assumed"></b>assumption</span>`;

  // ---------- scenarios ----------
  const sel = $("scenario");
  sel.innerHTML = SCENARIOS.map(s => `<option value="${s.id}">${s.name}</option>`).join("");
  sel.addEventListener("change", () => loadScenario(sel.value));

  function loadScenario(id) {
    scenario = SCENARIOS.find(s => s.id === id);
    $("blurb").textContent = scenario.blurb;
    rerun(0);
  }

  function onNodeClick(id) {
    selected = id;
    // Clicking toggles a T+0 attack on the node; this turns the run into a custom scenario.
    const i = attacks.findIndex(a => a.id === id);
    if (i >= 0) attacks.splice(i, 1); else attacks.push({ id, at: 0 });
    if (sel.value !== "custom") { sel.value = "custom"; $("blurb").textContent = "Modified scenario. Click nodes to add or remove attacks."; }
    rerun(step);
  }

  // ---------- simulation + rendering ----------
  // The scenario as it stands: a named one (re-resolved per model, since a fix can change
  // which sites a vendor attack reaches) or the custom list of clicked attacks.
  const currentSpec = () => (sel.value === "custom" ? { attacks: attacks.slice() } : scenario);

  function rerun(keepStep) {
    const spec = currentSpec();
    if (sel.value !== "custom") attacks = Sim.resolveAttacks(spec, NODES);
    model = Sim.applyMeasures(NODES, MEASURES.filter(m => chosen.has(m.id)));
    modelById = Object.fromEntries(model.map(n => [n.id, n]));
    result = Sim.simulate(model, Sim.resolveAttacks(spec, model), opts);
    baseResult = chosen.size ? Sim.simulate(NODES, Sim.resolveAttacks(spec, NODES), opts) : null;
    drawHarden(spec);
    drawScore(spec);
    $("slider").max = result.times.length - 1;
    step = Math.min(keepStep, result.times.length - 1);
    drawChart();
    render();
  }

  function render() {
    const st = result.states[step], t = result.times[step];
    $("clock").textContent = fmtT(t);
    $("slider").value = step;
    let up = 0, degraded = 0, backup = 0, down = 0;
    for (const n of NODES) {
      const s = st[n.id];
      const { g, sub } = nodeEls[n.id];
      g.setAttribute("class", `node ${s.s} ev-${n.ev.status}${selected === n.id ? " selected" : ""}`);
      sub.textContent = s.s === "backup" ? `${n.refuel || ON_FUEL.has(n.id) ? "fuel" : "battery"} ${s.b.toFixed(1)}h${s.cap < 1 ? " · " + pct(s.cap) : ""}`
        : s.s === "degraded" ? `${pct(s.cap)} capacity` : "";
      if (s.s === "up") up++; else if (s.s === "degraded") degraded++; else if (s.s === "backup") backup++; else down++;
    }
    for (const e of edgeEls) {
      const fs = st[e.from].s;
      const cut = fs === "down" || fs === "attacked" || fs === "restoring";
      e.path.setAttribute("class", `edge${e.soft ? " soft" : ""}${cut ? " cut" : ""}`);
    }
    $("nUp").textContent = up; $("nDegraded").textContent = degraded; $("nBackup").textContent = backup; $("nDown").textContent = down;
    $("impactNow").textContent = pct(result.impactSeries[step] / TOTAL_WEIGHT);
    $("impactMini").innerHTML = `<b>${pct(result.impactSeries[step] / TOTAL_WEIGHT)}</b> lost`;

    const commsDead = ["exch", "mastN", "mastS"].every(id => ["down", "attacked", "restoring"].includes(st[id].s));
    $("banner").classList.toggle("hidden", !commsDead);

    const evs = result.events.filter(e => e.t <= t).slice().reverse();
    $("log").innerHTML = evs.length ? evs.map(e =>
      `<li><span class="t">${fmtT(e.t)}</span>${byId[e.id].name}: <span class="s-${e.to}">${STATUS_LABEL[e.to]}${e.to === "degraded" || (e.to === "backup" && e.cap < 1) ? " to " + pct(e.cap) : ""}</span></li>`).join("")
      : `<li class="muted">No changes yet.</li>`;

    renderDetail(st);
    const cursor = $("chart").querySelector(".cursor-line");
    if (cursor) { const x = (t / HOURS) * 300; cursor.setAttribute("x1", x); cursor.setAttribute("x2", x); }
  }

  function renderDetail(st) {
    if (!selected) return;
    const n = modelById[selected], s = st[n.id];
    const soft = (n.soft || []).map(x => `${x.on.map(id => `<span class="s-${st[id].s}">${byId[id].name}</span>`).join(" <i>and</i> ")} → −${pct(x.loss)} <span class="muted small">(${x.why})</span>`).join("<br>");
    const deps = n.deps.map(g => g.map(id => `<span class="s-${st[id].s}">${byId[id].name}</span>`).join(" <i>or</i> ")).join("<br>");
    $("detail").innerHTML = `
      <b>${n.name}</b> · <span class="s-${s.s}">${STATUS_LABEL[s.s]}${!["down", "attacked", "restoring"].includes(s.s) ? " · " + pct(s.cap) + " capacity" : ""}</span><br>
      <span class="muted">${SECTORS[n.sector].label} · serves ~${n.pop.toLocaleString()} people · severity ${n.sev}${n.sev >= 1 ? " (life-safety)" : ""}</span><br><br>
      <span class="muted">Needs:</span><br>${deps || "<i>nothing (root supply)</i>"}<br><br>
      ${soft ? `<span class="muted">Slowed down by losing:</span><br>${soft}<br><br>` : ""}
      <span class="muted">Own backup:</span> ${n.backupH}h${n.refuel ? " (generator, extended while fuel deliveries run)" : ""}
      ${n.comps ? `<br><span class="muted">Shared components:</span> ${n.comps.join(", ")}` : ""}
      <div class="ev ev-${n.ev.status}"><b>Evidence: ${EV_LABEL[n.ev.status]}</b><br>${n.ev.note}
      ${n.ev.src ? `<br><span class="muted small">Sources: ${n.ev.src}</span>` : ""}</div>`;
  }

  function drawChart() {
    const c = $("chart");
    c.innerHTML = "";
    const max = NODES.length;
    const line = (series, color) => el("polyline", {
      points: series.map((v, i) => `${(result.times[i] / HOURS) * 300},${88 - (v / max) * 84}`).join(" "),
      fill: "none", stroke: color, "stroke-width": 1.6, "vector-effect": "non-scaling-stroke" }, c);
    line(result.degradedSeries, "var(--degraded)");
    line(result.backupSeries, "var(--backup)");
    line(result.downSeries, "var(--down)");
    // Share of the city's (weighted) services lost, 0..100% on the same height.
    const share = (series, color, dash) => el("polyline", {
      points: series.map((v, i) => `${(result.times[i] / HOURS) * 300},${88 - (v / TOTAL_WEIGHT) * 84}`).join(" "),
      fill: "none", stroke: color, "stroke-width": 2.2, "stroke-dasharray": dash || "", "vector-effect": "non-scaling-stroke" }, c);
    if (baseResult) share(baseResult.impactSeries, "#8a93a3", "4 3");
    share(result.impactSeries, "#ffffff");
    el("line", { class: "cursor-line", x1: 0, x2: 0, y1: 0, y2: 90, stroke: "#fff", "stroke-width": 1, "vector-effect": "non-scaling-stroke", opacity: 0.6 }, c);
  }

  function drawCritical() {
    const rank = Sim.criticality(NODES, opts).slice(0, 5);
    const top = rank[0].impact || 1;
    $("critical").innerHTML = rank.map(r =>
      `<li data-id="${r.id}">${byId[r.id].name} <span class="muted small">· takes down ${r.reach} others</span>
       <span class="muted small">· ${fmtM(r.impact)} service person-hours</span>
       <div class="bar" style="width:${(r.impact / top) * 100}%"></div></li>`).join("");
    $("critical").querySelectorAll("li").forEach(li => li.addEventListener("click", () => {
      sel.value = "custom"; attacks = [{ id: li.dataset.id, at: 0 }]; selected = li.dataset.id;
      $("blurb").textContent = `${byId[li.dataset.id].name} knocked out at T+0.`;
      rerun(0); play();
    }));
  }

  // ---------- resilience scorecard ----------
  function drawScore(spec) {
    const now = Sim.scorecard(model, result, Sim.resolveAttacks(spec, model), opts);
    const was = baseResult ? Sim.scorecard(NODES, baseResult, Sim.resolveAttacks(spec, NODES), opts) : null;
    const hrs = v => (v == null ? "none recovered" : `${v.toFixed(1)}h`);
    const rows = [
      ["Service availability", c => pct(c.availability), "share of the city's weighted services delivered over 72h"],
      ["Cumulative service loss", c => fmtM(c.cumulative), "service person-hours lost"],
      ["Service degradation", c => pct(c.degradeShare), "of the loss is services slowed down, not stopped"],
      ["Cascade size", c => `${c.peakCascade} / ${c.total - c.attacked}`, "peak services knocked out indirectly, of those not attacked"],
      ["Population affected", c => `${(c.peakPeople / 1000).toFixed(0)}k+`, "at least this many people lost a service at once"],
      ["Mean time to recovery", c => hrs(c.mttr), c => `${c.recovered} outages ended; ${c.notRecovered} still out at T+72`],
      ["Recovery dependency", c => (c.recoveryDependency == null ? "–" : pct(c.recoveryDependency)), "of downtime spent waiting for another system, not restarting"],
      ["Dependency concentration", c => `${c.hub.count} / ${c.total - 1}`,
        c => `depend on ${byId[c.hub.id].name}; outside power, ${c.hubOther.count} on ${byId[c.hubOther.id].name}${c.sharedComp ? `; ${c.sharedComp.count} sites share ${c.sharedComp.name}` : ""}`],
      ["Resilience improvement", c => (was && c === now ? pct((was.cumulative - now.cumulative) / (was.cumulative || 1)) : "–"), "loss avoided by the fixes ticked in Build resilience"],
      ["Economic impact", () => "not modelled", "needs a sourced £-per-hour figure for each service"],
    ];
    $("score").innerHTML = rows.map(([name, val, hint]) =>
      `<tr><th>${name}<div class="muted small">${typeof hint === "function" ? hint(now) : hint}</div></th>
       <td>${val(now)}</td>${was ? `<td class="was">${val(was)}</td>` : ""}</tr>`).join("");
  }

  // ---------- harden mode ----------
  function drawHarden(spec) {
    const rank = Sim.rankMeasures(NODES, spec, MEASURES, opts);
    const base = rank[0] ? rank[0].base : 0;
    const after = Sim.totalImpact(model, Sim.resolveAttacks(spec, model), opts);
    const cut = base > 0 ? (base - after) / base : 0;
    $("hardSum").innerHTML = !chosen.size
      ? `<span class="muted">No fixes applied. This scenario costs <b>${fmtM(base)}</b> service person-hours.</span>`
      : `<b class="saving">−${pct(cut)}</b> harm with ${chosen.size} fix${chosen.size > 1 ? "es" : ""}: ${fmtM(base)} → ${fmtM(after)} service person-hours.`;
    $("measures").innerHTML = rank.map(r => {
      const m = MEASURES.find(x => x.id === r.id);
      return `<li class="${chosen.has(m.id) ? "on" : ""}${r.saving <= 1e-6 ? " none" : ""}">
        <label><input type="checkbox" data-id="${m.id}"${chosen.has(m.id) ? " checked" : ""}>
        <span title="${m.why}">${m.name}</span> <span class="cost">${m.cost}</span>
        <span class="gain">${r.saving <= 1e-6 ? "no effect here" : r.share < 0.005 ? "<1%" : "−" + pct(r.share)}</span></label>
        <div class="muted small why">${m.why}</div></li>`;
    }).join("");
    $("measures").querySelectorAll("input").forEach(cb => cb.addEventListener("change", () => {
      cb.checked ? chosen.add(cb.dataset.id) : chosen.delete(cb.dataset.id);
      rerun(step);
    }));
    harden.best = rank.filter(r => r.saving > 1e-6).slice(0, 3).map(r => r.id);
  }
  const harden = { best: [] };
  $("bestFixes").addEventListener("click", () => { chosen.clear(); harden.best.forEach(id => chosen.add(id)); rerun(step); });
  $("clearFixes").addEventListener("click", () => { chosen.clear(); rerun(step); });

  // Phones open on the whole map (fits the width); "Zoom map" switches to a readable,
  // swipeable size.
  $("mapZoom").addEventListener("click", () => {
    const z = document.body.classList.toggle("map-zoomed");
    $("mapZoom").textContent = z ? "Whole map" : "Zoom map";
  });

  // ---------- tabs + demo keys ----------
  function showTab(name) {
    document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === name));
    document.querySelectorAll(".panel").forEach(p => p.classList.toggle("on", p.dataset.panel === name));
  }
  document.querySelectorAll(".tabs button").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));

  document.addEventListener("keydown", e => {
    const typing = e.target.closest && e.target.closest("input[type=text], select, textarea");
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (e.key === " ") { e.preventDefault(); timer ? stop() : play(); }
    else if (e.key === "ArrowRight") { stop(); step = Math.min(step + 4, result.times.length - 1); render(); }
    else if (e.key === "ArrowLeft") { stop(); step = Math.max(step - 4, 0); render(); }
    else if (/^[1-9]$/.test(e.key) && SCENARIOS[+e.key - 1]) { stop(); sel.value = SCENARIOS[+e.key - 1].id; loadScenario(sel.value); }
    else if ({ f: 1, s: 1, w: 1, n: 1, l: 1 }[k]) showTab({ f: "fix", s: "score", w: "weak", n: "node", l: "log" }[k]);
  });

  // ---------- playback ----------
  function play() {
    stop();
    if (step >= result.times.length - 1) step = 0;
    $("play").textContent = "❚❚ Pause";
    timer = setInterval(() => {
      if (step >= result.times.length - 1) return stop();
      step++; render();
    }, +$("speed").value);
  }
  function stop() { clearInterval(timer); timer = null; $("play").textContent = "▶ Play"; }
  $("play").addEventListener("click", () => (timer ? stop() : play()));
  $("reset").addEventListener("click", () => { stop(); step = 0; render(); });
  $("speed").addEventListener("change", () => { if (timer) play(); });
  $("slider").addEventListener("input", e => { stop(); step = +e.target.value; render(); });

  // ---------- N-2 heatmap ----------
  function runPair(a, b) {
    stop();
    sel.value = "custom"; attacks = [{ id: a, at: 0 }, { id: b, at: 0 }]; selected = a;
    $("blurb").textContent = `${byId[a].name} and ${byId[b].name} knocked out together at T+0.`;
    rerun(0); play();
  }

  function heatColor(v) { // 0..1 -> dark, red, yellow
    const r = Math.round(30 + 225 * Math.min(1, v * 1.6));
    const g = Math.round(20 + 200 * Math.max(0, v - 0.45) / 0.55);
    return `rgb(${r},${g},${Math.round(30 * (1 - v))})`;
  }

  function drawHeat() {
    const pa = Sim.pairAnalysis(NODES, opts);
    const heat = $("heat"), n = pa.ids.length, pad = 8, cell = (300 - pad) / n;
    const maxExtra = Math.max(...pa.pairs.map(p => p.extra), 1);
    const pairOf = {};
    for (const p of pa.pairs) pairOf[p.a + "|" + p.b] = pairOf[p.b + "|" + p.a] = p;
    const maxSingle = Math.max(...pa.single, 1);
    pa.ids.forEach((id, i) => {
      const c = SECTORS[byId[id].sector].color;
      el("rect", { x: pad + i * cell, y: 0, width: cell - 1, height: 5, fill: c }, heat);
      el("rect", { x: 0, y: pad + i * cell, width: 5, height: cell - 1, fill: c }, heat);
    });
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const a = pa.ids[i], b = pa.ids[j];
      const pr = i === j ? null : pairOf[a + "|" + b];
      const extra = pr ? pr.extra : 0;
      const fill = i === j ? `rgba(255,255,255,${0.08 + 0.5 * pa.single[i] / maxSingle})` : heatColor(Math.max(0, extra) / maxExtra);
      const r = el("rect", { x: pad + j * cell, y: pad + i * cell, width: cell - 1, height: cell - 1, fill, class: "hcell" }, heat);
      r.addEventListener("mouseenter", () => {
        $("heatTip").textContent = i === j
          ? `${byId[a].name} alone: ${fmtM(pa.single[i])} service person-hours lost elsewhere.`
          : extra >= 0
            ? `${byId[a].name} + ${byId[b].name}: ${fmtM(pr.both)} service person-hours lost together vs ${fmtM(pr.apart)} apart (+${fmtM(extra)}: worse together).`
            : `${byId[a].name} + ${byId[b].name}: ${fmtM(pr.both)} service person-hours lost together vs ${fmtM(pr.apart)} apart (overlap: both take out the same services).`;
      });
      r.addEventListener("click", () => (i === j ? onNodeClick(a) : runPair(a, b)));
    }
    $("heatTip").textContent = "Hover a cell for numbers.";
    $("pairs").innerHTML = pa.pairs.slice(0, 5).map(p =>
      `<li data-a="${p.a}" data-b="${p.b}">${byId[p.a].name} + ${byId[p.b].name}
       <span class="muted small">· +${fmtM(p.extra)} service person-hours beyond apart</span></li>`).join("");
    $("pairs").querySelectorAll("li").forEach(li => li.addEventListener("click", () => runPair(li.dataset.a, li.dataset.b)));
  }

  drawCritical();
  // Deep link: ?scenario=storm&t=20&tab=fix&fixes=best&node=hosp opens straight into a moment.
  const q = new URLSearchParams(location.search);
  const startSc = SCENARIOS.find(x => x.id === q.get("scenario")) || SCENARIOS[0];
  sel.value = startSc.id;
  loadScenario(startSc.id);
  if (q.get("fixes") === "best") { harden.best.forEach(id => chosen.add(id)); rerun(0); }
  if (q.get("node") && byId[q.get("node")]) selected = q.get("node");
  if (q.get("t")) { step = Math.min(Math.round(+q.get("t") / DT), result.times.length - 1); render(); }
  if (q.get("tab")) showTab(q.get("tab"));
  setTimeout(drawHeat, 50); // ~0.5s of work: let the first frame paint first
})();
