(function () {
  const { SECTORS, NODES, SCENARIOS, FUEL_NODE, HOURS, DT } = window.CascadeData;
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
  const STATUS_LABEL = { up: "up", backup: "on backup", down: "DOWN", attacked: "ATTACKED" };
  const fmtT = t => `T+${t.toFixed(t % 1 ? 2 : 1)}h`;

  let attacks = [], result = null, step = 0, timer = null, selected = null;

  // ---------- layout: columns by dependency depth, rows grouped by sector ----------
  const depth = Sim.depthLayers(NODES);
  const maxDepth = Math.max(...Object.values(depth));
  const sectorOrder = Object.keys(SECTORS);
  const pos = {};
  for (let d = 0; d <= maxDepth; d++) {
    const col = NODES.filter(n => depth[n.id] === d)
      .sort((a, b) => sectorOrder.indexOf(a.sector) - sectorOrder.indexOf(b.sector));
    col.forEach((n, i) => {
      pos[n.id] = { x: 70 + d * (860 / Math.max(1, maxDepth)), y: (640 / (col.length + 1)) * (i + 1) - 10 };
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
  const nodeEls = {};
  for (const n of NODES) {
    const p = pos[n.id], color = SECTORS[n.sector].color;
    const g = el("g", { class: "node up", transform: `translate(${p.x},${p.y})` }, gNodes);
    el("circle", { class: "pulse", r: 20 }, g);
    el("circle", { class: "core", r: 20, stroke: color }, g);
    const icon = el("text", { class: "icon", y: 5, fill: color }, g);
    icon.textContent = SECTORS[n.sector].icon;
    const label = el("text", { class: "label", y: 36 }, g);
    label.textContent = n.name;
    const sub = el("text", { class: "sub", y: 49 }, g);
    g.addEventListener("click", () => onNodeClick(n.id));
    nodeEls[n.id] = { g, sub };
  }
  $("legend").innerHTML = Object.values(SECTORS)
    .map(s => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join("");

  // ---------- scenarios ----------
  const sel = $("scenario");
  sel.innerHTML = SCENARIOS.map(s => `<option value="${s.id}">${s.name}</option>`).join("");
  sel.addEventListener("change", () => loadScenario(sel.value));

  function loadScenario(id) {
    const sc = SCENARIOS.find(s => s.id === id);
    attacks = Sim.resolveAttacks(sc, NODES);
    $("blurb").textContent = sc.blurb;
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
  function rerun(keepStep) {
    result = Sim.simulate(NODES, attacks, opts);
    $("slider").max = result.times.length - 1;
    step = Math.min(keepStep, result.times.length - 1);
    drawChart();
    render();
  }

  function render() {
    const st = result.states[step], t = result.times[step];
    $("clock").textContent = fmtT(t);
    $("slider").value = step;
    let up = 0, backup = 0, down = 0;
    for (const n of NODES) {
      const s = st[n.id];
      const { g, sub } = nodeEls[n.id];
      g.setAttribute("class", `node ${s.s}${selected === n.id ? " selected" : ""}`);
      sub.textContent = s.s === "backup" ? `battery ${s.b.toFixed(1)}h` : "";
      if (s.s === "up") up++; else if (s.s === "backup") backup++; else down++;
    }
    for (const e of edgeEls) {
      const fs = st[e.from].s;
      e.path.setAttribute("class", fs === "down" || fs === "attacked" ? "edge cut" : "edge");
    }
    $("nUp").textContent = up; $("nBackup").textContent = backup; $("nDown").textContent = down;

    const commsDead = ["exch", "mastN", "mastS"].every(id => st[id].s === "down" || st[id].s === "attacked");
    $("banner").classList.toggle("hidden", !commsDead);

    const evs = result.events.filter(e => e.t <= t).slice().reverse();
    $("log").innerHTML = evs.length ? evs.map(e =>
      `<li><span class="t">${fmtT(e.t)}</span>${byId[e.id].name}: <span class="s-${e.to}">${STATUS_LABEL[e.to]}</span></li>`).join("")
      : `<li class="muted">No changes yet.</li>`;

    renderDetail(st);
    const cursor = $("chart").querySelector(".cursor-line");
    if (cursor) { const x = (t / HOURS) * 300; cursor.setAttribute("x1", x); cursor.setAttribute("x2", x); }
  }

  function renderDetail(st) {
    if (!selected) return;
    const n = byId[selected], s = st[n.id];
    const deps = n.deps.map(g => g.map(id => `<span class="s-${st[id].s}">${byId[id].name}</span>`).join(" <i>or</i> ")).join("<br>");
    $("detail").innerHTML = `
      <b>${n.name}</b> · <span class="s-${s.s}">${STATUS_LABEL[s.s]}</span><br>
      <span class="muted">${SECTORS[n.sector].label} · serves ~${n.pop.toLocaleString()} people</span><br><br>
      <span class="muted">Needs:</span><br>${deps || "<i>nothing (root supply)</i>"}<br><br>
      <span class="muted">Own backup:</span> ${n.backupH}h${n.refuel ? " (generator, extended while fuel deliveries run)" : ""}
      ${n.comps ? `<br><span class="muted">Shared components:</span> ${n.comps.join(", ")}` : ""}`;
  }

  function drawChart() {
    const c = $("chart");
    c.innerHTML = "";
    const max = NODES.length;
    const line = (series, color) => el("polyline", {
      points: series.map((v, i) => `${(result.times[i] / HOURS) * 300},${88 - (v / max) * 84}`).join(" "),
      fill: "none", stroke: color, "stroke-width": 1.6, "vector-effect": "non-scaling-stroke" }, c);
    line(result.backupSeries, "var(--backup)");
    line(result.downSeries, "var(--down)");
    el("line", { class: "cursor-line", x1: 0, x2: 0, y1: 0, y2: 90, stroke: "#fff", "stroke-width": 1, "vector-effect": "non-scaling-stroke", opacity: 0.6 }, c);
  }

  function drawCritical() {
    const rank = Sim.criticality(NODES, opts).slice(0, 5);
    const top = rank[0].nodeHours || 1;
    $("critical").innerHTML = rank.map(r =>
      `<li data-id="${r.id}">${byId[r.id].name} <span class="muted small">· takes down ${r.reach} others</span>
       <div class="bar" style="width:${(r.nodeHours / top) * 100}%"></div></li>`).join("");
    $("critical").querySelectorAll("li").forEach(li => li.addEventListener("click", () => {
      sel.value = "custom"; attacks = [{ id: li.dataset.id, at: 0 }]; selected = li.dataset.id;
      $("blurb").textContent = `${byId[li.dataset.id].name} knocked out at T+0.`;
      rerun(0); play();
    }));
  }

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

  drawCritical();
  loadScenario(SCENARIOS[0].id);
})();
