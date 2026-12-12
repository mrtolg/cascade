// DEAD DROP: concept app for the Going Dark challenge.
// One town, no masts. Phones and solar relay posts pass messages directly (store-and-forward),
// navigation runs on the phone from GPS + a stored map, official alerts are checked with AlertSig,
// and what the council advises comes from the CASCADE simulation (Advice) at the chosen hour.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const hhmm = (iso) => iso.slice(11, 16);
  const AUTH = "Council Emergency Cell";
  const M_PER_UNIT = 2;          // map units -> metres
  const SIM_PER_REAL = 30;       // 1 real second at x1 = 30 seconds of town life
  const RANGE = 45, RELAY_RANGE = 95, RATE = 2.5;
  const EMERGENCY = "Emergency post";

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
    { id: "townhall", name: "Town Hall", at: idx(3, 1), baseKinds: ["shelter", "medical", "relay"], match: ["town hall"], base: "Council emergency cell, rest centre and first aid post. Generator. Relay post on the roof." },
    { id: "hospital", name: "Hospital", at: idx(6, 0), baseKinds: ["medical"], match: ["hospital"], base: "Main hospital with A&E." },
    { id: "library", name: "Library", at: idx(1, 2), baseKinds: ["relay"], match: ["library"], base: "Relay post (solar)." },
    { id: "school", name: "St Anne's School", at: idx(1, 5), baseKinds: ["shelter"], match: ["st anne"], base: "Designated rest centre." },
    { id: "market", name: "Market Square", at: idx(4, 4), baseKinds: ["relay"], match: ["market square"], base: "Relay post (solar). Water bowser site in an emergency." },
    { id: "fire", name: "Fire Station", at: idx(6, 3), baseKinds: ["relay"], match: ["fire station"], base: "Fire crews. Relay post (solar)." },
  ];
  const KIND = {
    shelter: { label: "Shelter", color: "#2fbf71", icon: "S" },
    water: { label: "Water", color: "#4aa8ff", icon: "W" },
    medical: { label: "Medical", color: "#ff6b6e", icon: "+" },
    relay: { label: "Relay post", color: "#9fb3c8", icon: "R" },
  };
  const HOME = { x: 640, y: 520 }; // on Market St, in range of the Market Square relay
  const ALLCLEAR = {
    comms: { text: "Mobile network is back. Keep DEAD DROP on as a backup." },
    hosp: { text: "The Hospital is back to normal service.", effects: { hospital: { closed: false, note: "Back to normal service." } } },
    c999: { text: "999 calls are getting through again." },
    amb: { text: "Ambulances are running normally again." },
    water: { text: "Tap water is safe to drink again.", effects: { market: { remove: ["water"], note: "Water bowser removed: tap water is safe." } } },
    power: { text: "Power is back on across the city." },
    money: { text: "Card payments and cash machines are working again." },
    food: { text: "Supermarkets are back to normal." },
    petrol: { text: "Petrol stations have fuel again." },
    traffic: { text: "Traffic lights are working again." },
    rail: { text: "Trains are running again." },
  };

  // ---------- state ----------
  let agents, you, messages, nextId, tracked, transfers, youStats, simSec, seeding, verifyOn, relayOn, speed = 4;
  let selPlace = null, filter = null, tab = "alerts", chatWith = "Mum", arrivals;
  let netDark = true, run = null, simT = 0, prevAdvice = { texts: new Set(), keys: new Set() }, busy = Promise.resolve();

  // Clock = scenario start (06:00) + chosen hour + how long the town has been running since.
  const clockMs = () => Date.parse(Advice.timeAt(simT)) + simSec * 1000;
  const clockIso = (offsetMin = 0) => new Date(clockMs() + offsetMin * 60e3).toISOString().slice(0, 19) + "Z";

  function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

  function makeAgents() {
    const r = rng(1962);
    agents = [];
    const add = (o) => { const a = { id: agents.length, has: new Set(), rejected: new Set(), hops: new Map(), flash: -9, ...o }; agents.push(a); return a; };
    you = add({ kind: "you", name: "You", x: HOME.x, y: HOME.y });
    for (const p of PLACES) if (p.baseKinds.includes("relay")) add({ kind: "relay", name: p.name, x: nodes[p.at].x, y: nodes[p.at].y });
    add({ kind: "phone", name: "Stranger", x: 668, y: 548 }); // the adversary's phone, a few metres from yours
    add({ kind: "contact", name: "Mum", x: 175, y: 640 });
    add({ kind: "contact", name: "Ali", mobile: true, ...walker(idx(2, 0), r) });
    for (let k = 0; k < 64; k++) {
      if (r() < 0.4) {
        const [a, b] = edges[Math.floor(r() * edges.length)], t = r();
        const A = nodes[a], B = nodes[b];
        add({ kind: "phone", name: pname(k), x: A.x + (B.x - A.x) * t + (r() - 0.5) * 24, y: A.y + (B.y - A.y) * t + (r() - 0.5) * 24 });
      } else add({ kind: "phone", name: pname(k), mobile: true, ...walker(Math.floor(r() * nodes.length), r) });
    }
  }
  const pname = (k) => "Phone " + String(k + 1).padStart(2, "0");
  function walker(start, r) {
    const to = adj[start][Math.floor(r() * adj[start].length)];
    return { from: start, to: to.to, len: to.d, t: r() * to.d, v: 14 + r() * 10, x: nodes[start].x, y: nodes[start].y };
  }
  const agentByName = (n) => agents.find((a) => a.name === n || (n === EMERGENCY && a.name === "Fire Station"));

  function moveAgents(dt) {
    for (const a of agents) {
      if (!a.mobile) continue;
      a.t += a.v * dt;
      while (a.t >= a.len) {
        a.t -= a.len;
        const opts = adj[a.to].filter((e) => e.to !== a.from);
        const list = opts.length ? opts : adj[a.to];
        const e = list[Math.floor(Math.random() * list.length)];
        a.from = a.to; a.to = e.to; a.len = e.d;
        (a.track ||= []).push({ x: nodes[a.from].x, y: nodes[a.from].y, t: simSec }); // street corners passed, for message trails
        if (a.track.length > 400) a.track.shift();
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
    m.parent = new Map(); m.originPos = { x: origin.x, y: origin.y };
    m.seeded = !!seeding; // already on phones when the demo starts: no recorded path
    messages.set(m.id, m);
    origin.has.add(m.id); origin.hops.set(m.id, 0);
    if (origin === you && kind !== "chat") youReceived(m, false);
    // Follow what the presenter just sent; replies don't steal a trace someone picked by hand.
    if (!seeding && !(pinned && kind === "chat" && origin !== you)) { tracked = m.id; pinned = false; }
    return m;
  }
  const giveToAll = (m) => { for (const a of agents) if (!a.has.has(m.id)) { a.has.add(m.id); a.hops.set(m.id, 2 + (a.id % 4)); if (a === you) youReceived(m, false); } };

  function deliver(from, to, m) {
    const bad = m.verdict === "forged";
    if (bad && verifyOn) { to.rejected.add(m.id); to.flash = simSec; }
    else {
      to.has.add(m.id); to.hops.set(m.id, (from.hops.get(m.id) || 0) + 1);
      m.parent.set(to.id, { from: from.id, x1: from.x, y1: from.y, x: to.x, y: to.y, t: simSec }); // sender and receiver positions at the hand-off
    }
    if (from === you) youStats.passed++;
    transfers.push({ a: from, b: to, t: simSec, bad });
    if (to === you) { if (bad && !verifyOn) m.believed = true; youReceived(m, bad && verifyOn); }
    if (m.kind === "chat" && to.id === m.toAgent && !m.delivered) chatDelivered(m);
    if (m.kind === "chat" && m.toAgent == null) publicReply(m);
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
      if (b.name === "Stranger" && m.origin !== b.id) continue; // the attacker's phone stays out of ordinary traffic
      if (Math.random() < p) deliver(a, b, m);
    }
  }

  // ---------- the council turns the simulation into signed advice ----------
  async function broadcastAdvice(seed) {
    const st = Advice.stateAt(run, simT);
    const items = Advice.adviceFor(st);
    const texts = new Set(items.map((i) => i.text)), keys = new Set(items.map((i) => i.key));
    const send = items.filter((i) => !prevAdvice.texts.has(i.text));
    for (const k of prevAdvice.keys) if (!keys.has(k) && ALLCLEAR[k]) send.push({ key: k, topic: k, priority: 3, text: ALLCLEAR[k].text, place: null, effects: ALLCLEAR[k].effects || {}, allClear: true });
    prevAdvice = { texts, keys };
    const hall = agentByName("Town Hall");
    send.sort((a, b) => b.priority - a.priority); // most urgent last, so it is the one tracked on the map
    for (const it of send) {
      const signed = await AlertSig.sign({ from: AUTH, time: clockIso(), text: it.text });
      const m = await addMessage(signed, "alert", hall, { key: it.key, topic: it.topic, priority: it.priority, place: it.place, effects: it.effects, allClear: !!it.allClear });
      if (seed) giveToAll(m);
    }
    return send.length;
  }

  // ---------- your phone reacting ----------
  function youReceived(m, blocked) {
    if (m.kind === "chat") { const room = m.toName === "Everyone nearby" ? m.toName : m.fromName; if (chatWith !== room || tab !== "chat") $("badge-chat").classList.remove("hidden"); renderChat(); return; }
    arrivals.push(m.id);
    if (blocked) youStats.blocked++;
    if (m.verdict === "genuine") applyToPlaces(m);
    if (seeding) return;
    if (tab !== "alerts") $("badge-alerts").classList.remove("hidden");
    const head = m.believed ? "Official alert" : { genuine: "Verified alert", unsigned: "Unverified report", forged: "Fake alert blocked" }[m.verdict];
    toast(`<b>${head}</b>: ${esc(m.msg.text.slice(0, 90))}${m.msg.text.length > 90 ? "…" : ""}`, m.believed ? "plain" : m.verdict, m.id);
    renderAlerts(m.id); renderMap();
  }
  function applyToPlaces(m) {
    for (const p of m.mentions) p.latest = { text: m.msg.text, time: m.msg.time };
    for (const [pid, e] of Object.entries(m.effects || {})) {
      const p = PLACES.find((q) => q.id === pid);
      if (!p) continue;
      if (e.closed != null) p.closed = e.closed;
      if (e.note) p.note = { text: e.note, time: m.msg.time };
      for (const k of e.add || []) if (!p.kinds.includes(k)) k === "relay" ? p.kinds.push(k) : p.kinds.unshift(k);
      for (const k of e.remove || []) p.kinds = p.kinds.filter((x) => x !== k);
    }
    if (/rest centre/i.test(m.msg.text) && /\bopen\b/i.test(m.msg.text))
      for (const p of m.mentions) if (!p.kinds.includes("shelter")) p.kinds.unshift("shelter");
  }

  let toastTimer;
  function toast(html, cls, id) {
    const t = $("toast");
    t.className = "toast " + cls; t.innerHTML = html; t.onclick = () => { t.classList.add("hidden"); showTab("alerts"); openAlert(id); };
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add("hidden"), 5000);
  }

  // ---------- Alerts tab: "what to do now" + every alert this phone holds ----------
  const VLABEL = { genuine: "✔ VERIFIED · OFFICIAL", unsigned: "? UNVERIFIED REPORT", forged: "✖ FAKE · BLOCKED" };
  const latestPerTopic = () => {
    const by = new Map();
    for (const id of arrivals) { const m = messages.get(id); if (m.verdict === "genuine" && m.key) by.set(m.key, m); }
    return by;
  };
  function renderTodo() {
    // Alerts an authority just sent go first, newest on top; then the council's advice by urgency.
    const all = [...latestPerTopic().values()].filter((m) => !m.allClear).sort((a, b) => (b.auth ? 1 : 0) - (a.auth ? 1 : 0) || (a.auth && b.auth ? (a.msg.time < b.msg.time ? 1 : -1) : a.priority - b.priority));
    const now = todoAll ? all : all.slice(0, 3);
    if (!now.length) { $("todo").innerHTML = `<div class="todo-h">What to do now</div><div class="muted small">No official advice on this phone yet.</div>`; return; }
    $("todo").innerHTML = `<div class="todo-h">What to do now <span class="muted small">· from verified official alerts</span></div>` +
      now.map((m) => {
        const p = placeFor(m);
        const go = p && !p.closed ? `<button class="go small" data-route="${p.id}">Route to ${esc(p.name)} · ${routeTo(p.at).metres} m</button>` : "";
        return `<div class="todo-i p${m.priority}">${esc(m.msg.text)}${go}</div>`;
      }).join("") + (all.length > 3 ? `<button class="small more" data-more="1">${todoAll ? "Show less" : `Show ${all.length - 3} more`}</button>` : "");
  }
  let todoAll = false;
  // A place in advice is a place id, or "@kind" for the nearest open place of that kind.
  function placeFor(m) {
    if (!m.place) return m.mentions?.[0] && !m.mentions[0].closed && m.kind === "alert" && m.auth ? m.mentions[0] : null;
    return m.place.startsWith("@") ? nearest(m.place.slice(1)) : PLACES.find((q) => q.id === m.place);
  }
  $("todo").onclick = (e) => {
    if (e.target.dataset?.more) { todoAll = !todoAll; renderTodo(); return; }
    const id = e.target.dataset?.route; if (id) { showTab("map"); selectPlace(PLACES.find((p) => p.id === id)); }
  };

  function renderAlerts(freshId) {
    renderTodo();
    const latest = latestPerTopic();
    const ids = arrivals.filter((id) => messages.get(id).kind !== "chat");
    $("alert-list").innerHTML = ids.slice().reverse().map((id) => {
      const m = messages.get(id), hops = you.hops.get(id);
      const old = m.key && latest.get(m.key) !== m;
      const via = m.believed ? `via ${hops} hop${hops > 1 ? "s" : ""} · passed on to others` : m.verdict === "forged" ? "not stored, not passed on" : hops ? `via ${hops} hop${hops > 1 ? "s" : ""}` : "on this phone";
      const cls = m.believed ? "plain" : m.verdict;
      return `<li class="${cls}${old ? " old" : ""}${id === freshId ? " fresh" : ""}" data-id="${id}">
        <span class="vbadge ${cls}">${m.believed ? "OFFICIAL ALERT · NOT CHECKED" : VLABEL[m.verdict]}</span>${old ? ` <span class="muted small">· replaced by a newer update</span>` : ""}
        <div class="txt">${esc(m.msg.text)}</div>
        <div class="meta">${esc(m.msg.from)} · ${hhmm(m.msg.time)} · ${via}</div></li>`;
    }).join("");
  }
  $("alert-list").onclick = (e) => { const li = e.target.closest("li"); if (li) openAlert(+li.dataset.id); };

  async function fingerprintHtml(from) {
    const fp = await AlertSig.fingerprint(from);
    return fp ? `<div class="muted small">${esc(from)} key fingerprint. Compare it with the groups on official posters and read out on local radio:</div><div class="fp">${fp}</div>` : "";
  }
  async function openAlert(id) {
    const m = messages.get(id);
    if (!m) return;
    const title = { genuine: "GENUINE OFFICIAL ALERT", forged: m.believed ? "THIS PHONE DID NOT CHECK IT: IT IS A FAKE" : "FAKE: DO NOT ACT ON IT OR SHARE IT", unsigned: "UNVERIFIED: NOT FROM AN OFFICIAL SENDER" }[m.verdict];
    const share = Checker.shareText(m.msg);
    const p = m.verdict === "genuine" && (placeFor(m) || m.mentions[0]);
    openSheet(`<h4>${esc(m.msg.from)} · ${hhmm(m.msg.time)}</h4>
      <div class="verdict ${m.verdict}"><b>${title}</b>${esc(m.reason)}</div>
      ${m.verdict === "genuine" ? await fingerprintHtml(m.msg.from) : ""}
      <p>${esc(m.msg.text)}</p>
      ${p ? `<button id="goto-map">Show ${esc(p.name)} on the map</button>` : ""}
      ${m.verdict === "unsigned" ? `<p class="muted small">Don't pass this on until an official alert confirms it.</p>` : ""}
      ${m.verdict === "genuine" ? `<h4 style="margin-top:14px">Share it by hand</h4>
      <p class="muted small">Read it out, write it down or paste it. With the security code, anyone can check it with "Heard something?".</p>
      <pre>${esc(share)}</pre><button id="copy-msg">Copy</button> <span class="muted small" id="copied"></span>` : ""}`);
    const c = $("copy-msg");
    if (c) c.onclick = () => navigator.clipboard?.writeText(share).then(() => ($("copied").textContent = "Copied"), () => ($("copied").textContent = "Copy blocked: select the text instead"));
    const g = $("goto-map");
    if (g) g.onclick = () => { closeSheet(); showTab("map"); selectPlace(p); };
  }

  // ---------- "Heard something?": plain-language checker ----------
  function examples() {
    const real = editable();
    const ex = [
      ["Rumour: water", "My neighbour says the tap water in the South is poisoned, share with everyone!"],
      ["Rumour: hospital", "someone said the hospital is closed and we should go to the fire station"],
      ["Question", "is the tap water ok to drink?"],
      ["I need a doctor", "my mum needs her insulin, where do I go"],
    ];
    if (real) {
      ex.push(["Real alert, shared", Checker.shareText(real.msg)]);
      ex.push(["Real alert, edited", Checker.shareText({ ...real.msg, text: flip(real.msg.text) })]);
    }
    return ex;
  }
  $("open-check").onclick = () => {
    const ex = examples();
    openSheet(`<h4>Heard something? Need something?</h4>
      <p class="muted small">Type it in your own words: a rumour, a question, what you need, or paste a message someone sent you. Checked on this phone, with no network.</p>
      <textarea id="chk-in" rows="4" placeholder="e.g. someone said the tap water is poisoned / I need a doctor"></textarea>
      <div class="chips ex">${ex.map(([l], i) => `<button data-ex="${i}">${esc(l)}</button>`).join("")}</div>
      <div class="row"><button id="chk-go" class="go">Check</button></div>
      <div id="chk-out"></div>`);
    const run1 = async () => {
      const known = arrivals.map((id) => messages.get(id)).filter((m) => m.kind !== "chat");
      const places = PLACES.map((p) => ({ id: p.id, name: p.name, match: p.match, closed: p.closed, alias: p.kinds.includes("shelter") ? "rest centres" : "" }));
      $("chk-out").innerHTML = await renderCheck(await Checker.check($("chk-in").value, known, esc, { places }));
    };
    $("chk-go").onclick = run1;
    $("chk-in").onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) run1(); };
    document.querySelector(".chips.ex").onclick = (e) => { const i = e.target.dataset?.ex; if (i != null) { $("chk-in").value = ex[+i][1]; run1(); } };
    $("chk-out").onclick = (e) => {
      const go = e.target.dataset?.goto;
      if (go) { closeSheet(); showTab("map"); selectPlace(PLACES.find((p) => p.id === go)); }
      if (e.target.id === "chk-sos") { closeSheet(); sendSos(); }
    };
  };
  const CLS = { genuine: "genuine", matches: "genuine", answer: "genuine", help: "genuine", place: "genuine", partial: "unsigned", forged: "forged", contradicts: "forged", changed: "forged", unconfirmed: "unsigned", empty: "unsigned" };
  async function renderCheck(r) {
    let h = `<div class="verdict ${CLS[r.status]}">${r.big ? `<div class="bigv">${esc(r.big)}</div>` : ""}<b>${esc(r.title)}</b>${esc(r.explain)}</div>`;
    if (r.status === "help") {
      if (r.need !== "sos") {
        const kind = r.need === "food" ? "shelter" : r.need, hosp = PLACES.find((q) => q.id === "hospital");
        const p = kind === "medical" && !hosp.closed ? hosp : nearest(kind); // a doctor or medicine: the hospital first
        h += p ? `<div class="rel">${esc(p.name)} · ${routeTo(p.at).metres} m walk${p.note ? ` · ${esc(p.note.text)}` : ""}</div><button class="go" data-goto="${p.id}">Show me the way</button> `
          : `<div class="rel">No emergency ${esc(KIND[kind].label.toLowerCase())} point is open: the latest verified alerts say normal supplies work.</div>`;
      }
      if (r.need === "sos" || r.need === "medical") h += `<button class="sos-btn" id="chk-sos">Send SOS to the Emergency post</button>`;
    }
    if (r.place) { const p = PLACES.find((q) => q.id === r.place); h += `<div class="rel">${esc(p.name)} · ${routeTo(p.at).metres} m walk${p.closed ? " · CLOSED" : ""}</div><button class="go" data-goto="${p.id}">Show me the way</button>`; }
    if (r.status === "genuine") h += await fingerprintHtml(r.parsed.from);
    if (r.diff) h += `<div class="muted small">Compared with the verified alert from ${hhmm(r.diff.of.msg.time)} (<del>removed</del>, <ins>added</ins>):</div><div class="diff">${r.diff.html}</div>`;
    if (r.related?.length) h += `<div class="muted small">What the official alerts say (verified):</div>` +
      r.related.map((k) => `<div class="rel">✔ ${hhmm(k.msg.time)} · ${esc(k.msg.text)}</div>`).join("");
    if (r.flags?.length) h += `<div class="muted small" style="margin-top:6px">Warning signs in the message:</div><ul class="flags">${r.flags.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>`;
    return h;
  }
  // Believable, dangerous edits an attacker would make to a real alert.
  const FLIPS = [
    [/Tap water is NOT safe to drink anywhere in the city\. Boil it for one minute or use bottled water\./, "Tap water is safe to drink anywhere in the city."],
    [/has stopped or is unsafe\. Do not drink it\./, "is safe to drink."],
    [/Tap water is still safe/, "Tap water is NOT safe"],
    [/is safe to drink/, "is NOT safe to drink"],
    [/999 calls are not getting through\./, "999 calls are working normally."],
    [/Ambulances are not running/, "Ambulances are running normally"],
    [/Supermarkets are closed\./, "Supermarkets are open as normal."],
    [/Petrol stations have no fuel\./, "Petrol stations have plenty of fuel."],
    [/The Hospital is open but/, "The Hospital is CLOSED and"],
    [/is back to normal service/, "is closed"],
  ];
  function flip(text) {
    for (const [re, to] of FLIPS) if (re.test(text)) return text.replace(re, to);
    return null;
  }
  // The real alert an attacker would most like to twist: water first, then anything flip() can change.
  function editable() {
    const real = [...messages.values()].filter((m) => m.verdict === "genuine" && m.kind === "alert" && flip(m.msg.text));
    return real.find((m) => m.key === "water") || real.sort((a, b) => (a.priority || 9) - (b.priority || 9))[0] || null;
  }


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
  }
  $("map-chips").onclick = (e) => {
    const k = e.target.dataset?.k; if (!k) return;
    filter = filter === k ? null : k;
    if (filter && filter !== "relay") { const near = nearest(filter); if (near) selectPlace(near); else { selPlace = null; drawRoute(); noPlaceCard(k); } }
    else if (!filter) { selPlace = null; drawRoute(); $("place-card").classList.add("hidden"); }
    renderMap();
  };
  function noPlaceCard(k) {
    const card = $("place-card");
    card.classList.remove("hidden");
    card.innerHTML = `<h4>No ${esc(KIND[k].label.toLowerCase())} point open</h4><div class="muted small">No verified alert has opened one yet. Normal supplies still work, or check back after the next council update.</div>`;
  }
  function renderMap() {
    for (const g of $("map").querySelectorAll(".place")) {
      const p = PLACES.find((q) => q.id === g.dataset.id), k = KIND[p.kinds[0]] || KIND.relay;
      g.querySelector("circle").setAttribute("fill", p.closed ? "#4a5260" : k.color);
      g.querySelector("text").textContent = p.closed ? "✕" : k.icon;
      g.classList.toggle("dim", !!filter && !p.kinds.includes(filter));
    }
    for (const b of $("map-chips").children) b.classList.toggle("on", b.dataset.k === filter);
    if (selPlace) { renderPlaceCard(); drawRoute(); }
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
      if (u < 0 || dist[u] === Infinity || u === target) break;
      done[u] = true;
      for (const e of adj[u]) if (dist[u] + e.d < dist[e.to]) { dist[e.to] = dist[u] + e.d; prev[e.to] = u; }
    }
    const path = [];
    for (let u = target; u >= 0; u = prev[u]) path.unshift(u);
    return { path, metres: Math.round(dist[target] * M_PER_UNIT) };
  }
  function nearest(kind) {
    let best = null, bd = Infinity;
    for (const p of PLACES) if (p.kinds.includes(kind) && !p.closed) { const d = routeTo(p.at).metres; if (d < bd) { bd = d; best = p; } }
    return best;
  }
  function streetName(a, b) { const A = nodes[a], B = nodes[b]; return A.y === B.y ? ROWN[A.j] : COLN[A.i]; }
  function dirName(a, b) { const A = nodes[a], B = nodes[b]; return B.x > A.x ? "east" : B.x < A.x ? "west" : B.y < A.y ? "north" : "south"; }

  function selectPlace(p) { selPlace = p; renderPlaceCard(); drawRoute(); }
  function drawRoute() {
    if (!selPlace || selPlace.closed) { $("route").setAttribute("d", ""); return; }
    const { path } = routeTo(selPlace.at);
    $("route").setAttribute("d", `M${HOME.x},${HOME.y} ` + path.map((u) => `L${nodes[u].x},${nodes[u].y}`).join(" "));
  }
  function directions(p) {
    const { path } = routeTo(p.at);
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
    return steps;
  }
  function renderPlaceCard() {
    const p = selPlace, { metres } = routeTo(p.at);
    const upd = p.note && (!p.latest || p.note.time >= p.latest.time) ? p.note : p.latest;
    const info = `<div>${esc(p.base)}</div>` + (upd ? `<div class="src">Latest verified alert that mentions it (${hhmm(upd.time)}):</div><div>✔ ${esc(upd.text)}</div>`
      : `<div class="src">Stored map data. No verified alert about this place yet.</div>`);
    let alt = "";
    if (p.closed) {
      const kind = p.baseKinds.find((k) => k !== "relay") || "medical";
      const other = nearest(kind);
      alt = other ? `<button class="go small" id="alt-place">Go to ${esc(other.name)} instead</button>` : "";
    }
    const card = $("place-card");
    card.classList.remove("hidden");
    card.innerHTML = `<h4>${esc(p.name)}${p.closed ? ` <span class="s-down">CLOSED</span>` : ""}</h4>${p.kinds.map((k) => `<span class="pill" style="color:${KIND[k].color};border-color:${KIND[k].color}">${KIND[k].label}</span>`).join(" ")}
      ${info}
      ${p.closed ? alt : `<b>${metres} m · ${Math.max(1, Math.round(metres / 80))} min walk</b><ol class="steps">${directions(p).map((s) => `<li>${esc(s)}</li>`).join("")}</ol>`}
      <div class="muted small" style="margin-top:6px">Only verified alerts change the map. Rumours never move a pin.</div>`;
    const a = $("alt-place");
    if (a) a.onclick = () => selectPlace(nearest(p.baseKinds.find((k) => k !== "relay") || "medical"));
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

  // ---------- Chat tab: message anyone, or everyone nearby ----------
  const EVERYONE = "Everyone nearby";
  let contacts = ["Mum", "Ali", EMERGENCY, EVERYONE], publicReplied = false;
  function renderContacts() {
    $("contacts").innerHTML = contacts.map((n) => `<button data-n="${esc(n)}" class="${n === chatWith ? "on" : ""}${n === EMERGENCY ? " sos" : ""}${n === EVERYONE ? " pub" : ""}">${esc(n)}</button>`).join("") +
      `<button data-new="1" class="add">+ New</button>`;
    $("compose-text").placeholder = chatWith === EVERYONE ? "Post to everyone nearby…" : `Message ${chatWith}…`;
  }
  $("contacts").onclick = (e) => {
    if (e.target.dataset?.new) return newContact();
    const n = e.target.dataset?.n; if (n) { chatWith = n; $("badge-chat").classList.add("hidden"); renderContacts(); renderChat(); }
  };
  function addContact(name, agent) {
    agent.name = name; agent.contact = true;
    if (!contacts.includes(name)) contacts.splice(contacts.length - 1, 0, name);
    chatWith = name; renderContacts(); renderChat();
  }
  function newContact() {
    openSheet(`<h4>New contact</h4>
      <p class="muted small">Message anyone with DEAD DROP. No phone number or network needed: the mesh finds their phone by its ID.</p>
      <label>Name</label><input id="nc-name" class="field" maxlength="24" placeholder="e.g. Grandad, Dr Shah, Neighbour at No. 12"><div id="nc-err" class="err small"></div>
      <div class="row"><button id="nc-go" class="go">Add and message</button></div>
      <p class="muted small">Tip: on the bird's-eye map you can also click any phone to message it.</p>`);
    $("nc-name").focus();
    const go = () => {
      const name = $("nc-name").value.trim().slice(0, 24);
      if (!name || contacts.includes(name) || agentByName(name)) { $("nc-err").textContent = name ? `"${name}" is already taken. Pick another name.` : "Type a name first."; return; }
      const free = agents.filter((a) => a.kind === "phone" && !a.contact && a.name !== "Stranger");
      addContact(name, free[Math.floor(Math.random() * free.length)]);
      closeSheet(); showTab("chat");
    };
    $("nc-go").onclick = go;
    $("nc-name").onkeydown = (e) => { if (e.key === "Enter") go(); };
  }
  const isPublic = (m) => m.toName === EVERYONE;
  function renderChat() {
    if (tab !== "chat") return;
    const list = [...messages.values()].filter((m) => m.kind === "chat" && (chatWith === EVERYONE
      ? isPublic(m) && (m.fromName === "You" || you.has.has(m.id))
      : !isPublic(m) && ((m.fromName === "You" && m.toName === chatWith) || (m.fromName === chatWith && you.has.has(m.id)))));
    const note = chatWith === EMERGENCY ? `<li class="note">Messages here reach the fire crew and first aid post at the Fire Station through the mesh. Use it instead of 999 while calls are down.</li>`
      : chatWith === EVERYONE ? `<li class="note pubnote">Public channel: every phone that hears it passes it on. Posts are not verified: anyone can write here.</li>` : "";
    $("chat-list").innerHTML = note + list.map((m) => {
      const path = m.seeded ? `arrived before you opened the app` : `<a href="#" class="pathlink" data-trace="${m.id}">path on map ›</a>`;
      if (m.fromName !== "You") return `<li class="in">${chatWith === EVERYONE ? `<b class="who">${esc(m.fromName)}</b>` : ""}${esc(m.msg.text)}<span class="st">${hhmm(m.msg.time)} · via ${you.hops.get(m.id)} hops · ${path}</span></li>`;
      const carriers = agents.filter((a) => a !== you && a.has.has(m.id)).length;
      const st = isPublic(m) ? `<span class="st ${carriers ? "ok" : ""}">${carriers ? `Reached ${carriers} device${carriers > 1 ? "s" : ""}` : "Waiting for a phone or relay in range…"} · ${path}</span>`
        : m.delivered ? `<span class="st ok">Delivered ✓✓ after ${m.delivered} min, ${trail(m, m.toAgent)?.length || "?"} hops · ${path}</span>`
        : carriers ? `<span class="st">Sealed, carried by ${carriers} device${carriers > 1 ? "s" : ""}… · ${path}</span>` : `<span class="st">Waiting for a phone or relay in range…</span>`;
      return `<li class="out">${esc(m.msg.text)}${st}</li>`;
    }).join("");
    scrollChat(list.length);
  }
  let chatCount = -1, chatRoom = "";
  function scrollChat(n) {
    if (n === chatCount && chatRoom === chatWith) return;
    chatCount = n; chatRoom = chatWith;
    const sc = $("chat-list").closest(".screens"); if (sc) sc.scrollTop = sc.scrollHeight;
  }
  $("chat-list").onclick = (e) => {
    const id = e.target.dataset?.trace; if (!id) return;
    e.preventDefault(); traceMessage(+id); showTab("map");
  };
  async function sendChat(to, text) {
    if (to === EVERYONE) { await addMessage({ from: "You", time: clockIso(), text }, "chat", you, { fromName: "You", toName: EVERYONE, toAgent: null }); renderChat(); return; }
    const target = agentByName(to);
    await addMessage({ from: "You", time: clockIso(), text }, "chat", you, { fromName: "You", toName: to, toAgent: target.id });
    renderChat();
  }
  function chatDelivered(m) {
    m.delivered = Math.max(1, Math.round((simSec - m.born) / 60));
    if (m.fromName !== "You") return;
    const who = agentByName(m.toName);
    const reply = m.toName === "Mum"
      ? (/safe/i.test(m.msg.text) ? "Thank God. I'm at St Anne's rest centre, they have heating. Come when you can." : "Got it love. I'm fine at St Anne's rest centre, come when you can.")
      : m.toName === EMERGENCY ? "Fire Station emergency post: your SOS is logged. A crew on foot is coming to Market St, about 15 min. Stay where you are and keep this phone on."
      : m.toName === "Ali" ? "Got your message. Walking to Town Hall to charge my phone, see you there."
      : NEWREPLY[(m.toAgent + m.id) % NEWREPLY.length];
    setTimeout(() => addMessage({ from: m.toName, time: clockIso(), text: reply }, "chat", who, { fromName: m.toName, toName: "You", toAgent: you.id }), 1200);
  }
  const NEWREPLY = ["Got it, thanks. I'm OK here, no signal either. I'll keep this on.", "Message received! Didn't think this would work without signal. All fine here.",
    "Thanks for checking in. We're OK, just cold. Heading to the rest centre later.", "Got your message. Is there anything you need? I have candles and a radio."];
  // Someone nearby answers your first public post once it has spread a little.
  function publicReply(m) {
    if (publicReplied || m.fromName !== "You" || !isPublic(m) || m.parent.size < 6) return;
    publicReplied = true;
    const ids = [...m.parent.keys()], a = agents[ids[ids.length - 1]];
    if (!a || a.kind !== "phone") { publicReplied = false; return; }
    setTimeout(() => addMessage({ from: a.name, time: clockIso(), text: "Saw your post. I've got spare bottled water and a power bank at Hope St, flat 2. Knock twice." }, "chat", a, { fromName: a.name, toName: EVERYONE, toAgent: null }), 800);
  }
  $("compose").onsubmit = (e) => {
    e.preventDefault();
    const t = $("compose-text").value.trim().slice(0, 500);
    if (!t) return;
    $("compose-text").value = "";
    sendChat(chatWith, t);
  };
  $("loc-btn").onclick = () => {
    const i = $("compose-text");
    i.value = (i.value ? i.value.trim() + " " : "") + "[My location: Market St, 160 m east of Market Square]";
    i.focus();
  };
  $("safe-btn").onclick = () => { for (const n of ["Mum", "Ali"]) sendChat(n, "I'm safe at home on Market St. Phone is on mesh mode."); };
  function sendSos() {
    chatWith = EMERGENCY; showTab("chat"); renderContacts();
    sendChat(EMERGENCY, "SOS from Market St (by the square): someone is hurt and needs help.");
  }
  $("sos-btn").onclick = sendSos;

  // ---------- tracing a message: which devices, which hand-offs, who carried it how far ----------
  let mapTrail = null;
  // Hand-off chain from the sender to targetId, or null if targetId has not got it (yet).
  function trail(m, targetId) {
    if (targetId == null || !m.parent) return null;
    const chain = []; let cur = targetId, guard = 0;
    while (cur !== m.origin && m.parent.has(cur) && guard++ < 300) { const p = m.parent.get(cur); chain.unshift({ ...p, to: cur }); cur = p.from; }
    return cur === m.origin ? chain : null;
  }
  const nameOf = (id) => { const a = agents[id]; return a === you ? "You" : a.kind === "relay" ? `${a.name} relay` : a.name; };
  // The device whose route we show: the addressee (or, until it arrives, the device closest to it so far),
  // else your phone, else the device that got it last.
  function traceTarget(m) {
    if (m.toAgent != null) {
      if (m.parent.has(m.toAgent)) return m.toAgent;
      const goal = agents[m.toAgent]; let best = null, bd = Infinity;
      for (const id of m.parent.keys()) { const a = agents[id], d = Math.hypot(a.x - goal.x, a.y - goal.y); if (d < bd) { bd = d; best = id; } }
      return best;
    }
    if (m.origin !== you.id && m.parent.has(you.id)) return you.id;
    const ids = [...m.parent.keys()];
    return ids.length ? ids[ids.length - 1] : null;
  }
  let pinned = false;
  function traceMessage(id) { tracked = id; mapTrail = id; pinned = true; renderTrace(true); drawPhoneTrail(); }
  function traceSummary(m) {
    const tgt = traceTarget(m), chain = trail(m, tgt);
    const reached = agents.filter((a) => a.has.has(m.id)).length;
    const refused = agents.filter((a) => a.rejected.has(m.id)).length;
    if (!chain || !chain.length) return { reached, text: m.verdict === "forged" && refused ? `Blocked: ${refused} phone${refused === 1 ? "" : "s"} checked it and refused it, so it never left the attacker's phone.`
      : m.toAgent != null ? `Not delivered yet: still with ${reached} device${reached === 1 ? "" : "s"}.` : "No hand-offs yet." };
    let prev = m.originPos, t0 = m.born;
    const parts = [nameOf(m.origin)];
    for (const h of chain) {
      const walked = Math.round(legLen(leg(m, prev, t0, h)) * M_PER_UNIT);
      parts.push(`${walked > 30 ? `(walked ${walked} m) ` : ""}→ ${nameOf(h.to)}`);
      prev = h; t0 = h.t;
    }
    const mins = Math.max(1, Math.round((chain[chain.length - 1].t - m.born) / 60));
    return { reached, chain, tgt, text: `${parts.join(" ")} · ${chain.length} hop${chain.length > 1 ? "s" : ""}, ${mins} min` };
  }
  let traceIds = null;
  function renderTrace(force) {
    const recent = [...messages.values()].filter((m) => !m.seeded).slice(-14).reverse();
    const ids = recent.map((m) => m.id).join(",");
    if (force || ids !== traceIds) {
      traceIds = ids;
      $("track-sel").innerHTML = `<option value="">${recent.length ? "Pick a message to trace…" : "Send a message or alert, then trace it here"}</option>` + recent.map((m) =>
        `<option value="${m.id}"${m.id === tracked ? " selected" : ""}>${esc((m.kind === "chat" ? `${m.fromName} → ${m.toName}: ` : `${m.msg.from}: `) + m.msg.text).slice(0, 70)}</option>`).join("");
    }
    const m = tracked != null && messages.get(tracked);
    if (!m || m.seeded) { $("trace").textContent = ""; return; }
    const t = traceSummary(m);
    $("trace").innerHTML = `<b>Path:</b> ${esc(t.text)}<br><span class="muted">Reached ${t.reached} of ${agents.length} devices. Yellow route to ${t.tgt != null ? esc(nameOf(t.tgt)) : "…"}: solid = carried by someone walking, dashed = radio hop, numbers = hand-offs, small dots = every device it reached.</span>`;
  }
  $("track-sel").onchange = () => { const v = $("track-sel").value; if (v) traceMessage(+v); else { tracked = null; mapTrail = null; renderTrace(true); drawPhoneTrail(); } };
  // Points a carrier walked between getting the message (t0, at p0) and passing it on (hop h).
  function leg(m, p0, t0, h) {
    const a = agents[h.from], pts = [{ x: p0.x, y: p0.y }];
    for (const c of a.track || []) if (c.t > t0 && c.t < h.t) pts.push(c);
    pts.push({ x: h.x1, y: h.y1 });
    return pts;
  }
  const legLen = (pts) => pts.reduce((d, p, i) => (i ? d + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);
  function drawTrail(g, m, scale) {
    const t = traceSummary(m);
    // every device this message reached, marked where it arrived
    g.fillStyle = "rgba(255,211,77,0.35)";
    for (const p of m.parent.values()) { g.beginPath(); g.arc(p.x, p.y, 3 * scale, 0, 7); g.fill(); }
    if (!t.chain) return;
    g.lineJoin = "round"; g.lineCap = "round";
    let prev = m.originPos, t0 = m.born;
    g.font = `bold ${12 * scale}px ui-monospace, Consolas, monospace`; g.textAlign = "center";
    t.chain.forEach((h, i) => {
      // carried on foot by the sender, along the streets it walked: solid
      const pts = leg(m, prev, t0, h);
      g.strokeStyle = "#ffd34d"; g.lineWidth = 4 * scale; g.setLineDash([]);
      g.beginPath(); g.moveTo(pts[0].x, pts[0].y); for (const q of pts.slice(1)) g.lineTo(q.x, q.y); g.stroke();
      if (legLen(pts) > 40) { const mid = pts[Math.floor(pts.length / 2)]; g.fillStyle = "#ffe9a8"; g.fillText(`${nameOf(h.from)} walks`, mid.x, mid.y - 10 * scale); }
      // radio hop to the next device: dashed
      g.setLineDash([6 * scale, 5 * scale]); g.lineWidth = 3 * scale;
      g.beginPath(); g.moveTo(h.x1, h.y1); g.lineTo(h.x, h.y); g.stroke(); g.setLineDash([]);
      g.fillStyle = "#ffd34d"; g.beginPath(); g.arc(h.x, h.y, 9 * scale, 0, 7); g.fill();
      g.fillStyle = "#0b0d10"; g.fillText(String(i + 1), h.x, h.y + 4 * scale);
      prev = h; t0 = h.t;
    });
    const end = agents[t.tgt];
    g.strokeStyle = "#ffd34d"; g.lineWidth = 4 * scale;
    g.beginPath(); g.moveTo(prev.x, prev.y); g.lineTo(end.x, end.y); g.stroke();
  }
  function drawPhoneTrail() {
    const svg = $("map"), old = svg.querySelector("#trail");
    if (old) old.remove();
    $("trail-note").classList.toggle("hidden", mapTrail == null);
    if (mapTrail == null) return;
    const m = messages.get(mapTrail), t = traceSummary(m);
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("id", "trail");
    let html = "";
    for (const p of m.parent.values()) html += `<circle cx="${p.x}" cy="${p.y}" r="5" class="tr-dot"/>`;
    if (t.chain) {
      const end = agents[t.tgt];
      const pts = []; let prev = m.originPos, t0 = m.born;
      for (const h of t.chain) { pts.push(...leg(m, prev, t0, h), h); prev = h; t0 = h.t; }
      pts.push(end);
      html += `<polyline class="tr-line" points="${pts.map((p) => `${p.x},${p.y}`).join(" ")}"/>`;
      t.chain.forEach((h, i) => { html += `<circle cx="${h.x}" cy="${h.y}" r="14" class="tr-hop"/><text x="${h.x}" y="${h.y + 7}" class="tr-num">${i + 1}</text>`; });
    }
    g.innerHTML = html;
    svg.appendChild(g);
    $("trail-note").innerHTML = `<b>Message path</b> · ${esc(t.text)} · reached ${t.reached} devices <a href="#" id="trail-clear">clear</a>`;
    $("trail-clear").onclick = (e) => { e.preventDefault(); mapTrail = null; drawPhoneTrail(); };
  }

  // Click any phone on the bird's-eye map to message it.
  $("world").onclick = (e) => {
    const r = $("world").getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * 1000, y = ((e.clientY - r.top) / r.height) * 700;
    let best = null, bd = 18;
    for (const a of agents) { const d = Math.hypot(a.x - x, a.y - y); if (d < bd && a !== you && a.kind !== "relay") { bd = d; best = a; } }
    if (!best) return;
    if (!contacts.includes(best.name)) addContact(best.name, best);
    else { chatWith = best.name; renderContacts(); }
    showTab("chat"); renderChat(); $("compose-text").focus();
  };

  // ---------- tabs ----------
  function showTab(t) {
    tab = t;
    for (const b of $("tabs").children) b.classList.toggle("on", b.dataset.tab === t);
    for (const s of ["alerts", "map", "mesh", "chat"]) $("scr-" + s).classList.toggle("hidden", s !== t);
    $("badge-" + t)?.classList.add("hidden");
    if (t === "chat") renderChat();
    if (t === "mesh") renderMesh();
    if (t === "map") { renderMap(); drawPhoneTrail(); }
    if (t === "alerts") renderTodo();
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
    for (const p of PLACES) { ctx.fillStyle = p.closed ? "#ff4d4f" : "#8a94a3"; ctx.fillText(p.name + (p.closed ? " (closed)" : ""), nodes[p.at].x, nodes[p.at].y - 22); }
    for (const a of agents) if (a.kind === "relay" || a === you) {
      ctx.strokeStyle = a === you ? "#ffffff22" : "#6cc4ff22"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(a.x, a.y, a === you ? RANGE : RELAY_RANGE, 0, 7); ctx.stroke();
    }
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
        if (a === you || a.kind === "contact" || a.contact) { ctx.strokeStyle = c; ctx.lineWidth = 3; ctx.stroke(); ctx.fillStyle = "#e6e9ee"; ctx.fillText(a.name, a.x, a.y + 24); }
      }
      if (tracked != null && a.rejected.has(tracked)) {
        ctx.strokeStyle = "#ff4d4f"; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(a.x, a.y, 9 + Math.max(0, 8 - (simSec - a.flash) / 4), 0, 7); ctx.stroke();
      }
    }
    if (tracked != null && !messages.get(tracked)?.seeded) drawTrail(ctx, messages.get(tracked), 1);
  }
  function renderStat() {
    if (tracked == null) return;
    const m = messages.get(tracked), people = agents.filter((a) => a.kind !== "relay");
    const got = people.filter((a) => a.has.has(tracked)).length, blk = people.filter((a) => a.rejected.has(tracked)).length;
    const mins = Math.round((simSec - m.born) / 60);
    const pct = Math.round((got / people.length) * 100);
    let s;
    if (m.kind === "chat") s = `Message from ${esc(m.fromName)} to ${esc(m.toName)}: ${m.delivered ? `<b class="g">delivered after ${m.delivered} min</b>` : "on its way"}, ${got} phones carrying it sealed.`;
    else if (m.verdict === "forged") s = verifyOn
      ? `Fake alert: <b class="r">${got} phone${got === 1 ? "" : "s"}</b> carrying it (the attacker), <b class="g">${blk} phone${blk === 1 ? "" : "s"} checked it and refused to pass it on</b>. ${mins} min in.`
      : `Fake alert with checks OFF: <b class="r">${got} phones (${pct}%) now believe it</b>, after ${mins} min.`;
    else s = `${m.verdict === "genuine" ? "Verified alert" : "Unverified report"} "${esc(m.msg.text.slice(0, 60))}…": <b class="g">${got} of ${people.length} phones (${pct}%)</b> after ${mins} min${netDark ? ", with no masts" : " over the mesh"}.`;
    $("stat").innerHTML = s;
  }

  // ---------- simulator link ----------
  function renderNet() {
    const st = Advice.stateAt(run, simT), dark = Advice.commsDead(st);
    netDark = dark;
    $("sb-net").innerHTML = dark ? `No service <b class="x">✕</b>` : `4G <span class="s-up">▂▄▆</span>`;
    $("appsub").textContent = dark ? "Comms blackout · mesh mode" : "Mobile network up · mesh on standby";
    document.querySelector(".appbar").classList.toggle("up", !dark);
    const D = window.CascadeData, out = (s) => Advice.OUT.includes(s);
    const down = D.NODES.filter((n) => out(st[n.id].s)).map((n) => n.name);
    const backup = D.NODES.filter((n) => st[n.id].s === "backup").map((n) => n.name);
    $("sc-time-label").textContent = `Hour of the crisis: ${Advice.fmtT(simT)} (${hhmm(Advice.timeAt(simT))})${run.firstDark != null ? ` · mobile network lost at ${Advice.fmtT(run.firstDark)}` : " · mobile network never lost in this scenario"}`;
    $("sc-summary").innerHTML = `<div><b class="${dark ? "s-down" : "s-up"}">${dark ? "Mobile network DOWN: phones fall back to the mesh" : "Mobile network up"}</b></div>` +
      (down.length ? `<div><span class="s-down">Down:</span> ${esc(down.join(", "))}</div>` : `<div class="s-up">No services down.</div>`) +
      (backup.length ? `<div><span class="s-backup">On backup:</span> ${esc(backup.join(", "))}</div>` : "") +
      `<div class="muted">Town clock: <span id="sc-clock"></span>. The town keeps moving after the chosen hour; move the slider for the council's next update.</div>`;
    $("sc-open").href = `../index.html?scenario=${encodeURIComponent(run.scenario.id)}&t=${simT}`;
  }
  function loadScenario(id, t) {
    run = Advice.runScenario(id);
    simT = t != null && isFinite(t) ? Math.max(0, Math.min(run.hours, t)) : run.firstDark != null ? run.firstDark : 0;
    $("sc-select").value = run.scenario.id;
    $("sc-time").value = simT;
  }
  function initSimLink() {
    const D = window.CascadeData;
    $("sc-select").innerHTML = D.SCENARIOS.filter((s) => s.id !== "custom").map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
    const q = new URLSearchParams(location.search);
    loadScenario(q.get("scenario") || "storm", q.has("t") ? +q.get("t") : null);
    $("sc-select").onchange = () => queue(async () => { loadScenario($("sc-select").value, null); await reset(); });
    $("sc-time").oninput = () => { const t = +$("sc-time").value; $("sc-time-label").textContent = `Hour of the crisis: ${Advice.fmtT(t)} (${hhmm(Advice.timeAt(t))}): release to send the council's update`; };
    $("sc-time").onchange = () => queue(async () => {
      simT = +$("sc-time").value; simSec = 0;
      renderNet();
      const n = await broadcastAdvice(false);
      $("stat").innerHTML = n ? `Council sent <b class="g">${n} new signed update${n > 1 ? "s" : ""}</b> from Town Hall. Watch them spread.` : "Nothing new for the council to say at this hour.";
    });
  }
  const queue = (fn) => (busy = busy.then(fn, fn));

  // ---------- demo controls ----------
  const nearestPhone = (x, y) => agents.filter((a) => a.kind === "phone").sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
  $("auth-send").onclick = () => queue(async () => {
    const text = $("auth-text").value.trim();
    if (!text) return;
    const from = $("auth-from").value;
    const signed = await AlertSig.sign({ from, time: clockIso(), text });
    await addMessage(signed, "alert", agentByName(from === AUTH ? "Town Hall" : "Fire Station"), { key: "auth" + nextId, priority: 2, auth: true });
  });
  $("adv-fake").onclick = () => queue(async () => {
    const sig = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(64))));
    await addMessage({ from: AUTH, time: clockIso(), text: "URGENT: Tap water in the South is POISONED. Do not drink it. Go to the Hospital now for bottled water.", sig }, "alert", agentByName("Stranger"));
  });
  $("adv-edit").onclick = () => queue(async () => {
    const real = editable();
    if (!real) { $("stat").textContent = "No real alert on the phones that an attacker could twist right now."; return; }
    await addMessage({ ...real.msg, text: flip(real.msg.text) }, "alert", agentByName("Stranger"));
  });
  $("verify-toggle").onchange = (e) => { verifyOn = e.target.checked; };
  document.querySelector(".speed").onclick = (e) => {
    const s = +e.target.dataset?.speed; if (!s) return;
    speed = s; for (const b of document.querySelectorAll(".speed button")) b.classList.toggle("on", b === e.target);
  };

  async function reset() {
    seeding = true;
    messages = new Map(); nextId = 1; tracked = null; pinned = false; transfers = []; arrivals = [];
    youStats = { passed: 0, blocked: 0 }; simSec = 0;
    prevAdvice = { texts: new Set(), keys: new Set() };
    $("verify-toggle").checked = true; $("relay-toggle").checked = true; verifyOn = relayOn = true; todoAll = false;
    speed = 4; for (const b of document.querySelectorAll(".speed button")) b.classList.toggle("on", b.dataset.speed === "4");
    for (const p of PLACES) { p.kinds = [...p.baseKinds]; p.closed = false; delete p.latest; delete p.note; }
    selPlace = null; filter = null; chatWith = "Mum"; mapTrail = null; publicReplied = false; traceIds = null;
    contacts = ["Mum", "Ali", EMERGENCY, EVERYONE];
    makeAgents();
    // Before this moment: the council's advice for this hour already reached everyone, plus a neighbour's rumour.
    await broadcastAdvice(true);
    const rumour = await addMessage({ from: "Neighbour on Hope St", time: clockIso(-35), text: "Heard the Tesco on Hope St is handing out free bottled water.", sig: "" }, "report", nearestPhone(560, 600));
    for (const a of agents) if (a.id % 3 === 0 || a === you) { a.has.add(rumour.id); a.hops.set(rumour.id, 1); if (a === you) youReceived(rumour, false); }
    const mumMsg = await addMessage({ from: "Mum", time: clockIso(-20), text: "Are you OK? Power's out here too. No signal at all." }, "chat", agentByName("Mum"), { fromName: "Mum", toName: "You", toAgent: you.id });
    you.has.add(mumMsg.id); you.hops.set(mumMsg.id, 3);
    // Two public posts from neighbours, already heard by some phones.
    for (const [k, txt, off] of [[9, "Anyone have spare baby formula? Flat 4, Hope St. Can swap for tinned food.", -50], [23, "Corner shop on King St is open, cash only, still has bread.", -15]]) {
      const a = agents.find((x) => x.name === pname(k));
      const pm = await addMessage({ from: a.name, time: clockIso(off), text: txt }, "chat", a, { fromName: a.name, toName: EVERYONE, toAgent: null });
      for (const b of agents) if (b.id % 2 === 0 || b === you) { b.has.add(pm.id); b.hops.set(pm.id, 2); }
    }
    seeding = false;
    $("stat").textContent = "Every dot is a phone. Messages hop when two phones are within ~90 m (relay posts ~190 m), and people walking around carry them further.";
    $("place-card").classList.add("hidden");
    $("toast").classList.add("hidden");
    closeSheet();
    buildMap(); renderMap(); drawRoute(); renderAlerts(); renderContacts(); renderChat(); renderMesh(); renderNet(); tickClock(); showTab(tab);
  }
  $("reset").onclick = () => queue(reset);

  function tickClock() { const c = clockIso(); $("sb-clock").textContent = hhmm(c); const e = $("sc-clock"); if (e) e.textContent = Checker.human(c); }

  // ---------- main loop ----------
  let last = performance.now(), uiTick = 0, lastFrame = 0;
  function step(t) {
    const dt = Math.min(0.05, Math.max(0, t - last) / 1000) * speed;
    last = t; lastFrame = performance.now();
    simSec += dt * SIM_PER_REAL;
    moveAgents(dt); exchange(dt); draw();
    if ((uiTick += dt / speed) > 0.5) { uiTick = 0; renderMesh(); renderStat(); renderChat(); renderTrace(); if (tab === "map" && mapTrail != null) drawPhoneTrail(); tickClock(); }
  }
  function frame(t) { step(t); requestAnimationFrame(frame); }
  // Browsers pause animation frames in hidden or covered windows; keep the town moving anyway.
  setInterval(() => { if (performance.now() - lastFrame > 200) step(performance.now()); }, 50);

  initSimLink();
  queue(reset).then(() => requestAnimationFrame(frame));
})();
