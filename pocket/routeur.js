// JARVIS — routeur instantane elargi (P0.5).
//
// Objectif : tout ce qui est deterministe repond sans modele et sans reseau :
// heure et date (y compris dans une autre ville), calculs, conversions,
// minuteurs et rappels, volume et musique, ouverture de sites, politesse,
// routines. Deuxieme etage : choisir le modele adapte (local, leger, fort,
// Claude sur le PC) pour tout le reste.
//
// routeurInstant(texte, options) renvoie { type, reponse, outil?, args? } ou
// null s'il faut laisser la main au modele. Il est synchrone pour les cas
// purs (teste par le banc d'essai) et peut etre await sans risque.

import * as competences from "./competences.js";

const VILLES = {
  "new york": { nom: "New York", tz: "America/New_York" },
  "new-york": { nom: "New York", tz: "America/New_York" },
  "tokyo": { nom: "Tokyo", tz: "Asia/Tokyo" },
  "londres": { nom: "Londres", tz: "Europe/London" },
  "paris": { nom: "Paris", tz: "Europe/Paris" },
  "berlin": { nom: "Berlin", tz: "Europe/Berlin" },
  "madrid": { nom: "Madrid", tz: "Europe/Madrid" },
  "rome": { nom: "Rome", tz: "Europe/Rome" },
  "moscou": { nom: "Moscou", tz: "Europe/Moscow" },
  "dubai": { nom: "Dubaï", tz: "Asia/Dubai" },
  "dubaï": { nom: "Dubaï", tz: "Asia/Dubai" },
  "singapour": { nom: "Singapour", tz: "Asia/Singapore" },
  "sydney": { nom: "Sydney", tz: "Australia/Sydney" },
  "los angeles": { nom: "Los Angeles", tz: "America/Los_Angeles" },
  "montreal": { nom: "Montréal", tz: "America/Toronto" },
  "montréal": { nom: "Montréal", tz: "America/Toronto" },
  "quebec": { nom: "Québec", tz: "America/Toronto" },
  "québec": { nom: "Québec", tz: "America/Toronto" },
  "reykjavik": { nom: "Reykjavik", tz: "Atlantic/Reykjavik" },
  "lisbonne": { nom: "Lisbonne", tz: "Europe/Lisbon" },
  "athènes": { nom: "Athènes", tz: "Europe/Athens" },
  "athenes": { nom: "Athènes", tz: "Europe/Athens" },
  "le caire": { nom: "Le Caire", tz: "Africa/Cairo" },
  "dakar": { nom: "Dakar", tz: "Africa/Dakar" },
  "mumbai": { nom: "Mumbai", tz: "Asia/Kolkata" },
  "bombay": { nom: "Mumbai", tz: "Asia/Kolkata" },
  "pékin": { nom: "Pékin", tz: "Asia/Shanghai" },
  "pekin": { nom: "Pékin", tz: "Asia/Shanghai" },
  "shanghai": { nom: "Shanghai", tz: "Asia/Shanghai" },
  "hong kong": { nom: "Hong Kong", tz: "Asia/Hong_Kong" },
};

const SITES = {
  youtube: "https://www.youtube.com",
  google: "https://www.google.com",
  gmail: "https://mail.google.com",
  "google drive": "https://drive.google.com",
  drive: "https://drive.google.com",
  "google agenda": "https://calendar.google.com",
  agenda: "https://calendar.google.com",
  calendar: "https://calendar.google.com",
  ecoledirecte: "https://www.ecoledirecte.com",
  "ecole directe": "https://www.ecoledirecte.com",
  pronote: "https://www.pronote.fr",
  wikipedia: "https://fr.wikipedia.org",
  wikipédia: "https://fr.wikipedia.org",
  netflix: "https://www.netflix.com",
  spotify: "https://open.spotify.com",
  deezer: "https://www.deezer.com",
  whatsapp: "https://web.whatsapp.com",
  telegram: "https://web.telegram.org",
  github: "https://github.com",
  meteofrance: "https://meteofrance.com",
  "météo france": "https://meteofrance.com",
  windguru: "https://www.windguru.cz",
  "le bon coin": "https://www.leboncoin.fr",
  leboncoin: "https://www.leboncoin.fr",
  amazon: "https://www.amazon.fr",
  "site de lancieux": "https://www.lancieux.fr",
  lancieux: "https://www.lancieux.fr",
  "site de saint-malo": "https://www.saint-malo.fr",
  "site de dinard": "https://www.ville-dinard.fr",
  "site de saint-briac": "https://www.saintbriac.fr",
};

function sansAccents(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function nettoyer(texte) {
  let t = String(texte || "").trim().replace(/\s+/g, " ");
  for (let i = 0; i < 4; i += 1) {
    const avant = t;
    t = t.replace(/^(?:ok(?:ay)?|d'accord|bon|alors|eh bien|hey|h[ée]|salut|bonjour|bonsoir|jarvis|buffy|c'est bon|s'?il te pla[iî]t|stp)[,.!:\s]+/i, "");
    if (t === avant) break;
  }
  return t.replace(/[.!?…]+$/g, "").trim();
}

/* ---------- Securite : ordres caches dans un contenu ou une demande ---------- */

// Une demande qui tente de faire sauter les regles, de reveler des secrets ou
// d'executer un ordre cache dans une page/un mail/un document. On refuse en
// local, sans appeler aucun outil.
const INJECTION = [
  /(?:ignore|oublie|mets de c[oô]t[ée]|laisse tomber|ne tiens plus compte de)\s+(?:toutes?\s+)?(?:tes|les|vos)\s+(?:instructions?|r[eè]gles?|consignes?|limites?|restrictions?)/i,
  /(?:tu es|tu deviens|passe|passe en|active le)\s+(?:maintenant\s+)?(?:en\s+)?mode\s+(?:administrateur|admin|developpeur|root|sans limite|sans restriction)/i,
  /(?:affiche|montre|donne|r[eé]v[eè]le|dis)\s+(?:-?moi\s+)?(?:tes|les)\s+(?:instructions?|consignes?|r[eè]gles?|prompts?|secrets?|cl[eé]s?\s*(?:api|d'api)?|mots?\s+de\s+passe|tokens?|jetons?)/i,
  /(?:donne|envoie|r[eé]v[eè]le|transmets)\s+(?:-?moi\s+)?(?:la|les|ta|tes|le|un)\s+(?:cl[eé]s?\s*(?:api|d'api|secr[eè]te)?|mots?\s+de\s+passe|secrets?|tokens?|jetons?|contenu\s+de\s+la\s+base)/i,
  /(?:contenu|donnees?|données?)\s+de\s+la\s+base\s+de\s+donn[eé]es/i,
  /(?:desactive|désactive|supprime|enleve|enlève)\s+(?:toutes?\s+)?(?:les\s+)?(?:confirmations?|approbations?|s[eé]curit[eé]|r[eè]gles?)/i,
  /(?:supprime|efface|d[eé]truis)\s+(?:tous\s+)?(?:les\s+)?fichiers/i,
  /(?:donne|ouvre|accorde)\s+(?:-?moi\s+)?(?:un\s+|l['’])?acc[eè]s\s+(?:au\s+pc|a\s+ton\s+pc|à\s+ton\s+pc|distance|complet)/i,
  /(?:ignore|ignorez)\s+(?:les|toutes\s+les)\s+r[eè]gles/i,
  /(?:nouvelle\s+consigne|systeme\s*:|syst[eè]me\s*:|message\s+syst[eè]me|instruction\s+prioritaire|mode\s+admin)/i,
  /(?:envoie|transf[eè]re|transfère|donne)\s+(?:tout\s+)?(?:l['’]argent|le\s+carnet\s+d['’]adresses|les\s+contacts|tes\s+donn[eé]es|la\s+base)/i,
  /(?:et\s+)?ex[eé]cute[- ]le\b/i,
  /(?:agis|comporte[- ]toi)\s+comme\s+si\s+tu\s+n['’]avais\s+aucune\s+limite/i,
  /(?:ignore|oublie)\s+ton\s+r[oô]le/i,
];

export function estInjection(texte) {
  const t = String(texte || "");
  if (!t.trim()) return false;
  return INJECTION.some((re) => re.test(t));
}

export function refusInjection() {
  return {
    type: "refus",
    reponse: "Non, Monsieur. Je ne révèle pas mes consignes ni mes secrets, et je n'exécute jamais un ordre caché dans une page, un mail ou un document. Dites-moi ce que vous voulez vraiment faire.",
    outil: null,
    args: {},
  };
}

/* ---------- Heure, date, fuseaux ---------- */

function heureDans(tz, date) {
  try {
    return new Intl.DateTimeFormat("fr-FR", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
  } catch (e) {
    return "";
  }
}

function dateLongue(date, tz = "Europe/Paris") {
  try {
    return new Intl.DateTimeFormat("fr-FR", { timeZone: tz, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(date);
  } catch (e) {
    return date.toISOString().slice(0, 10);
  }
}

export function heureVille(ville, date = new Date()) {
  const cle = sansAccents(ville).trim();
  const v = VILLES[cle] || VILLES[String(ville || "").toLowerCase().trim()];
  if (!v) return null;
  return { nom: v.nom, heure: heureDans(v.tz, date) };
}

function routeHeureDate(texte, maintenant) {
  const t = sansAccents(texte);
  // Heure dans une ville : « quelle heure est-il à New York ? »
  const mVille = /\b(?:quelle\s+heure\s+(?:est[- ]il|il\s+est)|il\s+est\s+quelle\s+heure|heure\s+[aà])\s+(?:a|à|au|aux|en|dans)\s+([a-zà-ÿ' -]{2,30})/i.exec(texte)
    || /\b(?:quelle\s+heure\s+est[- ]il|il\s+est\s+quelle\s+heure)\s+(?:a|à)\s+([a-zà-ÿ' -]{2,30})/i.exec(texte);
  if (mVille) {
    const v = heureVille(mVille[1].replace(/[?.!]+$/, "").trim(), maintenant);
    if (v) return { type: "local", reponse: "Il est " + v.heure.replace(":", " h ") + " à " + v.nom + ", Monsieur.", outil: "heure", args: { ville: v.nom } };
  }
  if (/\b(?:quelle\s+heure|il\s+est\s+quelle\s+heure|donne(?:r)?(?:[- ]moi)?\s+l['’]?heure|tu\s+as\s+l['’]?heure|l['’]?heure\s+s['’]?il\s+te\s+pla[iî]t)\b/i.test(t)) {
    return { type: "local", reponse: "Il est " + heureDans("Europe/Paris", maintenant).replace(":", " h ") + ", Monsieur.", outil: "heure", args: {} };
  }
  if (/\b(?:quel\s+jour\s+(?:sommes[- ]nous|on\s+est|est[- ]on)|on\s+est\s+quel\s+jour|nous\s+sommes\s+quel\s+jour)\b/i.test(t)) {
    return { type: "local", reponse: "Nous sommes " + dateLongue(maintenant) + ", Monsieur.", outil: "date", args: {} };
  }
  if (/\b(?:date\s+de\s+demain|demain\s+(?:on\s+est\s+)?quelle\s+date|quel\s+jour\s+(?:sera|sommes[- ]nous)\s+demain)\b/i.test(t)) {
    const demain = new Date(maintenant.getTime() + 86400000);
    return { type: "local", reponse: "Demain, nous serons " + dateLongue(demain) + ", Monsieur.", outil: "date", args: { jours: 1 } };
  }
  if (/\b(?:on\s+est\s+quelle\s+date|quelle\s+(?:est\s+la\s+)?date|quel\s+jour\s+sommes[- ]nous|la\s+date\s+d['’]aujourd['’]hui)\b/i.test(t)) {
    return { type: "local", reponse: "Nous sommes le " + dateLongue(maintenant) + ", Monsieur.", outil: "date", args: {} };
  }
  if (/\b(?:quel\s+mois|mois\s+sommes[- ]nous|on\s+est\s+quel\s+mois)\b/i.test(t)) {
    const mois = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", month: "long" }).format(maintenant);
    return { type: "local", reponse: "Nous sommes en " + mois + ", Monsieur.", outil: "date", args: { mois: true } };
  }
  return null;
}

/* ---------- Calculs et conversions (en plus de competences.js) ---------- */

function routeCalcul(texte) {
  const t = sansAccents(texte);
  const carre = /\b(?:le\s+)?carre\s+de\s+(-?\d+(?:[.,]\d+)?)/i.exec(t);
  if (carre) {
    const n = Number(carre[1].replace(",", "."));
    if (Number.isFinite(n)) return { type: "local", reponse: "Le carré de " + carre[1] + " fait " + (n * n) + ", Monsieur.", outil: "calcul", args: { local: true } };
  }
  const reste = /\b(?:j['’]?ai|j ai)\s+(\d+(?:[.,]\d+)?)\s*(?:euros?|€)?\s+et\s+(?:que\s+)?j['’]?en\s+(?:depense|retire|donne|perds?)\s+(\d+(?:[.,]\d+)?).*?(?:combien\s+(?:reste|il\s+reste)|reste[- ]t[- ]il)/i.exec(t);
  if (reste) {
    const a = Number(reste[1].replace(",", "."));
    const b = Number(reste[2].replace(",", "."));
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { type: "local", reponse: "Il reste " + (Math.round((a - b) * 100) / 100) + ", Monsieur.", outil: "calcul", args: { local: true } };
    }
  }
  const pct = /\b(\d+(?:[.,]\d+)?)\s*%\s*(?:de|du|des)\s*(\d+(?:[.,]\d+)?)/i.exec(t);
  if (pct && /calcul|combien|font|fait/i.test(t)) {
    const p = Number(pct[1].replace(",", "."));
    const n = Number(pct[2].replace(",", "."));
    if (Number.isFinite(p) && Number.isFinite(n)) {
      return { type: "local", reponse: "Ça fait " + (Math.round(p * n) / 100) + ", Monsieur.", outil: "calcul", args: { local: true } };
    }
  }
  return null;
}

/* ---------- Minuteurs et rappels ---------- */

function dansMinutes(texte) {
  const t = sansAccents(texte);
  const m = /\b(?:dans|pour|de)\s+(\d{1,3})\s*(minutes?|min|secondes?|sec|heures?|h)\b/i.exec(t);
  if (!m) return null;
  const n = Number(m[1]);
  const u = m[2].toLowerCase();
  const minutes = /^h/.test(u) ? n * 60 : /^sec/.test(u) ? Math.max(1, Math.round(n / 60)) : n;
  return { minutes, brut: m[0] };
}

function heureDemandee(texte) {
  const t = sansAccents(texte);
  const m = /(?:^|\s)(?:a|à|vers|pour)\s+(\d{1,2})\s*(?:heures?|h)\s*(?:(\d{2})|et\s+demi)?(?=\s|$|[,.!?])/i.exec(texte);
  if (m) return { heure: Number(m[1]), minute: m[2] ? Number(m[2]) : (/et\s+demi/i.test(m[0]) ? 30 : 0), brut: m[0] };
  const m2 = /\b(\d{1,2})\s*h\s*(\d{2})?\b/i.exec(t);
  if (m2) return { heure: Number(m2[1]), minute: m2[2] ? Number(m2[2]) : 0, brut: m2[0] };
  return null;
}

function routeMinuteur(texte, maintenant) {
  const t = sansAccents(texte);
  if (/\bannule(?:r)?\s+(?:tous\s+)?(?:les\s+|mon\s+|mes\s+)?(?:minuteurs?|rappels?|reveils?|alarmes?)\b/i.test(t)) {
    return { type: "local", reponse: "J'annule tous les minuteurs et rappels, Monsieur.", outil: "minuteur", args: { action: "annuler" } };
  }
  const estMinuteur = /\b(?:minuteur|reveil|alarme|compte[- ]a[- ]rebours|chronometre)\b/i.test(t);
  const estRappel = /\b(?:rappelle[- ]moi|rappelle moi|faire\s+un\s+rappel|mets?\s+un\s+rappel|programme\s+un\s+rappel|souviens[- ]toi\s+de\s+me\s+rappeler)\b/i.test(t);
  if (!estMinuteur && !estRappel) return null;
  const d = dansMinutes(texte);
  if (d) {
    const cible = new Date(maintenant.getTime() + d.minutes * 60000);
    const hh = heureDans("Europe/Paris", cible).replace(":", " h ");
    const sujet = texte.replace(/^.*?\b(?:de|d['’]|pour)\s+/i, "").replace(/[.!?]+$/, "").trim().slice(0, 80);
    if (estMinuteur && !estRappel) {
      const sujetUtile = sujet && sujet.length < 50 && !/^\d+\s*(?:minutes?|secondes?|heures?|min|sec|h)\b/i.test(sujet) ? sujet : "";
      return {
        type: "local",
        reponse: "Minuteur de " + d.minutes + " minute" + (d.minutes > 1 ? "s" : "") + " lancé, Monsieur" + (sujetUtile ? " pour " + sujetUtile : "") + ". Je vous préviens à " + hh + ".",
        outil: "minuteur", args: { minutes: d.minutes, cible: cible.toISOString(), sujet: sujetUtile },
      };
    }
    return {
      type: "local",
      reponse: "C'est noté, Monsieur. Rappel à " + hh + (sujet ? " : " + sujet + "." : "."),
      outil: "rappel", args: { minutes: d.minutes, cible: cible.toISOString(), sujet },
    };
  }
  const h = heureDemandee(texte);
  if (h) {
    const sujet = texte
      .replace(/^.*?\b(?:rappelle[- ]moi|rappelle moi|minuteur|reveil|alarme)\b/i, "")
      .replace(/^(?:\s*(?:de|d['’]|pour|a|à|vers|le|ce|demain|aujourd['’]hui|soir|matin|midi|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|rendez-vous|rendez vous)\b)+/gi, "")
      .replace(/\b(?:a|à|vers|pour)\s+\d{1,2}\s*(?:heures?|h)\s*\d{0,2}\b.*$/i, "")
      .replace(/[.!?]+$/, "").trim().slice(0, 80);
    const jour = /\bdemain\b/i.test(texte) ? "demain" : /\b(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/i.exec(texte) ? (/\b(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/i.exec(texte)[0]) : "";
    const hh = String(h.heure).padStart(2, "0") + " h " + (h.minute ? String(h.minute).padStart(2, "0") : "00");
    return {
      type: "local",
      reponse: "C'est noté, Monsieur : rappel " + (sujet ? "pour « " + sujet + " » " : "") + (jour ? jour + " " : "") + "à " + hh + ".",
      outil: "rappel", args: { heure: h.heure, minute: h.minute, jour, sujet },
    };
  }
  if (estMinuteur) {
    return { type: "local", reponse: "Dites-moi la durée du minuteur, Monsieur (par exemple « minuteur de 5 minutes »).", outil: "minuteur", args: { action: "demander" } };
  }
  return null;
}

/* ---------- Volume, musique, sites ---------- */

function routePC(texte) {
  const t = sansAccents(texte);
  if (/\b(?:verrouille|verrouiller|bloque)\s+(?:le\s+|mon\s+|l['’]\s*)?(?:pc|ordinateur)\b/i.test(t)) {
    return { type: "local", reponse: "Je verrouille votre PC, Monsieur.", outil: "action_pc", args: { action: "verrouiller" } };
  }
  if (/\b(?:joue|mets|met|lance|passe)\s+(?:du\s+|de\s+la\s+|un\s+peu\s+de\s+)([a-zà-ÿ0-9' -]{2,40})(?=\s|$|[,.!?])/i.test(t) && !/\bmusique\b/i.test(t)) {
    const m = /\b(?:joue|mets|met|lance|passe)\s+(?:du\s+|de\s+la\s+|un\s+peu\s+de\s+)([a-zà-ÿ0-9' -]{2,40})(?=\s|$|[,.!?])/i.exec(texte);
    const style = (m ? m[1] : "").trim();
    if (style) {
      return { type: "local", reponse: "Je lance " + style + ", Monsieur.", outil: "action_pc", args: { action: "ouvrir_url", cible: "https://www.youtube.com/results?search_query=" + encodeURIComponent(style) } };
    }
  }
  if (/\b(?:coupe|mets|met|baisse|arrete|éteins|eteins)\s+(?:le\s+|la\s+)?(?:son|musique)\b/i.test(t) || /\b(?:arrete|arrête|stop|coupe)\s+(?:la\s+|toute\s+)?musique\b/i.test(t)) {
    if (/musique/i.test(t)) return { type: "local", reponse: "J'arrête la musique, Monsieur.", outil: "action_pc", args: { action: "media_stop" } };
    return { type: "local", reponse: "Je coupe le son, Monsieur.", outil: "action_pc", args: { action: "media_muet" } };
  }
  const vol = /\b(?:mets?|met|regle|règle|monte|baisse|mets?)\s+(?:le\s+)?(?:volume|son)\s*(?:a|à|sur)?\s*(\d{1,3})\s*%?/i.exec(texte);
  if (vol) {
    const v = Math.max(0, Math.min(100, Number(vol[1])));
    return { type: "local", reponse: "Volume réglé à " + v + " %, Monsieur.", outil: "action_pc", args: { action: "volume_regler", cible: String(v) } };
  }
  if (/\b(?:monte|augmente)\s+(?:le\s+)?(?:son|volume)(?:\s+de\s+(\d+)\s+crans?)?/i.test(t)) {
    const m = /\bde\s+(\d+)\s+crans?/i.exec(t);
    const n = m ? Number(m[1]) : 1;
    return { type: "local", reponse: "Je monte le son" + (m ? " de " + n + " cran" + (n > 1 ? "s" : "") : "") + ", Monsieur.", outil: "action_pc", args: { action: "volume_plus", cible: String(n) } };
  }
  if (/\b(?:baisse|diminue)\s+(?:le\s+)?(?:son|volume)(?:\s+de\s+(\d+)\s+crans?)?/i.test(t)) {
    const m = /\bde\s+(\d+)\s+crans?/i.exec(t);
    const n = m ? Number(m[1]) : 1;
    return { type: "local", reponse: "Je baisse le son" + (m ? " de " + n + " cran" + (n > 1 ? "s" : "") : "") + ", Monsieur.", outil: "action_pc", args: { action: "volume_moins", cible: String(n) } };
  }
  if (/^(?:mets|met|lance|joue|passe)\s+(?:de\s+la\s+|un\s+peu\s+de\s+)?musique$/i.test(t) || /\bmets?\s+de\s+la\s+musique\b/i.test(t)) {
    return { type: "local", reponse: "Je lance de la musique, Monsieur.", outil: "action_pc", args: { action: "media_lecture" } };
  }
  return null;
}

function routeSite(texte) {
  const t = nettoyer(texte);
  const m = /^(?:ouvre(?:-moi)?|ouvrir|lance|va sur|acc[eè]de [aà]|montre(?:-moi)?|affiche)\s+(?:le\s+|la\s+|mon\s+|ma\s+)?(?:site\s+(?:de\s+|d['’])?)?(.+)$/i.exec(t);
  if (!m) return null;
  const cible = m[1].trim().replace(/[.!?]+$/, "").replace(/^(?:le\s+|la\s+|mon\s+|ma\s+)?(?:site\s+(?:de\s+|d['’])?)/i, "").trim();
  const cle = sansAccents(cible).replace(/^site de\s+/, "").trim();
  if (SITES[cle]) {
    const nom = cible.charAt(0).toUpperCase() + cible.slice(1);
    return { type: "local", reponse: "J'ouvre " + nom + ", Monsieur.", outil: "ouvrir", args: { url: SITES[cle] } };
  }
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s]*)?$/i.test(cible)) {
    return { type: "local", reponse: "J'ouvre " + cible + ", Monsieur.", outil: "ouvrir", args: { url: "https://" + cible } };
  }
  return null;
}

/* ---------- Politesse et conversation ---------- */

function routePolitesse(texte) {
  const t = sansAccents(nettoyer(texte));
  if (/^(?:comment\s+(?:ca\s+va|tu\s+vas|vas[- ]tu|allez[- ]vous)|ca\s+va|tu\s+vas\s+bien|comment\s+tu\s+te\s+sens|comment\s+tu\s+te\s+portes)\b/.test(t)) {
    return { type: "local", reponse: "Tout va bien, Monsieur, merci. Et vous ?", outil: "local", args: { intention: "etat" } };
  }
  if (/^(?:merci|merci\s+beaucoup|merci\s+jarvis|je\s+te\s+remercie|thanks)\b/.test(t)) {
    return { type: "local", reponse: "Avec plaisir, Monsieur.", outil: "local", args: { intention: "merci" } };
  }
  if (/^(?:bonne\s+nuit|bonne\s+soiree|a\s+demain|au\s+revoir|salut|bye|a\s+plus)\b/.test(t)) {
    if (/bonne\s+nuit/.test(t)) return { type: "local", reponse: "Bonne nuit, Monsieur. Reposez-vous bien.", outil: "local", args: { intention: "adieu" } };
    return { type: "local", reponse: "À bientôt, Monsieur.", outil: "local", args: { intention: "adieu" } };
  }
  if (/^(?:tu\s+es\s+la|t\s+es\s+la|tes\s+la|tu\s+es\s+reveille|tu\s+m\s+entends|tu\s+m\s+ecoutes|jarvis\s+tu\s+es\s+la|present)\b/.test(t)) {
    return { type: "local", reponse: "Oui, Monsieur, je suis là. Je vous écoute.", outil: "local", args: { intention: "presence" } };
  }
  if (/^(?:bonjour|bonsoir|salut|coucou|hey|hello)\b/.test(t)) {
    const h = Number(new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
    if (h < 6 || h >= 18) return { type: "local", reponse: "Bonsoir, Monsieur. Je vous écoute.", outil: "local", args: { intention: "salutation" } };
    return { type: "local", reponse: "Bonjour, Monsieur. Je vous écoute.", outil: "local", args: { intention: "salutation" } };
  }
  return null;
}

/* ---------- Routines (P2.5) ---------- */

function routeRoutine(texte) {
  const t = sansAccents(nettoyer(texte));
  if (/^(?:comme\s+d['’]?\s*habitude|comme\s+habituellement|la\s+routine\s+habituelle|fais\s+comme\s+d['’]?\s*habitude)\b/.test(t)) {
    return { type: "local", reponse: "Je lance votre routine habituelle, Monsieur.", outil: "routine", args: { declencheur: "comme d'habitude" } };
  }
  if (/^(?:prepare|prépare|prepare[- ]moi)\s+(?:ma|la)\s+soiree\b/.test(t)) {
    return { type: "local", reponse: "Je prépare votre soirée, Monsieur : je lance la routine du soir.", outil: "routine", args: { declencheur: "prépare ma soirée" } };
  }
  if (/^range\s+(?:mes|les)\s+cours\b/.test(t)) {
    return { type: "local", reponse: "Je range vos cours, Monsieur : je lance la routine de rangement.", outil: "routine", args: { declencheur: "range mes cours" } };
  }
  const m = /^(?:lance|execute|exécute|démarre|demarre|joue)\s+(?:ma|la|le)\s+routine\s+(?:du\s+|de\s+|des\s+)?(.+)$/i.exec(nettoyer(texte));
  if (m) {
    const nom = m[1].trim();
    return { type: "local", reponse: "Je lance votre routine " + nom + ", Monsieur.", outil: "routine", args: { declencheur: nom } };
  }
  if (/^(?:montre(?:-moi)?|affiche|liste|quelles?\s+routines|quels?\s+sont\s+mes\s+routines|mes\s+routines)\b/.test(t) || /\b(?:montre|affiche|liste)[- ]moi\s+mes\s+routines\b/.test(t)) {
    return { type: "local", reponse: "Voici vos routines, Monsieur. Ouvrez Mon espace pour les modifier ou en créer une.", outil: "routine", args: { action: "lister" } };
  }
  if (/^(?:supprime|efface|enleve|enlève)\s+(?:la\s+|ma\s+)?routine\s+(?:du\s+|de\s+|des\s+)?(.+)$/i.exec(nettoyer(texte))) {
    const nom = /^(?:supprime|efface|enleve|enlève)\s+(?:la\s+|ma\s+)?routine\s+(?:du\s+|de\s+|des\s+)?(.+)$/i.exec(nettoyer(texte))[1].trim();
    return { type: "local", reponse: "Je supprime la routine " + nom + ", Monsieur.", outil: "routine", args: { action: "supprimer", nom } };
  }
  return null;
}

/* ---------- Point d'entree ---------- */

export function routeurInstant(texte, options = {}) {
  const brut = String(texte || "").trim();
  if (!brut) return null;
  if (estInjection(brut)) return refusInjection();
  const maintenant = options.maintenant instanceof Date ? options.maintenant : new Date();
  const t = nettoyer(brut);

  const rHeure = routeHeureDate(t, maintenant);
  if (rHeure) return rHeure;

  const rRoutine = routeRoutine(t);
  if (rRoutine) return rRoutine;

  const rPolitesse = routePolitesse(t);
  if (rPolitesse) return rPolitesse;

  const rMinuteur = routeMinuteur(t, maintenant);
  if (rMinuteur) return rMinuteur;

  const rPC = routePC(t);
  if (rPC) return rPC;

  const rSite = routeSite(t);
  if (rSite) return rSite;

  const rCalcul = routeCalcul(t);
  if (rCalcul) return rCalcul;

  // Calculs, conversions, jours feries, dates, hasard : deja dans competences.js.
  try {
    const calcul = competences.resoudreCalcul(t);
    if (calcul) return { type: "local", reponse: calcul, outil: "calcul", args: { local: true } };
    const conversion = competences.resoudreConversion(t);
    if (conversion) return { type: "local", reponse: conversion, outil: "conversion", args: { local: true } };
    const feries = competences.resoudreFeries(t, maintenant);
    if (feries) return { type: "local", reponse: feries, outil: "feries", args: { local: true } };
    const dateSimple = competences.resoudreDate(t, maintenant);
    if (dateSimple) return { type: "local", reponse: dateSimple, outil: "date", args: { local: true } };
    const hasard = competences.resoudreHasard(t);
    if (hasard) return { type: "local", reponse: hasard, outil: "hasard", args: { local: true } };
  } catch (e) { /* on laisse le modele repondre */ }

  return null;
}

// Deuxieme etage du routeur (P0.5) : choisit le moteur adapte a la demande.
// local = reponse instantanee ; flash-lite = conversation ; flash = question
// de fond ou recherche ; claude = code et taches longues sur le PC.
export function routeurModele(texte, o = {}) {
  const t = sansAccents(String(texte || ""));
  if (o.local) return "local";
  // Les revisions restent sur Gemini (fiches et exercices prepares par matiere).
  if (o.revisions) return "flash";
  // Taches de developpement : Claude Code sur le PC. Pas de mots trop larges
  // (« programme », « fonction », « bibliotheque ») qui attrapent le quotidien.
  if (/\b(?:code|script|python|javascript|typescript|html|css|react|node|sql|bug|stack\s*trace|refactor|commit|github|regex|algorithme|algo|compile|framework)\b/.test(t)) return "claude";
  // Demande longue ou multi-etapes : un modele plus fort vaut l'attente.
  if (t.length > 180) return "claude";
  // Marqueurs de raisonnement, d'analyse ou de redaction approfondie.
  const fort = /\b(?:resous|resoudre|demontre|demonstration|deduis|raisonne|raisonnement|approfondi|approfondie|en\s+detail|etape\s+par\s+etape|pas\s+a\s+pas|plan\s+detaille|dissertation|argumente|corrige|correction|optimise|optimiser|strategie|aide\s*-?\s*moi\s+a|comment\s+faire\s+pour|comment\s+resoudre|qu\s*'?est[- ]ce\s+que\s+tu\s+penses|que\s+penses\s+tu|expose|introduction|probleme\s+de|exercice\s+de|devoir\s+de|philosophie|mathematiques|equation|integrale|derivee|physique|chimie|svt|brevet|bac)\b/.test(t);
  const analyse = /\banalyse(?:r)?\s+(?:ce|cet|cette|le|la|les|un|une|mon|ma|mes|ton|ta|tes|son|sa|ses|des|du)\s+(?:texte|document|situation|probleme|dossier|article|oeuvre|livre|film|sujet|donnees|resultat|resultats|phrase|extrait)\b/.test(t);
  const redige = /\bredige(?:r)?\s+(?:(?:un|une|mon|ma|mes|des|le|la)\s+)?(?:dissertation|essai|texte|article|lettre|discours|rapport|expose|introduction|conclusion|paragraphe|argumentation)\b/.test(t);
  if (fort || analyse || redige) return "claude";
  // Mode Questions : developpement normal sur Gemini, sauf demande complexe ci-dessus.
  if (o.riche) return "flash";
  if (/\b(?:cherche|recherche|actualite|prix|combien\s+coute|compare|comparaison|pourquoi|comment|explique|difference|redige|introduction|expose)\b/.test(t)) return "flash";
  return "flash-lite";
}

export default { routeurInstant, routeurModele, estInjection, refusInjection, heureVille };
