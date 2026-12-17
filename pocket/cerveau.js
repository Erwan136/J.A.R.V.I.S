/* JARVIS — le cerveau.
   Une boucle cognitive qui tourne sans attendre une question : elle perçoit
   l'état de la journée (tâches, projets, objectifs, intentions, agenda,
   alertes, mails, conversation), en tire des constats, décide ce qui compte,
   agit avec prudence (message, alerte, relance) et garde la trace de ses
   décisions. Les boucles ouvertes suivent ce qui attend une réponse de
   Monsieur ; ses réponses ferment la boucle et servent de retour
   d'expérience. Ce module ne dépend que de D1 et de fonctions fournies par le
   Worker. */

import { jourParis, heureParis, sansAccents } from "./veille.js";

const FRAICHEUR_MS = 300000;
const MAX_DECISIONS = 3;
const MAX_PROACTIFS_JOUR = 3;
const MAX_SECURITE_JOUR = 5;
const MAX_TEXTE = 520;

const PRIORITE = { securite: 0, engagement: 1, echeance: 2, intention: 3, objectif: 4, projet: 5 };

const schemasFaits = new WeakSet();

async function dbRun(env, sql, ...args) {
  const st = env.DB.prepare(sql);
  return args.length ? await st.bind(...args).run() : await st.run();
}

async function lire(env, sql, ...args) {
  try {
    const st = env.DB.prepare(sql);
    const r = args.length ? await st.bind(...args).all() : await st.all();
    return r.results || [];
  } catch (e) {
    return [];
  }
}

async function un(env, sql, ...args) {
  try {
    const st = env.DB.prepare(sql);
    return args.length ? await st.bind(...args).first() : await st.first();
  } catch (e) {
    return null;
  }
}

function texte(v, max) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max || MAX_TEXTE);
}

function jsonHeure(v) {
  try {
    const d = new Date(v);
    if (isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(d).replace(":", "h");
  } catch (e) {
    return "";
  }
}

function ajouterJours(jour, n) {
  const d = new Date(String(jour || jourParis()) + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + Number(n || 0));
  return d.toISOString().slice(0, 10);
}

function joursDepuis(dateIso, today) {
  const d = String(dateIso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return 0;
  const a = Date.parse(d + "T12:00:00Z");
  const b = Date.parse(String(today || jourParis()) + "T12:00:00Z");
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86400000));
}

function momentDe(d = new Date()) {
  const h = Number(String(heureParis(d)).split(":")[0]) || 0;
  if (h >= 5 && h < 9) return "matin";
  if (h >= 9 && h < 12) return "matin";
  if (h >= 12 && h < 14) return "midi";
  if (h >= 14 && h < 18) return "apresmidi";
  if (h >= 18 && h < 22) return "soir";
  return "nuit";
}

function slug(v) {
  return sansAccents(String(v || "")).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 90);
}

function echeanceDe(texteBrut, today) {
  const t = sansAccents(texteBrut);
  if (/\bdemain\b/.test(t)) return ajouterJours(today, 1);
  if (/\baujourd'?hui\b|\bce soir\b|\bce matin\b|\bcet apres-midi\b/.test(t)) return today;
  const m = t.match(/\b(\d{1,2})\/(\d{1,2})\b/);
  if (m) {
    const d = String(m[1]).padStart(2, "0");
    const mo = String(m[2]).padStart(2, "0");
    const an = today.slice(0, 4);
    const essai = an + "-" + mo + "-" + d;
    if (/^\d{4}-\d{2}-\d{2}$/.test(essai) && essai >= today) return essai;
  }
  return "";
}

export async function schemaCerveau(env) {
  if (!env || !env.DB) throw new Error("base absente");
  if (schemasFaits.has(env.DB)) return;
  await dbRun(env, "CREATE TABLE IF NOT EXISTS cerveau_etat (cle TEXT PRIMARY KEY, valeur TEXT)");
  await dbRun(env, "CREATE TABLE IF NOT EXISTS cerveau_pensees (id INTEGER PRIMARY KEY AUTOINCREMENT, quand TEXT, jour TEXT, type TEXT, categorie TEXT DEFAULT '', sujet TEXT DEFAULT '', constat TEXT DEFAULT '', decision TEXT DEFAULT '', confiance INTEGER DEFAULT 50, source TEXT DEFAULT '', cle TEXT UNIQUE, boucle_id INTEGER, fait INTEGER DEFAULT 0)");
  await dbRun(env, "CREATE INDEX IF NOT EXISTS idx_cerveau_pensees_jour ON cerveau_pensees(jour)");
  await dbRun(env, "CREATE TABLE IF NOT EXISTS cerveau_boucles (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT DEFAULT '', categorie TEXT DEFAULT '', sujet TEXT DEFAULT '', contexte TEXT DEFAULT '', statut TEXT DEFAULT 'ouvert', echeance TEXT DEFAULT '', relance TEXT DEFAULT '', cree TEXT, maj TEXT)");
  try { await dbRun(env, "ALTER TABLE cerveau_boucles ADD COLUMN categorie TEXT DEFAULT ''"); } catch (e) { /* colonne deja presente */ }
  await dbRun(env, "CREATE INDEX IF NOT EXISTS idx_cerveau_boucles_statut ON cerveau_boucles(statut)");
  await dbRun(env, "CREATE TABLE IF NOT EXISTS cerveau_retours (id INTEGER PRIMARY KEY AUTOINCREMENT, boucle_id INTEGER, reponse TEXT DEFAULT '', effet TEXT DEFAULT '', cree TEXT)");
  // Le cerveau peut créer une alerte visible dans Mon espace même si l'espace
  // n'a pas encore été ouvert dans cette instance.
  await dbRun(env, "CREATE TABLE IF NOT EXISTS espace_alertes (id INTEGER PRIMARY KEY AUTOINCREMENT, jour TEXT, cle TEXT, texte TEXT, fait INTEGER DEFAULT 0, cree TEXT)");
  try { await dbRun(env, "CREATE UNIQUE INDEX IF NOT EXISTS idx_esp_alertes_jour ON espace_alertes(jour, cle)"); } catch (e) { /* index deja present */ }
  schemasFaits.add(env.DB);
}

export async function etatLire(env, cle) {
  const r = await un(env, "SELECT valeur FROM cerveau_etat WHERE cle = ?", String(cle || ""));
  return r ? String(r.valeur || "") : "";
}

export async function etatEcrire(env, cle, valeur) {
  await dbRun(env, "INSERT INTO cerveau_etat (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
    String(cle || ""), String(valeur == null ? "" : valeur));
}

async function etatTout(env) {
  const out = {};
  for (const r of await lire(env, "SELECT cle, valeur FROM cerveau_etat")) out[r.cle] = r.valeur;
  return out;
}

/* ---------- pensées ---------- */

export async function penseeAjouter(env, o = {}) {
  await schemaCerveau(env);
  const maintenant = new Date();
  const jour = jourParis(maintenant);
  const cle = texte(o.cle, 160);
  if (!cle) throw new Error("clé de pensée vide");
  const r = await dbRun(env,
    "INSERT OR IGNORE INTO cerveau_pensees (quand, jour, type, categorie, sujet, constat, decision, confiance, source, cle, boucle_id, fait) "
    + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    maintenant.toISOString(), jour, texte(o.type, 30) || "observation", texte(o.categorie, 30),
    texte(o.sujet, 160), texte(o.constat, 500), texte(o.decision, 500),
    Math.max(0, Math.min(100, Math.round(Number(o.confiance) || 50))),
    texte(o.source, 40), cle, Number(o.boucle_id) || null, o.fait ? 1 : 0);
  const ligne = await un(env, "SELECT * FROM cerveau_pensees WHERE cle = ?", cle);
  return { ...(ligne || {}), nouvelle: Number(r && r.meta && r.meta.changes) > 0 };
}

export async function penseesLire(env, limite) {
  await schemaCerveau(env);
  const n = Math.max(1, Math.min(Number(limite) || 30, 100));
  return await lire(env, "SELECT * FROM cerveau_pensees ORDER BY id DESC LIMIT ?", n);
}

async function clesConnues(env) {
  const depuis = new Date(Date.now() - 24 * 3600000).toISOString();
  const rows = await lire(env, "SELECT cle FROM cerveau_pensees WHERE quand >= ?", depuis);
  return new Set(rows.map((r) => String(r.cle || "")));
}

/* ---------- boucles ouvertes et retours ---------- */

export async function boucleOuvrir(env, o = {}) {
  await schemaCerveau(env);
  const cle = texte(o.cle, 160);
  if (!cle) throw new Error("clé de boucle vide");
  const now = new Date().toISOString();
  const cree = texte(o.cree, 40) || now;
  const type = texte(o.type, 40) || "engagement";
  const sujet = texte(o.sujet, 180) || "Sans titre";
  const categorie = texte(o.categorie, 40);
  const r = await dbRun(env,
    "INSERT OR IGNORE INTO cerveau_boucles (cle, type, categorie, sujet, contexte, statut, echeance, relance, cree, maj) VALUES (?, ?, ?, ?, ?, 'ouvert', ?, '', ?, ?)",
    cle, type, categorie, sujet, texte(o.contexte, 1200), texte(o.echeance, 20), cree, now);
  const b = await un(env, "SELECT * FROM cerveau_boucles WHERE cle = ?", cle);
  return { ok: true, id: b && b.id, cle, nouvelle: Number(r && r.meta && r.meta.changes) > 0, boucle: b };
}

export async function boucleFermer(env, o = {}) {
  await schemaCerveau(env);
  const id = Number(o.id) || 0;
  const cle = texte(o.cle, 160);
  const b = id
    ? await un(env, "SELECT * FROM cerveau_boucles WHERE id = ?", id)
    : await un(env, "SELECT * FROM cerveau_boucles WHERE cle = ?", cle);
  if (!b) throw new Error("boucle inconnue");
  const dejaClose = b.statut !== "ouvert";
  if (dejaClose) {
    return { ok: true, id: b.id, statut: b.statut, sujet: b.sujet, reponse: texte(o.reponse, 40) || b.statut, effet: "", deja: true };
  }
  const statut = ["repondu", "fait", "abandonne", "reporte"].indexOf(String(o.statut || "")) >= 0
    ? String(o.statut) : "repondu";
  const now = new Date().toISOString();
  // « Plus tard » n'efface pas la boucle : elle est reportée de 24 h puis
  // revient dans la perception et les relances.
  const relance = statut === "reporte" ? new Date(Date.now() + 24 * 3600000).toISOString() : (b.relance || "");
  await dbRun(env, "UPDATE cerveau_boucles SET statut = ?, relance = ?, maj = ? WHERE id = ?", statut, relance, now, b.id);
  const reponse = texte(o.reponse, 40) || statut;
  const effet = texte(o.effet, 300);
  await dbRun(env, "INSERT INTO cerveau_retours (boucle_id, reponse, effet, cree) VALUES (?, ?, ?, ?)",
    b.id, reponse, effet, now);
  try {
    await penseeAjouter(env, {
      cle: "retour:" + b.id + ":" + now,
      type: "reflexion", categorie: "apprentissage", sujet: texte(b.sujet, 160),
      constat: "Boucle « " + texte(b.sujet, 120) + " » fermée : " + statut + ".",
      decision: effet || ("Retour enregistré : " + reponse),
      confiance: 70, source: "retour", boucle_id: b.id,
    });
  } catch (e) { /* le retour reste enregistre */ }
  return { ok: true, id: b.id, statut, sujet: b.sujet, reponse, effet, reprise: statut === "reporte" ? relance : "" };
}

export async function boucleLister(env, statut, limite) {
  await schemaCerveau(env);
  const n = Math.max(1, Math.min(Number(limite) || 20, 100));
  const s = texte(statut, 20);
  return s
    ? await lire(env, "SELECT * FROM cerveau_boucles WHERE statut = ? ORDER BY id DESC LIMIT ?", s, n)
    : await lire(env, "SELECT * FROM cerveau_boucles ORDER BY id DESC LIMIT ?", n);
}

export async function feedback(env, o = {}) {
  await schemaCerveau(env);
  const id = Number(o.id) || 0;
  if (!id) throw new Error("boucle inconnue");
  const rep = sansAccents(String(o.reponse || "").trim().toLowerCase());
  let statut = "repondu";
  if (/^(non|abandonne|abandonner|refuse|refusee)$/.test(rep)) statut = "abandonne";
  else if (/^(plus_tard|plus tard|reporte|reportee|attendre)$/.test(rep)) statut = "reporte";
  else if (/^(fait|fini|termine|terminee|ok)$/.test(rep)) statut = "fait";
  else if (/^(oui|repondu|repondue)$/.test(rep)) statut = "repondu";
  else throw new Error("réponse de retour inconnue");
  return await boucleFermer(env, {
    id, statut, reponse: rep, effet: texte(o.effet, 300) || "Retour depuis le cockpit",
  });
}

export async function apprentissagesLire(env) {
  await schemaCerveau(env);
  const depuis = new Date(Date.now() - 30 * 86400000).toISOString();
  const rows = await lire(env,
    "SELECT COALESCE(NULLIF(b.categorie, ''), b.type) AS type, "
    + "SUM(CASE WHEN r.reponse IN ('oui','fait','repondu') THEN 1 ELSE 0 END) AS oui, "
    + "SUM(CASE WHEN r.reponse IN ('non','abandonne') THEN 1 ELSE 0 END) AS non, "
    + "COUNT(*) AS total "
    + "FROM cerveau_retours r JOIN cerveau_boucles b ON b.id = r.boucle_id "
    + "WHERE r.cree >= ? AND COALESCE(NULLIF(b.categorie, ''), b.type) NOT IN ('attente_reponse', 'securite') "
    + "GROUP BY COALESCE(NULLIF(b.categorie, ''), b.type)", depuis);
  const out = {};
  for (const r of rows) {
    out[r.type] = {
      oui: Number(r.oui) || 0,
      non: Number(r.non) || 0,
      total: Number(r.total) || 0,
    };
  }
  return out;
}

/* ---------- perception ---------- */

function agendaNormalise(v) {
  if (Array.isArray(v)) return v;
  if (v && Array.isArray(v.evenements)) return v.evenements;
  return [];
}

export async function percevoir(env, ctx = {}) {
  await schemaCerveau(env);
  const today = jourParis();
  const maintenant = Date.now();
  const now = new Date(maintenant).toISOString();
  const since24 = new Date(maintenant - 24 * 3600000).toISOString();
  const [taches, projets, objectifs, jalons, intentions, alertes, mails, filBrut, memoire, relationsRows, boucles] = await Promise.all([
    lire(env, "SELECT id, titre, jour, heure, projet_id, priorite, cree, maj FROM espace_taches WHERE fait = 0 ORDER BY jour = '' ASC, jour ASC, priorite DESC, id ASC LIMIT 200"),
    lire(env, "SELECT id, titre, statut, echeance, maj, cree FROM espace_projets WHERE statut <> 'termine' ORDER BY maj ASC LIMIT 50"),
    lire(env, "SELECT id, titre, cible, echeance, statut, maj FROM espace_objectifs WHERE statut <> 'termine' ORDER BY echeance = '' ASC, echeance ASC, id DESC LIMIT 100"),
    lire(env, "SELECT objectif_id, COUNT(*) AS n, SUM(fait) AS f FROM espace_jalons GROUP BY objectif_id"),
    lire(env, "SELECT id, texte, echeance, statut, cree FROM dim_intentions WHERE statut = 'active' ORDER BY echeance = '' ASC, echeance ASC, id DESC LIMIT 50"),
    lire(env, "SELECT id, jour, cle, texte, cree FROM espace_alertes WHERE fait = 0 ORDER BY id DESC LIMIT 20"),
    lire(env, "SELECT id, categorie, vu, alerte FROM veille_emails WHERE vu >= ? AND alerte = 1 ORDER BY vu DESC LIMIT 20", since24),
    lire(env, "SELECT role, texte, cree FROM fil WHERE canal = 'telephone' ORDER BY id DESC LIMIT 20"),
    lire(env, "SELECT cle, texte, categorie, importance, maj FROM memoire ORDER BY importance DESC, maj DESC LIMIT 12"),
    lire(env, "SELECT COUNT(*) AS n FROM relations"),
    lire(env, "SELECT * FROM cerveau_boucles WHERE statut = 'ouvert' OR (statut = 'reporte' AND relance <> '' AND relance <= ?) ORDER BY id DESC LIMIT 20", now),
  ]);
  const fil = filBrut.slice().reverse();
  let agenda = [];
  try {
    if (typeof ctx.chargerAgenda === "function") agenda = agendaNormalise(await ctx.chargerAgenda());
    else agenda = agendaNormalise(ctx.agenda);
  } catch (e) { agenda = []; }

  const retards = taches.filter((t) => t.jour && t.jour < today);
  const aujourdhui = taches.filter((t) => t.jour === today);
  const demain = taches.filter((t) => t.jour === ajouterJours(today, 1));
  const immobiles = projets
    .map((p) => ({ ...p, jours: joursDepuis(p.maj || p.cree, today) }))
    .filter((p) => p.jours >= 10);
  const echeanceProche = projets.filter((p) => p.echeance && p.echeance >= today && p.echeance <= ajouterJours(today, 7));
  const jalonsParObj = {};
  for (const j of jalons) jalonsParObj[j.objectif_id] = { n: Number(j.n) || 0, f: Number(j.f) || 0 };
  const objectifsSansJalon = objectifs.filter((o) => !(jalonsParObj[o.id] && jalonsParObj[o.id].n));
  const objectifsProches = objectifs
    .filter((o) => o.echeance && o.echeance >= today && o.echeance <= ajouterJours(today, 7))
    .map((o) => {
      const j = jalonsParObj[o.id] || { n: 0, f: 0 };
      return { ...o, reste: Math.max(0, j.n - j.f) };
    });
  const intentionsDues = intentions.filter((i) => !i.echeance || i.echeance <= today);
  const evAuj = agenda.filter((e) => String(e.debut || "").slice(0, 10) === today);
  const evDem = agenda.filter((e) => String(e.debut || "").slice(0, 10) === ajouterJours(today, 1));
  let dernierUtilisateur = null;
  let dernierAssistant = null;
  for (let i = fil.length - 1; i >= 0; i--) {
    if (!dernierUtilisateur && fil[i].role === "user") dernierUtilisateur = fil[i];
    if (!dernierAssistant && fil[i].role === "assistant") dernierAssistant = fil[i];
    if (dernierUtilisateur && dernierAssistant) break;
  }
  const depuisUtilisateurMs = dernierUtilisateur && Date.parse(dernierUtilisateur.cree)
    ? maintenant - Date.parse(dernierUtilisateur.cree) : null;
  const apprentissages = await apprentissagesLire(env);
  return {
    today, maintenant, now, moment: momentDe(new Date(maintenant)),
    taches: { retards, aujourdhui, demain, total: taches.length },
    projets: { immobiles, echeanceProche, total: projets.length },
    objectifs: { sansJalon: objectifsSansJalon, proches: objectifsProches, total: objectifs.length },
    intentions: { dues: intentionsDues, total: intentions.length },
    alertes: alertes || [],
    mails: mails || [],
    boucles: boucles || [],
    agenda: { aujourdhui: evAuj, demain: evDem },
    fil: {
      dernierUtilisateur: dernierUtilisateur ? texte(dernierUtilisateur.texte, 200) : "",
      dernierAssistant: dernierAssistant ? texte(dernierAssistant.texte, 200) : "",
      depuisUtilisateurMs,
      messages: fil.length,
    },
    memoire: { faits: memoire || [], relations: Number(relationsRows[0] && relationsRows[0].n) || 0 },
    apprentissages,
  };
}

/* ---------- analyse et décision ---------- */

export function analyserSituation(situation, options = {}) {
  const s = situation || {};
  const today = s.today || jourParis();
  const maintenant = Number(s.maintenant) || Date.now();
  const connues = options.connues instanceof Set ? options.connues : new Set();
  const appr = options.apprentissages || s.apprentissages || {};
  const decisions = [];

  const ajouter = (d) => {
    if (!d || !d.cle || !d.message) return;
    if (connues.has(d.cle)) return;
    const cleAppr = d.apprentissageCle || d.categorie || d.type;
    // Une réponse de sécurité n'est jamais une préférence : on n'apprend pas
    // à ignorer une alerte parce que Monsieur a dit « non ».
    const securite = cleAppr === "attente_reponse" || cleAppr === "securite";
    const a = securite ? null : appr[cleAppr];
    if (a && Number(a.non) >= 2 && !Number(a.oui)) return;
    let confiance = Math.max(0, Math.min(100, Math.round(Number(d.confiance) || 50)));
    if (a && Number(a.oui) > 0) confiance = Math.min(100, confiance + 8);
    decisions.push({ ...d, confiance });
  };

  // 1. Boucles ouvertes : ce que JARVIS a proposé et qui attend une réponse.
  for (const b of (s.boucles || [])) {
    if (!b) continue;
    const reporte = b.statut === "reporte";
    if (b.statut !== "ouvert" && !reporte) continue;
    const cree = Date.parse(b.cree || "") || 0;
    const ageH = cree ? (maintenant - cree) / 3600000 : 0;
    const relance = Date.parse(b.relance || "") || 0;
    if (reporte) {
      if (!relance || maintenant < relance) continue;
    } else if (relance && maintenant - relance < 12 * 3600000) continue;
    const type = String(b.type || "");
    const categorieAppr = String(b.categorie || "") || type;
    let seuil = 6;
    let confiance = 70;
    let categorie = "engagement";
    let message = "";
    if (type === "attente_reponse") {
      seuil = 4;
      confiance = 84;
      categorie = "securite";
      message = "Je n'ai toujours pas ta réponse sur « " + texte(b.sujet, 120)
        + " ». C'était toi ? Si ce n'est pas toi, dis-le-moi et je t'aide à sécuriser le compte.";
    } else if (type === "attente_validation") {
      seuil = 6;
      confiance = 72;
      message = "Tu n'as pas encore répondu pour « " + texte(b.sujet, 120)
        + " ». Je laisse de côté, ou je m'en occupe ?";
    } else if (type === "engagement") {
      seuil = 24;
      confiance = 66;
      message = "Tu m'avais dit vouloir « " + texte(b.sujet, 120)
        + " ». Tu veux que je te le rappelle dans une tâche ?";
    } else {
      continue;
    }
    if (ageH < seuil) continue;
    ajouter({
      cle: "boucle:" + b.id + ":relance:" + today,
      type: "relance", categorie, apprentissageCle: categorieAppr,
      sujet: texte(b.sujet, 140),
      constat: "Boucle ouverte depuis " + Math.max(1, Math.round(ageH)) + " h, sans réponse.",
      decision: type === "attente_reponse" ? "Relancer la vérification de sécurité" : "Relancer la proposition",
      message, confiance, source: "boucle", action: "relance", boucle_id: b.id,
    });
  }

  // 2. Alertes de sécurité sans boucle ouverte (anciennes alertes ou veille
  //    lancée avant que le cerveau ne suive les boucles).
  const bouclesCles = new Set((s.boucles || []).map((b) => String(b.cle || "")));
  for (const a of (s.alertes || [])) {
    const cle = String((a && a.cle) || "");
    if (!cle.startsWith("gmail-")) continue;
    const texteAlerte = String((a && a.texte) || "");
    if (!/(?:c'était vous|sécuriser le compte|vérifie le lien|compte suspendu)/i.test(texteAlerte)) continue;
    const cleBoucle = "mail:" + cle.slice(6);
    if (bouclesCles.has(cleBoucle)) continue;
    const cree = Date.parse(a.cree || "") || 0;
    const ageH = cree ? (maintenant - cree) / 3600000 : 0;
    if (ageH < 4) continue;
    ajouter({
      cle: "alerte:" + a.id + ":relance:" + today,
      type: "relance", categorie: "securite", apprentissageCle: "attente_reponse",
      sujet: texte(a.texte, 120),
      constat: "Alerte de sécurité sans réponse depuis " + Math.max(1, Math.round(ageH)) + " h.",
      decision: "Relancer l'alerte de sécurité",
      message: "Je n'ai toujours pas ta réponse sur mon alerte de sécurité. C'était toi ? Si ce n'est pas toi, dis-le-moi et je t'aide à sécuriser le compte.",
      confiance: 88, source: "alerte", action: "relance",
    });
  }

  // 3. Tâches en retard : une seule proposition agrégée par jour.
  const retards = (s.taches && s.taches.retards) || [];
  if (retards.length) {
    const plusAncienne = retards[0];
    const jours = joursDepuis(plusAncienne.jour, today);
    const message = retards.length > 2
      ? retards.length + " tâches sont en retard, dont « " + texte(plusAncienne.titre, 90)
        + " ». Je te propose de commencer par elle, ou de tout reporter à aujourd'hui."
      : "La tâche « " + texte(plusAncienne.titre, 90) + " » est en retard depuis "
        + Math.max(1, jours) + " jour" + (jours > 1 ? "s" : "")
        + ". Je la reporte à aujourd'hui, ou je t'aide à la découper ?";
    ajouter({
      cle: "taches:retard:" + today,
      type: "echeance", categorie: "echeance", apprentissageCle: "echeance",
      sujet: retards.length > 1 ? retards.length + " tâches en retard" : plusAncienne.titre,
      constat: retards.length + " tâche(s) non faite(s) dont la plus ancienne date du " + plusAncienne.jour + ".",
      decision: "Proposer un report ou un découpage",
      message, confiance: 78, source: "tache", action: "proposer",
    });
  }

  // 4. Intentions à échéance.
  for (const i of ((s.intentions && s.intentions.dues) || []).slice(0, 2)) {
    ajouter({
      cle: "intention:" + i.id + ":echeance:" + today,
      type: "intention", categorie: "intention", apprentissageCle: "intention",
      sujet: texte(i.texte, 140),
      constat: "Intention active" + (i.echeance ? " à échéance le " + i.echeance : " sans date") + ".",
      decision: "Proposer une tâche aujourd'hui",
      message: "Ton intention « " + texte(i.texte, 110)
        + " » " + (i.echeance && i.echeance <= today ? "arrive à échéance" : "attend toujours")
        + ". Je te crée une tâche pour aujourd'hui ?",
      confiance: 68, source: "intention", action: "proposer",
    });
  }

  // 5. Objectifs proches de l'échéance ou sans premier jalon.
  for (const o of ((s.objectifs && s.objectifs.proches) || []).slice(0, 2)) {
    const reste = Number(o.reste) || 0;
    ajouter({
      cle: "objectif:" + o.id + ":echeance:" + today,
      type: "objectif", categorie: "objectif", apprentissageCle: "objectif",
      sujet: texte(o.titre, 140),
      constat: "Objectif à échéance le " + o.echeance + (reste ? " avec " + reste + " jalon(s) restant(s)" : "") + ".",
      decision: "Proposer le prochain jalon",
      message: "L'objectif « " + texte(o.titre, 100) + " » arrive à échéance le " + o.echeance
        + (reste ? " et il reste " + reste + " jalon" + (reste > 1 ? "s" : "") : "")
        + ". On choisit le prochain pas maintenant ?",
      confiance: 66, source: "objectif", action: "proposer",
    });
  }
  for (const o of ((s.objectifs && s.objectifs.sansJalon) || []).slice(0, 1)) {
    ajouter({
      cle: "objectif:" + o.id + ":premier-jalon:" + today,
      type: "objectif", categorie: "objectif", apprentissageCle: "objectif",
      sujet: texte(o.titre, 140),
      constat: "Objectif actif sans aucun jalon.",
      decision: "Demander le premier jalon",
      message: "Pour l'objectif « " + texte(o.titre, 100)
        + " », quel serait le tout premier petit pas ? Je peux en faire un jalon.",
      confiance: 66, source: "objectif", action: "question",
    });
  }

  // 6. Projets immobiles.
  for (const p of ((s.projets && s.projets.immobiles) || []).slice(0, 2)) {
    const semaine = Math.floor(maintenant / (7 * 86400000));
    ajouter({
      cle: "projet:" + p.id + ":immobile:" + semaine,
      type: "projet", categorie: "projet", apprentissageCle: "projet",
      sujet: texte(p.titre, 140),
      constat: "Projet sans mouvement depuis " + p.jours + " jours.",
      decision: "Proposer une petite étape",
      message: "Le projet « " + texte(p.titre, 100) + " » n'a pas bougé depuis " + p.jours
        + " jours. Quelle petite étape on fait avancer aujourd'hui ?",
      confiance: 66, source: "projet", action: "question",
    });
  }

  // 6 bis. Projets dont l'échéance approche.
  for (const p of ((s.projets && s.projets.echeanceProche) || []).slice(0, 2)) {
    const reste = p.echeance ? Math.max(0, Math.round((Date.parse(p.echeance + "T12:00:00Z") - Date.parse(today + "T12:00:00Z")) / 86400000)) : 0;
    ajouter({
      cle: "projet:" + p.id + ":echeance:" + today,
      type: "echeance", categorie: "projet", apprentissageCle: "projet",
      sujet: texte(p.titre, 140),
      constat: "Projet à échéance le " + p.echeance + " (" + reste + " jour(s)).",
      decision: "Proposer de regarder ce qui reste",
      message: "Le projet « " + texte(p.titre, 100) + " » arrive à échéance le " + p.echeance
        + ". On regarde ensemble ce qui reste à faire ?",
      confiance: 68, source: "projet", action: "proposer",
    });
  }

  // 7. Rendez-vous dans moins de trois heures.
  for (const e of ((s.agenda && s.agenda.aujourdhui) || [])) {
    const debut = Date.parse(e.debut || "");
    if (!Number.isFinite(debut)) continue;
    const dans = debut - maintenant;
    if (dans <= 0 || dans > 3 * 3600000) continue;
    const h = jsonHeure(e.debut) || "bientôt";
    ajouter({
      cle: "agenda:" + (e.id || e.debut) + ":prep:" + today,
      type: "echeance", categorie: "echeance", apprentissageCle: "echeance",
      sujet: texte(e.titre || "Rendez-vous", 140),
      constat: "Rendez-vous à " + h + ".",
      decision: "Proposer une préparation",
      message: "« " + texte(e.titre || "Rendez-vous", 90) + " » commence à " + h
        + ". Tu veux que je te prépare un rappel ou une note ?",
      confiance: 72, source: "agenda", action: "proposer",
    });
  }

  decisions.sort((a, b) => (b.confiance - a.confiance)
    || ((PRIORITE[a.categorie] == null ? 9 : PRIORITE[a.categorie]) - (PRIORITE[b.categorie] == null ? 9 : PRIORITE[b.categorie])));
  const vues = new Set();
  const out = [];
  for (const d of decisions) {
    if (vues.has(d.cle)) continue;
    vues.add(d.cle);
    out.push(d);
    if (out.length >= MAX_DECISIONS) break;
  }
  return out;
}

/* ---------- action et réflexion ---------- */

async function compterProactifs(env, today) {
  const r = await un(env, "SELECT COUNT(*) AS n FROM cerveau_pensees WHERE jour = ? AND fait = 1 AND type = 'decision'", today);
  return Number(r && r.n) || 0;
}

async function compterSecurite(env, today) {
  const r = await un(env, "SELECT COUNT(*) AS n FROM cerveau_pensees WHERE jour = ? AND fait = 1 AND type = 'decision' AND categorie = 'securite'", today);
  return Number(r && r.n) || 0;
}

async function alerteAjouter(env, jour, cle, message) {
  try {
    const r = await dbRun(env,
      "INSERT OR IGNORE INTO espace_alertes (jour, cle, texte, fait, cree) VALUES (?, ?, ?, 0, ?)",
      jour, cle, texte(message, 700), new Date().toISOString());
    return Number(r && r.meta && r.meta.changes) > 0;
  } catch (e) {
    return false;
  }
}

export async function agir(env, ctx = {}, decisions = [], situation = {}) {
  const today = situation.today || jourParis();
  const messages = [];
  let budget = await compterProactifs(env, today);
  let securite = await compterSecurite(env, today);
  for (const d of (decisions || [])) {
    const p = await penseeAjouter(env, {
      cle: d.cle, type: "decision", categorie: d.categorie, sujet: d.sujet,
      constat: d.constat, decision: d.decision, confiance: d.confiance,
      source: d.source, boucle_id: d.boucle_id, fait: 0,
    });
    if (!p || !p.nouvelle) continue;
    const estSecu = d.categorie === "securite";
    const autorise = d.confiance >= 65 && (
      budget < MAX_PROACTIFS_JOUR || (estSecu && securite < MAX_SECURITE_JOUR)
    );
    if (!autorise) continue;

    const alerte = await alerteAjouter(env, today, "cerveau-" + d.cle, d.message);
    if (!alerte) continue;
    if (typeof ctx.filEcrire === "function") {
      try { await ctx.filEcrire(env, "telephone", "assistant", d.message); } catch (e) { /* conversation facultative */ }
    }
    if (typeof ctx.envoyerTelegram === "function") {
      try { await ctx.envoyerTelegram(env, "JARVIS — " + d.message); } catch (e) { /* Telegram facultatif */ }
    }
    if (typeof ctx.envoyerPush === "function") {
      try { await ctx.envoyerPush(env, "JARVIS — " + d.message, { tag: "cerveau-" + d.cle }); } catch (e) { /* push facultatif */ }
    }
    const now = new Date().toISOString();
    if (d.boucle_id) {
      try {
        await dbRun(env, "UPDATE cerveau_boucles SET relance = ?, maj = ?, statut = CASE WHEN statut = 'reporte' THEN 'ouvert' ELSE statut END WHERE id = ?", now, now, d.boucle_id);
      } catch (e) { /* rien */ }
    } else {
      // Toute proposition proactive devient une boucle : la réponse de Monsieur
      // (oui / non / plus tard) la ferme et sert de retour d'expérience.
      try {
        await boucleOuvrir(env, {
          cle: "prop:" + d.cle, type: estSecu ? "attente_reponse" : "attente_validation",
          categorie: d.apprentissageCle || d.categorie || d.source || "echeance",
          sujet: d.sujet, contexte: d.message, source: d.source || "cerveau",
        });
      } catch (e) { /* la proposition reste dans les pensées */ }
    }
    try { await dbRun(env, "UPDATE cerveau_pensees SET fait = 1 WHERE id = ?", p.id); } catch (e) { /* rien */ }
    budget += 1;
    if (estSecu) securite += 1;
    messages.push(d.message);
  }
  return { messages, budget };
}

export async function reflechir(env, situation, decisions, agis) {
  const today = (situation && situation.today) || jourParis();
  const now = new Date().toISOString();
  const top = (decisions || [])[0] || null;
  const humeur = (decisions || []).some((d) => d.confiance >= 80) ? "alerte"
    : (decisions || []).length ? "attention" : "calme";
  const focus = top ? top.sujet : "veille";
  const nb = (agis && agis.messages && agis.messages.length) || 0;
  const constat = "Cycle terminé : " + ((decisions || []).length) + " décision(s), "
    + nb + " message(s) envoyé(s)." + (top ? " Priorité : " + top.sujet + "." : "");
  const decision = nb ? "J'ai agi sur " + nb + " point(s)." : "Je garde le silence et je continue à observer.";
  try {
    await penseeAjouter(env, {
      cle: "reflexion:" + now.replace(/[:.]/g, "-"),
      type: "reflexion", categorie: "bilan", sujet: focus,
      constat, decision, confiance: top ? top.confiance : 50, source: "cycle",
    });
  } catch (e) { /* le cycle continue */ }
  await etatEcrire(env, "focus", focus);
  await etatEcrire(env, "humeur", humeur);
  await etatEcrire(env, "derniere_decision", top ? top.decision : "");
  await etatEcrire(env, "dernier_cycle", now);
  await etatEcrire(env, "derniere_observation", constat);
  const cycles = Number(await etatLire(env, "cycles") || 0) + 1;
  await etatEcrire(env, "cycles", cycles);
  return { focus, humeur, cycles, constat, decision };
}

/* ---------- boucle complète ---------- */

export async function boucleCerveau(env, ctx = {}) {
  if (!env || !env.DB) return { ok: false, erreur: "base absente" };
  await schemaCerveau(env);
  const maintenant = Date.now();
  const today = jourParis();
  const dernier = Date.parse(await etatLire(env, "dernier_cycle") || "") || 0;
  if (!ctx.forcer && dernier && maintenant - dernier < FRAICHEUR_MS) {
    return { ok: true, saute: "recent", aujourdhui: today };
  }
  await etatEcrire(env, "dernier_cycle", new Date(maintenant).toISOString());
  const situation = await percevoir(env, ctx);
  const connues = await clesConnues(env);
  const decisions = analyserSituation(situation, { connues, apprentissages: situation.apprentissages });
  const agis = await agir(env, ctx, decisions, situation);
  const bilan = await reflechir(env, situation, decisions, agis);
  return {
    ok: true, aujourdhui: today, decisions: decisions.length,
    messages: agis.messages || [], focus: bilan.focus, humeur: bilan.humeur,
    constat: bilan.constat, decision: bilan.decision,
    boucles: (situation.boucles || []).length,
  };
}

/* ---------- retour de Monsieur et apprentissage ---------- */

export async function observerReponse(env, texteBrut) {
  if (!env || !env.DB) return { ok: false };
  const t = String(texteBrut || "").trim();
  if (!t) return { ok: true, fermees: [], creees: [] };
  const res = { ok: true, fermees: [], creees: [] };

  // Un engagement dit en passant (« je dois… », « rappelle-moi de… ») devient
  // une boucle que le cerveau suivra.
  const m = /\?\s*$/.test(t) ? null : t.match(/(?:^|[.!?]\s+)(?:je dois|il faut que je|faut que je|rappelle-moi de|pense à|n'oublie pas de)\s+(.{4,140})/i);

  const norm = sansAccents(t).toLowerCase();
  const mot = norm.replace(/[.!?;]+$/g, "").trim();
  // « Ok merci » ou « d'accord, bonne nuit » ne sont pas des validations : il
  // faut un oui net, ou un oui suivi d'une action concrète.
  const ouiSeul = /^(?:oui|ouais|ok|d'accord|vas-y|fais-le|fais le|je le fais|j'ai fait|c'est fait|fait)$/.test(mot);
  const ouiAction = /^(?:oui|ouais|ok|d'accord|vas-y)\b[^.!?]{0,60}\b(?:ajoute|ajoute-le|fais|fais-le|crée|cree|rédige|redige|reporte|prépare|prepare|envoie|ouvre|supprime|marque)\b/.test(norm);
  const oui = ouiSeul || ouiAction || /^(?:oui|ouais)\b/.test(norm);
  const non = /^(?:non|nan|laisse|abandonne|je ne veux pas|non merci)\b/.test(norm)
    || /^(?:pas maintenant|plus tard)\b/.test(norm);

  // Rien a observer (salutation, question ordinaire...) : on sort avant toute
  // lecture ou creation de table. Le cerveau n'ajoute aucune latence aux
  // reponses locales.
  if (!m && !oui && !non) return res;

  const today = jourParis();
  await schemaCerveau(env);
  if (m) {
    const sujet = m[1].replace(/[.!?;]+$/g, "").trim();
    const cle = "engagement:" + slug(sujet);
    if (slug(sujet).length >= 3) {
      try {
        const b = await boucleOuvrir(env, {
          cle, type: "engagement", sujet, contexte: t, echeance: echeanceDe(t, today),
        });
        if (b.nouvelle) res.creees.push(sujet);
      } catch (e) { /* rien */ }
    }
  }
  if (!oui && !non) return res;

  const depuis = new Date(Date.now() - 72 * 3600000).toISOString();
  const b = await un(env,
    "SELECT * FROM cerveau_boucles WHERE statut = 'ouvert' AND cree >= ? ORDER BY id DESC LIMIT 1", depuis);
  if (!b) return res;
  const plusTard = /^(?:pas maintenant|plus tard)/.test(norm);
  const securiteNon = non && !plusTard && b.type === "attente_reponse";
  const statut = non ? (plusTard ? "reporte" : (securiteNon ? "repondu" : "abandonne")) : "repondu";
  const reponse = non ? (plusTard ? "plus_tard" : "non") : "oui";
  let effet = securiteNon ? "Monsieur dit que ce n'était pas lui : risque de sécurité à traiter."
    : plusTard ? "Monsieur a demandé à plus tard : reprise dans 24 h."
      : non ? "Monsieur a refusé." : "Monsieur a validé.";
  // Le cerveau exécute lui-même l'action sans ambiguïté : une intention
  // acceptée devient une tâche pour aujourd'hui.
  if (!non && b.categorie === "intention") {
    try {
      const now = new Date().toISOString();
      await dbRun(env,
        "INSERT INTO espace_taches (titre, notes, jour, fait, cree, maj) VALUES (?, ?, ?, 0, ?, ?)",
        texte(b.sujet, 300), "Créée par le cerveau (intention acceptée).", today, now, now);
      effet = "Tâche créée aujourd'hui : " + texte(b.sujet, 120);
    } catch (e) { /* espace pas encore prêt : le modèle prend le relais */ }
  }
  try {
    await boucleFermer(env, { id: b.id, statut, reponse, effet });
    try {
      await etatEcrire(env, "derniere_boucle", JSON.stringify({
        sujet: b.sujet, type: b.type, reponse, statut, quand: new Date().toISOString(),
      }));
    } catch (e) { /* contexte facultatif */ }
    res.fermees.push({ id: b.id, sujet: b.sujet, statut, effet });
  } catch (e) { /* rien */ }
  return res;
}

/* ---------- lecture pour le cockpit et le chat ---------- */

export async function etatCerveau(env) {
  await schemaCerveau(env);
  const etat = await etatTout(env);
  const pensees = await penseesLire(env, 30);
  const boucles = await lire(env, "SELECT * FROM cerveau_boucles ORDER BY CASE statut WHEN 'ouvert' THEN 0 ELSE 1 END, id DESC LIMIT 30");
  const retours = await lire(env, "SELECT * FROM cerveau_retours ORDER BY id DESC LIMIT 12");
  const maintenant = Date.now();
  return {
    ok: true,
    today: jourParis(),
    etat,
    pensees,
    boucles: boucles.map((b) => ({
      ...b,
      age_heures: b.cree ? Math.max(0, Math.round(((maintenant - (Date.parse(b.cree) || maintenant)) / 3600000) * 10) / 10) : 0,
    })),
    retours,
    apprentissages: await apprentissagesLire(env),
  };
}

export async function contexte(env) {
  if (!env || !env.DB) return "";
  try {
    await schemaCerveau(env);
    const etat = await etatTout(env);
    const boucles = await lire(env, "SELECT * FROM cerveau_boucles WHERE statut = 'ouvert' ORDER BY id DESC LIMIT 5");
    const depuis = new Date(Date.now() - 7 * 86400000).toISOString();
    const pensees = await lire(env, "SELECT sujet, decision, quand FROM cerveau_pensees WHERE type = 'decision' AND quand >= ? ORDER BY id DESC LIMIT 5", depuis);
    const appr = await apprentissagesLire(env);
    const lignes = [];
    if (etat.focus) {
      lignes.push("Focus actuel : " + texte(etat.focus, 140)
        + (etat.humeur ? " (" + texte(etat.humeur, 20) + ")" : ""));
    }
    if (etat.derniere_boucle) {
      try {
        const d = JSON.parse(etat.derniere_boucle);
        if (d && Date.now() - (Date.parse(d.quand) || 0) < 10 * 60000) {
          const verdict = d.type === "attente_reponse" && d.reponse === "non"
            ? "Monsieur dit que ce n'était pas lui : traite la sécurité en priorité"
            : d.reponse === "oui" ? "Monsieur a validé"
              : d.reponse === "plus_tard" ? "Monsieur a reporté (reprise dans 24 h)" : "Monsieur a refusé";
          lignes.push("Dernier retour de Monsieur (à l'instant) : « " + texte(d.sujet, 100)
            + " » → " + verdict + ". Agis en conséquence sans redemander sa réponse.");
        }
      } catch (e) { /* etat libre */ }
    }
    if (boucles.length) {
      lignes.push("Boucles ouvertes : " + boucles.map((b) => {
        const marque = b.type === "attente_reponse" ? " (sécurité, attends la réponse de Monsieur)"
          : b.type === "attente_validation" ? " (attends sa validation)"
            : b.type === "engagement" ? " (engagement de Monsieur)" : "";
        return texte(b.sujet, 100) + marque;
      }).join(" ; "));
    }
    if (pensees.length) {
      lignes.push("Dernières décisions : " + pensees.map((p) => texte(p.decision, 80) + " — " + texte(p.sujet, 80)).join(" ; "));
    }
    const lecons = Object.keys(appr).filter((type) => Number(appr[type].non) >= 2 && !Number(appr[type].oui));
    if (lecons.length) {
      lignes.push("Leçons : Monsieur a refusé plusieurs propositions (" + lecons.map((t) => texte(t, 30)).join(", ")
        + ") ; n'insiste pas sur ce type.");
    }
    if (!lignes.length) return "";
    return "État interne de JARVIS (mémoire de travail, à utiliser naturellement sans la réciter) :\n- "
      + lignes.join("\n- ");
  } catch (e) {
    return "";
  }
}

export async function resume(env) {
  const e = await etatCerveau(env);
  return {
    ok: e.ok, today: e.today, etat: e.etat,
    pensees: (e.pensees || []).length,
    boucles: (e.boucles || []).filter((b) => b.statut === "ouvert").length,
    retours: (e.retours || []).length,
  };
}
