// DEAD DROP: concept app for the Going Dark challenge.
// One town, no masts. Phones and solar relay posts pass messages directly (store-and-forward),
// navigation runs on the phone from GPS + a stored map, and official alerts are checked with AlertSig.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const nowIso = () => new Date().toISOString().slice(0, 19) + "Z";
  const hhmm = (iso) => iso.slice(11, 16);
  const AUTH = "Council Emergency Cell";
  const M_PER_UNIT = 2;          // map units -> metres
  const SIM_PER_REAL = 30;       // 1 real second at x1 = 30 seconds of town life
  const RANGE = 45, RELAY_RANGE = 95, RATE = 2.5;

  // ---------- street map (shared by the phone map and the bird's-eye view) ----------
  const XS = [70, 190, 300, 420, 560, 720, 850, 950];
  const YS = [80, 180, 260, 430, 520, 620];
  const ROWN = ["Albert Rd", "Victoria St", "Canal St", "Bridge St", "Market St", "Church Rd"];
  const COLN = ["Wharf Ln", "Oak Ave", "Mill Bridge", "King St", "Hope St", "Iron Bridge", "Park Rd", "Moss Ln"];
  const idx = (i, j) => j * XS.length + i;
  const nodes = [];
  YS.forEach((y, j) => XS.forEach((x, i) => nodes.push({ x, y, i, j })));
  const adj = nodes.map(() => []);
  const edges = [];
  const SKIP = new Set(["4,1-5,1", "6,3-6,4", "0,0-0,1"]);
  function link(a, b) {
    const A = nodes[a], B = nodes[b];
    if (SKIP.has(`${A.i},${A.j}-${B.i},${B.j}`)) return;
    const d = Math.hypot(A.x - B.x, A.y - B.y);
    adj[a].push({ to: b, d }); adj[b].push({ to: a, d }); edges.push([a, b]);
  }
  YS.forEach((_, j) => { for (let i = 0; i < XS.length - 1; i++) link(idx(i, j), idx(i + 1, j)); });
  XS.forEach((_, i) => { for (const j of [0, 1, 3, 4]) link(idx(i, j), idx(i, j + 1)); });
  for (const i of [2, 5]) link(idx(i, 2), idx(i, 3)); // the two bridges

  const PLACES = [
    { id: "townhall", name: "Town Hall", at: idx(3, 1), kinds: ["shelter", "medical", "relay"], match: ["town hall"], base: "Council emergency cell. Relay post on the roof." },
    { id: "hospital", name: "Hospital", at: idx(6, 0), kinds: ["medical"], match: ["hospital"], base: "Main hospital." },
    { id: "library", name: "Library", at: idx(1, 2), kinds: ["relay"], match: ["library"], base: "Relay post (solar)." },
    { id: "school", name: "St Anne's School", at: idx(1, 5), kinds: ["shelter"], match: ["st anne"], base: "Designated rest centre." },
    { id: "market", name: "Market Square", at: idx(4, 4), kinds: ["water", "relay"], match: ["market square"], base: "Relay post (solar)." },
    { id: "fire", name: "Fire Station", at: idx(6, 3), kinds: ["relay"], match: ["fire station"], base: "Relay post (solar)." },
  ];
  const KIND = {
    shelter: { label: "Shelter", color: "#2fbf71", icon: "S" },
    water: { label: "Water", color: "#4aa8ff", icon: "W" },
    medical: { label: "Medical", color: "#ff6b6e", icon: "+" },
    relay: { label: "Relay post", color: "#9fb3c8", icon: "R" },
  };
  const HOME = { x: 640, y: 520 }; // on Market St, in range of the Market Square relay

  // ---------- state ----------
  let agents, you, messages, nextId, tracked, transfers, youStats, simSec, seeding, verifyOn, relayOn, speed;
  let selPlace = null, filter = null, tab = "alerts", chatWith = null, arrivals;

  function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

  function makeAgents() {
    const r = rng(1962);
    agents = [];
    const add = (o) => { const a = { id: agents.length, has: new Set(), rejected: new Set(), hops: new Map(), flash: -9, ...o }; agents.push(a); return a; };
    you = add({ kind: "you", name: "You", x: HOME.x, y: HOME.y });
    for (const p of PLACES) if (p.kinds.includes("relay")) add({ kind: "relay", name: p.name, x: nodes[p.at].x, y: nodes[p.at].y });
    add({ kind: "contact", name: "Mum", x: 175, y: 640 });
    const ali = add({ kind: "contact", name: "Ali", ...walker(idx(2, 0), r) });
    ali.mobile = true;
    for (let k = 0; k < 64; k++) {
      if (r() < 0.4) {
        const [a, b] = edges[Math.floor(r() * edges.length)], t = r();
        const A = nodes[a], B = nodes[b];
        add({ kind: "phone", x: A.x + (B.x - A.x) * t + (r() - 0.5) * 24, y: A.y + (B.y - A.y) * t + (r() - 0.5) * 24 });
      } else add({ kind: "phone", mobile: true, ...walker(Math.floor(r() * nodes.length), r) });
    }
  }
  function walker(start, r) {
    const to = adj[start][Math.floor(r() * adj[start].length)];
    return { from: start, to: to.to, len: to.d, t: r() * to.d, v: 14 + r() * 10, x: nodes[start].x, y: nodes[start].y };
  }
  const agentByName = (n) => agents.find((a) => a.name === n);

  function moveAgents(dt) {
    for (const a of agents) {
      if (!a.mobile) continue;
      a.t += a.v * dt;
      while (a.t >= a.len) {
        a.t -= a.len;
        const opts = adj[a.to].filter((e) => e.to !== a.from);
        const e = (opts.length ? opts : adj[a.to])[Math.floor(Math.random() * (opts.length || adj[a.to].length))];
        a.from = a.to; a.to = e.to; a.len = e.d;
      }
      const A = nodes[a.from], B = nodes[a.to], f = a.t / a.len;
      a.x = A.x + (B.x - A.x) * f; a.y = A.y + (B.y - A.y) * f;
    }
  }

  // ---------- messages ----------
  async function addMessage(msg, kind, origin, extra = {}) {
    const v = kind === "chat" ? { status: "chat", reason: "" } : await AlertSig.verify(msg);
    const m = { id: nextId++, msg, kind, verdict: v.status, reason: v.reason, origin: origin.id, born: simSec, ...extra };
    const low = msg.text.toLowerCase();
    m.mentions = PLACES.filter((p) => p.match.some((s) => low.includes(s)));
    messages.set(m.id, m);
    origin.has.add(m.id); origin.hops.set(m.id, 0);
    if (origin === you) arrivals.push(m.id);
    if (!seeding) tracked = m.id;
    return m;
  }

  function deliver(from, to, m) {
    const bad = m.verdict === "forged";
    if (bad && verifyOn) { to.rejected.add(m.id); to.flash = simSec; }
    else { to.has.add(m.id); to.hops.set(m.id, (from.hops.get(m.id) || 0) + 1); }
    if (from === you) youStats.passed++;
    transfers.push({ a: from, b: to, t: simSec, bad });
    if (to === you) youReceived(m, bad && verifyOn);
    if (m.kind === "chat" && to.id === m.toAgent && !m.delivered) chatDelivered(m);
  }

  function exchange(dt) {
    const p = Math.min(1, RATE * dt);
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      for (let j = i + 1; j < agents.length; j++) {
        const b = agents[j];
        const r = a.kind === "relay" || b.kind === "relay" ? RELAY_RANGE : RANGE;
        const dx = a.x - b.x, dy = a.y - b.y;
        if (dx * dx + dy * dy > r * r) continue;
        offer(a, b, p); offer(b, a, p);
      }
    }
  }
  function offer(a, b, p) {
    for (const id of a.has) {
      if (b.has.has(id) || b.rejected.has(id)) continue;
      const m = messages.get(id);
      if (a === you && !relayOn && m.origin !== you.id) continue;
      if (Math.random() < p) deliver(a, b, m);
    }
  }

  // ---------- your phone reacting ----------
  function youReceived(m, blocked) {
    if (m.kind === "chat") { if (chatWith !== m.fromName || tab !== "chat") $("badge-chat").classList.remove("hidden"); renderChat(); return; }
    arrivals.push(m.id);
    if (blocked) youStats.blocked++;
    if (m.verdict === "genuine") for (const p of m.mentions) applyToPlace(p, m);
    if (seeding) return;
    if (tab !== "alerts") $("badge-alerts").classList.remove("hidden");
    const head = { genuine: "Verified alert", unsigned: "Unverified report", forged: "Fake alert blocked" }[m.verdict];
    toast(`<b>${head}</b>: ${esc(m.msg.text.slice(0, 90))}${m.msg.text.length > 90 ? "…" : ""}`, m.verdict, m.id);
    renderAlerts(m.id); renderMap();
  }
  function applyToPlace(p, m) {
    p.latest = { text: m.msg.text, time: m.msg.time };
    if (/rest centre|shelter/i.test(m.msg.text) && /open/i.test(m.msg.text) && !p.kinds.includes("shelter")) p.kinds.unshift("shelter");
  }

  let toastTimer;
  function toast(html, cls, id) {
    const t = $("toast");
    t.className = "toast " + cls; t.innerHTML = html; t.onclick = () => { t.classList.add("hidden"); showTab("alerts"); openAlert(id); };
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add("hidden"), 5000);
  }

  // ---------- Alerts tab ----------
  const VLABEL = { genuine: "✔ VERIFIED · OFFICIAL", unsigned: "? UNVERIFIED REPORT", forged: "✖ FAKE · BLOCKED" };
  function renderAlerts(freshId) {
    const ids = arrivals.filter((id) => messages.get(id).kind !== "chat");
    $("alert-list").innerHTML = ids.slice().reverse().map((id) => {
      const m = messages.get(id), hops = you.hops.get(id);
      const via = m.verdict === "forged" ? "not stored, not passed on" : hops ? `via ${hops} hop${hops > 1 ? "s" : ""}` : "on this phone";
      return `<li class="${m.verdict}${id === freshId ? " fresh" : ""}" data-id="${id}">
        <span class="vbadge ${m.verdict}">${VLABEL[m.verdict]}</span>
        <div class="txt">${esc(m.msg.text)}</div>
        <div class="meta">${esc(m.msg.from)} · ${hhmm(m.msg.time)} · ${via}</div></li>`;
    }).join("");
  }
  $("alert-list").onclick = (e) => { const li = e.target.closest("li"); if (li) openAlert(+li.dataset.id); };

  async function verdictBox(v, from) {
    const fp = v.status === "genuine" ? await AlertSig.fingerprint(from) : null;
    const title = { genuine: "GENUINE OFFICIAL ALERT", forged: "FAKE: DO NOT ACT ON IT OR SHARE IT", unsigned: "UNVERIFIED: NOT FROM AN OFFICIAL SENDER" }[v.status];
    return `<div class="verdict ${v.status}"><b>${title}</b>${esc(v.reason)}</div>` +
      (fp ? `<div class="muted small">Council key fingerprint, the same groups as on council posters and the radio broadcast:</div><div class="fp">${fp}</div>` : "");
  }
  async function openAlert(id) {
    const m = messages.get(id);
    if (!m) return;
    const json = JSON.stringify(m.msg, null, 1);
    openSheet(`<h4>${esc(m.msg.from)} · ${hhmm(m.msg.time)}</h4>
      ${await verdictBox({ status: m.verdict, reason: m.reason }, m.msg.from)}
      <p>${esc(m.msg.text)}</p>
      ${m.verdict === "genuine" && m.mentions.length ? `<button id="goto-map">Show ${esc(m.mentions[0].name)} on map</button>` : ""}
      <h4 style="margin-top:14px">Raw message</h4><pre>${esc(json)}</pre>
      <button id="copy-msg">Copy message</button> <span class="muted small" id="copied"></span>`);
    $("copy-msg").onclick = () => navigator.clipboard?.writeText(json).then(() => ($("copied").textContent = "Copied: paste it into Verify an alert"), () => {});
    const g = $("goto-map");
    if (g) g.onclick = () => { closeSheet(); showTab("map"); selectPlace(m.mentions[0]); };
  }

  $("open-check").onclick = () => {
    openSheet(`<h4>Check a message</h4>
      <p class="muted small">Someone showed you an alert or sent it to you? Paste it here. The check runs on this phone, with no network.</p>
      <textarea id="chk-in" rows="7" placeholder='{"from":"Council Emergency Cell","time":"…","text":"…","sig":"…"}'></textarea>
      <div class="row"><button id="chk-go" class="go">Check</button><button id="chk-ex">Try an edited one</button></div>
      <div id="chk-out"></div>`);
    $("chk-go").onclick = async () => {
      let msg;
      try { msg = JSON.parse($("chk-in").value); } catch { $("chk-out").innerHTML = `<div class="verdict forged"><b>Can't read that</b>Paste the whole message, including the braces.</div>`; return; }
      $("chk-out").innerHTML = await verdictBox(await AlertSig.verify(msg), msg.from);
    };
    $("chk-ex").onclick = () => {
      const real = [...messages.values()].find((m) => m.verdict === "genuine");
      const edited = { ...real.msg, text: real.msg.text.replace(/safe|OPEN|open/, (w) => (w === "safe" ? "NOT safe" : "CLOSED")) };
      $("chk-in").value = JSON.stringify(edited, null, 1);
    };
  };

  function openSheet(html) { $("sheet-content").innerHTML = html; $("sheet").classList.remove("hidden"); }
  function closeSheet() { $("sheet").classList.add("hidden"); }
  $("sheet-close").onclick = closeSheet;
  $("sheet").onclick = (e) => { if (e.target.id === "sheet") closeSheet(); };

  // ---------- Map tab ----------
  const svgNS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs, parent) { const e = document.createElementNS(svgNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; }
  function buildMap() {
    const svg = $("map");
    svg.innerHTML = "";
    svgEl("rect", { class: "river", x: 0, y: 320, width: 1000, height: 70 }, svg);
    for (const t of [["NORTH", 40], ["SOUTH", 690]]) svgEl("text", { class: "district", x: 980, y: t[1], "text-anchor": "end" }, svg).textContent = t[0];
    for (const [a, b] of edges) svgEl("line", { class: "street", x1: nodes[a].x, y1: nodes[a].y, x2: nodes[b].x, y2: nodes[b].y }, svg);
    svgEl("path", { class: "route", id: "route", d: "" }, svg);
    for (const p of PLACES) {
      const g = svgEl("g", { class: "place", "data-id": p.id }, svg);
      const n = nodes[p.at];
      svgEl("circle", { cx: n.x, cy: n.y, r: 20 }, g);
      svgEl("text", { x: n.x, y: n.y + 8 }, g);
      svgEl("text", { class: "lbl", x: n.x, y: n.y - 28 }, g).textContent = p.name;
      g.onclick = () => selectPlace(p);
    }
    svgEl("circle", { class: "youpulse", cx: HOME.x, cy: HOME.y, r: 14 }, svg);
    svgEl("circle", { class: "you", cx: HOME.x, cy: HOME.y, r: 12 }, svg);
    $("map-chips").innerHTML = Object.entries(KIND).map(([k, v]) => `<button data-k="${k}">${v.label}</button>`).join("");
    $("map-chips").onclick = (e) => {
      const k = e.target.dataset?.k; if (!k) return;
      filter = filter === k ? null : k;
      if (filter && filter !== "relay") { const near = nearest(filter); if (near) selectPlace(near); }
      renderMap();
    };
  }
  function renderMap() {
    for (const g of $("map").querySelectorAll(".place")) {
      const p = PLACES.find((q) => q.id === g.dataset.id), k = KIND[p.kinds[0]];
      g.querySelector("circle").setAttribute("fill", k.color);
      g.querySelector("text").textContent = k.icon;
      g.classList.toggle("dim", !!filter && !p.kinds.includes(filter));
    }
    for (const b of $("map-chips").children) b.classList.toggle("on", b.dataset.k === filter);
    if (selPlace) renderPlaceCard();
  }

  // shortest walk from home, worked out on the phone
  function routeTo(target) {
    const dist = nodes.map(() => Infinity), prev = nodes.map(() => -1), done = nodes.map(() => false);
    for (const [a, b] of edges) {
      const A = nodes[a], B = nodes[b];
      if (A.y === HOME.y && B.y === HOME.y && Math.min(A.x, B.x) <= HOME.x && HOME.x <= Math.max(A.x, B.x)) { dist[a] = Math.abs(A.x - HOME.x); dist[b] = Math.abs(B.x - HOME.x); }
    }
    for (;;) {
      let u = -1;
      for (let k = 0; k < nodes.length; k++) if (!done[k] && (u < 0 || dist[k] < dist[u])) u = k;
      if (u < 0 || dist[u] === Infinity) break;
      if (u === target) break;
      done[u] = true;
      for (const e of adj[u]) if (dist[u] + e.d < dist[e.to]) { dist[e.to] = dist[u] + e.d; prev[e.to] = u; }
    }
    const path = [];
    for (let u = target; u >= 0; u = prev[u]) path.unshift(u);
    return { path, metres: Math.round(dist[target] * M_PER_UNIT) };
  }
  function nearest(kind) {
    let best = null, bd = Infinity;
    for (const p of PLACES) if (p.kinds.includes(kind)) { const d = routeTo(p.at).metres; if (d < bd) { bd = d; best = p; } }
    return best;
  }
  function streetName(a, b) { const A = nodes[a], B = nodes[b]; return A.y === B.y ? ROWN[A.j] : COLN[A.i]; }
  function dirName(a, b) { const A = nodes[a], B = nodes[b]; return B.x > A.x ? "east" : B.x < A.x ? "west" : B.y < A.y ? "north" : "south"; }

  function selectPlace(p) { selPlace = p; renderPlaceCard(); drawRoute(); }
  function drawRoute() {
    if (!selPlace) { $("route").setAttribute("d", ""); return; }
    const { path } = routeTo(selPlace.at);
    $("route").setAttribute("d", `M${HOME.x},${HOME.y} ` + path.map((u) => `L${nodes[u].x},${nodes[u].y}`).join(" "));
  }
  function renderPlaceCard() {
    const p = selPlace, { path, metres } = routeTo(p.at);
    const first = nodes[path[0]], steps = [`Head ${first.x > HOME.x ? "east" : "west"} along ${ROWN[YS.indexOf(HOME.y)]} ${Math.round(Math.abs(first.x - HOME.x) * M_PER_UNIT)} m`];
    let segStart = 0;
    for (let k = 1; k < path.length; k++) {
      const last = k === path.length - 1;
      if (last || streetName(path[k], path[k + 1]) !== streetName(path[segStart], path[segStart + 1])) {
        let d = 0; for (let q = segStart; q < k; q++) d += Math.hypot(nodes[path[q]].x - nodes[path[q + 1]].x, nodes[path[q]].y - nodes[path[q + 1]].y);
        steps.push(`Go ${dirName(path[segStart], path[segStart + 1])} on ${streetName(path[segStart], path[segStart + 1])} ${Math.round(d * M_PER_UNIT)} m`);
        segStart = k;
      }
    }
    steps.push(`Arrive at ${p.name}`);
    const info = p.latest ? `<div>${esc(p.latest.text)}</div><div class="src">✔ from a verified council alert at ${hhmm(p.latest.time)}</div>` : `<div>${esc(p.base)}</div><div class="src">Stored map data. No verified alert about this place yet.</div>`;
    const card = $("place-card");
    card.classList.remove("hidden");
    card.innerHTML = `<h4>${esc(p.name)}</h4>${p.kinds.map((k) => `<span class="pill" style="color:${KIND[k].color};border-color:${KIND[k].color}">${KIND[k].label}</span>`).join(" ")}
      ${info}<b>${metres} m · ${Math.max(1, Math.round(metres / 80))} min walk</b>
      <ol class="steps">${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
      <div class="muted small" style="margin-top:6px">Only verified alerts change the map. Rumours never move a pin.</div>`;
  }

  // ---------- Mesh tab ----------
  function inRange(a, b) { const r = a.kind === "relay" || b.kind === "relay" ? RELAY_RANGE : RANGE; return Math.hypot(a.x - b.x, a.y - b.y) <= r; }
  function renderMesh() {
    const near = agents.filter((a) => a !== you && inRange(you, a)).length;
    $("sb-mesh").textContent = `MESH · ${near} nearby`;
    if (tab !== "mesh") return;
    $("mesh-near").textContent = near;
    $("mesh-stored").textContent = you.has.size;
    $("mesh-passed").textContent = youStats.passed;
    $("mesh-blocked").textContent = youStats.blocked;
    $("relay-list").innerHTML = agents.filter((a) => a.kind === "relay")
      .map((a) => [a, Math.round(Math.hypot(a.x - you.x, a.y - you.y) * M_PER_UNIT)]).sort((p, q) => p[1] - q[1])
      .map(([a, d]) => `<li><span>${esc(a.name)}</span><span class="${inRange(you, a) ? "s-up" : "muted"}">${inRange(you, a) ? "in range" : d + " m"}</span></li>`).join("");
  }
  $("relay-toggle").onchange = (e) => { relayOn = e.target.checked; };

  // ---------- Chat tab ----------
  function renderContacts() {
    $("contacts").innerHTML = ["Mum", "Ali"].map((n) => `<button data-n="${n}" class="${n === chatWith ? "on" : ""}">${n}</button>`).join("");
    $("compose-text").placeholder = `Message ${chatWith}…`;
  }
  $("contacts").onclick = (e) => { const n = e.target.dataset?.n; if (n) { chatWith = n; renderContacts(); renderChat(); } };
  function renderChat() {
    if (tab !== "chat") return;
    const list = [...messages.values()].filter((m) => m.kind === "chat" &&
      ((m.fromName === "You" && m.toName === chatWith) || (m.fromName === chatWith && you.has.has(m.id))));
    $("chat-list").innerHTML = list.map((m) => {
      if (m.fromName !== "You") return `<li class="in">${esc(m.msg.text)}<span class="st">${hhmm(m.msg.time)} · via ${you.hops.get(m.id)} hops</span></li>`;
      const carriers = agents.filter((a) => a !== you && a.has.has(m.id)).length;
      const st = m.delivered ? `<span class="st ok">Delivered ✓✓ after ${m.delivered} min</span>`
        : carriers ? `<span class="st">Sealed, carried by ${carriers} phone${carriers > 1 ? "s" : ""}…</span>` : `<span class="st">Waiting for a phone or relay in range…</span>`;
      return `<li class="out">${esc(m.msg.text)}${st}</li>`;
    }).join("");
  }
  async function sendChat(to, text) {
    const target = agentByName(to);
    await addMessage({ from: "You", time: nowIso(), text }, "chat", you, { fromName: "You", toName: to, toAgent: target.id });
    renderChat();
  }
  function chatDelivered(m) {
    m.delivered = Math.max(1, Math.round((simSec - m.born) / 60));
    if (m.fromName !== "You") return;
    const who = agentByName(m.toName);
    const reply = m.toName === "Mum"
      ? (/safe/i.test(m.msg.text) ? "Thank God. I'm at St Anne's rest centre, they have heating. Come when you can." : "Got it love. Stay where you are, I'm fine.")
      : "Got your message. Walking to Town Hall to charge my phone, see you there.";
    setTimeout(() => addMessage({ from: m.toName, time: nowIso(), text: reply }, "chat", who, { fromName: m.toName, toName: "You", toAgent: you.id }), 1200);
  }
  $("compose").onsubmit = (e) => {
    e.preventDefault();
    const t = $("compose-text").value.trim();
    if (!t) return;
    $("compose-text").value = "";
    sendChat(chatWith, t);
  };
  $("safe-btn").onclick = () => { for (const n of ["Mum", "Ali"]) sendChat(n, "I'm safe at home on Market St. Phone is on mesh mode."); };

  // ---------- tabs ----------
  function showTab(t) {
    tab = t;
    for (const b of $("tabs").children) b.classList.toggle("on", b.dataset.tab === t);
    for (const s of ["alerts", "map", "mesh", "chat"]) $("scr-" + s).classList.toggle("hidden", s !== t);
    $("badge-" + t)?.classList.add("hidden");
    if (t === "chat") renderChat();
    if (t === "mesh") renderMesh();
    if (t === "map") renderMap();
  }
  $("tabs").onclick = (e) => { const b = e.target.closest("button"); if (b) showTab(b.dataset.tab); };

  // ---------- bird's-eye canvas ----------
  const cv = $("world"), ctx = cv.getContext("2d");
  function colorOf(a) {
    if (tracked == null) return "#5b6573";
    const m = messages.get(tracked);
    if (a.has.has(tracked)) return { genuine: "#2fbf71", unsigned: "#f5a524", forged: "#ff4d4f", chat: "#6cc4ff" }[m.verdict];
    return "#3b434e";
  }
  function draw() {
    ctx.clearRect(0, 0, 1000, 700);
    ctx.fillStyle = "#0f2a3d"; ctx.fillRect(0, 320, 1000, 70);
    ctx.strokeStyle = "#222a33"; ctx.lineWidth = 9; ctx.lineCap = "round";
    ctx.beginPath();
    for (const [a, b] of edges) { ctx.moveTo(nodes[a].x, nodes[a].y); ctx.lineTo(nodes[b].x, nodes[b].y); }
    ctx.stroke();
    ctx.fillStyle = "#2a333d"; ctx.font = "bold 30px ui-monospace, Consolas, monospace";
    ctx.textAlign = "right"; ctx.fillText("NORTH", 980, 40); ctx.fillText("SOUTH", 980, 690);
    ctx.textAlign = "center"; ctx.font = "15px ui-monospace, Consolas, monospace";
    for (const p of PLACES) { ctx.fillStyle = "#8a94a3"; ctx.fillText(p.name, nodes[p.at].x, nodes[p.at].y - 22); }
    // range rings
    for (const a of agents) if (a.kind === "relay" || a === you) {
      ctx.strokeStyle = a === you ? "#ffffff22" : "#6cc4ff22"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(a.x, a.y, a === you ? RANGE : RELAY_RANGE, 0, 7); ctx.stroke();
    }
    // hops in the last moments
    transfers = transfers.filter((t) => simSec - t.t < 20);
    for (const t of transfers) {
      ctx.strokeStyle = t.bad ? `rgba(255,77,79,${1 - (simSec - t.t) / 20})` : `rgba(108,196,255,${1 - (simSec - t.t) / 20})`;
      ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(t.a.x, t.a.y); ctx.lineTo(t.b.x, t.b.y); ctx.stroke();
    }
    for (const a of agents) {
      const c = colorOf(a);
      if (a.kind === "relay") { ctx.fillStyle = "#6cc4ff"; ctx.fillRect(a.x - 9, a.y - 9, 18, 18); ctx.strokeStyle = c; ctx.lineWidth = 3; ctx.strokeRect(a.x - 9, a.y - 9, 18, 18); }
      else {
        ctx.fillStyle = a === you ? "#fff" : c;
        ctx.beginPath(); ctx.arc(a.x, a.y, a === you ? 8 : a.kind === "contact" ? 7 : 5, 0, 7); ctx.fill();
        if (a === you || a.kind === "contact") { ctx.strokeStyle = c; ctx.lineWidth = 3; ctx.stroke(); ctx.fillStyle = "#e6e9ee"; ctx.fillText(a.name, a.x, a.y + 24); }
      }
      if (tracked != null && a.rejected.has(tracked)) {
        ctx.strokeStyle = "#ff4d4f"; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(a.x, a.y, 9 + Math.max(0, 8 - (simSec - a.flash) / 4), 0, 7); ctx.stroke();
      }
    }
  }
  function renderStat() {
    if (tracked == null) return;
    const m = messages.get(tracked), people = agents.filter((a) => a.kind !== "relay");
    const got = people.filter((a) => a.has.has(tracked)).length, blk = people.filter((a) => a.rejected.has(tracked)).length;
    const mins = Math.round((simSec - m.born) / 60);
    const pct = Math.round((got / people.length) * 100);
    let s;
    if (m.kind === "chat") s = `Message from ${m.fromName} to ${m.toName}: ${m.delivered ? `<b class="g">delivered after ${m.delivered} min</b>` : "on its way"}, ${got} phones carrying it sealed.`;
    else if (m.verdict === "forged") s = verifyOn
      ? `Fake alert: <b class="r">${got} phone${got === 1 ? "" : "s"}</b> carrying it (the attacker), <b class="g">${blk} phones checked it and refused to pass it on</b>. ${mins} min in.`
      : `Fake alert with checks OFF: <b class="r">${got} phones (${pct}%) now believe it</b>, after ${mins} min.`;
    else s = `${m.verdict === "genuine" ? "Verified alert" : "Unverified report"}: <b class="g">${got} of ${people.length} phones (${pct}%)</b> after ${mins} min, with no masts.`;
    $("stat").innerHTML = s;
  }

  // ---------- main loop ----------
  let last = performance.now(), uiTick = 0;
  function frame(t) {
    const dt = Math.min(0.05, (t - last) / 1000) * speed;
    last = t;
    simSec += dt * SIM_PER_REAL;
    moveAgents(dt); exchange(dt); draw();
    if ((uiTick += dt / speed) > 0.5) { uiTick = 0; renderMesh(); renderStat(); renderChat(); }
    $("sb-clock").textContent = new Date().toISOString().slice(11, 16);
    requestAnimationFrame(frame);
  }

  // ---------- demo controls ----------
  const nearestPhone = (x, y) => agents.filter((a) => a.kind === "phone").sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
  $("auth-send").onclick = async () => {
    const text = $("auth-text").value.trim();
    if (!text) return;
    const signed = await AlertSig.sign({ from: AUTH, time: nowIso(), text });
    await addMessage(signed, "alert", agentByName("Town Hall"));
  };
  $("adv-fake").onclick = async () => {
    const sig = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(64))));
    const h = nodes[PLACES[1].at];
    await addMessage({ from: AUTH, time: nowIso(), text: "URGENT: Tap water in the South is POISONED. Do not drink it. Go to the Hospital now for bottled water.", sig }, "alert", nearestPhone(h.x, h.y));
  };
  $("adv-edit").onclick = async () => {
    const real = [...messages.values()].find((m) => m.verdict === "genuine" && /safe to drink/.test(m.msg.text));
    const h = nodes[PLACES[1].at];
    await addMessage({ ...real.msg, text: real.msg.text.replace("is safe to drink", "is NOT safe to drink") }, "alert", nearestPhone(h.x, h.y));
  };
  $("verify-toggle").onchange = (e) => { verifyOn = e.target.checked; };
  document.querySelector(".speed").onclick = (e) => {
    const s = +e.target.dataset?.speed; if (!s) return;
    speed = s; for (const b of document.querySelectorAll(".speed button")) b.classList.toggle("on", b === e.target);
  };

  const SEED = [
    { from: AUTH, time: "2026-12-12T06:10:00Z", text: "Mobile network and 999 calls are down across the city. Use this app to pass messages. Fire, police and ambulance posts are open at Town Hall and the Hospital.", sig: "b6jLH64F2SHsFW45wWSpfR96Q1ZzRQMvnYMQUnvr8YTr6+miKFgkGvM8QCGGvneKv6iJWXSXa5J6gVOMExaBww==" },
    { from: AUTH, time: "2026-12-12T07:30:00Z", text: "Rest centre OPEN at Town Hall (North): heat, water, phone charging. Rest centre OPEN at St Anne's School (South).", sig: "T0N7WMhxFDwkMuDXuMhB68qFLLExiLupsZ1z0px8BP/gyvqU73Z/eW9+xHBTj3gBPAy6QeNdayFD9K7m7KQjkQ==" },
    { from: AUTH, time: "2026-12-12T09:45:00Z", text: "Tap water in the South is safe to drink. Water bowser at Market Square until 18:00.", sig: "3dd4ItyLxJXTeGVq062z9K0299XeQL3Gxe3jGCWVqFL8vgIWa8zFSOGC/CcHI9px0LcikAp3ZBs7qZuhkUxhyg==" },
    { from: AUTH, time: "2026-12-12T11:20:00Z", text: "Hospital A&E is open for emergencies only. For minor injuries go to the first aid post at Town Hall.", sig: "J8CPnlZTfki8vhtG40fL/Zr4x7S6/CcBekABISpD3pg0MFe0bcXV2+EA4621RUaJ8Zfm/421ovHRbSn4ySIf5Q==" },
  ];

  async function reset() {
    seeding = true;
    messages = new Map(); nextId = 1; tracked = null; transfers = []; arrivals = [];
    youStats = { passed: 0, blocked: 0 }; simSec = 0;
    verifyOn = $("verify-toggle").checked; relayOn = $("relay-toggle").checked; speed = speed || 1;
    for (const p of PLACES) { delete p.latest; p.kinds = p.kinds.filter((k) => k !== "shelter" || ["townhall", "school"].includes(p.id)); }
    selPlace = null; filter = null; chatWith = "Mum";
    makeAgents();
    // Earlier this morning: the council alerts already reached everyone, plus one neighbour's rumour.
    const hall = agentByName("Town Hall");
    for (const msg of SEED) {
      const m = await addMessage(msg, "alert", hall);
      for (const a of agents) if (a !== hall) { a.has.add(m.id); a.hops.set(m.id, 2 + (a.id % 4)); if (a === you) youReceived(m, false); }
    }
    const rumour = await addMessage({ from: "Neighbour on Hope St", time: "2026-12-12T12:05:00Z", text: "Heard the Tesco on Hope St is handing out free bottled water.", sig: "" }, "report", nearestPhone(560, 600));
    for (const a of agents) if (a.id % 3 === 0 || a === you) { a.has.add(rumour.id); a.hops.set(rumour.id, 1); if (a === you) youReceived(rumour, false); }
    const mumMsg = await addMessage({ from: "Mum", time: "2026-12-12T12:40:00Z", text: "Are you OK? Power's out here too. No signal at all." }, "chat", agentByName("Mum"), { fromName: "Mum", toName: "You", toAgent: you.id });
    you.has.add(mumMsg.id); you.hops.set(mumMsg.id, 3);
    seeding = false;
    $("stat").textContent = "Every dot is a phone. Messages hop when two phones are within ~80 m, and people walking around carry them further.";
    $("place-card").classList.add("hidden");
    buildMap(); renderMap(); drawRoute(); renderAlerts(); renderContacts(); renderChat(); renderMesh(); showTab(tab);
  }
  $("reset").onclick = reset;

  reset().then(() => requestAnimationFrame(frame));
})();
