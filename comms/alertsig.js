// Signed emergency alerts: shared by Going Dark and Verify.
// Message format: { from, time, text, sig }, sig = base64 ECDSA P-256 / SHA-256 over "from|time|text"
// (raw r||s, 64 bytes, as WebCrypto produces it). Works offline: WebCrypto only.
(function () {
  const { subtle } = crypto;
  const ALG = { name: "ECDSA", namedCurve: "P-256" };
  const SIGN = { name: "ECDSA", hash: "SHA-256" };

  // Public keys every phone ships with (installed before the crisis, like a phone book).
  const TRUSTED = {
    "Council Emergency Cell": {
      kty: "EC", crv: "P-256",
      x: "AWMNCRSZ0E8CWjL7wemCmfQEc9jyeKZd-XkYHLwVkYs",
      y: "9Ynm9Ip2qYhpQt_Oevzm2bL4X03_-Ap90LhotPj8q_4",
    },
    // Second, independent signer: if Town Hall or the council key is lost, the fire service can still issue alerts.
    "Fire & Rescue Service": {
      kty: "EC", crv: "P-256",
      x: "Uh62N_vkcbI_-m_2QJY9gDz9xpC3EjamUp7I7l1W3Aw",
      y: "DRkwvf-m9vYA2TLcgczRZV1rX4fK5HZnv--UybChLH8",
    },
  };

  // DEMO ONLY: in real life this key never leaves the authority's hardware token.
  const DEMO_AUTHORITY_PRIVATE = {
    kty: "EC", crv: "P-256",
    x: "AWMNCRSZ0E8CWjL7wemCmfQEc9jyeKZd-XkYHLwVkYs",
    y: "9Ynm9Ip2qYhpQt_Oevzm2bL4X03_-Ap90LhotPj8q_4",
    d: "5oYHLvOcAMfmjsVQdpcbQIWvzKvO-K1T3VeMhn50Yto",
  };
  const DEMO_PRIVATE = {
    "Council Emergency Cell": DEMO_AUTHORITY_PRIVATE,
    "Fire & Rescue Service": { kty: "EC", crv: "P-256", x: "Uh62N_vkcbI_-m_2QJY9gDz9xpC3EjamUp7I7l1W3Aw", y: "DRkwvf-m9vYA2TLcgczRZV1rX4fK5HZnv--UybChLH8", d: "eH-8DVLcnjWXXa1T-EoXnZdeV-Do2Nflr0nd6QOPnv4" },
  };

  const enc = new TextEncoder();
  const payload = (m) => enc.encode(`${m.from}|${m.time}|${m.text}`);
  const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  const keyCache = new Map();
  async function publicKey(from) {
    if (!TRUSTED[from]) return null;
    if (!keyCache.has(from)) keyCache.set(from, subtle.importKey("jwk", TRUSTED[from], ALG, false, ["verify"]));
    return keyCache.get(from);
  }

  // -> { status: "genuine" | "forged" | "unsigned", reason }
  async function verify(m) {
    if (!m || typeof m.from !== "string" || typeof m.time !== "string" || typeof m.text !== "string")
      return { status: "forged", reason: "Not a valid message" };
    const key = await publicKey(m.from);
    if (!key) return { status: "unsigned", reason: `"${m.from}" is not an official sender. Treat as a rumour until confirmed.` };
    let ok = false;
    try { ok = await subtle.verify(SIGN, key, fromB64(m.sig || ""), payload(m)); } catch { ok = false; }
    return ok
      ? { status: "genuine", reason: `Signed by ${m.from}. Not changed since it was signed.` }
      : { status: "forged", reason: `Claims to be from ${m.from} but the signature does not match. Forged or edited: do not act on it or pass it on.` };
  }

  async function sign(m, privateJwk = DEMO_PRIVATE[m.from] || DEMO_AUTHORITY_PRIVATE) {
    const key = await subtle.importKey("jwk", privateJwk, ALG, false, ["sign"]);
    const sig = await subtle.sign(SIGN, key, payload(m));
    return { from: m.from, time: m.time, text: m.text, sig: toB64(sig) };
  }

  // Key fingerprint as five-figure groups, the way numbers stations read them out.
  async function fingerprint(from) {
    const jwk = TRUSTED[from];
    if (!jwk) return null;
    const h = new Uint8Array(await subtle.digest("SHA-256", enc.encode(jwk.x + jwk.y)));
    const groups = [];
    for (let i = 0; i < 4; i++) {
      const n = ((h[i * 3] << 16) | (h[i * 3 + 1] << 8) | h[i * 3 + 2]) % 100000;
      groups.push(String(n).padStart(5, "0"));
    }
    return groups.join(" ");
  }

  window.AlertSig = { TRUSTED, DEMO_AUTHORITY_PRIVATE, DEMO_PRIVATE, verify, sign, fingerprint };
})();
