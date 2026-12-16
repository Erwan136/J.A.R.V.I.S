/* ============================================================
   COMPETENCES DE JARVIS
   Ce que JARVIS sait faire tout de suite, sans modele :
     - calculs exacts (calculatrice) ;
     - conversions d'unites et de temperatures ;
     - jours feries, jour de la semaine et compte a rebours d'une date ;
     - hasard : pile ou face, des, tirage au sort, nombre aleatoire ;
     - rappels (« rappelle-moi dans 10 minutes de ... ») ;
     - coup d'oeil sur la journee (taches + rendez-vous).
   Et les demandes de texte (traduction, correction, resume,
   reecriture) : detectees ici, traitees par un appel modele direct
   et court, sans tout le contexte ni les outils de la conversation.
   ============================================================ */

function normaliser(texte) {
  return String(texte || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function formaterNombre(x) {
  if (!Number.isFinite(x)) return "";
  if (x !== 0 && Math.abs(x) < 1e-6) return String(x).replace(".", ",");
  const arrondi = Number(x.toFixed(6));
  const brut = String(arrondi);
  if (/e/i.test(brut)) return brut.replace(".", ",");
  const morceaux = brut.split(".");
  const entier = morceaux[0].replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return morceaux.length > 1 ? entier + "," + morceaux[1] : entier;
}

/* ---------- calculatrice ---------- */

function evaluerExpression(expr) {
  const e = String(expr || "");
  let i = 0;

  function primaire() {
    if (e[i] === "(") {
      i++;
      const v = somme();
      if (e[i] !== ")") throw new Error("parenthese");
      i++;
      return v;
    }
    if (e.slice(i, i + 5) === "sqrt(") {
      i += 5;
      const v = somme();
      if (e[i] !== ")") throw new Error("parenthese");
      i++;
      if (v < 0) throw new Error("racine negative");
      return Math.sqrt(v);
    }
    const m = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(e.slice(i));
    if (!m) throw new Error("nombre attendu");
    i += m[0].length;
    return Number(m[0]);
  }
  function puissance() {
    const base = primaire();
    if (e[i] === "^") {
      i++;
      return Math.pow(base, facteur());
    }
    return base;
  }
  function facteur() {
    if (e[i] === "+") { i++; return facteur(); }
    if (e[i] === "-") { i++; return -facteur(); }
    return puissance();
  }
  function terme() {
    let v = facteur();
    while (e[i] === "*" || e[i] === "/") {
      const op = e[i++];
      const d = facteur();
      if (op === "/" && d === 0) throw new Error("division par zero");
      v = op === "*" ? v * d : v / d;
    }
    return v;
  }
  function somme() {
    let v = terme();
    while (e[i] === "+" || e[i] === "-") {
      const op = e[i++];
      const d = terme();
      v = op === "+" ? v + d : v - d;
    }
    return v;
  }

  const total = somme();
  if (i !== e.length) throw new Error("reste");
  if (!Number.isFinite(total)) throw new Error("infini");
  return total;
}

// Renvoie « Ça fait 391, Monsieur. » ou "" si la phrase n'est pas un calcul.
export function resoudreCalcul(entree) {
  const brut = String(entree || "").trim();
  if (!brut || brut.length > 220) return "";
  let t = normaliser(brut).replace(/\s+/g, " ").trim();
  t = t.replace(/^(?:(?:bonjour|bonsoir|salut|coucou|hello|hey|ok|alors|eh|he|dis|bon)\b[\s,]*)+/i, "");
  t = t.replace(/^(?:jarvis|buffy)\b[\s,]*/i, "");
  t = t.replace(/^(?:(?:s'?il te plait|stp|svp)\s+)+/i, "");

  let explicite = false;
  const verbes = [
    /^(?:calcule|calculer|calculez|resous|resoudre|evalue|evaluer)\b[\s:,=-]*/,
    /^(?:combien\s+(?:font|fait|ca fait|sa fait|vaut|est ce que (?:font|fait))|ca fait combien|c'est combien|resultat de|le resultat de|quel est le resultat de)\b[\s:,=-]*/,
  ];
  for (let n = 0; n < 2; n++) {
    for (const re of verbes) {
      if (re.test(t)) { t = t.replace(re, ""); explicite = true; break; }
    }
  }
  t = t.replace(/\s+(?:merci|stp|svp|jarvis|buffy)$/i, "").replace(/[?!.]+$/g, "").trim();
  if (!t) return "";
  if (/(?:^|\s)(?:de|du|des|mon|ma|mes|le|la|les|un|une)\s+(?:billes?|bonbons?|cartes?|euros?|ans?|jours?|heures?|minutes?)\b/.test(t)) return "";

  // « 48 / 6 » avec des espaces, ou un verbe, est une division, pas une date.
  const divisionEspaced = /\d\s+\/\s*\d|\d\s*\/\s+\d/.test(t) || /\bdivise/.test(t);
  let e = t;
  // « 15 % de 80 », « 20 pour cent de 250 »
  e = e.replace(/(\d+(?:[.,]\d+)?)\s*(?:%|pour\s*cent|pourcent)\s*(?:de|du|des|d')\s*/g, "($1/100)*");
  // « racine carrée de 144 », « √144 »
  e = e.replace(/\bracine\s+(?:carree\s+)?(?:de\s+)?(\d+(?:[.,]\d+)?|\([^)]+\))/g, "sqrt($1)");
  e = e.replace(/√\s*(\d+(?:[.,]\d+)?|\([^)]+\))/g, "sqrt($1)");
  e = e.replace(/\bplus\b/g, "+")
    .replace(/\bmoins\b/g, "-")
    .replace(/\b(?:fois|multiplie\s+par|multiplier\s+par)\b/g, "*")
    .replace(/\b(?:divise\s+par|diviser\s+par|divisee?\s+par)\b/g, "/")
    .replace(/\bau\s+carre\b/g, "^2")
    .replace(/\bau\s+cube\b/g, "^3")
    .replace(/\bpuissance\b/g, "^");
  e = e.replace(/×/g, "*").replace(/÷/g, "/").replace(/[−–—]/g, "-");
  e = e.replace(/(\d),(?=\d)/g, "$1.");
  // « 100 moins 20 % » : la remise porte sur le nombre de gauche.
  e = e.replace(/(\d+(?:\.\d+)?)\s*([+\-])\s*(\d+(?:\.\d+)?)\s*%/g, (m, base, op, pct) => "(" + base + op + "(" + base + "*" + pct + "/100))");
  e = e.replace(/(\d+(?:\.\d+)?)\s*%/g, "($1/100)");
  e = e.replace(/(\d|\))\s*x\s*(\d|\()/g, "$1*$2");
  e = e.replace(/\s+/g, "");
  if (!e || e.length > 160) return "";
  // Sans verbe ni espaces, « 12/05 » ou « 2026/12/16 » est une date, pas une division.
  if (!explicite && !divisionEspaced && /^\d{1,4}\/\d{1,2}(?:\/\d{1,4})?$/.test(e)) return "";
  // Il ne doit rester que des chiffres, operateurs et sqrt(...).
  if (/[^0-9+\-*/^().a-z]/.test(e)) return "";
  if (/[a-z]/.test(e.replace(/sqrt\(/g, "("))) return "";
  if (!/[+\-*/^]|sqrt\(/.test(e)) return "";
  let valeur;
  try {
    valeur = evaluerExpression(e);
  } catch (err) {
    return "";
  }
  const texte = formaterNombre(valeur);
  if (!texte) return "";
  return "Ça fait " + texte + ", Monsieur.";
}

/* ---------- conversions ---------- */

// [categorie, facteur vers l'unite de base, alias...]
const UNITES = [
  ["longueur", 0.001, "mm", "millimetre", "millimetres"],
  ["longueur", 0.01, "cm", "centimetre", "centimetres"],
  ["longueur", 0.1, "dm", "decimetre", "decimetres"],
  ["longueur", 1, "m", "metre", "metres"],
  ["longueur", 1000, "km", "kilometre", "kilometres"],
  ["longueur", 0.0254, "pouce", "pouces", "inch", "inches"],
  ["longueur", 0.3048, "pied", "pieds", "foot", "feet"],
  ["longueur", 0.9144, "yard", "yards"],
  ["longueur", 1609.344, "mile", "miles"],
  ["longueur", 1852, "mille marin", "milles marins", "mille nautique", "milles nautiques"],
  ["masse", 0.000001, "mg", "milligramme", "milligrammes"],
  ["masse", 0.001, "g", "gramme", "grammes"],
  ["masse", 1, "kg", "kilo", "kilos", "kilogramme", "kilogrammes"],
  ["masse", 1000, "tonne", "tonnes"],
  ["masse", 0.45359237, "livre", "livres", "lb", "lbs", "pound", "pounds"],
  ["masse", 0.028349523125, "once", "onces", "oz"],
  ["volume", 0.001, "ml", "millilitre", "millilitres"],
  ["volume", 0.01, "cl", "centilitre", "centilitres"],
  ["volume", 1, "l", "litre", "litres"],
  ["volume", 1000, "m3"],
  ["volume", 3.785411784, "gallon", "gallons"],
  ["duree", 1, "s", "seconde", "secondes", "sec"],
  ["duree", 60, "min", "minute", "minutes"],
  ["duree", 3600, "h", "heure", "heures"],
  ["duree", 86400, "jour", "jours"],
  ["duree", 604800, "semaine", "semaines"],
  ["vitesse", 1, "m/s"],
  ["vitesse", 0.2777777778, "km/h", "kmh"],
  ["vitesse", 0.5144444444, "noeud", "noeuds"],
  ["vitesse", 0.44704, "mph"],
  ["donnees", 1024, "ko", "kio"],
  ["donnees", 1048576, "mo", "mio"],
  ["donnees", 1073741824, "go", "gio"],
  ["donnees", 1099511627776, "to", "tio"],
];

function trouverUnite(token) {
  const t = String(token || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\./g, "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  for (const ligne of UNITES) {
    if (ligne.slice(2).indexOf(t) >= 0) return { categorie: ligne[0], facteur: ligne[1], affichage: ligne[2] };
  }
  return null;
}

function convertirTemperature(valeur, de, vers) {
  const versC = (v, u) => (u === "f" ? (v - 32) * 5 / 9 : u === "k" ? v - 273.15 : v);
  const depuisC = (v, u) => (u === "f" ? v * 9 / 5 + 32 : u === "k" ? v + 273.15 : v);
  return depuisC(versC(valeur, de), vers);
}

export function resoudreConversion(entree) {
  const brut = String(entree || "").trim();
  if (!brut || brut.length > 160) return "";
  let t = brut.replace(/³/g, "3").replace(/²/g, "2").replace(/\s+/g, " ").trim();
  t = t.replace(/^(?:(?:bonjour|bonsoir|salut|coucou|hello|hey|ok|alors|eh|he|dis)\b[\s,]*)+/i, "");
  t = t.replace(/^(?:jarvis|buffy)\b[\s,]*/i, "");
  t = t.replace(/^(?:(?:convertis|convertir|convertis-moi|convertir-moi|change|transformer|transforme|passe|combien\s+(?:font|fait|y a-t-il de|y a t il de))\s*)+/i, "")
    .replace(/[?!.]+$/g, "").trim();
  const m = /^(-?\d+(?:[.,]\d+)?)\s*(?:°\s*)?([a-zà-ÿ°/][a-zà-ÿ°/0-9 ]*?)\s+(?:en|vers|=|->)\s+(?:°\s*)?([a-zà-ÿ°/][a-zà-ÿ°/0-9 ]*?)$/i.exec(t);
  if (!m) return "";
  const valeur = Number(m[1].replace(",", "."));
  if (!Number.isFinite(valeur)) return "";
  const de = m[2].replace(/\s+/g, " ").trim();
  const vers = m[3].replace(/\s+/g, " ").trim();
  const deNorm = normaliser(de).replace(/\s+/g, " ").trim();
  const versNorm = normaliser(vers).replace(/\s+/g, " ").trim();
  const temp = (u) => {
    if (/^(?:°?\s*c|degres?\s*celsius|celsius|degres?|°c)$/.test(u)) return "c";
    if (/^(?:°?\s*f|degres?\s*fahrenheit|fahrenheit|°f)$/.test(u)) return "f";
    if (/^(?:k|kelvin|kelvins)$/.test(u)) return "k";
    return "";
  };
  const td = temp(deNorm);
  const tv = temp(versNorm);
  if (td && tv) {
    if (td === tv) return "";
    const res = convertirTemperature(valeur, td, tv);
    const symbole = { c: "°C", f: "°F", k: "K" };
    return formaterNombre(valeur) + " " + symbole[td] + " font " + formaterNombre(Number(res.toFixed(2))) + " " + symbole[tv] + ", Monsieur.";
  }
  const ud = trouverUnite(deNorm);
  const uv = trouverUnite(versNorm);
  if (!ud || !uv || ud.categorie !== uv.categorie) return "";
  const res = valeur * ud.facteur / uv.facteur;
  return formaterNombre(valeur) + " " + de + " font " + formaterNombre(Number(res.toPrecision(5))) + " " + vers + ", Monsieur.";
}

/* ---------- rappels ---------- */

const NOMBRES_MOTS = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9,
  dix: 10, onze: 11, douze: 12, quinze: 15, vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60,
};

function partsParis(date) {
  const morceaux = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(date);
  const d = {};
  for (const p of morceaux) d[p.type] = p.value;
  return { annee: Number(d.year), mois: Number(d.month), jour: Number(d.day), heure: Number(d.hour) % 24, minute: Number(d.minute) };
}

function decalageParis(date) {
  const p = partsParis(date);
  const mur = Date.UTC(p.annee, p.mois - 1, p.jour, p.heure, p.minute);
  return Math.round((mur - date.getTime()) / 60000);
}

// Date UTC correspondant a une heure murale de Paris (aujourd'hui, demain ou apres-demain).
function dateParisProchaine(heure, minute, maintenant, plusJour) {
  const p = partsParis(maintenant);
  const decalage = decalageParis(maintenant);
  const base = plusJour || 0;
  for (const plus of [base, base + 1]) {
    const cible = new Date(Date.UTC(p.annee, p.mois - 1, p.jour + plus, heure, minute) - decalage * 60000);
    if (cible.getTime() > maintenant.getTime() + 20000) return cible;
  }
  return null;
}

// Renvoie { minutes, cible, titre } ou null.
export function detecterRappel(entree, maintenant) {
  const texte = String(entree || "").trim();
  if (!texte || texte.length > 240) return null;
  const now = maintenant instanceof Date ? maintenant : new Date();
  const t = normaliser(texte);
  // Seul « rappelle-moi » (adresse a JARVIS) compte : « rappelle-toi »,
  // « ça me rappelle » ou « préviens-le » ne sont pas des demandes de rappel.
  const declencheur = /\b(fais[ -]?moi penser a|pense a me rappeler|rappelle[ -]?moi|previens[ -]?moi|avertis[ -]?moi)\b/.exec(t);
  if (!declencheur) return null;

  let spanJour = null;
  let plusJour = 0;
  const mApresDemain = /\bapres[ -]?demain\b/.exec(t);
  const mDemain = mApresDemain ? null : /\bdemain\b/.exec(t);
  if (mApresDemain) { plusJour = 2; spanJour = mApresDemain; }
  else if (mDemain) { plusJour = 1; spanJour = mDemain; }

  let spanTemps = null;
  let minutes = 0;
  let cible = null;
  const mHMin = /\bdans\s+(\d{1,2})\s*h\s*(\d{2})\b/.exec(t);
  const mRelative = /\bdans\s+([a-z0-9]+)\s*(secondes?|secs?|minutes?|min|heures?|h)\b/.exec(t);
  const mDemi = /\bdans\s+(?:une\s+)?demi[ -]heure\b/.exec(t);
  const mQuart = /\bdans\s+(?:un\s+)?quart d'heure\b/.exec(t);
  if (mDemi) { minutes = 30; spanTemps = mDemi[0]; }
  else if (mQuart) { minutes = 15; spanTemps = mQuart[0]; }
  else if (mHMin) {
    const h = Number(mHMin[1]);
    const mi = Number(mHMin[2]);
    if (h > 23 || mi > 59) return null;
    minutes = h * 60 + mi;
    spanTemps = mHMin[0];
  }
  else if (mRelative) {
    const brut = mRelative[1];
    const n = /^\d{1,3}$/.test(brut) ? Number(brut) : (NOMBRES_MOTS[brut] || 0);
    if (n > 0) {
      const u = mRelative[2];
      if (/^s/.test(u)) minutes = Math.max(1, Math.ceil(n / 60));
      else if (/^h/.test(u)) minutes = n * 60;
      else minutes = n;
      spanTemps = mRelative[0];
    }
  }
  if (minutes > 0) {
    if (minutes > 1440) return null;
    cible = new Date(now.getTime() + minutes * 60000);
  } else {
    const mH = /\b(?:a|pour)\s+(\d{1,2})\s*h\s*(\d{0,2})\b/.exec(t);
    if (!mH) return null;
    const h = Number(mH[1]);
    const mi = Number(mH[2] || 0);
    if (h > 23 || mi > 59) return null;
    cible = dateParisProchaine(h, mi, now, plusJour);
    if (!cible) return null;
    minutes = Math.max(1, Math.round((cible.getTime() - now.getTime()) / 60000));
    spanTemps = mH[0];
  }
  if (!cible || !spanTemps) return null;

  // Titre : on retire le declencheur, le jour et l'heure de la phrase.
  const spans = [];
  for (const m of [declencheur, { index: t.indexOf(spanTemps), 0: spanTemps }, spanJour]) {
    if (m && m.index >= 0) spans.push([m.index, m.index + m[0].length]);
  }
  spans.sort((a, b) => b[0] - a[0]);
  let titre = texte;
  for (const [debut, fin] of spans) titre = titre.slice(0, debut) + " " + titre.slice(fin);
  titre = titre.replace(/\s+/g, " ").replace(/^[\s,;:.!?\-–—]+|[\s,;:.!?\-–—]+$/g, "")
    .replace(/^(?:(?:de|du|que|à|a)\s+|(?:qu|d)['’]\s*)+/i, "")
    .replace(/\s+(?:s'?il te pla[iî]t|stp|svp|merci)$/i, "")
    .trim();
  if (titre.length > 140) titre = titre.slice(0, 140).trim();
  if (!titre || /^(?:de|a)?\s*$/i.test(titre)) titre = "Rappel";
  return { minutes, cible, titre, jour: jourParisDate(cible), heure: heureParisHHMM(cible) };
}

export function reponseRappel(rappel) {
  const heure = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(rappel.cible).replace(":", " h ");
  return "C'est noté, Monsieur. Rappel à " + heure + " : " + rappel.titre + ".";
}

/* ---------- ma journee (lecture locale de l'espace) ---------- */

function jourParisDate(d) {
  return new Intl.DateTimeFormat("fr-CA", {
    timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(d);
}

function heureParisHHMM(d) {
  const p = partsParis(d);
  return String(p.heure).padStart(2, "0") + ":" + String(p.minute).padStart(2, "0");
}

export function estDemandeJournee(entree) {
  let t = normaliser(entree).replace(/[?!.,;'’\-]/g, " ").replace(/\s+/g, " ").trim();
  t = t.replace(/^(?:(?:eh|he|dis)\s+)?(?:jarvis|buffy)\b[\s,]*/i, "").replace(/^(?:s'?il te plait|stp|svp)\s+/i, "");
  if (!t || t.length > 80) return false;
  if (/\b(?:organise|planifie|prepare|remplis|construis)\b/.test(t)) return false;
  if (/^(?:(?:c est quoi|qu est ce que j ai|qu est ce que je dois faire|j ai quoi|je dois faire quoi|qu est ce que j ai a faire|qu est ce que je dois faire|montre moi|montre|donne moi|donne|fais le point sur|resume|rappelle moi)\s+)?(?:ma|mon)\s+(?:journee|programme|planning|agenda du jour|emploi du temps|to do|todo)(?:\s+(?:d aujourd hui|du jour|aujourd hui))?$/.test(t)) return true;
  if (/^(?:qu est ce que j ai|qu est ce que je dois faire|j ai quoi|je dois faire quoi|c est quoi)(?:\s+a faire)?\s+(?:aujourd hui|ce matin|cet apres midi|ce soir)$/.test(t)) return true;
  if (/^(?:qu est ce que j ai a faire|qu est ce que je dois faire|j ai quoi a faire)$/.test(t)) return true;
  if (/^(?:qu est ce que j ai|j ai quoi|qu est ce que j ai de|j ai de|qu est ce que j ai a|j ai a|c est quoi)\s+(?:de\s+)?prevu\s+(?:aujourd hui|ce matin|cet apres midi|ce soir)$/.test(t)) return true;
  if (/^(?:mes|les)\s+taches\s+(?:d aujourd hui|du jour|aujourd hui)$/.test(t)) return true;
  if (/^(?:montre moi|montre|donne moi|donne|liste)\s+mes\s+taches$/.test(t)) return true;
  return false;
}

function heureCourte(h) {
  const s = String(h || "").trim();
  if (!/^\d{2}:\d{2}$/.test(s)) return s;
  const [hh, mm] = s.split(":");
  return mm === "00" ? (Number(hh) + " h") : (Number(hh) + " h " + mm);
}

// taches : liste espace_taches ; agenda : texte brut de agenda(tok, 1) ; maintenant : Date.
export function formaterJournee(lignes, maintenant) {
  if (!lignes || !Array.isArray(lignes.taches)) return "";
  const now = maintenant instanceof Date ? maintenant : new Date();
  const today = jourParisDate(now);
  const taches = lignes.taches.filter((t) => t && !Number(t.fait));
  const duJour = taches.filter((t) => t.jour === today)
    .sort((a, b) => String(a.heure || "99:99").localeCompare(String(b.heure || "99:99")) || (Number(b.priorite) || 0) - (Number(a.priorite) || 0));
  const enRetard = taches.filter((t) => t.jour && t.jour < today)
    .sort((a, b) => String(a.jour).localeCompare(String(b.jour)));
  const sansDate = taches.filter((t) => !t.jour);
  const resumes = duJour.map((t) => String(t.titre || "").slice(0, 70).trim() + (t.heure ? " à " + heureCourte(t.heure) : "")).filter(Boolean);
  const evenements = [];
  for (const ligne of String((lignes && lignes.agenda) || "").split("\n")) {
    const m = /^-\s*(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?\s*:\s*(.+)$/.exec(ligne.trim());
    if (!m || m[1] !== today) continue;
    const titreEv = String(m[4] || "").slice(0, 60).trim();
    evenements.push(m[2] ? heureCourte(m[2] + ":" + m[3]) + " " + titreEv : titreEv + " (toute la journée)");
  }
  if (!resumes.length && !evenements.length && !enRetard.length) {
    return "Rien de prévu aujourd'hui, Monsieur." + (sansDate.length ? " Il reste " + sansDate.length + " tâche(s) sans date." : "");
  }
  const bouts = [];
  if (evenements.length) bouts.push("Rendez-vous : " + evenements.slice(0, 4).join(", ") + ".");
  if (resumes.length) {
    const visibles = resumes.slice(0, 5);
    bouts.push("À faire : " + visibles.join(" ; ") + (resumes.length > visibles.length ? " ; et " + (resumes.length - visibles.length) + " autres" : "") + ".");
  }
  if (enRetard.length) {
    bouts.push("En retard : " + enRetard.slice(0, 3).map((t) => String(t.titre || "").slice(0, 60)).join(" ; ") + ".");
  }
  return "Aujourd'hui, Monsieur : " + bouts.join(" ");
}

/* ---------- demandes de texte (traduction, correction, resume, reecriture) ---------- */

const LANGUES = [
  ["anglais", ["anglais", "english"]],
  ["français", ["francais"]],
  ["espagnol", ["espagnol", "espagnole"]],
  ["allemand", ["allemand", "allemande"]],
  ["italien", ["italien"]],
  ["portugais", ["portugais"]],
  ["néerlandais", ["neerlandais", "hollandais"]],
  ["russe", ["russe"]],
  ["arabe", ["arabe"]],
  ["chinois", ["chinois", "mandarin"]],
  ["japonais", ["japonais"]],
  ["coréen", ["coreen"]],
  ["latin", ["latin"]],
  ["grec", ["grec"]],
  ["polonais", ["polonais"]],
  ["turc", ["turc"]],
  ["suédois", ["suedois"]],
  ["breton", ["breton"]],
];

function trouverLangue(texteNormalise) {
  for (const [nom, alias] of LANGUES) {
    for (const a of alias) {
      const re = new RegExp("\\b" + a + "\\b", "i");
      const m = re.exec(texteNormalise);
      if (m) return { langue: nom, index: m.index, longueur: m[0].length };
    }
  }
  return null;
}

function payloadEntreGuillemets(texte) {
  const m = /[«“"](.{1,6000}?)[»”"]/.exec(texte);
  if (m) return { contenu: m[1].trim(), debut: m.index, fin: m.index + m[0].length };
  return null;
}

function referenceSansContenu(payload) {
  const p = normaliser(String(payload || "")).replace(/[?!.,;'’]/g, " ").replace(/\s+/g, " ").trim();
  if (!p) return true;
  return /^(?:ca|cela|ceci|moi|le|la|les|ce texte|le texte|un texte|ce message|le message|cette phrase|la phrase|une phrase|ce mot|le mot|les mots|un mot|cette expression|l expression|mon texte|mon message|ce que j ai copie|ce que j ai colle|le presse papiers?|ma page|ce document|ce paragraphe|ce cours|ce passage|ce mail|mon mail|vite|bien|correctement|mot pour mot)$/.test(p);
}

function nettoyerPayload(p) {
  return String(p || "").trim().replace(/^[«“"']\s*/, "").replace(/\s*[»”"']+$/, "")
    .replace(/^[:\-–—]\s*/, "").trim();
}

function detecterTraduction(texte, t) {
  const trigger = /\b(?:tradui(?:s|re|sez|t|sons)|traduction|comment (?:dit[- ]?on|se dit|dire))\b/.exec(t);
  if (!trigger) return null;
  const idxDeuxPoints = texte.indexOf(":");
  const prefixe = idxDeuxPoints >= 0 ? texte.slice(0, idxDeuxPoints) : texte;
  const prefixeNorm = normaliser(prefixe);
  let langue = idxDeuxPoints >= 0 ? trouverLangue(prefixeNorm) : null;
  let cible = null;
  if (idxDeuxPoints < 0) {
    // « en anglais », « vers l'espagnol » : la langue visee est celle qui suit.
    const reCible = /\b(?:en|vers|dans)\s+(?:le\s+|la\s+|l['’])?([a-z]+)/.exec(t);
    if (reCible) cible = trouverLangue(reCible[1]);
    if (!cible) cible = trouverLangue(t);
  }
  if (!langue && cible) langue = cible;
  if (!langue) return null;
  let payload = "";
  if (idxDeuxPoints >= 0) {
    payload = texte.slice(idxDeuxPoints + 1);
  } else {
    const guillemets = payloadEntreGuillemets(texte);
    if (guillemets && guillemets.debut > trigger.index) {
      payload = guillemets.contenu;
    } else if (/comment (?:dit[- ]?on|se dit|dire)/.test(t)) {
      const apres = /(?:dit[- ]?on|se dit|dire)\s+(.+?)\s+(?:en|vers|dans)\b/i.exec(texte);
      if (apres) payload = apres[1];
    } else {
      const apresVerbe = /(?:tradui(?:s|re|sez)|traduction(?:\s+de)?)\s*(.+)$/i.exec(texte);
      if (apresVerbe) {
        const reste = apresVerbe[1];
        const coupe = /\s+(?:en|vers|dans)\s+/i.exec(reste);
        payload = (coupe ? reste.slice(0, coupe.index) : "").replace(/^[-–—\s]*/i, "")
          .replace(/^(?:moi\s+|de\s+|la phrase\s+|le mot\s+|les mots\s+|ce mot\s+)/i, "");
      }
    }
  }
  payload = nettoyerPayload(payload);
  if (referenceSansContenu(payload) || payload.length > 8000) return null;
  return { type: "traduction", langue: langue.langue, texte: payload };
}

function detecterCorrection(texte, t) {
  if (!/\b(?:corrige|corriger|corrigez|correction|relis|relire|relisez)\b/.test(t)) return null;
  const scolaire = /\b(?:exercices?|devoirs?|controles?|interros?|interrogations?|equations?|calculs?|problemes?|qcm|dissertations?|redactions?|copies?|reponses?|enonces?)\b/.test(t);
  const ortho = /\b(?:orthographe|fautes?|grammaire|ponctuation)\b/.test(t);
  if (scolaire && !ortho) return null;
  let payload = "";
  let delimite = false;
  const idx = texte.indexOf(":");
  const guillemets = payloadEntreGuillemets(texte);
  if (idx >= 0) {
    payload = texte.slice(idx + 1);
    delimite = true;
  } else if (guillemets) {
    payload = guillemets.contenu;
    delimite = true;
  } else {
    const m = /(?:corrige|corriger|relis|relire)\s+(?:les fautes d(?:e|')\s*)?(?:ce texte|ce message|cette phrase|ce paragraphe|cette lettre|ce mail|mon texte|mon message|ma phrase)\s*[,:;\-]?\s*(.+)$/i.exec(texte);
    if (m) payload = m[1];
  }
  if (!ortho && !/^\s*(?:corrige|corriger|relis|relire)\s+(?:ce|mon|cette|le|la|les|l['’])\s*(?:texte|message|phrase|paragraphe|lettre|mail)/i.test(texte) && idx < 0 && !guillemets) return null;
  payload = nettoyerPayload(payload);
  if (referenceSansContenu(payload) || payload.length < 4) return null;
  // Un calcul n'est pas une faute d'orthographe.
  if (/^[\d\s+\-*/=^().,]+$/.test(payload) && /[=+\-*/^]/.test(payload)) return null;
  // « corrige ce texte s'il te plaît », « ... pour qu'il soit plus poli » :
  // le reste de la phrase est une consigne, pas le texte a corriger.
  if (!delimite && /^(?:s['’]?il|s\s+il|si\s+il|stp|svp|s['’]?il\s+te\s+pla[iî]t|pour\s+|et\s+|afin\s+|merci|dis[- ]moi|peux[- ]tu|tu\s+peux|en\s+\d|plus\s+|moins\s+|vite)\b/i.test(payload)) return null;
  return { type: "correction", texte: payload.slice(0, 8000) };
}

function detecterResume(texte, t) {
  const trigger = /\b(?:resume|resumer|resumez|synthetise|synthetiser|en bref|bref resume)\b/.exec(t);
  if (!trigger) return null;
  let payload = "";
  const idx = texte.indexOf(":");
  if (idx >= 0 && idx >= trigger.index) payload = texte.slice(idx + 1);
  else {
    const guillemets = payloadEntreGuillemets(texte);
    if (guillemets && guillemets.debut >= trigger.index) payload = guillemets.contenu;
    else {
      const m = /(?:resume|resumer|synthetise|synthetiser)\s+(?:de\s+|du\s+)?(?:ce texte|ce cours|ce document|ce paragraphe|ce message|ce passage|l['’]article|la page|ce livre|ce chapitre)\s*[,:]?\s*(.+)$/i.exec(texte);
      if (m && m[1].trim().length >= 100) payload = m[1];
    }
  }
  payload = nettoyerPayload(payload);
  if (referenceSansContenu(payload) || payload.length < 60) return null;
  return { type: "resume", texte: payload.slice(0, 12000) };
}

function detecterReecriture(texte, t) {
  const trigger = /\b(?:reecris|reecrire|reecrivez|reformule|reformuler|reformulez)\b/.exec(t);
  if (!trigger) return null;
  const idx = texte.indexOf(":");
  let consigne = "";
  let payload = "";
  if (idx >= trigger.index) {
    consigne = texte.slice(0, idx).trim();
    payload = texte.slice(idx + 1);
  } else {
    const guillemets = payloadEntreGuillemets(texte);
    if (!guillemets || guillemets.debut < trigger.index) return null;
    payload = guillemets.contenu;
    consigne = (texte.slice(0, guillemets.debut) + " " + texte.slice(guillemets.fin)).trim();
  }
  payload = nettoyerPayload(payload);
  if (referenceSansContenu(payload) || payload.length < 4) return null;
  consigne = consigne.replace(/\s+/g, " ").slice(0, 240);
  return { type: "reecriture", texte: payload.slice(0, 8000), consigne };
}

// Renvoie une competence texte a traiter par un appel modele direct, ou null.
export function detecterCompetence(texte) {
  const brut = String(texte || "").trim();
  if (!brut || brut.length > 14000) return null;
  const t = normaliser(brut);
  return detecterTraduction(brut, t) || detecterCorrection(brut, t) || detecterResume(brut, t) || detecterReecriture(brut, t);
}

export function consigneCompetence(comp) {
  if (!comp) return "";
  if (comp.type === "traduction") {
    return "Tu es traducteur professionnel. Traduis en " + comp.langue + " le texte fourni par Monsieur."
      + " Rends uniquement la traduction, sans guillemets, sans préambule et sans explication."
      + " Conserve le sens, le ton et la ponctuation. Si un passage est déjà dans la langue cible, laisse-le tel quel.";
  }
  if (comp.type === "correction") {
    return "Tu es correcteur d'orthographe et de grammaire. Corrige le texte fourni par Monsieur sans changer son sens ni son style."
      + " Rends uniquement le texte corrigé, sans commentaire, sans guillemets et sans liste de fautes."
      + " S'il n'y a rien à corriger, rends le texte tel quel.";
  }
  if (comp.type === "resume") {
    return "Tu es un assistant qui résume. Résume fidèlement le texte fourni par Monsieur, en clair, sans rien inventer."
      + " Vise environ un tiers de la longueur d'origine, en phrases complètes et simples."
      + " Rends uniquement le résumé, sans titre, sans préambule et sans commentaire.";
  }
  if (comp.type === "reecriture") {
    return "Tu réécris le texte fourni par Monsieur en suivant sa consigne : "
      + (comp.consigne || "rends-le plus clair et naturel")
      + ". Rends uniquement le texte réécrit, sans commentaire, sans guillemets et sans explication."
      + " Garde les faits, les noms et les détails.";
  }
  return "";
}

/* ---------- jours fériés (calcul local, sans réseau) ---------- */

function paques(annee) {
  const a = annee % 19;
  const b = Math.floor(annee / 100);
  const c = annee % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mois = Math.floor((h + l - 7 * m + 114) / 31);
  const jour = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(annee, mois - 1, jour));
}

function ajouterJours(date, jours) {
  return new Date(date.getTime() + jours * 86400000);
}

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

function jourSemaine(d) {
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long" }).format(d);
}

const MOIS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

function dateLongue(iso) {
  const [a, m, j] = String(iso).split("-").map(Number);
  return j + (j === 1 ? "er" : "") + " " + MOIS_FR[m - 1] + " " + a;
}

// Jours fériés de métropole, triés par date.
export function joursFeries(annee) {
  const an = Number(annee);
  if (!Number.isInteger(an) || an < 1900 || an > 2200) return [];
  const paq = paques(an);
  const liste = [
    [new Date(Date.UTC(an, 0, 1)), "Jour de l'an"],
    [ajouterJours(paq, 1), "Lundi de Pâques"],
    [new Date(Date.UTC(an, 4, 1)), "Fête du Travail"],
    [new Date(Date.UTC(an, 4, 8)), "Victoire 1945"],
    [ajouterJours(paq, 39), "Ascension"],
    [ajouterJours(paq, 50), "Lundi de Pentecôte"],
    [new Date(Date.UTC(an, 6, 14)), "Fête nationale"],
    [new Date(Date.UTC(an, 7, 15)), "Assomption"],
    [new Date(Date.UTC(an, 10, 1)), "Toussaint"],
    [new Date(Date.UTC(an, 10, 11)), "Armistice 1918"],
    [new Date(Date.UTC(an, 11, 25)), "Noël"],
  ];
  return liste.map(([d, nom]) => ({ date: isoDate(d), nom, jour: jourSemaine(d) }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

const MOIS_NORM = {
  janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6,
  juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12,
};

// t doit être normalisé (sans accents, en minuscules).
function dateDansTexte(t) {
  let m = /\b(\d{1,2})(?:er)?\s+(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?:\s+(\d{4}))?\b/.exec(t);
  if (m) return { jour: Number(m[1]), mois: MOIS_NORM[m[2]], annee: m[3] ? Number(m[3]) : null };
  m = /\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/.exec(t);
  if (m) {
    let annee = m[3] ? Number(m[3]) : null;
    if (annee != null && annee < 100) annee += 2000;
    return { jour: Number(m[1]), mois: Number(m[2]), annee };
  }
  const noms = [
    [/\bnoel\b/, 25, 12, "Noël"],
    [/\b(?:nouvel an|nouvelle annee)\b/, 1, 1, "le Nouvel An"],
    [/\bsaint[- ]?sylvestre\b/, 31, 12, "la Saint-Sylvestre"],
    [/\btoussaint\b/, 1, 11, "la Toussaint"],
    [/\b(?:fete nationale|14 juillet)\b/, 14, 7, "la Fête nationale"],
    [/\bepiphanie\b/, 6, 1, "l'Épiphanie"],
  ];
  for (const [re, jour, mois, nom] of noms) {
    if (re.test(t)) return { jour, mois, annee: null, nom };
  }
  return null;
}

function dateValide(jour, mois, annee) {
  if (!(jour >= 1 && jour <= 31 && mois >= 1 && mois <= 12)) return false;
  const d = new Date(Date.UTC(annee, mois - 1, jour));
  return d.getUTCFullYear() === annee && d.getUTCMonth() === mois - 1 && d.getUTCDate() === jour;
}

function isoTrois(jour, mois, annee) {
  return String(annee).padStart(4, "0") + "-" + String(mois).padStart(2, "0") + "-" + String(jour).padStart(2, "0");
}

// Jours fériés : prochains, liste d'une année, ou une date précise.
export function resoudreFeries(entree, maintenant) {
  const brut = String(entree || "").trim();
  if (!brut || brut.length > 200) return "";
  const t = normaliser(brut).replace(/\s+/g, " ").trim();
  if (!/\bferie(?:s)?\b/.test(t)) return "";
  // Une question d'explication ou de culture generale reste au modele.
  if (/\b(?:pourquoi|explique|expliquer|expliques|histoire|origine|origines|raconte|combien|depuis quand|qui a|comment|definition|signification|c est quoi|qu est ce que|sais tu|connais tu)\b/.test(t)) return "";
  const now = maintenant instanceof Date ? maintenant : new Date();
  const aujourdhui = jourParisDate(now);
  const anneeCourante = Number(aujourdhui.slice(0, 4));
  const date = dateDansTexte(t);

  if (date && !/\b(?:prochain|prochains|quels|quelles|liste|quand)\b/.test(t)) {
    const annee = date.annee || Number((/\b(20\d{2}|21\d{2})\b/.exec(t) || [])[1]) || anneeCourante;
    if (!dateValide(date.jour, date.mois, annee)) return "";
    const iso = isoTrois(date.jour, date.mois, annee);
    const ferie = joursFeries(annee).find((x) => x.date === iso);
    return ferie
      ? "Oui, Monsieur : le " + dateLongue(iso) + " est férié (" + ferie.nom + ")."
      : "Non, Monsieur : le " + dateLongue(iso) + " n'est pas férié.";
  }

  const mAnnee = /\b(?:en|pour|de)\s+(\d{4})\b/.exec(t) || /\b(20\d{2}|21\d{2})\b/.exec(t);
  if (mAnnee && /\b(?:quels|quelles|liste|jours?|donne|sont|connais)\b/.test(t)) {
    const an = Number(mAnnee[1]);
    const liste = joursFeries(an);
    if (!liste.length) return "";
    return "Jours fériés en " + an + " : "
      + liste.map((x) => dateLongue(x.date) + " (" + x.jour + ") " + x.nom).join(" ; ") + ".";
  }

  // Prochains jours fériés : seulement si la question le demande.
  const veutSuivants = /\b(?:prochain|prochains|prochaine|a venir|quand est|quand tombe|quand aura|quand a lieu|c est quand)\b/.test(t);
  if (!veutSuivants) return "";
  let suivants = [];
  for (const an of [anneeCourante, anneeCourante + 1]) {
    suivants = suivants.concat(joursFeries(an).filter((x) => x.date >= aujourdhui));
  }
  suivants = suivants.slice(0, 3);
  if (!suivants.length) return "";
  return "Prochains jours fériés : "
    + suivants.map((x) => dateLongue(x.date) + " (" + x.jour + "), " + x.nom).join(" ; ") + ".";
}

/* ---------- jour d'une date et compte à rebours ---------- */

export function resoudreDate(entree, maintenant) {
  const brut = String(entree || "").trim();
  if (!brut || brut.length > 200) return "";
  const t = normaliser(brut).replace(/\s+/g, " ").trim();
  const date = dateDansTexte(t);
  if (!date) return "";
  const now = maintenant instanceof Date ? maintenant : new Date();
  const aujourdhui = jourParisDate(now);
  const anneeCourante = Number(aujourdhui.slice(0, 4));
  let annee = date.annee || anneeCourante;
  // Sans annee, le 29 fevrier vise la prochaine annee bissextile.
  const prochaineValide = (depart) => {
    for (let an = depart; an <= depart + 8; an++) {
      if (dateValide(date.jour, date.mois, an)) return an;
    }
    return null;
  };
  if (!dateValide(date.jour, date.mois, annee)) {
    if (date.annee) return "";
    const suivante = prochaineValide(annee);
    if (suivante === null) return "";
    annee = suivante;
  }

  const demandeCompte = /\b(?:dans combien de (?:jours|dodos)|combien de (?:jours|dodos) (?:avant|jusqu|reste)|il reste combien de (?:jours|dodos)|combien de jours d ici)\b/.test(t);
  const demandeJour = /\bquel jour\b/.test(t);
  if (!demandeCompte && !demandeJour) return "";

  if (demandeCompte) {
    let cible = isoTrois(date.jour, date.mois, annee);
    if (!date.annee && cible < aujourdhui) {
      const suivante = prochaineValide(annee + 1);
      if (suivante === null) return "";
      annee = suivante;
      cible = isoTrois(date.jour, date.mois, annee);
    }
    const [ja, ma, jj] = aujourdhui.split("-").map(Number);
    const jours = Math.round((Date.UTC(annee, date.mois - 1, date.jour) - Date.UTC(ja, ma - 1, jj)) / 86400000);
    if (jours < 0) return "";
    if (jours === 0) return "C'est aujourd'hui, Monsieur.";
    if (jours === 1) return "C'est demain, Monsieur.";
    const nomDate = date.nom ? date.nom : "le " + dateLongue(cible);
    return "Dans " + jours + " jours, Monsieur (" + nomDate + ").";
  }

  if (!date.annee && isoTrois(date.jour, date.mois, annee) < aujourdhui) {
    const suivante = prochaineValide(annee + 1);
    if (suivante === null) return "";
    annee = suivante;
  }
  const cible = isoTrois(date.jour, date.mois, annee);
  const d = new Date(Date.UTC(annee, date.mois - 1, date.jour));
  return "Le " + dateLongue(cible) + " est un " + jourSemaine(d) + ", Monsieur.";
}

/* ---------- hasard : pile ou face, dés, tirage au sort, nombre ---------- */

function tirage(alea) {
  const x = typeof alea === "function" ? Number(alea()) : Math.random();
  return Number.isFinite(x) ? Math.min(0.999999, Math.max(0, x)) : 0;
}

export function resoudreHasard(entree, alea) {
  const brut = String(entree || "").trim();
  if (!brut || brut.length > 180) return "";
  let t = normaliser(brut).replace(/[.?!;'’]/g, " ").replace(/\s+/g, " ").trim();
  t = t.replace(/^(?:(?:bonjour|bonsoir|salut|coucou|hello|hey|ok|alors|eh|he|dis|bon)\b[\s,]*)+/i, "");
  t = t.replace(/^(?:jarvis|buffy)\b[\s,]*/i, "").replace(/^(?:(?:s'?il te plait|stp|svp)\s+)+/i, "")
    .replace(/\s+(?:merci|stp|svp|jarvis)$/i, "").trim();
  t = t.replace(/^[,\s]+|[,\s]+$/g, "");
  if (!t) return "";

  if (/^(?:(?:fais|fait|on fait|faisons|lance|jette|donne|dis)[ -]?moi\s+)?(?:un\s+)?pile ou face$/.test(t)
    || /^(?:on fait|faisons)\s+(?:un\s+)?pile ou face$/.test(t)) {
    return tirage(alea) < 0.5 ? "Pile, Monsieur." : "Face, Monsieur.";
  }
  if (/^(?:lance|jette|fais tourner|tire)\s+(?:une|la|ma)\s+piece(?:\s+de\s+monnaie)?(?:\s+en l air)?$/.test(t)) {
    return tirage(alea) < 0.5 ? "Pile, Monsieur." : "Face, Monsieur.";
  }

  const md = /\b(?:fais\s+rouler|lance|jette|roule|tire)(?:\s+moi)?\s+(?:(un|une|le|la|deux|trois|quatre|cinq|six|\d+)\s+)?(?:de|des)\b(?:\s*(?:a|avec|de)\s+(\d+)\s*faces?)?\s*$/.exec(t);
  if (md) {
    const mots = { un: 1, une: 1, le: 1, la: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6 };
    const brutN = md[1] ? (/^\d+$/.test(md[1]) ? Number(md[1]) : (mots[md[1]] || 1)) : 1;
    const nb = Math.min(6, Math.max(1, brutN));
    const faces = Math.min(1000, Math.max(2, Number(md[2]) || 6));
    const lancers = [];
    for (let i = 0; i < nb; i++) lancers.push(1 + Math.floor(tirage(alea) * faces));
    const total = lancers.reduce((a, b) => a + b, 0);
    if (nb === 1) return "Le dé fait " + total + ", Monsieur.";
    return "Les " + nb + " dés font " + total + " (" + lancers.join(" + ") + "), Monsieur.";
  }

  const mt = /\b(?:tire au sort|tirage au sort|choisis|choisit|selectionne|tire)\s+(?:parmi|entre)\s+(.+)$/.exec(t);
  if (mt) {
    const options = mt[1].trim().split(/\s*(?:,|\bou\b|\bet\b)\s*/)
      .map((x) => x.trim()).filter((x) => x.length >= 1 && x.length <= 60);
    if (options.length >= 2 && options.length <= 12) {
      const choix = options[Math.floor(tirage(alea) * options.length)];
      return "Je tire au sort : " + choix.charAt(0).toUpperCase() + choix.slice(1) + ", Monsieur.";
    }
    return "";
  }

  const mn = /\b(?:un\s+)?nombre\s+(?:aleatoire|au hasard)\s+entre\s+(-?\d+)\s+et\s+(-?\d+)\b/.exec(t)
    || /\b(?:tire|choisis|donne(?: moi)?)\s+un\s+nombre\s+(?:au hasard|aleatoire)\s+entre\s+(-?\d+)\s+et\s+(-?\d+)\b/.exec(t);
  if (mn) {
    let a = Number(mn[1]);
    let b = Number(mn[2]);
    if (a > b) { const x = a; a = b; b = x; }
    if (b - a > 1000000) return "";
    const valeur = a + Math.floor(tirage(alea) * (b - a + 1));
    return "Nombre tiré au hasard entre " + a + " et " + b + " : " + valeur + ", Monsieur.";
  }
  return "";
}
