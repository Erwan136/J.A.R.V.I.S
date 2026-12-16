/* JARVIS — la dimension d'après.
   Veilleur, précepteur, conseil, organisme, présence.
   Ce module ne dépend que de D1 et de fonctions fournies par le Worker. */

const schemasFaits = new WeakSet();

async function db(env, sql, ...args) {
  return env.DB.prepare(sql).bind(...args).run();
}
async function tous(env, sql, ...args) {
  const r = await env.DB.prepare(sql).bind(...args).all();
  return r.results || [];
}
async function un(env, sql, ...args) {
  return env.DB.prepare(sql).bind(...args).first();
}

export async function schemaDim(env) {
  if (!env || !env.DB) throw new Error("base absente");
  if (schemasFaits.has(env.DB)) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS dim_etat (cle TEXT PRIMARY KEY, valeur TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS dim_journal (id INTEGER PRIMARY KEY AUTOINCREMENT, quand TEXT, jour TEXT, type TEXT, texte TEXT, notifie INTEGER DEFAULT 0)"),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_dim_journal_jour ON dim_journal(jour)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS dim_intentions (id INTEGER PRIMARY KEY AUTOINCREMENT, texte TEXT NOT NULL, echeance TEXT DEFAULT '', statut TEXT DEFAULT 'active', cree TEXT, maj TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS dim_competences (id INTEGER PRIMARY KEY AUTOINCREMENT, matiere TEXT DEFAULT '', nom TEXT NOT NULL, niveau REAL DEFAULT 0, facilite REAL DEFAULT 2.5, intervalle INTEGER DEFAULT 1, prochaine TEXT DEFAULT '', essais INTEGER DEFAULT 0, reussites INTEGER DEFAULT 0, cree TEXT, maj TEXT)"),
    env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_dim_comp_unique ON dim_competences(matiere, nom)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS dim_tentatives (id INTEGER PRIMARY KEY AUTOINCREMENT, competence_id INTEGER, question TEXT, reponse TEXT, note INTEGER, feedback TEXT, cree TEXT)"),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_dim_tent_comp ON dim_tentatives(competence_id)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS dim_conseils (id INTEGER PRIMARY KEY AUTOINCREMENT, question TEXT, synthese TEXT, cree TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS dim_avis (id INTEGER PRIMARY KEY AUTOINCREMENT, conseil_id INTEGER, role TEXT, texte TEXT, cree TEXT)"),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_dim_avis_conseil ON dim_avis(conseil_id)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS dim_revues (id INTEGER PRIMARY KEY AUTOINCREMENT, quand TEXT, constats TEXT, propositions TEXT, cree TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS dim_presences (appareil TEXT PRIMARY KEY, nom TEXT, dernier TEXT, etat TEXT)"),
  ]);
  schemasFaits.add(env.DB);
}

/* ---------- dates ---------- */

export function jourParis(d = new Date()) {
  return new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(d);
}

export function heureParis(d = new Date()) {
  const s = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris", hour: "2-digit", hour12: false,
  }).format(d);
  const m = s.match(/\d+/);
  return m ? Number(m[0]) : 0;
}

export function momentDe(h) {
  const n = Number(h);
  if (n >= 5 && n < 9) return "matin";
  if (n >= 9 && n < 12) return "cours";
  if (n >= 12 && n < 14) return "midi";
  if (n >= 14 && n < 18) return "apresmidi";
  if (n >= 18 && n < 22) return "soir";
  return "nuit";
}

export function ajouterJours(jour, n) {
  const d = new Date(String(jour || jourParis()) + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + Number(n || 0));
  return d.toISOString().slice(0, 10);
}

function dateLongue(jour) {
  try {
    return new Date(jour + "T12:00:00Z").toLocaleDateString("fr-FR", {
      weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris",
    });
  } catch (e) {
    return jour;
  }
}

function heureEvenement(e) {
  const d = String((e && e.debut) || "");
  if (!d) return "";
  if (d.length === 10) return "journée";
  const x = new Date(d);
  if (isNaN(x.getTime())) return "";
  return x.toLocaleTimeString("fr-FR", {
    hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris",
  });
}

function txt(v, max) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max || 500);
}

function lignesEcole(ecole) {
  if (!ecole || !ecole.texte) return [];
  return String(ecole.texte).split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^(Releve|Eleve|Moyenne|DERNIERES NOTES|À faire|A faire|Devoirs)/i.test(l))
    .slice(0, 8);
}

async function etatEcrire(env, cle, valeur) {
  await db(env, "INSERT INTO dim_etat (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
    cle, String(valeur == null ? "" : valeur));
}

async function budget(env) {
  const today = jourParis();
  const n = await un(env, "SELECT COUNT(*) AS n FROM dim_journal WHERE jour = ? AND notifie = 1", today);
  return { utilise: Number(n && n.n) || 0, max: 3 };
}

/* ---------- veille ---------- */

export async function veilleLire(env) {
  await schemaDim(env);
  const etat = {};
  for (const r of await tous(env, "SELECT cle, valeur FROM dim_etat")) etat[r.cle] = r.valeur;
  const intentions = await tous(env,
    "SELECT * FROM dim_intentions ORDER BY CASE statut WHEN 'active' THEN 0 ELSE 1 END, echeance = '', echeance, id DESC LIMIT 40");
  const journal = await tous(env, "SELECT * FROM dim_journal ORDER BY id DESC LIMIT 12");
  return {
    etat, intentions, journal,
    today: jourParis(),
    budget: await budget(env),
  };
}

export async function veilleRun(env, ctx = {}) {
  await schemaDim(env);
  const maintenant = ctx.maintenant ? new Date(ctx.maintenant) : new Date();
  const today = jourParis(maintenant);
  const h = heureParis(maintenant);
  const moment = momentDe(h);
  const now = maintenant.toISOString();
  const etat = {};
  for (const r of await tous(env, "SELECT cle, valeur FROM dim_etat")) etat[r.cle] = r.valeur;
  const intentions = await tous(env,
    "SELECT * FROM dim_intentions WHERE statut = 'active' ORDER BY echeance = '', echeance, id");
  const dues = intentions.filter((i) => !i.echeance || i.echeance <= today);
  const taches = ((ctx.espace && ctx.espace.taches) || []).filter((t) => !Number(t.fait));
  const retards = taches.filter((t) => t.jour && t.jour < today);
  const auj = taches.filter((t) => t.jour === today);
  const demain = taches.filter((t) => t.jour === ajouterJours(today, 1));
  const events = (ctx.agenda && ctx.agenda.evenements) || [];
  const evAuj = events.filter((e) => String(e.debut || "").slice(0, 10) === today);
  const evDem = events.filter((e) => String(e.debut || "").slice(0, 10) === ajouterJours(today, 1));
  const ecole = lignesEcole(ctx.ecole);
  const devoirs = ecole.filter((l) => /^\d{4}-\d{2}-\d{2}/.test(l)
    || /devoir|controle|contrôle|rendre|exercice|évaluation|evaluation/i.test(l)).slice(0, 5);
  const meteo = txt(ctx.meteo, 300);
  const type = h >= 6 && h < 11 ? "matin" : (h >= 19 && h < 23 ? "soir" : "point");
  const deja = type !== "point" && etat.brief_jour === today && etat.brief_type === type;
  if (deja && !ctx.forcer) {
    return {
      ok: true, brief: etat.brief || "", type, envoye: false,
      raison: "déjà dit", budget: await budget(env), moment, humeur: etat.humeur || "veille",
    };
  }

  const morceaux = [];
  if (type === "matin") {
    morceaux.push("Bonjour Monsieur. Nous sommes le " + dateLongue(today) + ".");
    if (evAuj.length) {
      morceaux.push("Agenda : " + evAuj.slice(0, 5)
        .map((e) => (heureEvenement(e) ? heureEvenement(e) + " " : "") + txt(e.titre, 80)).join(" · ") + ".");
    }
    if (auj.length) {
      morceaux.push("À faire aujourd'hui : " + auj.slice(0, 5).map((t) => txt(t.titre, 90)).join(" · ") + ".");
    }
    if (devoirs.length) morceaux.push("École : " + devoirs.join(" · "));
    if (dues.length) {
      morceaux.push("Intentions : " + dues.slice(0, 4).map((i) => txt(i.texte, 90)).join(" · ") + ".");
    }
    if (meteo) morceaux.push("Météo : " + meteo.split("\n")[0]);
    if (!evAuj.length && !auj.length && !devoirs.length) {
      morceaux.push("Rien d'imposé aujourd'hui. Choisis une seule priorité, et je m'occupe du reste.");
    }
  } else if (type === "soir") {
    morceaux.push("Bilan du " + dateLongue(today) + ".");
    if (auj.length || retards.length) {
      morceaux.push("Reste : " + [...retards, ...auj].slice(0, 5)
        .map((t) => txt(t.titre, 90)).join(" · ") + ".");
    } else {
      morceaux.push("Les tâches du jour sont faites.");
    }
    if (evDem.length) {
      morceaux.push("Demain : " + evDem.slice(0, 4)
        .map((e) => (heureEvenement(e) ? heureEvenement(e) + " " : "") + txt(e.titre, 80)).join(" · ") + ".");
    }
    if (demain.length) {
      morceaux.push("À préparer : " + demain.slice(0, 4).map((t) => txt(t.titre, 90)).join(" · ") + ".");
    }
    if (dues.length) {
      morceaux.push("Intentions encore ouvertes : " + dues.slice(0, 4).map((i) => txt(i.texte, 90)).join(" · ") + ".");
    }
  } else {
    const urgences = [];
    if (retards.length) urgences.push(retards.length + " tâche" + (retards.length > 1 ? "s" : "") + " en retard");
    if (dues.length) urgences.push(dues.length + " intention" + (dues.length > 1 ? "s" : "") + " à échéance");
    if (evAuj.length) urgences.push(evAuj.length + " rendez-vous aujourd'hui");
    if (!urgences.length && !(ctx.forcer && auj.length)) {
      await etatEcrire(env, "dernier", now);
      await etatEcrire(env, "humeur", "veille");
      return {
        ok: true, brief: "Rien à signaler. Je veille.", type: "silence", envoye: false,
        budget: await budget(env), moment, humeur: "veille",
      };
    }
    if (urgences.length) {
      morceaux.push("Point de " + (h < 18 ? "journée" : "soirée") + " : " + urgences.join(", ") + ".");
      if (retards.length) {
        morceaux.push("La plus ancienne : « " + txt(retards[0].titre, 100) + " ».");
      }
    } else {
      morceaux.push("Point de journée : " + auj.length + " tâche" + (auj.length > 1 ? "s" : "") + " aujourd'hui.");
    }
  }

  const texte = morceaux.filter(Boolean).join("\n");
  if (type === "point" && !ctx.forcer && etat.point_jour === today && etat.point_texte === texte) {
    return {
      ok: true, brief: texte, type, envoye: false, raison: "déjà signalé",
      budget: await budget(env), moment, humeur: etat.humeur || "alerte",
    };
  }
  const b = await budget(env);
  const urgence = retards.length > 0 || dues.length > 0 || evAuj.length > 0;
  // Le brief du matin et le bilan du soir sont garantis : ils ne sont jamais
  // bloques par le plafond de notifications de la journee (reserve aux points).
  const briefQuotidien = type === "matin" || type === "soir";
  const veutEnvoyer = ctx.envoi !== false && (briefQuotidien || (b.utilise < b.max && urgence));
  let envoye = false;
  let envoiInfo = "";
  if (veutEnvoyer && typeof ctx.envoyerTelegram === "function") {
    try {
      envoiInfo = await ctx.envoyerTelegram(env, "JARVIS — " + texte);
      envoye = /envoye|envoyé/i.test(String(envoiInfo));
    } catch (e) {
      envoiInfo = String((e && e.message) || e);
    }
  }
  if (veutEnvoyer && typeof ctx.envoyerPush === "function") {
    try {
      const r = await ctx.envoyerPush(env, "JARVIS — " + texte, {
        titre: type === "matin" ? "JARVIS — brief du matin" : type === "soir" ? "JARVIS — bilan du soir" : "JARVIS",
        tag: "brief-" + type,
      });
      const s = String(r || "");
      if (/envoye|envoyé/i.test(s) && !/aucun/i.test(s)) {
        envoye = true;
        envoiInfo = (envoiInfo ? envoiInfo + " · " : "") + s;
      }
    } catch (e) { /* push facultatif */ }
  }
  await db(env,
    "INSERT INTO dim_journal (quand, jour, type, texte, notifie) VALUES (?, ?, ?, ?, ?)",
    now, today, type, texte, envoye ? 1 : 0);
  const humeur = type === "matin" ? "matin" : type === "soir" ? "soir" : (urgence ? "alerte" : "veille");
  await etatEcrire(env, "brief", texte);
  await etatEcrire(env, "brief_jour", today);
  await etatEcrire(env, "brief_type", type);
  await etatEcrire(env, "humeur", humeur);
  await etatEcrire(env, "dernier", now);
  if (type === "point") {
    await etatEcrire(env, "point_jour", today);
    await etatEcrire(env, "point_texte", texte);
  }
  return {
    ok: true, brief: texte, type, envoye, envoiInfo,
    budget: await budget(env), moment, humeur, intentions: dues.length,
  };
}

/* ---------- intentions ---------- */

export async function intentionAjouter(env, o = {}) {
  await schemaDim(env);
  const texte = txt(o.texte, 300);
  if (!texte) throw new Error("intention vide");
  const echeance = /^\d{4}-\d{2}-\d{2}$/.test(String(o.echeance || "")) ? String(o.echeance) : "";
  const now = new Date().toISOString();
  const r = await db(env,
    "INSERT INTO dim_intentions (texte, echeance, statut, cree, maj) VALUES (?, ?, 'active', ?, ?)",
    texte, echeance, now, now);
  return { ok: true, id: r.meta && r.meta.last_row_id, texte, echeance };
}

export async function intentionMaj(env, o = {}) {
  await schemaDim(env);
  const id = Number(o.id) || 0;
  if (!id) throw new Error("intention inconnue");
  const statut = o.statut === "faite" ? "faite" : (o.statut === "abandonnee" ? "abandonnee" : "active");
  await db(env, "UPDATE dim_intentions SET statut = ?, maj = ? WHERE id = ?",
    statut, new Date().toISOString(), id);
  return { ok: true, id, statut };
}

/* ---------- précepteur ---------- */

export function sm2(c = {}, qualite, today = jourParis()) {
  const q = Math.max(0, Math.min(5, Math.round(Number(qualite) || 0)));
  const essais = Number(c.essais) || 0;
  let intervalle = Number(c.intervalle) || 1;
  let facilite = Number(c.facilite) || 2.5;
  let reussites = Number(c.reussites) || 0;
  if (q < 3) {
    intervalle = 1;
  } else {
    if (essais === 0) intervalle = 1;
    else if (essais === 1) intervalle = 6;
    else intervalle = Math.max(1, Math.round(intervalle * facilite));
    reussites += 1;
  }
  facilite = Math.min(3.2, Math.max(1.3, facilite + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))));
  const niveau = Math.round(((((Number(c.niveau) || 0) * essais) + q) / (essais + 1)) * 10) / 10;
  return {
    niveau,
    facilite: Math.round(facilite * 100) / 100,
    intervalle,
    prochaine: ajouterJours(today, intervalle),
    essais: essais + 1,
    reussites,
  };
}

export async function tuteurEtat(env) {
  await schemaDim(env);
  const today = jourParis();
  const competences = await tous(env,
    "SELECT * FROM dim_competences ORDER BY prochaine = '', prochaine, matiere, nom");
  const dues = competences.filter((c) => !c.prochaine || c.prochaine <= today);
  const tentatives = await tous(env, "SELECT * FROM dim_tentatives ORDER BY id DESC LIMIT 12");
  const total = competences.reduce((s, c) => s + (Number(c.niveau) || 0), 0);
  return {
    today, competences, dues, tentatives,
    maitrise: competences.length ? Math.round((total / (competences.length * 5)) * 100) : 0,
  };
}

export async function tuteurDetail(env, id) {
  await schemaDim(env);
  const competence = await un(env, "SELECT * FROM dim_competences WHERE id = ?", Number(id) || 0);
  if (!competence) throw new Error("compétence inconnue");
  const tentatives = await tous(env, "SELECT * FROM dim_tentatives WHERE competence_id = ? ORDER BY id DESC LIMIT 20", competence.id);
  return { ok: true, competence, tentatives };
}

export async function tuteurAjouter(env, o = {}) {
  await schemaDim(env);
  const nom = txt(o.nom, 160);
  if (!nom) throw new Error("nom de compétence vide");
  const matiere = txt(o.matiere, 80) || "Général";
  const today = jourParis();
  const now = new Date().toISOString();
  await db(env,
    "INSERT OR IGNORE INTO dim_competences (matiere, nom, niveau, facilite, intervalle, prochaine, essais, reussites, cree, maj) VALUES (?, ?, 0, 2.5, 1, ?, 0, 0, ?, ?)",
    matiere, nom, today, now, now);
  const c = await un(env, "SELECT * FROM dim_competences WHERE matiere = ? AND nom = ?", matiere, nom);
  return { ok: true, id: c && c.id, competence: c };
}

export async function tuteurRepondre(env, o = {}) {
  await schemaDim(env);
  const id = Number(o.competence_id) || 0;
  if (!id) throw new Error("compétence inconnue");
  const c = await un(env, "SELECT * FROM dim_competences WHERE id = ?", id);
  if (!c) throw new Error("compétence inconnue");
  const note = Math.max(0, Math.min(5, Math.round(Number(o.note) || 0)));
  const suite = sm2(c, note);
  const now = new Date().toISOString();
  await db(env,
    "UPDATE dim_competences SET niveau = ?, facilite = ?, intervalle = ?, prochaine = ?, essais = ?, reussites = ?, maj = ? WHERE id = ?",
    suite.niveau, suite.facilite, suite.intervalle, suite.prochaine, suite.essais, suite.reussites, now, id);
  await db(env,
    "INSERT INTO dim_tentatives (competence_id, question, reponse, note, feedback, cree) VALUES (?, ?, ?, ?, ?, ?)",
    id, txt(o.question, 1000), txt(o.reponse, 3000), note, txt(o.feedback, 2000), now);
  return { ok: true, id, ...suite };
}

function extraireJson(texte) {
  const s = String(texte || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b < a) return null;
  try {
    return JSON.parse(s.slice(a, b + 1));
  } catch (e) {
    return null;
  }
}

export async function tuteurQuestion(env, o = {}, gemini) {
  await schemaDim(env);
  const id = Number(o.competence_id) || 0;
  const c = await un(env, "SELECT * FROM dim_competences WHERE id = ?", id);
  if (!c) throw new Error("compétence inconnue");
  const consigne = "Tu es le précepteur de JARVIS. Monsieur travaille « " + txt(c.nom, 160)
    + " » en " + txt(c.matiere, 80) + " (niveau lycée).\n"
    + "Génère UNE question courte, qui se répond en 2 à 6 lignes, avec un indice et la réponse attendue.\n"
    + "Pas de QCM. Ne donne pas la réponse dans la question.\n"
    + 'Réponds uniquement par un JSON valide : {"question":"...","indice":"...","attendu":"..."}';
  try {
    const brut = await gemini(consigne, { json: true, useCase: "tuteur", max: 700, temp: 0.6 });
    const j = extraireJson(brut);
    if (j && j.question) {
      return {
        ok: true,
        competence: c,
        question: txt(j.question, 1000),
        indice: txt(j.indice, 600),
        attendu: txt(j.attendu, 1200),
      };
    }
  } catch (e) { /* repli local */ }
  return {
    ok: true,
    competence: c,
    question: "Explique « " + txt(c.nom, 160) + " » avec tes mots, puis donne un exemple.",
    indice: "Commence par la définition, puis un cas concret.",
    attendu: "",
    sansIA: true,
  };
}

export async function tuteurCorriger(env, o = {}, gemini) {
  await schemaDim(env);
  const id = Number(o.competence_id) || 0;
  const c = await un(env, "SELECT * FROM dim_competences WHERE id = ?", id);
  if (!c) throw new Error("compétence inconnue");
  const question = txt(o.question, 1200);
  const reponse = txt(o.reponse, 3000);
  if (!reponse) throw new Error("réponse vide");
  const consigne = "Tu es le précepteur de JARVIS. Monsieur répond à une question de « " + txt(c.nom, 160)
    + " » (" + txt(c.matiere, 80) + ").\n\nQuestion : " + question
    + "\n\nRéponse de Monsieur : " + reponse
    + "\n\nÉvalue la réponse sur 5. Sois exigeant mais juste. Une réponse vide ou hors sujet vaut 0. "
    + "Note la compréhension, pas l'orthographe.\n"
    + 'Réponds uniquement par un JSON valide : {"note":0,"feedback":"2 à 4 phrases en français","attendu":"la réponse attendue en 2 à 5 lignes"}';
  try {
    const brut = await gemini(consigne, { json: true, useCase: "tuteur", max: 800, temp: 0.2 });
    const j = extraireJson(brut);
    if (j && Number.isFinite(Number(j.note))) {
      return {
        ok: true,
        note: Math.max(0, Math.min(5, Math.round(Number(j.note)))),
        feedback: txt(j.feedback, 2000),
        attendu: txt(j.attendu, 2000),
        competence: c,
      };
    }
  } catch (e) { /* repli */ }
  return {
    ok: true,
    auto: true,
    feedback: "Je ne peux pas corriger automatiquement pour l'instant. Relis ta réponse et note-toi honnêtement.",
    attendu: "",
    competence: c,
  };
}

/* ---------- conseil ---------- */

export async function conseilLancer(env, o = {}, ctx = {}) {
  await schemaDim(env);
  const question = txt(o.question, 1200);
  if (!question) throw new Error("question vide");
  if (typeof ctx.gemini !== "function") throw new Error("Gemini absent");
  const contexte = txt(ctx.contexte, 3500);
  const base = "Contexte de Monsieur :\n" + (contexte || "(rien de particulier)")
    + "\n\nQuestion : " + question;
  const roles = [
    ["planificateur", "Tu es le planificateur de JARVIS. Tu organises le temps, les priorités et les dépendances. Tu repères les conflits et tu proposes un ordre réaliste."],
    ["professeur", "Tu es le précepteur de JARVIS. Tu analyses ce que Monsieur doit apprendre, réviser ou comprendre. Tu repères les lacunes et tu proposes une méthode."],
    ["ingenieur", "Tu es l'ingénieur de JARVIS. Tu analyses la faisabilité, les outils, les étapes techniques et les risques. Tu proposes le chemin le plus court."],
  ];
  const avis = await Promise.all(roles.map(async (paire) => {
    const role = paire[0];
    const consigne = paire[1];
    try {
      const t = await ctx.gemini(consigne + "\n\n" + base
        + "\n\nRéponds en français, en 5 puces maximum, sans préambule.", {
        useCase: "conseil", max: 520, temp: 0.5,
      });
      return { role, texte: txt(t, 2000) };
    } catch (e) {
      return { role, texte: "", erreur: txt((e && e.message) || e, 160) };
    }
  }));
  const valides = avis.filter((a) => a.texte);
  if (!valides.length) throw new Error("Gemini indisponible pour le conseil");
  let synthese = "";
  try {
    synthese = await ctx.gemini(
      "Tu es JARVIS. Voici trois avis (planificateur, professeur, ingénieur) sur la question de Monsieur.\n\n"
      + base + "\n\nAvis :\n" + valides.map((a) => "- " + a.role + " : " + a.texte).join("\n")
      + "\n\nSynthétise en une décision claire, 3 à 5 puces, puis termine par UNE action à faire aujourd'hui. "
      + "Ne répète pas les trois avis. Sois concret et honnête sur les incertitudes.", {
      useCase: "conseil", max: 550, temp: 0.3,
    });
  } catch (e) {
    synthese = "Synthèse : " + valides.map((a) => a.role + " — " + String(a.texte).split("\n")[0]).join(" | ");
  }
  const now = new Date().toISOString();
  const r = await db(env, "INSERT INTO dim_conseils (question, synthese, cree) VALUES (?, ?, ?)",
    question, txt(synthese, 4000), now);
  const id = r.meta && r.meta.last_row_id;
  for (const a of avis) {
    await db(env, "INSERT INTO dim_avis (conseil_id, role, texte, cree) VALUES (?, ?, ?, ?)",
      id, a.role, txt(a.texte, 4000), now);
  }
  return { ok: true, id, question, avis, synthese, cree: now };
}

export async function conseilDernier(env) {
  await schemaDim(env);
  const c = await un(env, "SELECT * FROM dim_conseils ORDER BY id DESC LIMIT 1");
  if (!c) return null;
  const avis = await tous(env, "SELECT role, texte FROM dim_avis WHERE conseil_id = ? ORDER BY id", c.id);
  return { ...c, avis };
}

/* ---------- organisme ---------- */

export async function organismeRevue(env) {
  await schemaDim(env);
  const today = jourParis();
  const depuis = ajouterJours(today, -7) + "T00:00:00.000Z";
  const constats = [];
  let totalProps = 0;
  let echecsProps = 0;
  try {
    const p = await tous(env, "SELECT statut, COUNT(*) AS n FROM propositions GROUP BY statut");
    totalProps = p.reduce((s, x) => s + (Number(x.n) || 0), 0);
    echecsProps = p.filter((x) => /echec|erreur|annul/i.test(String(x.statut || "")))
      .reduce((s, x) => s + (Number(x.n) || 0), 0);
    if (totalProps) constats.push(totalProps + " modification" + (totalProps > 1 ? "s" : "")
      + " suivie" + (totalProps > 1 ? "s" : "") + " (" + p.map((x) => x.statut + " : " + x.n).join(", ") + ").");
  } catch (e) { /* table absente */ }
  let traces = 0;
  try {
    const t = await un(env, "SELECT COUNT(*) AS n FROM traces WHERE quand >= ?", depuis);
    traces = Number(t && t.n) || 0;
    constats.push(traces + " trace" + (traces > 1 ? "s" : "") + " sur 7 jours.");
  } catch (e) { /* rien */ }
  let seances = 0;
  let competences = 0;
  try {
    const s = await un(env, "SELECT COUNT(*) AS n FROM dim_tentatives WHERE cree >= ?", depuis);
    seances = Number(s && s.n) || 0;
    const c = await un(env, "SELECT COUNT(*) AS n FROM dim_competences");
    competences = Number(c && c.n) || 0;
    constats.push(seances + " tentative" + (seances > 1 ? "s" : "") + " de tutorat, "
      + competences + " compétence" + (competences > 1 ? "s" : "") + " suivie" + (competences > 1 ? "s" : "") + ".");
  } catch (e) { /* rien */ }
  let retards = 0;
  try {
    const t = await un(env, "SELECT COUNT(*) AS n FROM espace_taches WHERE fait = 0 AND jour <> '' AND jour < ?", today);
    retards = Number(t && t.n) || 0;
    if (retards) constats.push(retards + " tâche" + (retards > 1 ? "s" : "") + " en retard.");
  } catch (e) { /* rien */ }
  let relations = 0;
  try {
    const r = await un(env, "SELECT COUNT(*) AS n FROM relations");
    relations = Number(r && r.n) || 0;
    if (relations) constats.push(relations + " relation" + (relations > 1 ? "s" : "") + " dans la carte.");
  } catch (e) { /* rien */ }

  const propositions = [];
  if (echecsProps) {
    propositions.push("Afficher la raison des échecs de modification et relancer en un clic depuis le panneau.");
  }
  if (retards) {
    propositions.push("Créer un tri express des tâches en retard : les trois plus anciennes, en cinq minutes.");
  }
  if (competences && !seances) {
    propositions.push("Ajouter un rappel de dix minutes de tutorat dans le cockpit, au moment le plus libre.");
  }
  if (totalProps && !echecsProps) {
    propositions.push("Afficher le temps moyen d'une modification et le nombre de validations en attente.");
  }
  if (!relations) {
    propositions.push("Après chaque conversation, proposer une relation à retenir dans la carte, avec validation.");
  }
  while (propositions.length < 3) {
    propositions.push([
      "Ajouter un bouton « rejouer la dernière veille » avec la date et l'heure.",
      "Afficher dans le cockpit ce que JARVIS a appris cette semaine.",
      "Créer un mode « silence » qui coupe les notifications jusqu'à demain matin.",
    ][propositions.length % 3]);
  }
  const quand = new Date().toISOString();
  const r = await db(env, "INSERT INTO dim_revues (quand, constats, propositions, cree) VALUES (?, ?, ?, ?)",
    quand, JSON.stringify(constats), JSON.stringify(propositions.slice(0, 3)), quand);
  return {
    ok: true,
    id: r.meta && r.meta.last_row_id,
    quand, constats, propositions: propositions.slice(0, 3),
  };
}

export async function organismeLire(env) {
  await schemaDim(env);
  const rows = await tous(env, "SELECT * FROM dim_revues ORDER BY id DESC LIMIT 5");
  return rows.map((r) => {
    let constats = [];
    let propositions = [];
    try { constats = JSON.parse(r.constats || "[]"); } catch (e) { constats = []; }
    try { propositions = JSON.parse(r.propositions || "[]"); } catch (e) { propositions = []; }
    return { ...r, constats, propositions };
  });
}

export async function organismeConstruire(env, o = {}, ctx = {}) {
  await schemaDim(env);
  const demande = txt(o.texte, 2000);
  if (!demande) throw new Error("proposition vide");
  if (typeof ctx.propositionsTable !== "function") throw new Error("propositions indisponibles");
  await ctx.propositionsTable(env);
  const now = new Date().toISOString();
  const r = await db(env,
    "INSERT INTO propositions (demande, resume, statut, cible, cree, maj) VALUES (?, ?, ?, ?, ?, ?)",
    "Améliorer JARVIS : " + demande,
    "Revue de l'organisme : " + demande,
    "a_generer_web", "web", now, now);
  const id = r.meta && r.meta.last_row_id;
  let lance = false;
  if (typeof ctx.declencher === "function") {
    try { lance = await ctx.declencher(); } catch (e) { lance = false; }
  }
  return { ok: true, id, lance };
}

/* ---------- présence ---------- */

export async function presenceMaj(env, o = {}) {
  await schemaDim(env);
  const appareil = txt(o.appareil, 80) || "inconnu";
  const nom = txt(o.nom, 80) || "Appareil";
  const etat = txt(o.etat, 40) || "actif";
  const now = new Date().toISOString();
  await db(env,
    "INSERT INTO dim_presences (appareil, nom, dernier, etat) VALUES (?, ?, ?, ?) "
    + "ON CONFLICT(appareil) DO UPDATE SET nom = excluded.nom, dernier = excluded.dernier, etat = excluded.etat",
    appareil, nom, now, etat);
  return { ok: true, appareil, nom, etat, dernier: now };
}

export async function presenceLire(env) {
  await schemaDim(env);
  const seuil = new Date(Date.now() - 120000).toISOString();
  return await tous(env, "SELECT * FROM dim_presences WHERE dernier >= ? ORDER BY dernier DESC", seuil);
}
