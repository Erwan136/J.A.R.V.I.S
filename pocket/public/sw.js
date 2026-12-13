/* JARVIS — coquille hors ligne : le reseau d'abord, le cache en secours. */
const CACHE = "jarvis-coquille-v59";
const STATIQUES = ["/", "/cockpit", "/agents_page", "/atelier_page?v=172", "/espace.js?v=172", "/espace.css?v=172", "/coquille.css?v=172", "/coquille.js?v=172", "/bureau.css?v=172", "/bureau.js?v=172", "/polices/inter.woff2", "/polices/newsreader.woff2", "/icons/logo-jarvis-192.png", "/icons/logo-jarvis-512.png", "/icons/logo-jarvis-180.png", "/icons/logo-jarvis-64.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(STATIQUES)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (u.origin !== location.origin) return;
  if (/^\/(ask|espace|google(?:\/|$)|health|stt|tts|fil|sante|agents(?:\/|$)|atelier(?:\/|$)|propositions|brief|sauvegardes|memoire|preferences)/.test(u.pathname)) return;
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req, { cache: "no-store" }).then((r) => {
        const c = r.clone();
        caches.open(CACHE).then((k) => k.put(req, c)).catch(() => {});
        return r;
      }).catch(() => caches.match(req).then((r) => r || caches.match("/"))),
    );
    return;
  }
  if (/\.(js|css|png|jpg|svg|woff2?)$/.test(u.pathname)) {
    e.respondWith(
      caches.match(req).then((hit) => {
        const reseau = fetch(req).then((r) => {
          const c = r.clone();
          caches.open(CACHE).then((k) => k.put(req, c)).catch(() => {});
          return r;
        }).catch(() => hit);
        return hit || reseau;
      }),
    );
  }
});
