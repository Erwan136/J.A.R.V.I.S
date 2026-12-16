// marees.js — horaires de maree gratuits, sans cle.
// Source principale : coefmaree.fr (donnees IFREMER / PREVIMER, CC-BY, calibre
// SHOM/REFMAR) avec les coefficients. Source de secours : openwaters.io
// (TICON-4, CC-BY) quand coefmaree.fr ne repond pas.
const COEFMAREE = "https://coefmaree.fr/api/v1";
const OPENWATERS = "https://api.openwaters.io/tides";
export const MAREE_PORT_DEFAUT = "lancieux";

// Ports verifies dans la liste coefmaree (coordonnees utiles au repli openwaters).
const PORTS_VERIFIES = {
  lancieux: { nom: "Lancieux", lat: 48.6034, lon: -2.1479 },
  "saint-malo": { nom: "Saint-Malo", lat: 48.6465, lon: -2.0066 },
  dinard: { nom: "Dinard", lat: 48.629, lon: -2.0602 },
  "saint-briac-sur-mer": { nom: "Saint-Briac-sur-Mer", lat: 48.6172, lon: -2.13 },
  "saint-cast-le-guildo": { nom: "Saint-Cast-le-Guildo", lat: 48.6077, lon: -2.2499 },
  cancale: { nom: "Cancale", lat: 48.6895, lon: -1.8598 },
  "beaussais-sur-mer": { nom: "Beaussais-sur-Mer", lat: 48.5627, lon: -2.1383 },
};

// Ports reconnus par la competence locale (reponse immediate, sans modele).
const PORTS_INTENTION = [
  ["lancieux", /\blancieux\b/],
  ["saint-malo", /\bsaint[- ]malo\b/],
  ["dinard", /\bdinard\b/],
  ["saint-briac-sur-mer", /\bsaint[- ]briac(?:[- ]sur[- ]mer)?\b/],
  ["saint-cast-le-guildo", /\bsaint[- ]cast(?:[- ]le[- ]guildo)?\b/],
  ["saint-lunaire", /\bsaint[- ]lunaire\b/],
  ["cancale", /\bcancale\b/],
  ["beaussais-sur-mer", /\bbeaussais(?:[- ]sur[- ]mer)?\b/],
  ["brest", /\brest\b/],
  ["roscoff", /\brosc?off\b/],
  ["quiberon", /\bquiberon\b/],
  ["la-rochelle", /\bla rochelle\b/],
  ["arcachon", /\barcachon\b/],
  ["biarritz", /\bbiarritz\b/],
  ["saint-nazaire", /\bsaint[- ]nazaire\b/],
  ["cherbourg-en-cotentin", /\bcherbourg(?:[- ]en[- ]cotentin)?\b/],
];

const CACHE_MS = 30 * 60 * 1000;
const CACHE_LIEUX_MS = 12 * 3600 * 1000;
const cacheLieux = { quand: 0, liste: [] };
const cacheMarees = new Map();

export function viderCachesMarees() {
  cacheMarees.clear();
  cacheLieux.liste = [];
  cacheLieux.quand = 0;
}

export function sansAccents(texte) {
  return String(texte || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function slugLieu(valeur) {
  return sansAccents(valeur)
    .replace(/['’]/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function partsParis(date) {
  const morceaux = {};
  const parts = new Intl.DateTimeFormat("fr-CA", {
    timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  for (const p of parts) if (p.type !== "literal") morceaux[p.type] = p.value;
  const heure = morceaux.hour === "24" ? "00" : morceaux.hour;
  return {
    jour: morceaux.year + "-" + morceaux.month + "-" + morceaux.day,
    heure: heure + ":" + morceaux.minute,
    minutes: Number(heure) * 60 + Number(morceaux.minute),
  };
}

export function heureLisible(heure) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(heure || ""));
  if (!m) return String(heure || "?");
  return m[1].padStart(2, "0") + " h " + m[2];
}

export function texteNombreFr(valeur, decimales) {
  const n = Number(valeur);
  if (!Number.isFinite(n)) return "?";
  const d = decimales == null ? 2 : decimales;
  return n.toFixed(d).replace(".", ",");
}

export function dateCourte(jour) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(jour || ""));
  return m ? m[3] + "/" + m[2] : "";
}

export function etiquetteJour(jour) {
  const d = new Date(String(jour) + "T12:00:00Z");
  if (!Number.isFinite(d.getTime())) return String(jour || "");
  return new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(d);
}

export function texteExtreme(e) {
  const nom = e.type === "haute" ? "pleine mer" : "basse mer";
  const coef = e.type === "haute" && e.coefficient ? ", coefficient " + e.coefficient : "";
  return nom + " " + heureLisible(e.heure) + " (" + texteNombreFr(e.hauteur, 2) + " m" + coef + ")";
}

function distanceKm(a, b) {
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

async function lieuxListe() {
  if (cacheLieux.liste.length && Date.now() - cacheLieux.quand < CACHE_LIEUX_MS) return cacheLieux.liste;
  const r = await fetch(COEFMAREE + "/lieux.json", { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error("liste des ports indisponible");
  const d = await r.json().catch(() => null);
  const liste = d && Array.isArray(d.lieux) ? d.lieux : [];
  if (liste.length) {
    cacheLieux.liste = liste;
    cacheLieux.quand = Date.now();
  }
  return liste;
}

async function geocoderPoint(nom) {
  try {
    const r = await fetch(
      "https://geocoding-api.open-meteo.com/v1/search?count=1&language=fr&format=json&name=" + encodeURIComponent(nom),
      { signal: AbortSignal.timeout(8000) },
    );
    if (!r.ok) return null;
    const d = await r.json().catch(() => ({}));
    const p = (d.results || [])[0];
    if (!p || !Number.isFinite(Number(p.latitude)) || !Number.isFinite(Number(p.longitude))) return null;
    return { nom: p.name || nom, lat: Number(p.latitude), lon: Number(p.longitude) };
  } catch (e) {
    return null;
  }
}

// Retrouve un port couvert : nom exact, puis port le plus proche de la ville
// demandee (dans 60 km). Si rien ne correspond, tente le slug direct ;
// coefmaree dira si le port existe.
export async function resoudreLieu(lieu) {
  const brut = String(lieu || "").trim();
  const slug = slugLieu(brut);
  if (!slug || slug === "lancieux" || slug === "ici") {
    return { slug: "lancieux", ...PORTS_VERIFIES.lancieux };
  }
  if (PORTS_VERIFIES[slug]) return { slug, ...PORTS_VERIFIES[slug] };
  try {
    const liste = await lieuxListe();
    const exact = liste.find((x) => x && (x.slug === slug || slugLieu(x.nom) === slug));
    if (exact) return { slug: exact.slug, nom: exact.nom, lat: Number(exact.lat), lon: Number(exact.lon) };
    const point = await geocoderPoint(brut);
    if (point) {
      let meilleur = null;
      let dmin = 60;
      for (const x of liste) {
        if (!x || !Number.isFinite(Number(x.lat)) || !Number.isFinite(Number(x.lon))) continue;
        const d = distanceKm(point, { lat: Number(x.lat), lon: Number(x.lon) });
        if (d < dmin) { dmin = d; meilleur = x; }
      }
      if (meilleur) {
        return { slug: meilleur.slug, nom: meilleur.nom, lat: Number(meilleur.lat), lon: Number(meilleur.lon) };
      }
    }
  } catch (e) { /* liste ou geocodage indisponible : on tente le slug direct */ }
  // Dernier recours : coefmaree dira si ce port existe.
  return { slug, nom: brut, lat: null, lon: null };
}

async function lireCoefmaree(slug, jours) {
  const u = COEFMAREE + "/tides.php?lieu=" + encodeURIComponent(slug) + "&jours=" + jours + "&tz=Europe%2FParis";
  let r;
  try {
    r = await fetch(u, { signal: AbortSignal.timeout(10000), headers: { Accept: "application/json" } });
  } catch (e) {
    return { panne: true };
  }
  if (r.status === 404) {
    const d = await r.json().catch(() => null);
    if (d && d.error && d.error.code === "unknown_place") return { inconnu: true };
    return { panne: true };
  }
  if (!r.ok) return { panne: true };
  const d = await r.json().catch(() => null);
  if (!d || !Array.isArray(d.extremes)) return { panne: true };
  const extremes = [];
  for (const e of d.extremes) {
    const quand = new Date(e.datetime);
    if (!Number.isFinite(quand.getTime())) continue;
    const hauteur = Number(e.height_m);
    if (!Number.isFinite(hauteur)) continue;
    const p = partsParis(quand);
    const coef = Number(e.coefficient);
    extremes.push({
      iso: quand.toISOString(),
      jour: p.jour,
      heure: p.heure,
      minutes: p.minutes,
      type: e.type === "high" ? "haute" : "basse",
      hauteur,
      coefficient: Number.isFinite(coef) && coef > 0 ? Math.round(coef) : null,
    });
  }
  if (!extremes.length) return { panne: true };
  const lieu = (d.lieu && d.lieu.slug) ? d.lieu : { slug, nom: slug };
  return {
    lieu: { slug: lieu.slug, nom: lieu.nom || slug, lat: Number(lieu.lat), lon: Number(lieu.lon) },
    source: "IFREMER / PREVIMER (CC-BY), calibré SHOM/REFMAR — coefmaree.fr",
    extremes,
  };
}

async function lireOpenwaters(lat, lon, jours, maintenant, place) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { panne: true };
  const depart = new Date((maintenant || new Date()).getTime() - 24 * 3600 * 1000);
  const fin = new Date((maintenant || new Date()).getTime() + (jours + 1) * 24 * 3600 * 1000);
  const u = OPENWATERS + "/extremes?latitude=" + lat + "&longitude=" + lon
    + "&start=" + encodeURIComponent(depart.toISOString()) + "&end=" + encodeURIComponent(fin.toISOString());
  let r;
  try {
    r = await fetch(u, { signal: AbortSignal.timeout(10000), headers: { Accept: "application/json" } });
  } catch (e) {
    return { panne: true };
  }
  if (!r.ok) return { panne: true };
  const d = await r.json().catch(() => null);
  const liste = d && Array.isArray(d.extremes) ? d.extremes : [];
  const extremes = [];
  for (const e of liste) {
    const quand = new Date(e.time);
    if (!Number.isFinite(quand.getTime())) continue;
    const hauteur = Number(e.level);
    if (!Number.isFinite(hauteur)) continue;
    const p = partsParis(quand);
    extremes.push({
      iso: quand.toISOString(),
      jour: p.jour,
      heure: p.heure,
      minutes: p.minutes,
      type: e.high === true ? "haute" : "basse",
      hauteur,
      coefficient: null,
    });
  }
  if (!extremes.length) return { panne: true };
  const station = (d.station && d.station.name) || "";
  return {
    lieu: { slug: (place && place.slug) || "", nom: (place && place.nom) || station || "port le plus proche", lat, lon },
    station,
    source: "TICON-4 / Slackwater (CC-BY) — openwaters.io",
    extremes,
    secondaire: true,
  };
}

// Donnees brutes de maree : { lieu, source, extremes[], secondaire? } ou { erreur }.
export async function mareesDonnees(lieu, jours, maintenant) {
  const n = Math.max(1, Math.min(7, parseInt(jours, 10) || 2));
  const instant = maintenant instanceof Date ? maintenant : new Date();
  const place = await resoudreLieu(lieu);
  const cle = place.slug + "|" + n;
  const memo = cacheMarees.get(cle);
  if (memo && Date.now() - memo.quand < CACHE_MS) return memo.valeur;
  let donnees = await lireCoefmaree(place.slug, n);
  if (donnees.inconnu) {
    if (!Number.isFinite(place.lat) || !Number.isFinite(place.lon)) {
      return { erreur: "port introuvable", nom: place.nom };
    }
    donnees = { panne: true };
  }
  if (donnees.panne) {
    const secours = await lireOpenwaters(place.lat, place.lon, n, instant, place);
    if (!secours.panne) donnees = secours;
  }
  if (donnees.panne) return { erreur: "indisponible" };
  cacheMarees.set(cle, { quand: Date.now(), valeur: donnees });
  return donnees;
}

function listeJours(maintenant, jours) {
  const today = partsParis(maintenant).jour;
  const liste = [];
  for (let i = 0; i < jours; i++) {
    liste.push(new Date(Date.parse(today + "T12:00:00Z") + i * 86400000).toISOString().slice(0, 10));
  }
  return liste;
}

export function texteMarees(donnees, options = {}) {
  if (!donnees || donnees.erreur) {
    if (donnees && donnees.erreur === "port introuvable") {
      return "Port introuvable pour les marées. Je couvre les ports français de la Manche et de l'Atlantique (par exemple Lancieux, Saint-Malo, Brest, La Rochelle, Biarritz).";
    }
    return "Horaires de marée indisponibles pour le moment.";
  }
  const maintenant = options.maintenant instanceof Date ? options.maintenant : new Date();
  const jours = Math.max(1, Math.min(7, parseInt(options.jours, 10) || 2));
  const lignes = [];
  lignes.push("Marées à " + donnees.lieu.nom + (donnees.station ? " (station " + donnees.station + ")" : "")
    + " (heure locale, hauteur d'eau au-dessus du zéro des cartes) :");
  const dates = listeJours(maintenant, jours);
  for (let i = 0; i < dates.length; i++) {
    const jour = dates[i];
    const ev = donnees.extremes.filter((e) => e.jour === jour).sort((a, b) => a.minutes - b.minutes);
    const etiquette = i === 0 ? "Aujourd'hui" : i === 1 ? "Demain" : etiquetteJour(jour);
    const quand = i < 2 ? etiquette + " " + dateCourte(jour) : etiquette;
    if (!ev.length) {
      lignes.push(quand + " : pas d'extremum de marée.");
      continue;
    }
    lignes.push(quand + " : " + ev.map(texteExtreme).join(", ") + ".");
  }
  lignes.push("Source : " + donnees.source + (donnees.secondaire ? " (source de secours)" : "")
    + ". Prédiction indicative, à ne pas utiliser pour la navigation.");
  return lignes.join("\n");
}

// Ligne courte pour completer la mer du jour.
export function resumeMareesJour(donnees, maintenant) {
  if (!donnees || donnees.erreur) return "";
  const jour = partsParis(maintenant instanceof Date ? maintenant : new Date()).jour;
  const ev = donnees.extremes.filter((e) => e.jour === jour).sort((a, b) => a.minutes - b.minutes);
  if (!ev.length) return "";
  return "Marées à " + donnees.lieu.nom + " aujourd'hui : " + ev.map(texteExtreme).join(", ") + ".";
}

export async function marees(lieu, jours) {
  const n = Math.max(1, Math.min(7, parseInt(jours, 10) || 2));
  let donnees;
  try {
    donnees = await mareesDonnees(lieu, n);
  } catch (e) {
    return "Horaires de marée indisponibles pour le moment.";
  }
  return texteMarees(donnees, { jours: n });
}

// Competence locale : « les marées », « quelle heure est la marée haute à
// Saint-Malo », « marées demain ». Renvoie { lieu, jours } ou null.
export function demandeMarees(texte) {
  const norm = sansAccents(texte);
  if (!/\b(?:marees?|pleine mer|basse mer|haute mer)\b/.test(norm)) return null;
  if (/\b(?:noire|noires|verte|vertes|humaine|humaines|blanche|blanches|rouge|rouges|boue|sanglante|sanglantes)\b/.test(norm)) return null;
  if (/\b(?:pourquoi|explique|expliquer|expliques|definition|definis|signifie|origine|origines|histoire|resume|resumer|article|par jour|comment (?:ca|ca se|se|elle|il) (?:marche|passe|forme|fonctionne)|qu'?est[- ]ce|c'?est quoi|difference entre)\b/.test(norm)) return null;
  // Il faut une vraie demande : « les marées à… », « quelle heure… », « quand… »,
  // « horaires… », « prochaine marée ». Une phrase qui raconte une baignade
  // (« j'ai nagé à marée haute ce matin ») part au modele.
  const debut = /^(?:bonjour |salut |jarvis |dis[- ]moi |donne[- ]moi |montre[- ]moi ){0,2}(?:les? |la |une |des )?(?:marees?|pleine mer|basse mer|haute mer)\b/.test(norm.trim());
  const demande = debut
    || /\b(?:quand|quelle heure|a quelle heure|quelles? (?:sont|est)|quel(?:le)? est|horaires?|prochaines? marees?|prochaine maree|c'?est quand)\b/.test(norm);
  if (!demande) return null;
  let lieu = "";
  for (const [slug, re] of PORTS_INTENTION) {
    if (re.test(norm)) { lieu = slug; break; }
  }
  let jours = 1;
  if (/\bapres[- ]demain\b/.test(norm)) jours = 3;
  else if (/\bsemaine\b/.test(norm)) jours = 7;
  else if (/\bdemain\b/.test(norm)) jours = 2;
  if (/\b(?:prochains? jours?|plusieurs jours|quelques jours)\b/.test(norm) && !/aujourd/.test(norm)) jours = Math.max(jours, 3);
  return { lieu: lieu || "lancieux", jours };
}
