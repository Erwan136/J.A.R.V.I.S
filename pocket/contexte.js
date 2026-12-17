/* JARVIS — contexte ambiant, vision et capteurs (P2.4).
   Position volontaire (jamais devinee sans accord), evenements du jour,
   estimation de trajet et anticipation du depart. Module autonome : D1. */

async function dbRun(env, sql, ...args) {
  const st = env.DB.prepare(sql);
  return args.length ? await st.bind(...args).run() : await st.run();
}

async function dbFirst(env, sql, ...args) {
  try {
    const st = env.DB.prepare(sql);
    return args.length ? await st.bind(...args).first() : await st.first();
  } catch (e) {
    return null;
  }
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function maintenant() {
  return new Date().toISOString();
}

export async function schemaContexte(env) {
  if (!env || !env.DB) throw new Error("base absente");
  await dbRun(env, "CREATE TABLE IF NOT EXISTS contexte_reglages (cle TEXT PRIMARY KEY, valeur TEXT)");
}

async function ecrireReglage(env, cle, valeur) {
  await dbRun(env,
    "INSERT INTO contexte_reglages (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
    cle, JSON.stringify(valeur));
}

async function lireReglage(env, cle, defaut = null) {
  const r = await dbFirst(env, "SELECT valeur FROM contexte_reglages WHERE cle = ?", cle);
  if (!r || !r.valeur) return defaut;
  try { return JSON.parse(r.valeur); } catch (e) { return defaut; }
}

const POSITION_DEFAUT = { lat: 48.6056, lon: -2.1867, domicile: true };

export async function enregistrerPosition(env, o = {}) {
  await schemaContexte(env);
  const lat = Number(o.lat);
  const lon = Number(o.lon);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return { ok: false, erreur: "latitude invalide (-90 à 90)" };
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) return { ok: false, erreur: "longitude invalide (-180 à 180)" };
  const position = { lat, lon, domicile: o.domicile !== false, maj: maintenant() };
  if (o.nom) position.nom = String(o.nom).trim().slice(0, 80);
  await ecrireReglage(env, "position", position);
  return { ok: true, position };
}

export async function lirePosition(env) {
  await schemaContexte(env);
  const p = await lireReglage(env, "position", null);
  if (!p || typeof p !== "object") return null;
  const lat = Number(p.lat);
  const lon = Number(p.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon, domicile: p.domicile !== false, nom: p.nom || "", maj: p.maj || "" };
}

export function evenementNormalise(e) {
  if (!e || typeof e !== "object") return null;
  const titre = String(e.titre || e.nom || "").trim().slice(0, 160);
  if (!titre) return null;
  const d = new Date(e.debut || e.date || "");
  if (isNaN(d.getTime())) return null;
  const ev = {
    titre,
    debut: d.toISOString(),
    dureeMin: Math.max(1, Math.min(24 * 60, Number.isFinite(Number(e.dureeMin)) ? Number(e.dureeMin) : 60)),
    trajetMin: Math.max(0, Math.min(600, Number.isFinite(Number(e.trajetMin)) ? Number(e.trajetMin) : 20)),
  };
  if (e.lieu) ev.lieu = String(e.lieu).trim().slice(0, 160);
  if (Number.isFinite(Number(e.distanceKm)) && Number(e.distanceKm) >= 0) ev.distanceKm = Number(e.distanceKm);
  return ev;
}

export async function enregistrerEvenements(env, liste) {
  await schemaContexte(env);
  if (!Array.isArray(liste)) return { ok: false, erreur: "liste d'événements attendue" };
  const propres = liste.map(evenementNormalise).filter(Boolean).slice(0, 50);
  propres.sort((a, b) => Date.parse(a.debut) - Date.parse(b.debut));
  await ecrireReglage(env, "evenements", propres);
  return { ok: true, evenements: propres };
}

export async function lireEvenements(env) {
  await schemaContexte(env);
  const l = await lireReglage(env, "evenements", []);
  return (Array.isArray(l) ? l : []).map(evenementNormalise).filter(Boolean);
}

/* Vitesse moyenne heuristique (documentee, pas une carte routiere) :
   - petit trajet (< 5 km) : urbain, 24 km/h en pointe, 36 km/h sinon ;
   - trajet plus long : route, 60 km/h en pointe, 80 km/h sinon ;
   - pointe : 7-9 h et 17-19 h ; pluie : -15 % de vitesse. */
export function traficEstime(distanceKm, heure = new Date().getHours(), pluie = false) {
  const d = Number(distanceKm);
  if (!Number.isFinite(d) || d <= 0) return 0;
  const h = ((Math.floor(Number(heure) || 0) % 24) + 24) % 24;
  const pointe = (h >= 7 && h < 9) || (h >= 17 && h < 19);
  let vitesse;
  if (d < 5) vitesse = pointe ? 24 : 36;
  else vitesse = pointe ? 60 : 80;
  if (pluie) vitesse = vitesse * 0.85;
  return Math.max(1, Math.round((d / vitesse) * 60));
}

/* Anticipe les departs : un evenement dans les 120 prochaines minutes dont
   l'heure de depart (debut - trajet - marge de 10 min) tombe dans les 30
   prochaines minutes declenche une alerte. */
export function anticiper({ evenements = [], position = null, maintenant: maintenantBrut = new Date() } = {}) {
  const maintenantMs = maintenantBrut instanceof Date ? maintenantBrut.getTime() : Date.parse(maintenantBrut);
  if (!Number.isFinite(maintenantMs)) return [];
  const alertes = [];
  for (const brut of Array.isArray(evenements) ? evenements : []) {
    const ev = evenementNormalise(brut);
    if (!ev) continue;
    const debutMs = Date.parse(ev.debut);
    const resteMin = (debutMs - maintenantMs) / 60000;
    if (resteMin < 0 || resteMin > 120) continue;
    let trajet = ev.trajetMin;
    if (Number.isFinite(ev.distanceKm)) {
      const heure = new Date(maintenantMs).getHours();
      trajet = traficEstime(ev.distanceKm, heure, false);
    }
    const marge = 10;
    const minutesAvantDepart = Math.round(resteMin - trajet - marge);
    if (minutesAvantDepart < 0 || minutesAvantDepart > 30) continue;
    alertes.push({
      type: "depart",
      texte: "Tu pars dans " + minutesAvantDepart + " min pour " + ev.titre + " (trajet " + Math.round(trajet) + " min)",
      evenement: ev,
      minutesAvantDepart,
      trajetMin: Math.round(trajet),
      lieu: ev.lieu || (position && position.nom) || "",
    });
  }
  alertes.sort((a, b) => a.minutesAvantDepart - b.minutesAvantDepart);
  return alertes;
}

export async function construireContexteAmbiant(env, deps = {}) {
  await schemaContexte(env);
  const position = (await lirePosition(env)) || { ...POSITION_DEFAUT, nom: "", maj: "" };
  const evenements = await lireEvenements(env);
  let meteo = null;
  let marees = null;
  let taches = null;
  if (typeof deps.meteo === "function") {
    try { meteo = await deps.meteo(position); } catch (e) { meteo = null; }
  }
  if (typeof deps.marees === "function") {
    try { marees = await deps.marees(); } catch (e) { marees = null; }
  }
  if (typeof deps.taches === "function") {
    try { taches = await deps.taches(); } catch (e) { taches = null; }
  }
  const maintenantDate = deps.maintenant ? new Date(deps.maintenant) : new Date();
  const alertes = anticiper({ evenements, position, maintenant: maintenantDate });
  return {
    ok: true,
    quand: maintenantDate.toISOString(),
    position,
    evenements,
    meteo,
    marees,
    taches,
    alertes,
  };
}

export async function gererRoutesContexte(request, env, url, deps = {}) {
  const chemin = url.pathname;
  if (chemin !== "/contexte" && chemin !== "/contexte/position" && chemin !== "/contexte/evenements" && chemin !== "/contexte/anticiper") {
    return null;
  }
  if (!env || !env.DB) return json({ ok: false, erreur: "base absente" }, 500);
  try {
    await schemaContexte(env);

    if (chemin === "/contexte" && request.method === "GET") {
      return json(await construireContexteAmbiant(env, deps));
    }

    if (chemin === "/contexte/position" && request.method === "POST") {
      const o = (await request.json().catch(() => ({}))) || {};
      const r = await enregistrerPosition(env, o);
      return json(r, r.ok ? 200 : 400);
    }

    if (chemin === "/contexte/evenements" && request.method === "POST") {
      const o = await request.json().catch(() => ({}));
      const liste = Array.isArray(o) ? o : (o && Array.isArray(o.evenements) ? o.evenements : null);
      if (!liste) return json({ ok: false, erreur: "liste d'événements attendue" }, 400);
      const r = await enregistrerEvenements(env, liste);
      return json(r, r.ok ? 200 : 400);
    }

    if (chemin === "/contexte/anticiper" && request.method === "POST") {
      const o = (await request.json().catch(() => ({}))) || {};
      const evenements = Array.isArray(o.evenements) ? o.evenements : await lireEvenements(env);
      const quand = o.maintenant ? new Date(o.maintenant) : (deps.maintenant ? new Date(deps.maintenant) : new Date());
      if (isNaN(quand.getTime())) return json({ ok: false, erreur: "date invalide" }, 400);
      const position = await lirePosition(env);
      return json({ ok: true, alertes: anticiper({ evenements, position, maintenant: quand }) });
    }

    if (chemin === "/contexte") {
      return json({ ok: false, erreur: "méthode inconnue" }, 405);
    }
    return json({ ok: false, erreur: "méthode inconnue" }, 405);
  } catch (e) {
    return json({ ok: false, erreur: String((e && e.message) || e) }, 500);
  }
}
