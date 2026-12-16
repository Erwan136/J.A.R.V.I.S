// session.js — meilleure fenetre de 2 h pour une session de kite, windsurf ou
// voile a Lancieux. Croise Open-Meteo (vent, rafales, pluie, temperature,
// vagues au large) et les marees de marees.js. Aucune cle necessaire.
import { mareesDonnees, partsParis, texteExtreme, texteNombreFr, dateCourte, etiquetteJour } from "./marees.js";

const SPOT = { nom: "Lancieux", lat: 48.6056, lon: -2.1867, merLat: 48.65, merLon: -2.25 };
const SECTEURS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
  "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
export const CRITERES_SESSION = {
  ventMin: 11, ventMax: 34, rafaleMax: 45, pluieMax: 75, precipMax: 2, vagueMax: 3,
};

function nombreOuNull(x) {
  if (x === null || x === undefined || x === "") return null;
  const v = Number(x);
  return Number.isFinite(v) ? v : null;
}

function moyenneAngles(angles) {
  let x = 0;
  let y = 0;
  for (const a of angles) {
    const r = (a * Math.PI) / 180;
    x += Math.cos(r);
    y += Math.sin(r);
  }
  if (!x && !y) return angles[0];
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function secteurVent(deg) {
  const d = Number(deg);
  if (!Number.isFinite(d)) return "?";
  return SECTEURS[Math.round((((d % 360) + 360) % 360) / 22.5) % 16];
}

function heureEnMinutes(hhmm) {
  const m = /(?:T|^)(\d{2}):(\d{2})/.exec(String(hhmm || ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// Transforme les reponses horaires d'Open-Meteo en une liste triee et lisible.
export function construireHeures(meteo, mer) {
  const h = (meteo && meteo.hourly) || {};
  const temps = Array.isArray(h.time) ? h.time : [];
  const hm = (mer && mer.hourly) || {};
  const tempsMer = Array.isArray(hm.time) ? hm.time : [];
  const indexMer = new Map();
  for (let i = 0; i < tempsMer.length; i++) indexMer.set(String(tempsMer[i]).slice(0, 16), i);
  // Repli si is_day manque : lever et coucher du soleil pour chaque jour.
  const jours = (meteo && meteo.daily) || {};
  const soleil = new Map();
  for (let i = 0; i < (jours.time || []).length; i++) {
    const l = heureEnMinutes(jours.sunrise && jours.sunrise[i]);
    const c = heureEnMinutes(jours.sunset && jours.sunset[i]);
    if (l !== null && c !== null) soleil.set(String(jours.time[i]), { l, c });
  }
  const heures = [];
  for (let i = 0; i < temps.length; i++) {
    const t = String(temps[i]);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(t)) continue;
    const iso = t.slice(0, 16);
    const jour = iso.slice(0, 10);
    const hmMin = heureEnMinutes(iso.slice(11, 16));
    let estJour = null;
    if (h.is_day && h.is_day[i] !== undefined && h.is_day[i] !== null) {
      estJour = Number(h.is_day[i]) === 1;
    } else if (soleil.has(jour) && hmMin !== null) {
      const s = soleil.get(jour);
      estJour = hmMin >= s.l && hmMin < s.c;
    }
    const jm = indexMer.get(iso);
    heures.push({
      iso,
      jour,
      heure: Number(iso.slice(11, 13)),
      vent: nombreOuNull(h.wind_speed_10m && h.wind_speed_10m[i]),
      rafale: nombreOuNull(h.wind_gusts_10m && h.wind_gusts_10m[i]),
      direction: nombreOuNull(h.wind_direction_10m && h.wind_direction_10m[i]),
      pluie: nombreOuNull(h.precipitation_probability && h.precipitation_probability[i]),
      precip: nombreOuNull(h.precipitation && h.precipitation[i]),
      temp: nombreOuNull(h.temperature_2m && h.temperature_2m[i]),
      nuages: nombreOuNull(h.cloud_cover && h.cloud_cover[i]),
      estJour,
      vague: jm === undefined ? null : nombreOuNull(hm.wave_height && hm.wave_height[jm]),
    });
  }
  return heures;
}

// Evalue deux heures consecutives. Renvoie le creneau chiffre, ou null s'il
// sort des criteres (vent trop faible/fort, pluie, vagues, rafales).
export function evaluerFenetre(a, b) {
  const v1 = nombreOuNull(a && a.vent);
  const v2 = nombreOuNull(b && b.vent);
  if (v1 === null || v2 === null) return null;
  const vent = Math.round((v1 + v2) / 2);
  if (vent < CRITERES_SESSION.ventMin || vent > CRITERES_SESSION.ventMax) return null;
  const r1 = nombreOuNull(a.rafale);
  const r2 = nombreOuNull(b.rafale);
  const rafale = Math.round(Math.max(r1 === null ? vent : r1, r2 === null ? vent : r2));
  if (rafale > CRITERES_SESSION.rafaleMax) return null;
  const pluies = [nombreOuNull(a.pluie), nombreOuNull(b.pluie)].filter((x) => x !== null);
  const pluie = pluies.length ? Math.max(...pluies) : null;
  if (pluie !== null && pluie > CRITERES_SESSION.pluieMax) return null;
  const precs = [nombreOuNull(a.precip), nombreOuNull(b.precip)];
  const precip = precs.some((x) => x !== null) ? precs.reduce((s, x) => s + (x === null ? 0 : x), 0) : null;
  if (precip !== null && precip > CRITERES_SESSION.precipMax) return null;
  const vagues = [nombreOuNull(a.vague), nombreOuNull(b.vague)].filter((x) => x !== null);
  const vague = vagues.length ? Math.max(...vagues) : null;
  if (vague !== null && vague > CRITERES_SESSION.vagueMax) return null;
  const temps = [nombreOuNull(a.temp), nombreOuNull(b.temp)].filter((x) => x !== null);
  const temp = temps.length ? Math.round(temps.reduce((s, x) => s + x, 0) / temps.length) : null;
  const dirs = [nombreOuNull(a.direction), nombreOuNull(b.direction)].filter((x) => x !== null);
  const direction = dirs.length ? Math.round(moyenneAngles(dirs)) : null;
  const nuages = [nombreOuNull(a.nuages), nombreOuNull(b.nuages)].filter((x) => x !== null);

  // Le meilleur vent est autour de 19 noeuds ; la pluie, les vagues et le
  // froid font perdre des points sans exclure le creneau.
  let score = 60 - Math.abs(vent - 19) * 2.2;
  if (vent >= 15 && vent <= 25) score += 8;
  score -= Math.max(0, rafale - 32) * 1.5;
  score -= (pluie || 0) * 0.25;
  score -= (precip || 0) * 6;
  if (vague !== null) score -= Math.max(0, vague - 1.2) * 6;
  if (temp !== null) score -= Math.max(0, 6 - temp) * 1.5;
  if (nuages.length && nuages.reduce((s, x) => s + x, 0) / nuages.length > 85) score -= 3;

  const heureDebut = Number(String(a.iso).slice(11, 13));
  return {
    debut: String(a.iso), fin: String(b.iso), heureDebut, heureFin: heureDebut + 2,
    vent, rafale, direction, pluie, precip, temp, vague, score: Math.round(score),
  };
}

// Classe les fenetres par jour. Renvoie un resultat par jour :
// { jour, meilleure (ou null), maxVent (null s'il n'y a plus d'heure de jour) }.
export function analyserSession(heures, options = {}) {
  const maintenant = options.maintenant instanceof Date ? options.maintenant : new Date();
  const nbJours = Math.max(1, Math.min(4, parseInt(options.jours, 10) || 3));
  const now = partsParis(maintenant);
  const jours = [];
  for (let i = 0; i < nbJours; i++) {
    jours.push(new Date(Date.parse(now.jour + "T12:00:00Z") + i * 86400000).toISOString().slice(0, 10));
  }
  const parIso = new Map();
  for (const h of heures || []) {
    if (h && h.iso) parIso.set(String(h.iso).slice(0, 16), h);
  }
  const nowMinutes = now.minutes;
  const resultats = [];
  for (const jour of jours) {
    const candidates = [];
    for (let h = 0; h < 24; h++) {
      const iso = jour + "T" + String(h).padStart(2, "0") + ":00";
      const iso2 = jour + "T" + String(h + 1).padStart(2, "0") + ":00";
      const a = parIso.get(iso);
      const b = parIso.get(iso2);
      if (!a || !b) continue;
      if (!(a.estJour === true && b.estJour === true)) continue;
      // Aujourd'hui : garder au moins une heure de creneau devant soi.
      if (jour === now.jour && (h + 2) * 60 - nowMinutes < 60) continue;
      const f = evaluerFenetre(a, b);
      if (f) {
        f.jour = jour;
        candidates.push(f);
      }
    }
    candidates.sort((x, y) => y.score - x.score);
    // Vent max sur les heures de jour encore a venir (pour aujourd'hui).
    const deJour = (heures || []).filter((h) => h && String(h.iso || "").slice(0, 10) === jour
      && h.estJour === true && nombreOuNull(h.vent) !== null
      && (jour !== now.jour || (Number(h.heure) + 1) * 60 > nowMinutes));
    const maxVent = deJour.length ? Math.round(Math.max(...deJour.map((h) => Number(h.vent)))) : null;
    resultats.push({ jour, meilleure: candidates[0] || null, maxVent });
  }
  return resultats;
}

function labelJour(jour, jourCourant, lendemain) {
  if (jour === jourCourant) return "aujourd'hui " + dateCourte(jour);
  if (jour === lendemain) return "demain " + dateCourte(jour);
  return etiquetteJour(jour);
}

function plageHoraire(f) {
  return "de " + String(f.heureDebut).padStart(2, "0") + " h à " + String(f.heureFin).padStart(2, "0") + " h";
}

function detailsFenetre(f) {
  let s = "vent " + f.vent + " nœuds (rafales " + f.rafale + ")"
    + (f.direction !== null ? ", " + secteurVent(f.direction) : "");
  s += " ; pluie " + (f.pluie === null ? "?" : f.pluie + " %");
  if (f.temp !== null) s += " ; air " + f.temp + " °C";
  if (f.vague !== null) s += " ; vagues " + texteNombreFr(f.vague, 1) + " m";
  return s;
}

export function annotationMaree(marees, jour, f) {
  if (!Array.isArray(marees)) return "";
  const ev = marees.filter((e) => e.jour === jour).sort((a, b) => a.minutes - b.minutes);
  if (!ev.length) return "";
  const debut = f.heureDebut * 60;
  const fin = (f.heureDebut + 2) * 60;
  const dedans = ev.filter((e) => e.minutes >= debut && e.minutes <= fin);
  if (dedans.length) return " ; marée : " + dedans.map(texteExtreme).join(" et ");
  const avant = [...ev].reverse().find((e) => e.minutes < debut);
  const apres = ev.find((e) => e.minutes > fin);
  if (avant && apres) {
    const sens = avant.type === "basse" ? "montante" : "descendante";
    return " ; marée " + sens + ", entre " + texteExtreme(avant) + " et " + texteExtreme(apres);
  }
  if (avant) {
    const sens = avant.type === "basse" ? "montante" : "descendante";
    return " ; marée " + sens + " après " + texteExtreme(avant);
  }
  if (apres) return " ; avant " + texteExtreme(apres);
  return "";
}

export function texteSession(resultats, marees, options = {}) {
  const maintenant = options.maintenant instanceof Date ? options.maintenant : new Date();
  const jourCourant = partsParis(maintenant).jour;
  const lendemain = new Date(Date.parse(jourCourant + "T12:00:00Z") + 86400000).toISOString().slice(0, 10);
  const nom = options.nom || SPOT.nom;
  const lignes = [];
  const sourceMarees = options.sourceMarees || "";
  lignes.push("Fenêtre de session à " + nom + " — vent et pluie Open-Meteo, vagues au large"
    + (sourceMarees ? ", marée " + sourceMarees : "") + " :");
  if (!Array.isArray(resultats) || !resultats.length) {
    lignes.push("Prévisions indisponibles pour le moment.");
    return lignes.join("\n");
  }
  const avec = resultats.filter((r) => r.meilleure).sort((a, b) => b.meilleure.score - a.meilleure.score);
  const extr = Array.isArray(marees) ? marees : [];
  if (avec.length) {
    const meilleur = avec[0];
    lignes.push("Meilleur créneau : " + labelJour(meilleur.jour, jourCourant, lendemain) + ", "
      + plageHoraire(meilleur.meilleure) + " : " + detailsFenetre(meilleur.meilleure)
      + annotationMaree(extr, meilleur.jour, meilleur.meilleure) + ".");
    for (const r of avec.slice(1, 4)) {
      lignes.push("Autre créneau : " + labelJour(r.jour, jourCourant, lendemain) + ", "
        + plageHoraire(r.meilleure) + " : " + detailsFenetre(r.meilleure)
        + annotationMaree(extr, r.jour, r.meilleure) + ".");
    }
    // Un jour sans heure de jour restante (fin de journee) n'est pas commente.
    for (const r of resultats.filter((x) => !x.meilleure && x.maxVent !== null && x.maxVent !== undefined)) {
      lignes.push("Pas de créneau " + labelJour(r.jour, jourCourant, lendemain) + " (vent max " + r.maxVent + " nœuds).");
    }
  } else {
    lignes.push("Aucun créneau navigable sur la période : vent trop faible ou conditions hors critères.");
    const avecVent = resultats.filter((r) => r.maxVent !== null && r.maxVent !== undefined);
    if (avecVent.length) {
      lignes.push("Vent max de jour : " + avecVent.map((r) => labelJour(r.jour, jourCourant, lendemain) + " " + r.maxVent + " nœuds").join(", ") + ".");
    }
  }
  lignes.push("Créneaux de 2 h de jour : vent établi 11 à 34 nœuds, rafales max 45, pluie max 75 %, vagues max 3 m.");
  return lignes.join("\n");
}

async function lireJson(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) return { statut: r.status, donnees: null };
    return { statut: r.status, donnees: await r.json().catch(() => null) };
  } catch (e) {
    return { statut: 0, donnees: null };
  }
}

// Texte pret a lire : le meilleur creneau des prochains jours a Lancieux.
export async function fenetreSession(jours, maintenant) {
  const n = Math.max(1, Math.min(4, parseInt(jours, 10) || 3));
  const meteoUrl = "https://api.open-meteo.com/v1/forecast?latitude=" + SPOT.lat + "&longitude=" + SPOT.lon
    + "&hourly=wind_speed_10m,wind_gusts_10m,wind_direction_10m,precipitation_probability,precipitation,temperature_2m,cloud_cover,is_day"
    + "&daily=sunrise,sunset&wind_speed_unit=kn&timezone=Europe%2FParis&forecast_days=" + n;
  const merUrl = "https://marine-api.open-meteo.com/v1/marine?latitude=" + SPOT.merLat + "&longitude=" + SPOT.merLon
    + "&hourly=wave_height,wave_period&timezone=Europe%2FParis&forecast_days=" + n;
  const [meteo, mer, marees] = await Promise.all([
    lireJson(meteoUrl),
    lireJson(merUrl),
    mareesDonnees("lancieux", n, maintenant).catch(() => null),
  ]);
  if (!meteo.donnees) {
    return meteo.statut
      ? "Prévisions de vent indisponibles (" + meteo.statut + ") pour le moment."
      : "Prévisions de vent indisponibles pour le moment.";
  }
  const heures = construireHeures(meteo.donnees, mer.donnees);
  if (!heures.length) return "Prévisions horaires indisponibles pour le moment.";
  const resultats = analyserSession(heures, { maintenant, jours: n });
  const avecMarees = !!(marees && marees.extremes);
  const sourceMarees = avecMarees ? (marees.secondaire ? "openwaters.io (secours)" : "coefmaree.fr/IFREMER") : "";
  return texteSession(resultats, avecMarees ? marees.extremes : [], { maintenant, nom: SPOT.nom, sourceMarees });
}
