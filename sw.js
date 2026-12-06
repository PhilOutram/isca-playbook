// Offline-first service worker for the ISCA Playbook.
// V must match VERSION in version.js: it names the cache and stamps every asset URL,
// so publishing a new version replaces the whole set rather than mixing old and new.
const V = "0.02";
const CACHE = `isca-playbook-v${V}`;
const ASSETS = [
  ".",
  "index.html",
  `styles.css?v=${V}`,
  `app.js?v=${V}`,
  `pitch.js?v=${V}`,
  `version.js?v=${V}`,
  `data/plays.json?v=${V}`,
  "manifest.webmanifest",
  "icon.svg",
  "icon-maskable.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});

// Delete only this app's older caches. Every app on philoutram.github.io shares one
// origin and so one set of caches, and deleting the others would break their offline
// copies.
const isOldCache = (name) => name.startsWith("isca-playbook-v") && name !== CACHE;
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter(isOldCache).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

// The page itself comes from the network when online (checking with the server, not the
// browser's own cache), so a new version shows on the first open after publishing;
// offline, the cached copy is used. Everything else is cache-first, which is safe
// because each asset URL carries the ?v= stamp above.
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request, { cache: "no-cache" })
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put("index.html", copy));
          }
          return response;
        })
        .catch(() => caches.match("index.html"))
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((hit) => hit || fetch(event.request))
  );
});
