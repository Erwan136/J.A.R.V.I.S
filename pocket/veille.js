/* Veille proactive de JARVIS : surveille les nouveaux mails Gmail, repere
   ceux qui comptent (securite du compte, rendez-vous, reponse a une demande,
   facture ou action), puis previent Monsieur dans la conversation, dans
   Mon espace (alertes) et sur Telegram. Aucun mail n'est envoye et aucun
   evenement n'est ajoute a l'agenda sans sa reponse. */

const FRAICHEUR_MS = 180000;
const PREMIER_MAX = 50;
const SCAN_MAX = 50;
const MAX_ALERTES = 3;
const MAX_CANDIDATS = 4;

const PRIORITE = { securite: 0, verification: 1, rendez_vous: 2, suivi: 3, action: 4 };

const MOIS = "janvier|fevrier|février|mars|avril|mai|juin|juillet|aout|août|septembre|octobre|novembre|decembre|décembre";
const JOURS = "lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche";
const HEURE = "\\d{1,2}\\s*[h:]\\s*\\d{0,2}";

export function sansAccents(texte) {
  return String(texte == null ? "" : texte).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function jourParis(d = new Date()) {
  try {
    return new Intl.DateTimeFormat("fr-CA", {
      timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(d instanceof Date ? d : new Date(d));
  } catch (e) {
    return new Date(d).toISOString().slice(0, 10);
  }
}

export function heureParis(d = new Date()) {
  try {
    return new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(d instanceof Date ? d : new Date(d));
  } catch (e) {
    return new Date(d).toISOString().slice(11, 16);
  }
}

const DOMAINES = {
  "google.com": "Google", "google.fr": "Google", "google.co.uk": "Google", "google.de": "Google", "google.es": "Google", "google.it": "Google", "google.be": "Google", "google.ch": "Google", "google.ca": "Google", "gmail.com": "Google", "googlemail.com": "Google",
  "microsoft.com": "Microsoft", "microsoft.fr": "Microsoft", "outlook.com": "Microsoft", "outlook.fr": "Microsoft", "live.com": "Microsoft", "live.fr": "Microsoft", "hotmail.com": "Microsoft", "hotmail.fr": "Microsoft", "office.com": "Microsoft",
  "apple.com": "Apple", "apple.fr": "Apple", "icloud.com": "Apple",
  "paypal.com": "PayPal", "paypal.fr": "PayPal", "paypal.co.uk": "PayPal",
  "amazon.com": "Amazon", "amazon.fr": "Amazon", "amazon.co.uk": "Amazon", "amazon.de": "Amazon",
  "facebook.com": "Meta", "facebookmail.com": "Meta", "meta.com": "Meta",
  "instagram.com": "Instagram", "snapchat.com": "Snapchat", "tiktok.com": "TikTok",
  "discord.com": "Discord", "github.com": "GitHub", "steampowered.com": "Steam", "steamcommunity.com": "Steam",
  "netflix.com": "Netflix", "spotify.com": "Spotify", "doctolib.fr": "Doctolib",
  "impots.gouv.fr": "les impôts", "ameli.fr": "l'Assurance maladie",
};

const SERVICES = [
  [/google|gmail|accounts\.google/i, "Google"],
  [/microsoft|outlook|live\.com|office/i, "Microsoft"],
  [/apple|icloud/i, "Apple"],
  [/paypal/i, "PayPal"],
  [/amazon/i, "Amazon"],
  [/\bmeta\b|facebook/i, "Meta"],
  [/instagram/i, "Instagram"],
  [/snapchat/i, "Snapchat"],
  [/tiktok/i, "TikTok"],
  [/discord/i, "Discord"],
  [/github/i, "GitHub"],
  [/steam/i, "Steam"],
  [/netflix/i, "Netflix"],
  [/spotify/i, "Spotify"],
  [/doctolib/i, "Doctolib"],
  [/impots/i, "les impôts"],
  [/ameli|cpam/i, "l'Assurance maladie"],
];

function domaineDe(de) {
  const m = String(de || "").match(/@([A-Za-z0-9.-]+)/);
  return m ? m[1].toLowerCase().replace(/^www\./, "").replace(/[.,;:]+$/, "") : "";
}

function serviceDuDomaine(domaine) {
  const d = String(domaine || "").toLowerCase();
  if (!d) return "";
  if (DOMAINES[d]) return DOMAINES[d];
  for (const [base, nom] of Object.entries(DOMAINES)) {
    if (d.endsWith("." + base)) return nom;
  }
  return "";
}

export function nomExpediteur(de) {
  const brut = String(de || "").replace(/\s+/g, " ").trim();
  const domaine = domaineDe(brut);
  const service = serviceDuDomaine(domaine);
  if (service) return service;
  const avant = brut.replace(/<[^>]*>/g, "").replace(/^["']|["']$/g, "").trim();
  if (avant && !avant.includes("@") && avant.length <= 40) {
    // Un nom affiche qui imite un service connu sans son domaine est trompeur :
    // on affiche le domaine reel plutot que de faire croire a Google.
    const imitation = SERVICES.find(([re]) => re.test(avant));
    if (imitation && domaine) {
      const premier = domaine.split(".")[0] || "";
      // « google.evil.com » ne doit pas devenir « Google » : on garde le
      // domaine complet quand son premier morceau imite deja le service.
      if (premier && SERVICES.some(([re]) => re.test(premier))) return domaine;
      if (premier) return premier.charAt(0).toUpperCase() + premier.slice(1);
    }
    return avant;
  }
  if (domaine) {
    const premier = domaine.split(".")[0] || "";
    if (premier && !/^(?:gmail|outlook|hotmail|yahoo|free|orange|sfr|laposte|icloud|live)$/.test(premier)) {
      return premier.charAt(0).toUpperCase() + premier.slice(1);
    }
  }
  return avant || "l'expéditeur";
}

export function extraireMoment(texte) {
  const t = String(texte || "").replace(/\s+/g, " ");
  if (!t) return "";
  const motifs = [
    new RegExp("\\b(?:demain\\s+)?(?:" + JOURS + ")\\s+\\d{1,2}(?:\\s+(?:" + MOIS + "))?(?:\\s+(?:à|a|vers)\\s*" + HEURE + ")?", "i"),
    new RegExp("\\b(?:demain|aujourd['’]hui|ce matin|cet après-midi|cet apres-midi|ce soir)\\b(?:\\s+(?:à|a|vers)\\s*" + HEURE + ")?", "i"),
    new RegExp("\\b(?:le\\s+)?\\d{1,2}\\s+(?:" + MOIS + ")(?:\\s+\\d{4})?(?:\\s+(?:à|a|vers)\\s*" + HEURE + ")?", "i"),
    new RegExp("\\b\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?(?:\\s+(?:à|a|vers)\\s*" + HEURE + ")?", "i"),
    new RegExp("\\b(?:à|a|vers)\\s*" + HEURE, "i"),
    new RegExp("\\b" + HEURE + "\\b", "i"),
  ];
  for (const re of motifs) {
    const m = re.exec(t);
    if (m) {
      return m[0].replace(/[.,;:]+$/, "").replace(/^le\s+/i, "").replace(/\s+(?:à|a|vers)\s+/i, " à ").trim();
    }
  }
  return "";
}

export function extraireTelephone(texte) {
  const m = String(texte || "").replace(/[\u00a0\u202f]/g, " ")
    .match(/(?:(?:\+|00)33\s?(?:\(0\)\s?)?|0)[1-9](?:[\s.\-]?\d{2}){4}/);
  return m ? m[0].replace(/\s+/g, " ").trim() : "";
}

export function sujetCourt(objet) {
  let t = String(objet || "").replace(/\s+/g, " ").trim();
  t = t.replace(/^(?:(?:re|ré|rép|tr|fw|fwd)\s*:\s*)+/i, "").trim();
  if (!t) return "sans objet";
  return t.length > 90 ? t.slice(0, 87).trimEnd() + "…" : t;
}

export function extraitCourt(texte, max) {
  let t = String(texte || "").replace(/https?:\/\/\S+/gi, " ").replace(/\s+/g, " ").trim();
  t = t.replace(/^(?:bonjour|bonsoir|salut|hello|cher monsieur|madame, monsieur,?)\s*[,!:]?\s*/i, "").trim();
  const m = Math.max(40, Number(max) || 160);
  if (t.length <= m) return t;
  const coupe = t.slice(0, m);
  const espace = coupe.lastIndexOf(" ");
  return (espace > m * 0.6 ? coupe.slice(0, espace) : coupe).replace(/[.,;:\s]+$/, "") + "…";
}

// Classe un mail en securite, rendez_vous, suivi, action, ou "" (pas important).
export function classerMail(m) {
  const de = String((m && m.de) || "");
  const objet = String((m && m.objet) || "");
  const texte = sansAccents([de, objet, (m && m.extrait) || "", (m && m.corps) || ""].join(" ")).toLowerCase();
  const labels = Array.isArray(m && m.labels) ? m.labels : [];
  const promo = labels.includes("CATEGORY_PROMOTIONS") || labels.includes("CATEGORY_SOCIAL") || labels.includes("CATEGORY_FORUMS");

  const securiteConnexion = /(?:nouvelle? connexion|new sign[- ]?in|connexion (?:depuis|sur|a partir de|suspecte)|sign[- ]?in (?:from|on))/i.test(texte);
  const contexteCompte = /(?:compte|account|google|microsoft|apple|windows|mac|iphone|ipad|android|appareil|device|navigateur|chrome|edge|mot de passe|password)/i.test(texte);
  if (securiteConnexion && contexteCompte && !promo) return "securite";
  // Un compte suspendu ou une verification d'identite n'est pas une intrusion :
  // on le traite a part pour ne pas demander « C'etait vous ? » a tort.
  const verification = /(?:compte[^.]{0,50}(?:suspendu|restreint|desactive|bloque)|account[^.]{0,50}(?:suspended|restricted|disabled)|verification d['’]?identite|identity verification|piece d['’]?identite|verifier votre identite|verify your identity)/i.test(texte);
  if (verification && !promo) return "verification";
  const securiteForte = /(?:mot de passe[^.]{0,30}(?:change|modifie|reinitialise|expire)|password[^.]{0,30}(?:changed|reset|expired)|compte[^.]{0,40}(?:recupere|restaure|compromis|verrouille|pirate)|account[^.]{0,40}(?:recovered|restored|compromised|locked)|alerte de securite|security alert|code de verification|two[- ]?factor|2[- ]?step|authentification a deux facteurs|activite suspecte|unusual activity|acces au compte|account access)/i.test(texte);
  if (securiteForte) return "securite";
  if (promo) return "";

  const rdv = /(?:rendez[- ]?vous|\brdv\b|convocation|reservation|reservee?\b|vous etes attendu|creneau|appointment|booking)/i.test(texte);
  const indiceDate = /(?:\b(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b|\bdemain\b|\baujourd ?hui\b|\ble\s+\d{1,2}\b|\b\d{1,2}\/\d{1,2}\b|\b\d{1,2}\s*[h:]\s*\d{2}\b)/i.test(texte);
  // Un rendez-vous annule ou reporte ne doit jamais etre ajoute a l'agenda.
  if (rdv && /(?:annul|report|deplac|modifi|change)/i.test(texte)) return "action";
  if (rdv && (indiceDate || extraireTelephone(texte))) return "rendez_vous";

  const humain = !/(?:noreply|no-reply|ne-pas-repondre|notifications?@|mailer|newsletter|bounce)/i.test(de);
  const reponse = /^(?:(?:re|ré|rép|tr|fw|fwd)\s*:\s*)/i.test(objet.trim()) && humain;
  // Un simple « Re: week-end » personnel ne doit pas declencher une alerte :
  // on ne suit une reponse que si elle parle d'une demande, d'un dossier, etc.
  const contexteSuivi = /(?:demande|ticket|support|reservation|commande|dossier|projet|devis|facture|candidature|inscription|rendez|compte|contrat|abonnement)/i.test(texte);
  const suivi = (reponse && contexteSuivi)
    || /(?:a repondu|vous a repondu|reponse a (?:votre|ta) demande|votre ticket|ticket (?:ouvert|ferme|clos|mis a jour)|(?:equipe|service) support|support[^.]{0,40}(?:repondu|reponse|demande|ticket)|reclamation|demande (?:fermee|cloturee|refusee|acceptee|mise a jour|traitee)|request (?:closed|updated|received))/i.test(texte);
  if (suivi) return "suivi";

  if (/(?:facture|echeance|a payer|paiement|remboursement|impaye|relance|expire|expiration|urgent|action requise|action required|verification requise|verify your|echec|failed)/i.test(texte)) return "action";
  return "";
}

// Regroupe les mails de securite d'un meme service (comme deux alertes Google
// coup sur coup) et garde les trois alertes les plus importantes.
export function regrouperAlertes(candidats) {
  const liste = (Array.isArray(candidats) ? candidats : []).filter((m) => m && PRIORITE[m.categorie] != null);
  const dossiers = [];
  const securites = new Map();
  for (const m of liste) {
    if (m.categorie === "securite") {
      const cle = nomExpediteur(m.de).toLowerCase();
      if (!securites.has(cle)) {
        const d = { categorie: "securite", cle: "", mails: [] };
        securites.set(cle, d);
        dossiers.push(d);
      }
      securites.get(cle).mails.push(m);
    } else {
      dossiers.push({ categorie: m.categorie, cle: String(m.id || ""), mails: [m] });
    }
  }
  for (const d of dossiers) {
    d.mails.sort((a, b) => (Number(b.dateMs) || 0) - (Number(a.dateMs) || 0));
    d.dateMs = Math.max(...d.mails.map((m) => Number(m.dateMs) || 0));
    d.cle = d.categorie === "securite"
      ? d.mails.map((m) => String(m.id || "")).filter(Boolean).join("+")
      : d.cle;
    d.expediteur = nomExpediteur((d.mails[0] || {}).de || "");
  }
  dossiers.sort((a, b) => (PRIORITE[a.categorie] - PRIORITE[b.categorie]) || (b.dateMs - a.dateMs));
  return dossiers.slice(0, MAX_ALERTES);
}

function texteDuMail(m) {
  return (m.objet || "") + " " + (m.corps || m.extrait || "");
}

// gmailLire renvoie « De : ... / A : ... / Date : ... / Objet : ... » puis le
// corps. On ne garde que le corps : sinon la date de l'en-tete peut etre prise
// pour l'heure du rendez-vous.
function corpsSeul(texte) {
  const t = String(texte || "");
  const i = t.indexOf("\n\n");
  return i >= 0 && /^(?:De|A|Date|Objet)\s*:/i.test(t) ? t.slice(i + 2) : t;
}

// Message de secours, sans IA : toujours factuel et dans le ton de JARVIS.
export function redigerAlerte(dossier) {
  const d = dossier || {};
  const mails = Array.isArray(d.mails) ? d.mails : [];
  const premier = mails[0] || {};
  const exp = nomExpediteur(premier.de);
  const heure = premier.dateMs ? heureParis(new Date(Number(premier.dateMs))).replace(":", "h") : "";
  const quand = heure ? " (" + heure + ")" : "";
  if (d.categorie === "securite") {
    if (mails.length >= 2) {
      const sujets = mails.slice(0, 2).map((m) => "« " + sujetCourt(m.objet) + " »").join(" et ");
      const nombre = mails.length > 2 ? mails.length + " mails" : "Deux mails";
      return nombre + " de sécurité" + (exp && exp !== "l'expéditeur" ? " de " + exp : "") + " : " + sujets + quand
        + ". C'était vous ? Si ce n'est pas vous, dites-le-moi et je vous aide à sécuriser le compte.";
    }
    return "Mail de sécurité" + (exp && exp !== "l'expéditeur" ? " de " + exp : "") + " : « " + sujetCourt(premier.objet) + " »"
      + quand + ". C'était vous ? Si ce n'est pas vous, dites-le-moi et je vous aide à sécuriser le compte.";
  }
  if (d.categorie === "verification") {
    const resume = extraitCourt(premier.extrait || premier.corps || "", 170);
    return "Mail de " + exp + " : « " + sujetCourt(premier.objet) + " »" + (resume ? " — " + resume : "")
      + ". Voulez-vous que je vérifie le lien avant que vous envoyiez quoi que ce soit ?";
  }
  if (d.categorie === "rendez_vous") {
    const brut = texteDuMail(premier);
    const moment = premier.moment || extraireMoment(brut);
    const tel = premier.telephone || extraireTelephone(brut);
    return "Rendez-vous dans un mail de " + exp + " : « " + sujetCourt(premier.objet) + " »"
      + (moment ? " — " + moment : "") + (tel ? " (" + tel + ")" : "")
      + ". Voulez-vous que je l'ajoute à votre agenda ?";
  }
  if (d.categorie === "suivi") {
    const resume = extraitCourt(premier.extrait || premier.corps || "", 170);
    return "Mail de " + exp + " : « " + sujetCourt(premier.objet) + " »" + (resume ? " — " + resume : "")
      + ". Voulez-vous que je rédige une réponse ?";
  }
  const resume = extraitCourt(premier.extrait || premier.corps || "", 160);
  return "Mail à traiter de " + exp + " : « " + sujetCourt(premier.objet) + " »" + (resume ? " — " + resume : "")
    + ". Voulez-vous que je m'en occupe ?";
}

function textePropre(texte) {
  return String(texte || "").replace(/https?:\/\/\S+/gi, "").replace(/\*\*?|__|`/g, "")
    .replace(/\s+/g, " ").trim().slice(0, 520);
}

async function reglageLire(db, cle) {
  try {
    const r = await db.prepare("SELECT valeur FROM reglages WHERE cle = ?").bind(cle).first();
    return r ? String(r.valeur || "") : "";
  } catch (e) {
    return "";
  }
}

async function reglageEcrire(db, cle, valeur) {
  await db.prepare("INSERT INTO reglages (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur")
    .bind(cle, String(valeur)).run();
}

const schemasFaits = new WeakSet();
async function schemaVeille(env) {
  if (!env || !env.DB || schemasFaits.has(env.DB)) return;
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS reglages (cle TEXT PRIMARY KEY, valeur TEXT)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS veille_emails (id TEXT PRIMARY KEY, recu TEXT, vu TEXT, categorie TEXT DEFAULT '', alerte INTEGER DEFAULT 0)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS espace_alertes (id INTEGER PRIMARY KEY AUTOINCREMENT, jour TEXT, cle TEXT, texte TEXT, fait INTEGER DEFAULT 0, cree TEXT)").run();
  await env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_esp_alertes_jour ON espace_alertes(jour, cle)").run();
  schemasFaits.add(env.DB);
}

async function emailVu(env, mail, categorie, alerte) {
  await env.DB.prepare(
    "INSERT INTO veille_emails (id, recu, vu, categorie, alerte) VALUES (?, ?, ?, ?, ?) "
    + "ON CONFLICT(id) DO UPDATE SET vu = excluded.vu, categorie = excluded.categorie, alerte = excluded.alerte",
  ).bind(String(mail.id), new Date(Number(mail.dateMs) || Date.now()).toISOString(),
    new Date().toISOString(), categorie || "", alerte ? 1 : 0).run();
}

async function alerteAjouter(env, jour, cle, texte) {
  const deja = await env.DB.prepare("SELECT id FROM espace_alertes WHERE jour = ? AND cle = ?").bind(jour, cle).first();
  if (deja) return false;
  await env.DB.prepare("INSERT INTO espace_alertes (jour, cle, texte, fait, cree) VALUES (?, ?, ?, 0, ?)")
    .bind(jour, cle, texte, new Date().toISOString()).run();
  return true;
}

function enteteDe(payload, nom) {
  const cherche = String(nom || "").toLowerCase();
  for (const h of ((payload && payload.headers) || [])) {
    if (String((h && h.name) || "").toLowerCase() === cherche) return String((h && h.value) || "");
  }
  return "";
}

async function preparerDemandeIA(dossiers) {
  return dossiers.map((d, n) => ({
    n,
    categorie: d.categorie,
    expediteur: d.expediteur,
    mails: d.mails.slice(0, 2).map((m) => {
      const brut = texteDuMail(m);
      return {
        de: nomExpediteur(m.de),
        objet: sujetCourt(m.objet),
        extrait: extraitCourt(m.extrait || "", 220),
        corps: extraitCourt(m.corps || "", 700),
        heure: m.dateMs ? heureParis(new Date(Number(m.dateMs))) : "",
        moment: d.categorie === "rendez_vous" ? (m.moment || extraireMoment(brut)) : "",
        telephone: d.categorie === "rendez_vous" ? (m.telephone || extraireTelephone(brut)) : "",
      };
    }),
  }));
}

/* Analyse les nouveaux mails Gmail. ctx fournit :
   - jetonGoogle(env) : jeton d'acces Google (null si non connecte) ;
   - gmailLire(tok, { id }) : texte complet d'un mail ;
   - filEcrire(env, canal, role, texte) : ajoute le message a la conversation ;
   - envoyerTelegram(env, texte) : envoie sur Telegram (facultatif) ;
   - rediger(env, dossiers) : reformulation par l'IA (facultatif) ;
   - forcer : ignore la pause de 3 minutes. */
export async function veilleGmail(env, ctx = {}) {
  if (!env || !env.DB) return { ok: false, erreur: "pas de base" };
  if (String(env.GMAIL_VEILLE || "") === "0") return { ok: true, ignore: "veille desactivee" };
  await schemaVeille(env);
  const db = env.DB;
  const maintenant = Date.now();
  // La pause de 3 minutes s'applique a chaque essai, meme sans Google connecte,
  // pour ne pas interroger D1 et Google a chaque tick du cron.
  const dernierEssai = Number(await reglageLire(db, "gmail_veille_essai") || 0);
  if (!ctx.forcer && dernierEssai && maintenant - dernierEssai < FRAICHEUR_MS) {
    return { ok: true, saute: "recent", nouveaux: 0, alertes: 0 };
  }
  await reglageEcrire(db, "gmail_veille_essai", maintenant);
  const dernier = Number(await reglageLire(db, "gmail_veille_scan") || 0);
  let tok = null;
  if (typeof ctx.jetonGoogle === "function") {
    try { tok = await ctx.jetonGoogle(env); } catch (e) { tok = null; }
  }
  if (!tok) return { ok: true, ignore: "google non connecte", nouveaux: 0, alertes: 0 };

  const premier = !dernier;
  const depuis = premier ? "newer_than:1d" : ("after:" + Math.max(0, Math.floor((dernier - 120000) / 1000)));
  const requete = "in:inbox " + depuis;
  const maxResultats = premier ? PREMIER_MAX : SCAN_MAX;
  const urlListe = "https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=" + maxResultats
    + "&q=" + encodeURIComponent(requete);
  let liste;
  try {
    const r = await fetch(urlListe, { headers: { Authorization: "Bearer " + tok }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return { ok: false, erreur: "Gmail " + r.status, nouveaux: 0, alertes: 0 };
    liste = await r.json();
  } catch (e) {
    return { ok: false, erreur: String((e && e.message) || e), nouveaux: 0, alertes: 0 };
  }
  const ids = ((liste && liste.messages) || []).map((m) => String(m && m.id || "")).filter(Boolean);
  if (!ids.length) {
    await reglageEcrire(db, "gmail_veille_scan", maintenant);
    return { ok: true, nouveaux: 0, alertes: 0, messages: [] };
  }

  let echec = false;
  let nouveaux = 0;
  const candidats = [];
  const traites = [];
  for (const id of ids) {
    const vu = await db.prepare("SELECT id FROM veille_emails WHERE id = ?").bind(id).first();
    if (vu) continue;
    let mail = null;
    try {
      const r = await fetch(
        "https://gmail.googleapis.com/gmail/v1/users/me/messages/" + encodeURIComponent(id)
        + "?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=List-Unsubscribe",
        { headers: { Authorization: "Bearer " + tok }, signal: AbortSignal.timeout(15000) },
      );
      if (!r.ok) { echec = true; continue; }
      const j = await r.json();
      const dateMs = Number(j.internalDate) || Date.parse(enteteDe(j.payload, "Date")) || maintenant;
      mail = {
        id,
        de: enteteDe(j.payload, "From"),
        objet: enteteDe(j.payload, "Subject"),
        extrait: String(j.snippet || ""),
        corps: "",
        dateMs,
        labels: Array.isArray(j.labelIds) ? j.labelIds : [],
      };
    } catch (e) {
      echec = true;
      continue;
    }
    nouveaux++;
    // On ne reveille pas Monsieur pour un vieux mail, meme si un scan a pris
    // du retard : au-dela de 12 h, il est marque vu sans alerte.
    if (maintenant - mail.dateMs > 12 * 3600000) {
      await emailVu(env, mail, classerMail(mail), 0);
      continue;
    }
    const categorie = classerMail(mail);
    if (!categorie) {
      await emailVu(env, mail, "", 0);
      continue;
    }
    mail.categorie = categorie;
    candidats.push(mail);
    traites.push(mail);
  }

  candidats.sort((a, b) => (PRIORITE[a.categorie] - PRIORITE[b.categorie]) || (b.dateMs - a.dateMs));
  const retenus = candidats.slice(0, MAX_CANDIDATS);
  for (const mail of retenus) {
    if (typeof ctx.gmailLire === "function") {
      try {
        const corps = await ctx.gmailLire(tok, { id: mail.id });
        if (corps && typeof corps === "string") {
          mail.corps = corpsSeul(corps).slice(0, 4000);
          const re = classerMail(mail);
          mail.categorie = re || mail.categorie;
        }
      } catch (e) { /* le classement par metadata suffit */ }
    }
    if (mail.categorie === "rendez_vous") {
      const brut = texteDuMail(mail);
      mail.moment = extraireMoment(brut);
      mail.telephone = extraireTelephone(brut);
    }
  }
  const dossiers = regrouperAlertes(retenus);
  let propositions = null;
  if (dossiers.length && typeof ctx.rediger === "function") {
    try { propositions = await ctx.rediger(env, await preparerDemandeIA(dossiers)); } catch (e) { propositions = null; }
  }
  const today = jourParis(new Date());
  const messages = [];
  const idsAlerte = new Set();
  const idsVus = new Set();
  for (let i = 0; i < dossiers.length; i++) {
    const d = dossiers[i];
    const propose = propositions && typeof propositions[i] === "string" ? propositions[i] : "";
    let texte = textePropre(propose);
    if (texte.length < 20) texte = textePropre(redigerAlerte(d));
    // L'IA ne doit pas contredire les faits extraits : si le rendez-vous, le
    // telephone ou l'expediteur manquent, on reprend le message de secours.
    const premier = (d.mails || [])[0] || {};
    const brut = texteDuMail(premier);
    const moment = premier.moment || extraireMoment(brut);
    const tel = premier.telephone || extraireTelephone(brut);
    const chiffres = (s) => String(s || "").replace(/\D/g, "");
    const exp = String(d.expediteur || "").toLowerCase();
    const contredit = (exp && exp !== "l'expéditeur" && !texte.toLowerCase().includes(exp))
      || (d.categorie === "rendez_vous" && ((moment && !texte.includes(moment)) || (tel && !chiffres(texte).includes(chiffres(tel)))));
    if (contredit) texte = textePropre(redigerAlerte(d));
    if (!texte) continue;
    const ajoute = await alerteAjouter(env, today, "gmail-" + d.cle, texte);
    if (!ajoute) {
      for (const m of d.mails) idsVus.add(String(m.id));
      continue;
    }
    messages.push(texte);
    for (const m of d.mails) { idsAlerte.add(String(m.id)); idsVus.add(String(m.id)); }
    // Le cerveau garde une boucle ouverte sur chaque alerte : il saura si
    // Monsieur a répondu, et pourra relancer une seule fois sans insister.
    if (typeof ctx.ouvrirBoucle === "function") {
      try {
        await ctx.ouvrirBoucle(env, {
          cle: "mail:" + d.cle,
          type: d.categorie === "securite" || d.categorie === "verification" ? "attente_reponse" : "attente_validation",
          sujet: sujetCourt((d.mails[0] || {}).objet) || "Mail important",
          contexte: texte,
          echeance: (d.mails[0] && d.mails[0].moment) || "",
          source: "mail",
        });
      } catch (e) { /* la boucle est facultative */ }
    }
    if (typeof ctx.filEcrire === "function") {
      try { await ctx.filEcrire(env, "telephone", "assistant", texte); } catch (e) { /* conversation facultative */ }
    }
    if (typeof ctx.envoyerTelegram === "function") {
      try { await ctx.envoyerTelegram(env, "JARVIS — " + texte); } catch (e) { /* Telegram facultatif */ }
    }
    if (typeof ctx.envoyerPush === "function") {
      try { await ctx.envoyerPush(env, "JARVIS — " + texte, { tag: "mail-" + d.cle }); } catch (e) { /* push facultatif */ }
    }
  }
  // Un mail n'est marque vu que s'il a ete alerte, ignore, ou deja couvert par
  // une alerte existante. Les candidats en trop restent pour le scan suivant :
  // sinon une 4e alerte importante serait perdue pour toujours.
  for (const mail of traites) {
    if (!idsVus.has(String(mail.id))) continue;
    await emailVu(env, mail, mail.categorie, idsAlerte.has(String(mail.id)));
  }
  // Les candidats en trop (4e securite, 4e alerte...) restent non vus. On
  // recule la fenetre du prochain scan jusqu'au plus ancien d'entre eux pour
  // qu'ils soient repris, au lieu de les perdre derriere un after: trop recent.
  let prochainScan = maintenant;
  const restants = traites.filter((m) => !idsVus.has(String(m.id)));
  const plusAncien = traites.length
    ? Math.min(...traites.map((m) => Number(m.dateMs) || maintenant))
    : maintenant;
  if (restants.length) {
    prochainScan = Math.min(plusAncien, ...restants.map((m) => Number(m.dateMs) || maintenant)) - 1000;
  } else if (ids.length >= maxResultats && traites.length) {
    prochainScan = plusAncien - 1000;
  }
  prochainScan = Math.min(maintenant, prochainScan);
  if (!echec) await reglageEcrire(db, "gmail_veille_scan", prochainScan);
  return { ok: true, nouveaux, alertes: messages.length, messages };
}
