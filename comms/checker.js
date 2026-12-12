// Plain-language message checker. People type or paste whatever they heard, in their own words:
// a shared alert with its security code, a forwarded text, a rumour, a question, or a need ("I need a doctor").
// Runs on the phone with no network: signatures via AlertSig, meaning via word matching
// against the verified alerts this phone already holds.
(function () {
  const TOPICS = {
    water: ["water", "tap", "drink", "drinking", "bowser", "boil", "bottled", "reservoir", "thirsty"],
    medical: ["hospital", "a&e", "doctor", "nurse", "injury", "injured", "injuries", "first aid", "medical", "medication", "medicine", "insulin", "casualty", "hurt", "sick"],
    "999": ["999", "police", "ambulance", "ambulances", "emergency post", "fire crew"],
    power: ["power", "electric", "electricity", "charging", "charge", "heat", "heating", "blackout", "generator"],
    food: ["food", "supermarket", "supermarkets", "shop", "shops", "tesco", "eat", "bread", "hungry"],
    money: ["cash", "card", "cards", "atm", "bank", "money", "payment", "payments"],
    fuel: ["petrol", "fuel", "forecourt", "diesel"],
    trains: ["train", "trains", "rail", "railway"],
    roads: ["traffic", "road", "roads", "junction", "drive", "bus", "bridge"],
    shelter: ["shelter", "rest centre", "rest center", "rest centres", "evacuate", "evacuation", "refuge"],
    comms: ["phone", "phones", "signal", "network", "internet", "mobile"],
  };
  // What counts as "bad" or "good" news, per subject. Checked phrase by phrase, negatives first.
  const LEX = {
    water: { neg: ["poison", "poisoned", "contaminated", "unsafe", "not safe", "toxic", "do not drink", "dont drink", "stopped", "dirty", "not drinkable"],
             pos: ["safe to drink", "is safe", "fine", "ok to drink", "okay to drink", "clean", "drinkable", "can drink"] },
    medical: { neg: ["closed", "shut", "not open", "no doctors", "is full"], pos: ["open", "working"] },
    "999": { neg: ["not getting through", "not working", "not running", "no ambulances", "down", "delayed"], pos: ["working", "getting through", "running normally", "are running"] },
    power: { neg: ["no power", "power cut", "power is out", "blackout"], pos: ["power is back", "back on", "restored", "has power"] },
    food: { neg: ["closed", "empty", "no food", "shut"], pos: ["open", "has food", "free food", "available"] },
    money: { neg: ["down", "not working", "cash only"], pos: ["working", "cards work", "accepting cards"] },
    fuel: { neg: ["no fuel", "out of fuel", "run dry", "empty", "dont drive", "do not drive"], pos: ["has fuel", "have fuel", "got fuel", "fuel again"] },
    trains: { neg: ["no trains", "not running", "cancelled", "no train"], pos: ["trains are running", "running again", "trains are on"] },
    roads: { neg: ["are off", "closed", "blocked", "down"], pos: ["working", "open", "clear"] },
    shelter: { neg: ["closed", "full", "shut"], pos: ["open"] },
    comms: { neg: ["down", "no signal"], pos: ["is back", "working"] },
  };
  // "I need …" → where to go. kind is a map category; sos means send an SOS.
  const NEEDS = [
    ["sos", ["help", "sos", "emergency", "trapped", "attack", "attacked", "999", "fire", "dying", "unconscious", "not breathing"]],
    ["medical", ["doctor", "nurse", "insulin", "medicine", "medication", "injured", "hurt", "bleeding", "pregnant", "sick", "ill", "a&e", "hospital", "first aid", "broken"]],
    ["water", ["water", "thirsty", "drink"]],
    ["shelter", ["cold", "warm", "heat", "sleep", "shelter", "charge", "charging", "battery", "power", "somewhere to stay"]],
    ["food", ["food", "hungry", "eat"]],
  ];
  const PRESSURE = [
    [/\burgent\b|!!|\bnow!/i, "Pushes you to act fast. Real alerts are calm and specific."],
    [/\bshare\b|forward|tell everyone|send (this )?to|pass it on/i, "Asks you to pass it on. Real alerts reach every phone without your help."],
    [/my (friend|cousin|uncle|aunt|mate|neighbour)|someone (said|told)|i heard|\bheard\b|people are saying|they say/i, "Second-hand: nobody names where it came from."],
    [/\b(council|government|official|nhs|police)\b/i, "Says it is official. Official alerts come with a security code and get a green tick in this app."],
  ];
  const BIG = { genuine: "TRUE", matches: "TRUE", answer: "ANSWER", help: "WHERE TO GO", place: "WHERE TO GO", partial: "PARTLY TRUE", changed: "CHECK THE ORIGINAL",
    unconfirmed: "NOT CONFIRMED", contradicts: "FALSE", forged: "FALSE", empty: "" };

  const norm = (s) => s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9&+ ]+/g, " ").replace(/\bdont\b/g, "do not").replace(/\b(is|are|was|were)nt\b/g, "$1 not").replace(/\bcant\b/g, "cannot").replace(/\s+/g, " ").trim();
  const words = (s) => norm(s).split(" ").filter(Boolean);
  const STOP = new Set("the a an is are and or of in at to for on it its this that be was were has have by with from".split(" "));
  const content = (s) => words(s).filter((w) => !STOP.has(w));
  const hit = (txt, list) => { const t = " " + norm(txt) + " "; return list.filter((w) => t.includes(" " + w + " ") || (w.length > 5 && t.includes(w))); };

  function topicsOf(txt) { return Object.keys(TOPICS).filter((t) => hit(txt, TOPICS[t]).length); }
  const NOTS = ["not", "no longer", "isnt", "arent", "never"];
  function tpol(txt, topic) {
    const L = LEX[topic]; if (!L) return 0;
    let t = " " + norm(txt) + " ";
    // "not poisoned" means safe, "not closed" means open: swap the phrase to the other side first.
    let flipNeg = 0, flipPos = 0;
    for (const n of NOTS) {
      for (const w of L.neg) if (!w.startsWith("not ") && !w.startsWith("no ") && t.includes(` ${n} ${w} `)) { flipPos++; t = t.split(` ${n} ${w} `).join(" "); }
      for (const w of L.pos) if (t.includes(` ${n} ${w} `)) { flipNeg++; t = t.split(` ${n} ${w} `).join(" "); }
    }
    let neg = flipNeg;
    for (const w of L.neg) if (t.includes(" " + w + " ") || (w.length > 6 && t.includes(w))) { neg++; t = t.split(w).join(" "); }
    let pos = flipPos;
    for (const w of L.pos) if (t.includes(" " + w + " ") || (w.length > 6 && t.includes(w))) pos++;
    return neg > pos ? -1 : pos > neg ? 1 : 0;
  }
  const sentences = (t) => t.split(/(?<=[.!?:])\s+/).filter(Boolean);
  const NEGW = /\b(no|not|never|dont|cannot|cant|unsafe|nothing|none)\b/;
  // Does a claim agree with an official text? Compares the claim with the official sentence it overlaps most.
  // -1 = they disagree (including a claim that just drops the "no"/"not"), 1 = they agree, 0 = nothing to compare.
  function stance(official, claim) {
    const parts = sentences(claim);
    if (parts.length > 1) { const r = parts.map((c) => stance1(official, c)); return r.includes(-1) ? -1 : r.includes(1) ? 1 : 0; }
    return stance1(official, claim);
  }
  function stance1(official, claim) {
    const cw = new Set(content(claim));
    let best = null, bo = 0;
    for (const sen of sentences(official)) { const o = content(sen).filter((w) => cw.has(w)).length; if (o > bo) { bo = o; best = sen; } }
    if (!best) return 0;
    const shared = topicsOf(best).filter((t) => topicsOf(claim).includes(t));
    let agree = false, claimHasView = false;
    for (const t of shared) {
      const x = tpol(best, t), y = tpol(claim, t);
      if (y) claimHasView = true;
      if (x && y && x !== y) return -1;
      if (x && y && x === y) agree = true;
    }
    if (!claimHasView && bo >= 2 && NEGW.test(norm(best)) && !NEGW.test(norm(claim))) return -1;
    return agree ? 1 : 0;
  }

  // Accepts JSON, the shared alert format (with any lines before it), or plain words.
  function parse(input) {
    const raw = (input || "").trim();
    if (raw.startsWith("{")) {
      try { const j = JSON.parse(raw); if (j && typeof j.text === "string") return { from: j.from, time: j.time, text: j.text, sig: j.sig, form: "message" }; } catch { /* treat as text */ }
    }
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const start = lines.findIndex((l) => /^from\s*:/i.test(l));
    if (start < 0) return { form: "text", text: lines.join(" ").replace(/\s+/g, " ") };
    const out = { form: "text" }, rest = [];
    let inCode = false;
    for (const l of lines.slice(start)) {
      let m;
      if ((m = l.match(/^from\s*:\s*(.+)$/i))) { out.from = m[1].trim(); inCode = false; }
      else if (/^(sent|time)\s*:/i.test(l)) { m = l.match(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ/); if (m) out.time = m[0]; inCode = false; }
      else if ((m = l.match(/^(security code|check code|code|sig)\s*:\s*(.*)$/i))) { out.sig = m[2].replace(/\s+/g, ""); inCode = true; }
      else if (inCode && /^[A-Za-z0-9+/=\s]+$/.test(l)) out.sig += l.replace(/\s+/g, "");
      else if (/^dead drop alert$/i.test(l)) continue;
      else { inCode = false; if (!out.sig) rest.push(l); }
    }
    out.text = rest.join(" ").replace(/\s+/g, " ");
    if (out.from && out.time && out.sig) out.form = "message";
    return out;
  }

  const human = (iso) => { const d = new Date(iso); return isNaN(d) ? iso : `${d.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]} ${iso.slice(11, 16)}`; };
  function shareText(m) { return `DEAD DROP ALERT\nFrom: ${m.from}\nSent: ${human(m.time)} (${m.time})\n${m.text}\nSecurity code: ${m.sig}`; }

  // Word-level diff (LCS). Returns HTML: official words removed in <del>, new words in <ins>.
  function diff(official, claim, esc) {
    const a = official.split(/\s+/), b = claim.split(/\s+/);
    const A = a.map(norm), B = b.map(norm);
    const L = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
      L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = []; let i = 0, j = 0, changes = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && A[i] === B[j]) { out.push(esc(b[j])); i++; j++; }
      else if (j < b.length && (i >= a.length || L[i][j + 1] >= L[i + 1][j])) { out.push(`<ins>${esc(b[j])}</ins>`); j++; changes++; }
      else { out.push(`<del>${esc(a[i])}</del>`); i++; changes++; }
    }
    return { html: out.join(" "), changes, score: (2 * L[0][0]) / (A.length + B.length) };
  }
  // Same words as a verified alert, or a straight quote from one (case, punctuation and spacing ignored)?
  function quoteOf(claim, genuine) {
    const c = norm(claim), cw = content(claim);
    for (const k of genuine) {
      const t = norm(k.msg.text);
      if (c === t) return k;
      if (c.length >= 12 && t.includes(c) && stance(k.msg.text, claim) >= 0) return k;
      const ss = sentences(k.msg.text), win = ss.map((x, i) => x + " " + (ss[i + 1] || ""));
      const inside = (list) => list.some((sen) => { const tw = new Set(content(sen)); return cw.every((w) => tw.has(w)); });
      if (cw.length >= 3 && inside(ss) && stance(k.msg.text, claim) >= 0) return k;
      if (cw.length >= 3 && inside(win) && stance(k.msg.text, claim) > 0) return k; // across two sentences: only if the meaning clearly agrees
    }
    return null;
  }
  const isQuestion = (txt) => /\?\s*$/.test(txt) || (/^(is|are|can|could|should|where|what|when|how|do|does|will|any)\b/i.test(txt.trim()) && !/^(do not|dont|don't)\b/i.test(txt.trim()));
  function needOf(txt) {
    const w = words(txt);
    if (/\b(heard|said|says|saying|told|rumou?r)\b/i.test(txt)) return null; // second-hand: check it as a claim
    const asks = w.length === 1 || /\b(need|needs|looking for|where (can|do|should) (i|we)|where is the nearest|(am|is|are) (hurt|injured|bleeding|sick|ill|cold|hungry|thirsty|trapped))\b/i.test(txt) || /^(help|sos)\b/i.test(norm(txt));
    if (!asks) return null;
    for (const [need, list] of NEEDS) if (hit(txt, list).length) return need;
    return null;
  }

  // known: [{ msg:{from,time,text,sig}, verdict }] the messages on this phone.
  // opts.places: [{ id, name, match: [lowercase names] }] places on the stored map, for "where is …".
  async function check(input, known, esc, opts = {}) {
    const r = await check0(input, known, esc, opts.places || []);
    r.big = BIG[r.status];
    return r;
  }
  async function check0(input, known, esc, places) {
    const p = parse(input);
    if (!p.text || !words(p.text).length) return { status: "empty", title: "Type or paste what you heard", explain: "A few words are enough, for example: someone said the tap water is poisoned. Or say what you need: I need a doctor." };
    const genuine = known.filter((k) => k.verdict === "genuine");
    const flags = PRESSURE.filter(([re]) => re.test(input)).map(([, why]) => why);
    const placesIn = (txt) => { const t = norm(txt); return places.filter((pl) => pl.match.some((m) => t.includes(norm(m)))); };
    const withAlias = (txt) => txt + placesIn(txt).map((pl) => (pl.alias ? " " + pl.alias : "")).join("");
    // Verified alerts about the same thing: same subject, same place, or at least two of the same key words.
    const about = (txt) => {
      const tops = topicsOf(txt), cw = new Set(content(txt)), pls = placesIn(txt);
      const scored = genuine.map((k) => {
        let sc = 0;
        if (topicsOf(k.msg.text).some((t) => tops.includes(t))) sc += 2;
        if (pls.some((pl) => placesIn(k.msg.text).includes(pl))) sc += 2;
        const shared = content(k.msg.text).filter((w) => cw.has(w) && w.length > 2).length;
        if (shared >= 2) sc += shared;
        return { k, sc };
      }).filter((x) => x.sc >= 2);
      return scored.sort((a, b) => b.sc - a.sc || (a.k.msg.time < b.k.msg.time ? 1 : -1)).slice(0, 3).map((x) => x.k);
    };

    // 1. It carries a security code: the maths decides.
    if (p.form === "message") {
      const v = await AlertSig.verify(p);
      if (v.status === "genuine") return { status: "genuine", title: "Genuine official alert", explain: v.reason, parsed: p, flags: [] };
      const same = genuine.find((k) => k.msg.from === p.from && norm(k.msg.text) === norm(p.text));
      if (same) return { status: "matches", title: "Matches a verified alert", explain: "The words are exactly those of a verified alert this phone holds. The security code was damaged in copying, so trust this phone's copy below.", related: [same], flags: [] };
      if (v.status === "forged") {
        let best = null;
        for (const k of genuine) { const d = diff(k.msg.text, p.text, esc); if (!best || d.score > best.d.score) best = { k, d }; }
        const near = best && best.d.score > 0.5 && best.d.changes ? best : null;
        return { status: "forged", title: near ? "Fake: a real alert with words changed" : "Fake: the security code does not match", explain: v.reason, parsed: p, flags,
          diff: near ? { html: near.d.html, of: near.k } : null, related: near ? [near.k] : about(p.text) };
      }
      // signed by someone this phone doesn't know: judge it by its meaning below
    }

    // 2. Someone saying what they need.
    const need = needOf(p.text);
    if (need) return { status: "help", need, title: need === "sos" ? "Get help now" : "Here's where to go", explain: need === "sos" ? "Send an SOS: it reaches the emergency post at the Fire Station through the mesh." : "Nearest open place for this, from the map stored on your phone and the latest verified alerts:", related: about(p.text), flags: [] };

    // 2b. "Where is the Fire Station?" / just a place name: show the way.
    const pls = placesIn(p.text);
    const bare = pls.length && content(p.text).filter((w) => !pls.some((pl) => pl.match.some((m) => norm(m).split(" ").includes(w)))).length === 0;
    if (pls.length && (/\bwhere\b|\bway to\b|\bhow (do i|to) get\b/i.test(p.text) || bare))
      return { status: "place", place: pls[0].id, title: `The way to ${pls[0].name}`, explain: "From the map stored on your phone. What official alerts say about it:", related: about(p.text), flags: [] };

    // 2c. "The hospital is closed": the place's state comes from verified alerts.
    if (pls.length === 1 && !isQuestion(p.text)) {
      const pl = pls[0], t = norm(p.text);
      const neg = /\b(not|isnt|no longer|never)\b/.test(t);
      let saysClosed = /\b(closed|shut|evacuated|destroyed|gone|full)\b/.test(t), saysOpen = !saysClosed && /\b(open|opened|working|running)\b/.test(t);
      if (neg) [saysClosed, saysOpen] = [saysOpen, saysClosed];
      const official = genuine.filter((k) => placesIn(k.msg.text).includes(pl) || (pl.alias && norm(k.msg.text).includes(pl.alias)));
      if ((saysClosed || saysOpen) && official.length) {
        const right = saysClosed === !!pl.closed;
        return { status: right ? "matches" : "contradicts", title: right ? `Yes: ${pl.name} is ${pl.closed ? "closed" : "open"}` : `No: ${pl.name} is ${pl.closed ? "closed" : "open"}`,
          explain: right ? "That is what the verified alerts on this phone say." : "Verified alerts on this phone say otherwise. Treat this as a rumour and don't pass it on.", related: official.slice(-3).reverse(), place: pl.closed ? null : pl.id, flags: right ? [] : flags };
      }
    }

    // 3. Words from a verified alert, retyped or quoted.
    const q = quoteOf(p.text, genuine);
    if (q) return { status: "matches", title: "Matches a verified alert", explain: `This is what the alert from ${q.msg.from} at ${q.msg.time.slice(11, 16)} says. This phone holds the signed original.`, related: [q], flags: [] };

    // 4. A real alert with changes.
    let best = null;
    for (const k of genuine) { const d = diff(k.msg.text, p.text, esc); if (!best || d.score > best.d.score) best = { k, d }; }
    if (best && best.d.score >= 0.6) {
      const st = stance(best.k.msg.text, p.text), flipped = st < 0;
      if (st > 0 && !p.sig) return { status: "matches", title: "Says the same as a verified alert", explain: `Reworded, but it means the same as the alert from ${best.k.msg.from} at ${best.k.msg.time.slice(11, 16)}. Act on the official wording below.`, related: [best.k], flags: [] };
      return { status: flipped ? "contradicts" : "changed", title: flipped ? "Someone changed the meaning of a real alert" : "Close to a real alert, but reworded",
        explain: flipped ? "It copies a verified alert but says the opposite. Trust the original below." : "It looks like a verified alert with some words changed. Act on the original below.",
        diff: { html: best.d.html, of: best.k }, related: [best.k], flags };
    }

    // 5. A question: answer from verified alerts.
    const related = about(p.text);
    if (isQuestion(p.text))
      return related.length
        ? { status: "answer", title: "Here's what the official alerts say", explain: "Verified alerts on this phone about the same subject, newest first:", related, flags: [] }
        : { status: "unconfirmed", title: "No official word on this yet", explain: "No official alert covers this yet. Check again after the next update, or ask at a rest centre.", related, flags: [] };

    // 6. A claim: does any verified alert on the same subject agree or disagree?
    const claimA = withAlias(p.text), relA = about(claimA);
    for (const k of relA) if (!related.includes(k)) related.push(k);
    const against = related.find((k) => stance(k.msg.text, claimA) < 0);
    if (against) return { status: "contradicts", title: "Contradicts a verified alert", explain: "A verified alert on the same subject says otherwise. Treat this as a rumour and don't pass it on.", related: [against, ...related.filter((k) => k !== against)], flags };
    const along = related.find((k) => stance(k.msg.text, claimA) > 0);
    const core = (t) => content(t).filter((w) => !/^(no|not|never|do)$/.test(w));
    if (along && !flags.length && sentences(along.msg.text).some((sen) => { const tw = new Set(core(sen)); const c = core(p.text); return c.length && c.every((w) => tw.has(w)); }))
      return { status: "matches", title: "Says the same as a verified alert", explain: `In other words, this is what the alert from ${along.msg.from} at ${along.msg.time.slice(11, 16)} says.`, related: [along], flags: [] };
    if (along && flags.length) return { status: "unconfirmed", title: "Looks like a chain message", explain: "It mixes something official with claims no alert makes, and pushes you to act or share fast. Act only on the official wording below.", related: [along, ...related.filter((k) => k !== along)], flags };
    if (along) return { status: "partial", title: "Partly confirmed", explain: "A verified alert says something similar, but not in these words. Act on the official wording below, not on the version you heard.", related: [along, ...related.filter((k) => k !== along)], flags };
    return { status: "unconfirmed", title: related.length ? "Not confirmed by any official alert" : "Nothing official about this yet",
      explain: related.length ? "No verified alert says this. Here is what has been said officially on the same subject. Don't pass it on until it is confirmed." : "No verified alert covers this. Don't act on it or pass it on until it is confirmed.",
      related, flags };
  }

  window.Checker = { check, parse, shareText, human, topicsOf, tpol, stance };
})();
