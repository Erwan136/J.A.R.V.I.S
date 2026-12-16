/* JARVIS — coquille hors ligne : le reseau d'abord, le cache en secours. */
const CACHE = "jarvis-coquille-v78";
const STATIQUES = ["/", "/cockpit", "/agents_page", "/atelier_page?v=191", "/espace.js?v=191", "/espace.css?v=191", "/coquille.css?v=191", "/coquille.js?v=191", "/bureau.css?v=191", "/bureau.js?v=191", "/polices/inter.woff2", "/polices/newsreader.woff2", "/icons/logo-jarvis-192.png", "/icons/logo-jarvis-512.png", "/icons/logo-jarvis-180.png", "/icons/logo-jarvis-64.png"];

function gardable(r) {
  return !!r && r.ok && !r.redirected && r.type !== "opaqueredirect";
}

self.addEventListener("install", (e) => {
  // On ne garde que de vraies pages : jamais la page de connexion ni un refus.
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(STATIQUES.map((u) =>
    fetch(u, { cache: "no-store" }).then((r) => (gardable(r) ? c.put(u, r) : null)).catch(() => null),
  ))).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (u.origin !== location.origin) return;
  if (/^\/(connexion|acces)/.test(u.pathname)) return;
  if (/^\/(ask|espace|google(?:\/|$)|health|stt|tts|fil|sante|agents(?:\/|$)|atelier(?:\/|$)|propositions|brief|sauvegardes|memoire|preferences|cerveau|veille(?:\/|$))/.test(u.pathname)) return;
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req, { cache: "no-store" }).then((r) => {
        if (gardable(r)) {
          const c = r.clone();
          caches.open(CACHE).then((k) => k.put(req, c)).catch(() => {});
        }
        return r;
      }).catch(() => caches.match(req).then((r) => r || caches.match("/"))),
    );
    return;
  }
  if (/\.(js|css|png|jpg|svg|woff2?)$/.test(u.pathname)) {
    e.respondWith(
      caches.match(req).then((hit) => {
        const reseau = fetch(req).then((r) => {
          if (gardable(r)) {
            const c = r.clone();
            caches.open(CACHE).then((k) => k.put(req, c)).catch(() => {});
          }
          return r;
        }).catch(() => hit);
        return hit || reseau;
      }),
    );
  }
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    try {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of clients) {
        if ("focus" in c) { try { await c.focus(); return; } catch (err) { /* fenetre indisponible */ } }
      }
      if (self.clients.openWindow) await self.clients.openWindow("/");
    } catch (err) { /* notification deja fermee */ }
  })());
});
