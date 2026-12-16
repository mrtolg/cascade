// DEAD DROP prototype on the real Manchester city centre street graph (window.MCR, from OpenStreetMap).
// 1. Shortest walking route (Dijkstra), with streets you can block. 2. Nearest place of a kind.
// 3. Store-and-forward messaging between phones walking the real streets.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const D = window.MCR, NODES = D.nodes, EDGES = D.edges, NAMES = D.names;
  const WALK = 80; // metres a minute

  // Same projection as the data: metres from the top-left corner of the box.
  const lat0 = (D.bbox.S + D.bbox.N) / 2, kx = Math.cos((lat0 * Math.PI) / 180) * 111320, ky = 110540;
  const P = (lat, lon) => [(lon - D.bbox.W) * kx, (D.bbox.N - lat) * ky];

  // ---------- graph ----------
  const adj = NODES.map(() => []);
  EDGES.forEach(([a, b, len], i) => { adj[a].push({ to: b, len, e: i }); adj[b].push({ to: a, len, e: i }); });
  // full polyline of an edge, from its a end to its b end
  const poly = (i) => { const [a, b, , , , f] = EDGES[i], pts = [NODES[a]]; for (let k = 0; k < f.length; k += 2) pts.push([f[k], f[k + 1]]); pts.push(NODES[b]); return pts; };
  const POLY = EDGES.map((_, i) => poly(i));
  const nearestNode = ([x, y]) => { let best = 0, bd = Infinity; NODES.forEach((n, i) => { if (!adj[i].length) return; const d = (n[0] - x) ** 2 + (n[1] - y) ** 2; if (d < bd) { bd = d; best = i; } }); return best; };

  const PLACES = [
    { name: "Manchester Town Hall", at: [53.47926, -2.24413], kinds: ["shelter", "medical", "relay"], note: "Council emergency cell, rest centre and first aid post." },
    { name: "Central Library", at: [53.47813, -2.24465], kinds: ["relay"], note: "Relay post on the roof." },
    { name: "Piccadilly Gardens", at: [53.48073, -2.23725], kinds: ["water", "relay"], note: "Water bowser and relay post." },
    { name: "Central Fire Station", at: [53.48723, -2.23073], kinds: ["emergency", "medical", "relay"], note: "Emergency post: fire crew and first aid. SOS messages arrive here." },
    { name: "Piccadilly station", at: [53.47722, -2.23014], kinds: ["shelter", "relay"], note: "Rest centre in the concourse." },
    { name: "Victoria station", at: [53.48797, -2.24248], kinds: ["relay"], note: "Relay post." },
    { name: "Manchester Cathedral", at: [53.48523, -2.2444], kinds: ["shelter"], note: "Rest centre." },
    { name: "Oxford Road station", at: [53.47378, -2.24228], kinds: ["water"], note: "Water bowser." },
    { name: "Deansgate station", at: [53.4741, -2.25106], kinds: [], note: "" },
  ];
  const KIND = {
    shelter: { label: "Shelter", color: "#2fbf71", icon: "S" },
    water: { label: "Water", color: "#4aa8ff", icon: "W" },
    medical: { label: "First aid", color: "#ff6b6e", icon: "+" },
    emergency: { label: "Emergency post", color: "#ff4d4f", icon: "!" },
    relay: { label: "Relay post", color: "#9fb3c8", icon: "R" },
  };
  for (const p of PLACES) { p.xy = P(...p.at); p.node = nearestNode(p.xy); }
  const HOME = NODES[nearestNode(P(53.4832, -2.2357))]; // Northern Quarter, off Tib St (snapped to the street)
  const MUM = NODES[nearestNode(P(53.4762, -2.2496))];  // Castlefield edge, off Deansgate

  // ---------- Dijkstra with a binary heap ----------
  const blocked = new Set();
  function dijkstra(src, isGoal) {
    const dist = new Float64Array(NODES.length).fill(Infinity), prev = new Int32Array(NODES.length).fill(-1), via = new Int32Array(NODES.length).fill(-1);
    const heap = [[0, src]]; dist[src] = 0;
    const push = (x) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    let settled = 0, goal = -1;
    while (heap.length) {
      const [d, u] = pop();
      if (d > dist[u]) continue;
      settled++;
      if (isGoal(u)) { goal = u; break; }
      for (const { to, len, e } of adj[u]) {
        if (blocked.has(e)) continue;
        if (d + len < dist[to]) { dist[to] = d + len; prev[to] = u; via[to] = e; push([dist[to], to]); }
      }
    }
    if (goal < 0) return null;
    const edges = [];
    for (let u = goal; prev[u] >= 0; u = prev[u]) edges.unshift({ e: via[u], from: prev[u], to: u });
    return { goal, metres: Math.round(dist[goal]), edges, settled };
  }

  // ---------- drawing ----------
  const svg = $("mc-map"), NS = "http://www.w3.org/2000/svg";
  const PAD = 60;
  svg.setAttribute("viewBox", `${-PAD} ${-PAD} ${D.w + 2 * PAD} ${D.h + 2 * PAD}`);
  const el = (tag, attrs, parent = svg) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; };
  const pts = (list) => list.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const gStreets = el("g", {}), gBlocked = el("g", {}), gTrail = el("g", {}), gRoute = el("g", {}), gPlaces = el("g", {}), gPhones = el("g", {}), gPins = el("g", {});
  for (const tier of [3, 2, 1]) EDGES.forEach(([, , , , t], i) => { if (t === tier) el("polyline", { class: `st t${t}`, points: pts(POLY[i]) }, gStreets); });
  for (const p of PLACES) {
    const g = el("g", { class: "pl" }, gPlaces), k = KIND[p.kinds[0]];
    if (k) { el("circle", { cx: p.xy[0], cy: p.xy[1], r: 32, fill: k.color }, g); el("text", { x: p.xy[0], y: p.xy[1] + 14 }, g).textContent = k.icon; }
    else el("circle", { cx: p.xy[0], cy: p.xy[1], r: 12, fill: "#8a94a3" }, g);
    el("text", { class: "lbl", x: p.xy[0], y: p.xy[1] - 44 }, g).textContent = p.name;
    p.g = g;
  }
  $("mc-src").textContent = D.src;
  $("algo-size").textContent = `${NODES.length} junctions and ${EDGES.length} street segments (${Math.round(JSON.stringify(D).length / 1024)} KB)`;

  let start = nearestNode(HOME), end = null, mode = "start", nearKind = null;
  function pin(node, label, color) {
    const [x, y] = NODES[node], g = el("g", { class: "pin" }, gPins);
    el("circle", { cx: x, cy: y, r: 18, fill: color, stroke: "#fff", "stroke-width": 6 }, g);
    el("text", { x, y: y - 30 }, g).textContent = label;
  }
  const streetOf = (e) => NAMES[EDGES[e][3]] || "an unnamed street";
  function directions(r) {
    const steps = [];
    for (const s of r.edges) {
      const name = streetOf(s.e), len = EDGES[s.e][2];
      if (steps.length && steps[steps.length - 1].name === name) steps[steps.length - 1].m += len;
      else steps.push({ name, m: len });
    }
    // fold tiny links (crossings, slip roads) into the step before
    const out = [];
    for (const s of steps) if (s.m < 25 && out.length) out[out.length - 1].m += s.m; else out.push(s);
    return out.map((s) => `${esc(s.name)} · ${Math.round(s.m)} m`);
  }
  function drawRoute() {
    gRoute.innerHTML = ""; gPins.innerHTML = "";
    pin(start, "You", "#6cc4ff");
    let target = end, label = "";
    let r = null, ms = 0;
    if (nearKind) {
      const goals = new Map(); for (const p of PLACES) if (p.kinds.includes(nearKind)) goals.set(p.node, p);
      const t0 = performance.now(); r = dijkstra(start, (u) => goals.has(u)); ms = performance.now() - t0;
      if (r) label = `Nearest ${KIND[nearKind].label.toLowerCase()}: <b>${esc(goals.get(r.goal).name)}</b><div class="muted small">${esc(goals.get(r.goal).note)}</div>`;
    } else if (target != null) {
      pin(target, "Destination", "#ffd34d");
      const t0 = performance.now(); r = dijkstra(start, (u) => u === target); ms = performance.now() - t0;
    }
    for (const p of PLACES) p.g.classList.toggle("dim", !!nearKind && !p.kinds.includes(nearKind));
    if (!nearKind && target == null) { $("route-res").innerHTML = ""; return; }
    if (!r) { $("route-res").innerHTML = `<div class="warn">No way through: every route is blocked. Clear a street to reopen it.</div>`; return; }
    const line = [];
    for (const s of r.edges) { const p = POLY[s.e]; line.push(...(EDGES[s.e][0] === s.from ? p : p.slice().reverse())); }
    el("polyline", { class: "route", points: pts(line) }, gRoute);
    // what the same trip would be with no streets blocked
    let detour = "";
    if (blocked.size) { const keep = [...blocked]; blocked.clear(); const free = dijkstra(start, (u) => u === r.goal); keep.forEach((e) => blocked.add(e)); if (free && free.metres < r.metres) detour = ` <span class="warn">(+${r.metres - free.metres} m detour round blocked streets)</span>`; }
    $("route-res").innerHTML = `${label}<div class="big">${r.metres} m · ${Math.max(1, Math.round(r.metres / WALK))} min walk</div>${detour}<ol>${directions(r).map((s) => `<li>${s}</li>`).join("")}</ol>`;
    $("algo-time").textContent = `This route: ${r.settled} junctions checked in ${ms.toFixed(1)} ms on this device.`;
  }
  function drawBlocked() { gBlocked.innerHTML = ""; for (const e of blocked) el("polyline", { class: "st blocked", points: pts(POLY[e]) }, gBlocked); }

  // ---------- clicks ----------
  const toMap = (ev) => { const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY; const p = pt.matrixTransform(svg.getScreenCTM().inverse()); return [p.x, p.y]; };
  function segDist([x, y], [x1, y1], [x2, y2]) { const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / L)); return Math.hypot(x - x1 - t * dx, y - y1 - t * dy); }
  function nearestEdge(p) { let best = -1, bd = 30; POLY.forEach((pl, i) => { for (let k = 1; k < pl.length; k++) { const d = segDist(p, pl[k - 1], pl[k]); if (d < bd) { bd = d; best = i; } } }); return best; }
  svg.onclick = (ev) => {
    const p = toMap(ev);
    if (mode === "block") {
      const e = nearestEdge(p); if (e < 0) return;
      blocked.has(e) ? blocked.delete(e) : blocked.add(e);
      drawBlocked(); drawRoute(); return;
    }
    const n = nearestNode(p);
    if (mode === "start") { start = n; if (end == null && !nearKind) setMode("end"); }
    else { end = n; nearKind = null; renderChips(); }
    drawRoute();
  };
  const HINT = { start: "Click the map to choose where you are.", end: "Click the map to choose where you want to go.", block: "Click a street to block it (flooding, fire, police cordon). Click it again to reopen it. The route changes at once." };
  function setMode(m) { mode = m; for (const b of $("modes").children) b.classList.toggle("on", b.dataset.m === m); $("hint").textContent = HINT[m]; }
  $("modes").onclick = (e) => { const m = e.target.dataset?.m; if (m) setMode(m); };
  function renderChips() {
    $("near").innerHTML = Object.entries(KIND).map(([k, v]) => `<button data-k="${k}" class="${k === nearKind ? "on" : ""}" style="color:${v.color}">${v.label}</button>`).join("") + (blocked.size ? `<button data-clear="1">Reopen all streets</button>` : "");
  }
  $("near").onclick = (e) => {
    if (e.target.dataset?.clear) { blocked.clear(); drawBlocked(); renderChips(); drawRoute(); return; }
    const k = e.target.dataset?.k; if (!k) return;
    nearKind = nearKind === k ? null : k; renderChips(); drawRoute();
  };

  // ---------- mesh: phones walking the real streets ----------
  const RANGE = 90, RELAY_RANGE = 190, RATE = 0.5, SPEED = 1.4; // metres, hand-offs a second when in range, walking m/s
  let agents, msg, simSec, running = false;
  function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
  function placeOn(a, e, s, dir) { a.e = e; a.s = s; a.dir = dir; const pl = POLY[e]; a.cum = [0]; for (let k = 1; k < pl.length; k++) a.cum.push(a.cum[k - 1] + Math.hypot(pl[k][0] - pl[k - 1][0], pl[k][1] - pl[k - 1][1])); a.len = a.cum[a.cum.length - 1] || 1; }
  function posOf(a) {
    const pl = POLY[a.e], d = a.dir > 0 ? a.s : a.len - a.s;
    let k = 1; while (k < pl.length - 1 && a.cum[k] < d) k++;
    const f = (d - a.cum[k - 1]) / ((a.cum[k] - a.cum[k - 1]) || 1);
    return [pl[k - 1][0] + (pl[k][0] - pl[k - 1][0]) * f, pl[k - 1][1] + (pl[k][1] - pl[k - 1][1]) * f];
  }
  function meshReset() {
    const r = rng(1962);
    agents = [];
    agents.push({ name: "You", fixed: HOME, kind: "you" });
    agents.push({ name: "Mum", fixed: MUM, kind: "mum" });
    if ($("relays").checked) for (const p of PLACES) if (p.kinds.includes("relay")) agents.push({ name: p.name + " relay", fixed: p.xy, kind: "relay" });
    for (let k = 0; k < 200; k++) { const a = { name: "Phone " + (k + 1), kind: "phone", v: SPEED * (0.7 + r() * 0.6) }; placeOn(a, Math.floor(r() * EDGES.length), 0, r() < 0.5 ? 1 : -1); a.s = r() * a.len; agents.push(a); }
    for (const a of agents) a.xy = a.fixed || posOf(a);
    msg = null; simSec = 0; running = false;
    gTrail.innerHTML = ""; $("mesh-trace").innerHTML = "";
    $("mesh-res").innerHTML = `${agents.filter((a) => a.kind === "phone").length} phones carried by people walking the real streets${$("relays").checked ? `, plus ${agents.filter((a) => a.kind === "relay").length} solar relay posts` : ", no relay posts"}. Phone to phone: ${RANGE} m. Relay posts: ${RELAY_RANGE} m.`;
    drawPhones(true);
  }
  function step(dt) {
    for (const a of agents) {
      if (a.fixed) continue;
      a.s += a.v * dt;
      while (a.s >= a.len) {
        const over = a.s - a.len, [ea, eb] = EDGES[a.e], at = a.dir > 0 ? eb : ea;
        const opts = adj[at].filter((x) => x.e !== a.e && !blocked.has(x.e)), list = opts.length ? opts : adj[at];
        const nx = list[Math.floor(Math.random() * list.length)];
        placeOn(a, nx.e, over, EDGES[nx.e][0] === at ? 1 : -1);
        (a.track ||= []).push({ xy: NODES[at], t: simSec });
      }
      a.xy = posOf(a);
    }
    simSec += dt;
    if (!msg) return;
    const p = Math.min(1, RATE * dt);
    for (const a of agents) {
      if (!msg.has.has(a)) continue;
      for (const b of agents) {
        if (msg.has.has(b) || a === b) continue;
        const r = a.kind === "relay" || b.kind === "relay" ? RELAY_RANGE : RANGE;
        if ((a.xy[0] - b.xy[0]) ** 2 + (a.xy[1] - b.xy[1]) ** 2 > r * r || Math.random() > p) continue;
        msg.has.add(b); msg.parent.set(b, { from: a, at: a.xy.slice(), xy: b.xy.slice(), t: simSec });
        if (b.kind === "mum" && msg.done == null) msg.done = simSec;
      }
    }
  }
  function drawPhones(full) {
    if (full) { gPhones.innerHTML = ""; for (const a of agents) { if (a.kind === "relay") el("circle", { class: "rng", cx: a.xy[0], cy: a.xy[1], r: RELAY_RANGE }, gPhones); a.dot = el("circle", { class: "ph", r: a.kind === "phone" ? 9 : 16 }, gPhones); if (a.kind === "mum") { a.dot.setAttribute("stroke", "#fff"); a.dot.setAttribute("stroke-width", 5); const t = el("text", { x: a.xy[0], y: a.xy[1] + 50, fill: "#fff", "font-size": 44, "text-anchor": "middle", "font-family": "ui-monospace, Consolas, monospace", "paint-order": "stroke", stroke: "#0b0d10", "stroke-width": 7 }, gPhones); t.textContent = a.name; } if (a.kind === "relay") { a.dot.setAttribute("rx", 4); } } }
    for (const a of agents) { a.dot.setAttribute("cx", a.xy[0]); a.dot.setAttribute("cy", a.xy[1]); a.dot.classList.toggle("has", !!msg && msg.has.has(a)); }
  }
  // The chain of hand-offs from You to Mum, with the streets each carrier walked in between.
  function trailOf(target) {
    const chain = []; let cur = target;
    while (cur && msg.parent.has(cur)) { const h = msg.parent.get(cur); chain.unshift({ ...h, to: cur }); cur = h.from; }
    return chain;
  }
  function renderMesh() {
    if (!msg) return;
    const reached = msg.has.size, mins = Math.round(((msg.done ?? simSec) - msg.born) / 60);
    const mum = agents.find((a) => a.kind === "mum");
    const chain = trailOf(mum);
    gTrail.innerHTML = "";
    if (msg.done != null && chain.length) {
      const line = [HOME]; let t0 = msg.born;
      const parts = ["You"];
      for (const h of chain) {
        const walked = (h.from.track || []).filter((c) => c.t > t0 && c.t < h.t);
        let m = 0, prev = line[line.length - 1];
        for (const c of walked) { m += Math.hypot(c.xy[0] - prev[0], c.xy[1] - prev[1]); prev = c.xy; line.push(c.xy); }
        line.push(h.at, h.xy);
        parts.push(`${m > 40 ? `(walked ${Math.round(m)} m) ` : ""}→ ${h.to.name}`);
        t0 = h.t;
      }
      el("polyline", { class: "trail", points: pts(line) }, gTrail);
      chain.forEach((h, i) => { el("circle", { cx: h.xy[0], cy: h.xy[1], r: 22, fill: "#ffd34d", stroke: "#0b0d10", "stroke-width": 5 }, gTrail); const t = el("text", { x: h.xy[0], y: h.xy[1] + 10, "text-anchor": "middle", "font-size": 28, "font-weight": 700, fill: "#0b0d10", "font-family": "ui-monospace, Consolas, monospace" }, gTrail); t.textContent = i + 1; });
      $("mesh-trace").innerHTML = `<b>Path:</b> ${esc(parts.join(" "))} · ${chain.length} hops`;
      running = false;
    }
    const straight = Math.round(Math.hypot(HOME[0] - MUM[0], HOME[1] - MUM[1]));
    $("mesh-res").innerHTML = msg.done != null
      ? `<div class="big">Delivered ✓✓ after ${Math.max(1, mins)} min</div>Mum is ${straight} m away in a straight line. The message reached ${reached} of ${agents.length} devices on the way.`
      : `<div>On its way: <b>${reached}</b> device${reached > 1 ? "s" : ""} carrying it sealed, ${mins} min so far.</div><div class="muted small">Blue dots hold the message. Watch walkers carry it across the gaps.</div>`;
  }
  $("send").onclick = () => {
    meshReset();
    const you = agents[0];
    msg = { has: new Set([you]), parent: new Map(), born: simSec, done: null };
    running = true; drawPhones(true); renderMesh();
  };
  $("mesh-reset").onclick = meshReset;
  $("relays").onchange = meshReset;

  // Time: 1 real second = 60 s of town life, so a 30 min delivery plays in about 30 s.
  let last = performance.now(), ui = 0, lastFrame = 0;
  function tick(t) {
    const real = Math.max(0, Math.min(0.1, (t - last) / 1000)); last = t; lastFrame = performance.now();
    if (agents) {
      const simDt = real * 60, n = Math.ceil(simDt / 2);
      for (let i = 0; i < n; i++) step(simDt / n);
      drawPhones(false);
      if ((ui += real) > 0.3) { ui = 0; if (running || msg) renderMesh(); }
    }
  }
  function frame(t) { tick(t); requestAnimationFrame(frame); }
  // Browsers pause animation frames in hidden or covered windows; keep the town moving anyway.
  setInterval(() => { if (performance.now() - lastFrame > 200) tick(performance.now()); }, 50);

  renderChips(); drawRoute(); meshReset();
  requestAnimationFrame(frame);
})();
