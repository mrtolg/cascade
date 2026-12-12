// Offline support: keep a copy of the app so it works with no network (fitting for a
// comms-blackout tool). Network first, so a new version always wins and old and new files
// never mix; the cached copy is used only when the network is gone.
const CACHE = "cascade-v3";
const FILES = [
  "./", "./index.html", "./devices.html", "./manifest.webmanifest",
  "./css/style.css", "./js/data.js", "./js/sim.js", "./js/ui.js", "./js/app.js",
  "./comms/going-dark.html", "./comms/verify.html", "./comms/groundtruth.html", "./comms/gt-lab.html",
  "./comms/alertsig.js", "./comms/deaddrop.js", "./comms/deaddrop.css", "./comms/checker.js", "./comms/advice.js",
  "./icons/icon-192.png", "./icons/icon-512.png",
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(cache =>
    fetch(e.request)
      .then(res => { if (res.ok) cache.put(e.request, res.clone()); return res; })
      .catch(() => cache.match(e.request, { ignoreSearch: true }))));
});
