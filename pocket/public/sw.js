/* JARVIS — coquille hors ligne : le reseau d'abord, le cache en secours. */
const CACHE = "jarvis-coquille-v82";
const STATIQUES = ["/", "/cockpit", "/agents_page", "/skydive", "/freefall", "/freefall.css?v=198", "/freefall.js?v=198", "/skydive.css?v=198", "/skydive.js?v=198", "/atelier_page?v=198", "/espace.js?v=198", "/espace.css?v=198", "/coquille.css?v=198", "/coquille.js?v=198", "/bureau.css?v=198", "/bureau.js?v=198", "/flux.js?v=198", "/refonte.js?v=198", "/polices/inter.woff2", "/polices/newsreader.woff2", "/icons/logo-jarvis-192.png", "/icons/logo-jarvis-512.png", "/icons/logo-jarvis-180.png", "/icons/logo-jarvis-64.png"];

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
  if (/^\/(ask|espace|google(?:\/|$)|health|stt|tts|voice|fil|sante|agents(?:\/|$)|atelier(?:\/|$)|propositions|brief|sauvegardes|memoire|preferences|cerveau|veille(?:\/|$)|mesures|proactivite|outils|approbations|audit|presence|connaissance|graphe|couts|routines|contexte|missions|local|export|savoir|onboarding|live|personnalite)/.test(u.pathname)) return;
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
// Notification push recue application fermee (Web Push, charge JSON {titre, texte, url, tag}).
self.addEventListener("push", (e) => {
  let brut = "";
  try { brut = e.data ? e.data.text() : ""; } catch (err) { brut = ""; }
  let d = {};
  try { d = brut ? JSON.parse(brut) : {}; } catch (err) { d = { texte: brut }; }
  if (!d || typeof d !== "object") d = { texte: String(d || "") };
  const titre = String(d.titre || "JARVIS").slice(0, 120);
  const options = {
    body: String(d.texte || "").slice(0, 1200),
    icon: "/icons/logo-jarvis-192.png",
    badge: "/icons/logo-jarvis-64.png",
    tag: String(d.tag || "jarvis").slice(0, 80),
    renotify: true,
    data: { url: String(d.url || "/") },
  };
  e.waitUntil(self.registration.showNotification(titre, options));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  let cible = "/";
  try { cible = String((e.notification.data && e.notification.data.url) || "/"); } catch (err) { cible = "/"; }
  if (!cible.startsWith("/")) cible = "/";
  e.waitUntil((async () => {
    try {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of clients) {
        if ("focus" in c) {
          try {
            await c.focus();
            if ("navigate" in c && c.url !== new URL(cible, location.origin).href) {
              try { await c.navigate(cible); } catch (err) { /* navigation facultative */ }
            }
            return;
          } catch (err) { /* fenetre indisponible */ }
        }
      }
      if (self.clients.openWindow) await self.clients.openWindow(cible);
    } catch (err) { /* notification deja fermee */ }
  })());
});
