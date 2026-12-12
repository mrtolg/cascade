// Plain-language message checker. People paste or type whatever they heard, in their own words:
// a shared alert with its check code, a forwarded text, or just "someone said the water is poisoned".
// Runs on the phone with no network: signatures via AlertSig, meaning via word matching
// against the verified alerts this phone already holds.
(function () {
  const TOPICS = {
    water: ["water", "tap", "drink", "drinking", "bowser", "boil", "bottled", "reservoir"],
    medical: ["hospital", "a&e", "doctor", "injury", "injured", "injuries", "first aid", "medical", "medication", "casualty"],
    "999": ["999", "police", "ambulance", "ambulances", "emergency post", "fire crew"],
    power: ["power", "electric", "electricity", "charging", "charge", "heat", "heating", "blackout", "generator"],
    food: ["food", "supermarket", "supermarkets", "shop", "shops", "tesco", "eat", "bread"],
    money: ["cash", "card", "cards", "atm", "bank", "money", "pay", "payment", "payments"],
    travel: ["petrol", "fuel", "train", "trains", "traffic", "road", "roads", "drive", "bus", "bridge"],
    shelter: ["shelter", "rest centre", "rest center", "evacuate", "evacuation", "refuge"],
    comms: ["phone", "phones", "signal", "network", "internet", "mobile"],
  };
  const NEG = ["poison", "poisoned", "contaminated", "unsafe", "not safe", "dangerous", "closed", "shut", "toxic",
    "do not drink", "don't drink", "explosion", "radiation", "gas leak", "not running", "no fuel", "evacuate now", "stopped", "down"];
  const POS = ["is safe", "are safe", "safe to drink", "open", "working", "available", "running", "free"];
  const PRESSURE = [
    [/\burgent\b|\bnow!|!!/i, "Pushes you to act fast. Real alerts are calm and specific."],
    [/share|forward|tell everyone|send (this )?to/i, "Asks you to pass it on. Real council alerts reach every phone without your help."],
    [/my (friend|cousin|uncle|aunt|mate)|someone (said|told)|i heard|people are saying/i, "Second-hand: nobody names where it came from."],
    [/\b(council|government|official|nhs|police)\b/i, "Says it is official. Official alerts always come with a check code and get a green tick in this app."],
  ];

  const norm = (s) => s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9&'+ ]+/g, " ").replace(/\s+/g, " ").trim();
  const words = (s) => norm(s).split(" ").filter(Boolean);
  const has = (txt, list) => list.filter((w) => (" " + norm(txt) + " ").includes(" " + w + " ") || (w.length > 5 && norm(txt).includes(w)));

  function topicsOf(txt) { return Object.keys(TOPICS).filter((t) => has(txt, TOPICS[t]).length); }
  function polarity(txt) {
    let t = " " + norm(txt) + " ";
    let neg = 0;
    for (const w of NEG) if (t.includes(" " + w + " ") || (w.length > 6 && t.includes(w))) { neg++; t = t.split(w).join(" "); }
    const pos = POS.filter((w) => t.includes(" " + w + " ") || t.includes(w)).length;
    return neg > pos ? -1 : pos > neg ? 1 : 0;
  }

  // Accepts JSON, the "From: / Sent: / Check code:" share format, or plain words.
  function parse(input) {
    const raw = input.trim();
    if (raw.startsWith("{")) {
      try { const j = JSON.parse(raw); if (j && typeof j.text === "string") return { from: j.from, time: j.time, text: j.text, sig: j.sig, form: "message" }; } catch { /* fall through to text */ }
    }
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const out = { form: "text" }, rest = [];
    for (const l of lines) {
      let m;
      if ((m = l.match(/^from\s*:\s*(.+)$/i))) out.from = m[1].trim();
      else if ((m = l.match(/^(sent|time)\s*:\s*(\S+)$/i))) out.time = m[2].trim();
      else if ((m = l.match(/^(check code|code|sig)\s*:\s*(\S+)$/i))) out.sig = m[2].trim();
      else if (/^dead drop alert$/i.test(l)) continue;
      else rest.push(l);
    }
    out.text = rest.join(" ");
    if (out.from && out.time && out.sig) out.form = "message";
    return out;
  }

  function shareText(m) { return `DEAD DROP ALERT\nFrom: ${m.from}\nSent: ${m.time}\n${m.text}\nCheck code: ${m.sig}`; }

  // Word-level diff (LCS). Returns HTML: official words removed in <del>, new words in <ins>.
  function diff(official, claim, esc) {
    const a = official.split(/\s+/), b = claim.split(/\s+/);
    const A = a.map((w) => norm(w)), B = b.map((w) => norm(w));
    const L = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
      L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = []; let i = 0, j = 0, changes = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && A[i] === B[j]) { out.push(esc(b[j])); i++; j++; }
      else if (j < b.length && (i >= a.length || L[i][j + 1] >= L[i + 1][j])) { out.push(`<ins>${esc(b[j])}</ins>`); j++; changes++; }
      else { out.push(`<del>${esc(a[i])}</del>`); i++; changes++; }
    }
    return { html: out.join(" "), changes, common: L[0][0], score: (2 * L[0][0]) / (A.length + B.length) };
  }

  // known: [{ msg:{from,time,text,sig}, verdict }] the messages on this phone.
  async function check(input, known, esc) {
    const p = parse(input);
    if (!p.text || words(p.text).length < 2) return { status: "empty", title: "Type or paste what you heard", explain: "A few words are enough, for example: the tap water in the South is poisoned." };
    const genuine = known.filter((k) => k.verdict === "genuine");
    const flags = PRESSURE.filter(([re]) => re.test(p.text)).map(([, why]) => why);
    let best = null;
    for (const k of genuine) { const d = diff(k.msg.text, p.text, esc); if (!best || d.score > best.d.score) best = { k, d }; }

    // 1. It carries a check code: the maths decides.
    if (p.form === "message") {
      const v = await AlertSig.verify(p);
      if (v.status === "genuine") return { status: "genuine", title: "Genuine council alert", explain: v.reason, parsed: p, flags: [] };
      if (v.status === "forged") {
        const near = best && best.d.score > 0.5 ? best : null;
        return { status: "forged", title: "Fake: the check code does not match", explain: v.reason, parsed: p, flags,
          diff: near && near.d.changes ? { html: near.d.html, of: near.k } : null };
      }
      // signed by someone we don't know: fall through to meaning check
    }

    // 2. Same words as a verified alert (typed or copied without the code)?
    if (best && best.d.score >= 0.97) return { status: "matches", title: "Matches a verified council alert", explain: `These are the words of the council alert sent at ${best.k.msg.time.slice(11, 16)}, and this phone holds the signed original.`, related: [best.k], flags: [] };
    if (best && best.d.score >= 0.6) {
      const flipped = polarity(best.k.msg.text) !== polarity(p.text);
      return { status: flipped ? "contradicts" : "changed", title: flipped ? "Someone changed the meaning of a real alert" : "A real alert, but the words were changed",
        explain: flipped ? "It copies a genuine council alert but says the opposite. Trust the original below." : "It looks like a genuine council alert with some words changed. Trust the original below.",
        diff: { html: best.d.html, of: best.k }, related: [best.k], flags };
    }

    // 3. Different words: what do verified alerts say about the same subject?
    const tops = topicsOf(p.text);
    const related = genuine.filter((k) => topicsOf(k.msg.text).some((t) => tops.includes(t)))
      .sort((x, y) => (x.msg.time < y.msg.time ? 1 : -1)).slice(0, 3);
    const isQuestion = /\?\s*$/.test(p.text) || /^(is|are|can|could|should|where|what|when|how|do|does|will|any)\b/i.test(p.text.trim());
    if (isQuestion) return related.length
      ? { status: "answer", title: "Here's what the council says", explain: "Verified alerts on this phone about the same subject, newest first:", related, flags: [], topics: tops }
      : { status: "unconfirmed", title: "No official word on this yet", explain: "The council hasn't sent an alert about this. Check again after the next update, or ask at a rest centre.", related, flags: [], topics: tops };
    const pol = polarity(p.text);
    const against = related.find((k) => polarity(k.msg.text) !== 0 && pol !== 0 && polarity(k.msg.text) !== pol);
    if (against) return { status: "contradicts", title: "Contradicts a verified council alert", explain: "No official alert says this, and a verified alert says otherwise. Treat it as a rumour and don't pass it on.", related: [against, ...related.filter((k) => k !== against)], flags, topics: tops };
    const along = related.find((k) => pol !== 0 && polarity(k.msg.text) === pol);
    if (along) return { status: "partial", title: "Partly confirmed", explain: "A verified alert says something similar, but not in these words. Act on the official wording below, not on the version you heard.", related: [along, ...related.filter((k) => k !== along)], flags, topics: tops };
    return { status: "unconfirmed", title: related.length ? "Not confirmed by any official alert" : "Nothing official about this yet",
      explain: related.length ? "No verified alert says this. Here is what the council has said on the same subject." : "No verified alert covers this. Don't act on it or pass it on until the council confirms it.",
      related, flags, topics: tops };
  }

  window.Checker = { check, parse, shareText, topicsOf, polarity };
})();
