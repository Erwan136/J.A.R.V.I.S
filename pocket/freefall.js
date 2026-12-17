/* JARVIS Freefall — branche toutes les capacites de Freefall (agent ecran
   open source, MIT, https://github.com/walidboulanouar/freefall) dans JARVIS.

   Freefall tourne sur le PC de Monsieur : il voit l'ecran, planifie une
   commande par ligne et agit avec son propre garde-fou (confirmation avant
   envoi, suppression, paiement). Son serveur MCP local expose neuf outils :
   observer, lancer une tache, suivre une tache, lister les taches, agir
   (lignes de commande), decider, pointer, arreter, changer de mode.

   Le Worker Cloudflare ne peut pas joindre 127.0.0.1 : le pont
   freefall_pc.py sur le PC interroge /freefall/agent, execute l'outil MCP
   demande en local et renvoie le resultat (et la capture d'ecran) ici. La
   page /freefall et l'outil de chat freefall passent par ce relais. */

export const FREEFALL_MODES = ["dry-run", "background", "drive", "guide"];

export const FREEFALL_OUTILS = [
  { nom: "freefall_observe", titre: "Observer l'écran", description: "Dernière capture JPEG, libellé, mode et état des tâches." },
  { nom: "freefall_run_task", titre: "Lancer une tâche", description: "Confie une tâche à Freefall (dry-run, background, drive ou guide)." },
  { nom: "freefall_task_status", titre: "Suivre une tâche", description: "État, notes et résultat d'une tâche par son identifiant." },
  { nom: "freefall_tasks", titre: "Lister les tâches", description: "Tâches actives, en attente, finies ou arrêtées de la session." },
  { nom: "freefall_act", titre: "Agir (commandes)", description: "Exécute des lignes de commande Freefall (click, type, press, scroll, open...) via le garde-fou." },
  { nom: "freefall_decide", titre: "Décider", description: "Questions fermées sur l'écran : prédicat, choix ou score." },
  { nom: "freefall_point", titre: "Pointer", description: "Confie un geste court à la voie pointeur (Dexter) si elle est configurée." },
  { nom: "freefall_stop", titre: "Arrêter", description: "Annule la tâche en cours et les commandes en attente." },
  { nom: "freefall_set_mode", titre: "Changer de mode", description: "Bascule entre dry-run, background, drive et guide quand Freefall est au repos." },
  { nom: "freefall_diagnostic", titre: "Diagnostic", description: "Vérifie Freefall sur le PC : MCP, CLI, version, modèles, permissions." },
  { nom: "freefall_capacites", titre: "Capacités MCP", description: "Liste les outils MCP réellement exposés par Freefall sur le PC." },
  { nom: "freefall_modeles", titre: "Modèles", description: "Liste les modèles disponibles (freefall models --json)." },
];

export const FREEFALL_AIDE_LIGNES = [
  'click X Y [left|right|middle] [xN]',
  'double X Y',
  'drag X1 Y1 X2 Y2',
  'scroll X Y DX DY',
  'type "texte"',
  'press KEY[+KEY]',
  'wait MS',
  'open "Safari"',
  'say "réponse courte"',
  'done "résumé"',
  'task add "..." | task activate ID | task done ID',
  'point "Cliquer sur le bouton Appliquer"',
].join("\n");

const OUTILS_MCP = new Set([
  "freefall_observe", "freefall_run_task", "freefall_task_status", "freefall_tasks",
  "freefall_act", "freefall_decide", "freefall_point", "freefall_stop", "freefall_set_mode",
]);
const OUTILS_INTERNES = new Set(["freefall_diagnostic", "freefall_capacites", "freefall_modeles"]);
const ALIAS_OUTILS = {
  etat: "freefall_diagnostic", diagnostic: "freefall_diagnostic", doctor: "freefall_diagnostic",
  capacites: "freefall_capacites", outils: "freefall_capacites",
  modeles: "freefall_modeles", models: "freefall_modeles",
  voir: "freefall_observe", observer: "freefall_observe", ecran: "freefall_observe", observe: "freefall_observe",
  tache: "freefall_run_task", demarrer: "freefall_run_task", lancer: "freefall_run_task", run: "freefall_run_task",
  statut: "freefall_task_status", task_status: "freefall_task_status",
  taches: "freefall_tasks", liste: "freefall_tasks", tasks: "freefall_tasks",
  agir: "freefall_act", action: "freefall_act", commandes: "freefall_act", act: "freefall_act",
  decider: "freefall_decide", decide: "freefall_decide",
  pointer: "freefall_point", point: "freefall_point",
  stop: "freefall_stop", arreter: "freefall_stop",
  mode: "freefall_set_mode", set_mode: "freefall_set_mode",
};

const FRAICHEUR_AGENT_MS = 30000;
const DELAI_APPEL_MS = 20000;
const DELAI_EN_COURS_MS = 120000;
const MAX_IMAGE = 1600000;
const MAX_RESULTAT = 120000;

function texte(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").trim().slice(0, max || 500);
}

function maintenant() {
  return new Date().toISOString();
}

function lireJson(brut, defaut) {
  if (brut && typeof brut === "object") return brut;
  try {
    const v = JSON.parse(String(brut == null ? "" : brut));
    return v == null ? defaut : v;
  } catch (e) {
    return defaut;
  }
}

async function dbTous(ctx, sql, binds) {
  const st = ctx.env.DB.prepare(sql);
  const r = binds && binds.length ? await st.bind(...binds).all() : await st.all();
  return (r && r.results) || [];
}

async function dbUn(ctx, sql, binds) {
  const st = ctx.env.DB.prepare(sql);
  return binds && binds.length ? await st.bind(...binds).first() : await st.first();
}

async function dbExec(ctx, sql, binds) {
  const st = ctx.env.DB.prepare(sql);
  return binds && binds.length ? await st.bind(...binds).run() : await st.run();
}

const pretes = new WeakSet();
// Memo par base D1 : deux bases (tests, plusieurs ponts) ne partagent pas
// leur cadence de battement ni le dernier etat ecrit.
const memoParDb = new WeakMap();
function memoDb(ctx) {
  const db = ctx && ctx.env && ctx.env.DB;
  if (!db || typeof db !== "object") return { battementMs: 0, infos: "" };
  let m = memoParDb.get(db);
  if (!m) { m = { battementMs: 0, infos: "" }; memoParDb.set(db, m); }
  return m;
}

export async function freefallPreparer(ctx) {
  const db = ctx && ctx.env && ctx.env.DB;
  if (!db) throw new Error("base absente");
  if (pretes.has(db)) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS freefall_etat (cle TEXT PRIMARY KEY, valeur TEXT)").run();
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS freefall_appels (id INTEGER PRIMARY KEY AUTOINCREMENT, outil TEXT, args TEXT, statut TEXT, resultat TEXT, erreur TEXT, cree TEXT, maj TEXT)",
  ).run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_freefall_appels_statut ON freefall_appels(statut, id)").run();
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS freefall_ecran (id INTEGER PRIMARY KEY, image TEXT, mime TEXT, meta TEXT, version INTEGER DEFAULT 0, maj TEXT)",
  ).run();
  pretes.add(db);
}

async function lireEtatCle(ctx, cle) {
  const r = await dbUn(ctx, "SELECT valeur FROM freefall_etat WHERE cle = ?", [cle]);
  return r && r.valeur != null ? String(r.valeur) : "";
}

async function ecrireEtatCle(ctx, cle, valeur) {
  await dbExec(ctx, "INSERT INTO freefall_etat (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur", [cle, String(valeur)]);
}

/* ---------- validation des appels ---------- */

function modeValide(v) {
  const m = String(v == null ? "" : v).trim().toLowerCase();
  return FREEFALL_MODES.includes(m) ? m : "";
}

function normaliserQuestions(liste) {
  if (!Array.isArray(liste) || !liste.length) throw new Error("questions : liste vide (1 à 8 questions)");
  return liste.slice(0, 8).map((q, i) => {
    if (!q || typeof q !== "object") throw new Error("question " + (i + 1) + " invalide");
    const nom = texte(q.name || q.nom || ("q" + (i + 1)), 60) || ("q" + (i + 1));
    const kind = String(q.kind || q.type || "predicate").trim().toLowerCase();
    if (!["predicate", "choice", "score"].includes(kind)) throw new Error("question " + nom + " : kind doit être predicate, choice ou score");
    const instructions = texte(q.instructions || q.instruction || q.consigne || q.texte, 600);
    if (!instructions) throw new Error("question " + nom + " : instructions vides");
    const sortie = { name: nom, kind, instructions };
    if (Array.isArray(q.options)) {
      const options = q.options.map((o) => texte(o, 120)).filter(Boolean).slice(0, 20);
      if (options.length) sortie.options = options;
    }
    if (q.levels != null) {
      const n = Number(q.levels);
      if (!Number.isInteger(n) || n < 2 || n > 10) throw new Error("question " + nom + " : levels doit être un entier de 2 à 10");
      sortie.levels = n;
    }
    return sortie;
  });
}

function normaliserLignes(a) {
  let brut = a.lines != null ? a.lines : (a.lignes != null ? a.lignes : a.commandes);
  if (typeof brut === "string") brut = brut.split(/\r?\n/);
  if (!Array.isArray(brut)) throw new Error("lignes : liste de commandes attendue");
  const lignes = brut.map((l) => texte(l, 600)).filter(Boolean);
  if (!lignes.length) throw new Error("lignes : aucune commande");
  if (lignes.length > 30) throw new Error("lignes : 30 commandes au maximum");
  return lignes.slice(0, 30);
}

function normaliserArgs(outil, a) {
  const src = a && typeof a === "object" ? a : {};
  if (OUTILS_INTERNES.has(outil) || outil === "freefall_observe" || outil === "freefall_tasks" || outil === "freefall_stop") return {};
  if (outil === "freefall_run_task") {
    const text = texte(src.text != null ? src.text : (src.texte != null ? src.texte : src.but), 2000);
    if (text.length < 2) throw new Error("texte : décris la tâche (2 caractères minimum)");
    const sortie = { text };
    const modeBrut = src.mode != null ? src.mode : src.modeFreefall;
    if (modeBrut != null && String(modeBrut).trim()) {
      const m = modeValide(modeBrut);
      if (!m) throw new Error("mode invalide (dry-run, background, drive ou guide)");
      sortie.mode = m;
    }
    const provider = texte(src.provider || src.fournisseur, 120);
    const decider = texte(src.decider || src.decideur, 120);
    if (provider) sortie.provider = provider;
    if (decider) sortie.decider = decider;
    return sortie;
  }
  if (outil === "freefall_task_status") {
    const brut = src.id != null ? src.id : (src.task_id != null ? src.task_id : src.taskId);
    const id = Number(brut);
    if (!Number.isInteger(id) || id < 0) throw new Error("id : identifiant numérique de tâche attendu");
    return { id };
  }
  if (outil === "freefall_act") return { lines: normaliserLignes(src) };
  if (outil === "freefall_decide") return { questions: normaliserQuestions(src.questions) };
  if (outil === "freefall_point") {
    const instruction = texte(src.instruction != null ? src.instruction : (src.texte != null ? src.texte : src.demande), 500);
    if (!instruction) throw new Error("instruction : dis ce que le pointeur doit viser");
    return { instruction };
  }
  if (outil === "freefall_set_mode") {
    const mode = modeValide(src.mode != null ? src.mode : src.valeur);
    if (!mode) throw new Error("mode invalide (dry-run, background, drive ou guide)");
    return { mode };
  }
  return {};
}

export function normaliserAppelFreefall(o) {
  const brut = o && typeof o === "object" ? o : {};
  let outil = String(brut.outil || brut.action || "freefall_diagnostic").trim().toLowerCase();
  if (ALIAS_OUTILS[outil]) outil = ALIAS_OUTILS[outil];
  if (!OUTILS_MCP.has(outil) && !OUTILS_INTERNES.has(outil)) throw new Error("outil Freefall inconnu : " + outil);
  const sources = [brut, brut.args, brut.params].filter((v) => v && typeof v === "object");
  const args = {};
  for (const s of sources) for (const k of Object.keys(s)) args[k] = s[k];
  return { outil, args: normaliserArgs(outil, args) };
}

/* ---------- vues ---------- */

function vueAppel(row, avecResultat) {
  if (!row) return null;
  const v = {
    id: Number(row.id) || 0,
    outil: String(row.outil || ""),
    args: lireJson(row.args, {}),
    statut: String(row.statut || ""),
    erreur: String(row.erreur || ""),
    cree: String(row.cree || ""),
    maj: String(row.maj || ""),
  };
  if (avecResultat) v.resultat = row.resultat ? lireJson(row.resultat, null) : null;
  return v;
}

function assainirInfos(brut) {
  const src = brut && typeof brut === "object" ? brut : {};
  const infos = {};
  if (src.transport != null) infos.transport = texte(src.transport, 20);
  if (src.mcp != null) infos.mcp = !!src.mcp;
  if (src.cli != null) infos.cli = !!src.cli;
  if (src.version != null) infos.version = texte(src.version, 100);
  if (src.plateforme != null || src.platform != null) infos.plateforme = texte(src.plateforme || src.platform, 40);
  if (src.mode != null) { const m = modeValide(src.mode); if (m) infos.mode = m; }
  if (src.provider != null) infos.provider = texte(src.provider, 120);
  if (src.mcp_url != null) infos.mcp_url = texte(src.mcp_url, 200);
  if (src.message != null) infos.message = texte(src.message, 500);
  if (Array.isArray(src.outils)) {
    infos.outils = src.outils.slice(0, 30).map((x) => {
      if (typeof x === "string") return texte(x, 80);
      const y = x && typeof x === "object" ? x : {};
      return { nom: texte(y.nom || y.name, 80), description: texte(y.description, 220) };
    }).filter((x) => (typeof x === "string" ? !!x : !!x.nom));
  }
  return infos;
}

export async function freefallEnLigne(ctx) {
  try {
    if (!ctx || !ctx.env || !ctx.env.DB) return { en_ligne: false, vu_ms: 0 };
    await freefallPreparer(ctx);
    const vu = Number(await lireEtatCle(ctx, "freefall_vu")) || 0;
    const age = vu ? Math.max(0, Date.now() - vu) : 0;
    return { en_ligne: !!vu && age < FRAICHEUR_AGENT_MS, vu_ms: age };
  } catch (e) {
    return { en_ligne: false, vu_ms: 0 };
  }
}

async function etatComplet(ctx) {
  await freefallPreparer(ctx);
  const agent = await freefallEnLigne(ctx);
  const infos = lireJson(await lireEtatCle(ctx, "freefall_infos"), {});
  const lignes = await dbTous(ctx, "SELECT * FROM freefall_appels ORDER BY id DESC LIMIT 14");
  const attente = await dbUn(ctx, "SELECT COUNT(*) AS n FROM freefall_appels WHERE statut IN ('en_attente','en_cours')");
  const ecran = await dbUn(ctx, "SELECT version, maj FROM freefall_ecran WHERE id = 1");
  const dernier = await dbUn(ctx, "SELECT * FROM freefall_appels WHERE statut IN ('fait','erreur') ORDER BY id DESC LIMIT 1");
  return {
    ok: true,
    agent_en_ligne: agent.en_ligne,
    vu_ms: agent.vu_ms,
    infos,
    modes: FREEFALL_MODES,
    outils: FREEFALL_OUTILS,
    aide_lignes: FREEFALL_AIDE_LIGNES,
    en_attente: Number(attente && attente.n) || 0,
    ecran_version: ecran ? Number(ecran.version) || 0 : 0,
    ecran_maj: ecran ? String(ecran.maj || "") : "",
    journal: lignes.map((r) => vueAppel(r, true)),
    dernier: dernier ? vueAppel(dernier, true) : null,
  };
}

async function creerAppel(ctx, outil, args) {
  const now = maintenant();
  const r = await dbExec(ctx, "INSERT INTO freefall_appels (outil, args, statut, resultat, erreur, cree, maj) VALUES (?, ?, 'en_attente', '', '', ?, ?)",
    [outil, JSON.stringify(args || {}), now, now]);
  const id = r && r.meta && Number(r.meta.last_row_id) ? Number(r.meta.last_row_id) : 0;
  return { id, outil, args: args || {}, statut: "en_attente", cree: now, maj: now };
}

/* ---------- cote page /freefall et outil de chat ---------- */

export async function freefallAction(ctx, o) {
  await freefallPreparer(ctx);
  const op = String((o && o.op) || "etat").toLowerCase();
  if (op === "etat") return await etatComplet(ctx);
  if (op === "outils") return { ok: true, outils: FREEFALL_OUTILS, modes: FREEFALL_MODES, aide_lignes: FREEFALL_AIDE_LIGNES };
  if (op === "appel") {
    const { outil, args } = normaliserAppelFreefall(o);
    const cree = await creerAppel(ctx, outil, args);
    return { ok: true, ...cree };
  }
  if (op === "resultat") {
    const id = Number(o && o.id) || 0;
    const row = id ? await dbUn(ctx, "SELECT * FROM freefall_appels WHERE id = ?", [id]) : null;
    if (!row) throw new Error("appel introuvable");
    return { ok: true, appel: vueAppel(row, true) };
  }
  if (op === "ecran") {
    const row = await dbUn(ctx, "SELECT image, mime, meta, version, maj FROM freefall_ecran WHERE id = 1");
    if (!row || !row.image) return { ok: true, version: 0, image: "", mime: "image/jpeg", meta: {}, maj: "" };
    return {
      ok: true, version: Number(row.version) || 0, image: String(row.image || ""),
      mime: String(row.mime || "image/jpeg"), meta: lireJson(row.meta, {}), maj: String(row.maj || ""),
    };
  }
  if (op === "stop") {
    const cree = await creerAppel(ctx, "freefall_stop", {});
    return { ok: true, ...cree };
  }
  throw new Error("opération freefall inconnue : " + op);
}

async function attendreAppel(ctx, id, ms) {
  const fin = Date.now() + (Number(ms) || DELAI_APPEL_MS);
  for (;;) {
    const row = await dbUn(ctx, "SELECT * FROM freefall_appels WHERE id = ?", [id]);
    if (row && (row.statut === "fait" || row.statut === "erreur")) return row;
    if (Date.now() >= fin) return null;
    await new Promise((r) => setTimeout(r, 350));
  }
}

function tronquer(v, max) {
  const s = String(v == null ? "" : v);
  return s.length > max ? s.slice(0, max) + "…" : s;
}

function formaterResultat(row) {
  const r = lireJson(row.resultat, null);
  if (!r || typeof r !== "object") {
    if (row.statut === "erreur") return "Freefall a échoué : " + tronquer(row.erreur || String(r || "erreur inconnue"), 800);
    return "Freefall a répondu : " + tronquer(typeof r === "string" ? r : (row.resultat || "fait"), 4000);
  }
  if (row.statut === "erreur" || r.ok === false) {
    const detail = r.erreur || row.erreur || r.texte || "erreur inconnue";
    return "Freefall a échoué : " + tronquer(detail, 800) + (r.texte && r.erreur && r.texte !== r.erreur ? " — " + tronquer(r.texte, 500) : "");
  }
  const prefixes = {
    freefall_run_task: "Tâche Freefall lancée",
    freefall_task_status: "État de la tâche Freefall",
    freefall_tasks: "Tâches Freefall",
    freefall_act: "Commandes Freefall exécutées",
    freefall_decide: "Réponse de Freefall",
    freefall_point: "Pointeur Freefall",
    freefall_stop: "Freefall arrêté",
    freefall_set_mode: "Mode Freefall changé",
    freefall_diagnostic: "Diagnostic Freefall",
    freefall_capacites: "Capacités Freefall",
    freefall_modeles: "Modèles Freefall",
    freefall_observe: "Écran observé par Freefall",
  };
  let prefixe = prefixes[row.outil] || "Freefall";
  const morceaux = [];
  const texteBrut = typeof r.texte === "string" ? r.texte.trim() : "";
  const donnees = r.donnees != null ? r.donnees : (r.valeur != null ? r.valeur : null);
  if (donnees != null) {
    const j = typeof donnees === "string" ? donnees : JSON.stringify(donnees);
    if (j && j !== texteBrut) morceaux.push(j);
  }
  if (texteBrut && morceaux.indexOf(texteBrut) < 0) morceaux.push(texteBrut);
  let corps = morceaux.join("\n");
  if (!corps) corps = "fait";
  if (r.ecran) prefixe += " (capture visible dans la page Freefall)";
  return prefixe + " : " + tronquer(corps, 6000);
}

/* Outil de chat : execute une action Freefall et attend le resultat du PC. */
export async function freefallExecuter(ctx, o) {
  let appel;
  try {
    appel = normaliserAppelFreefall({ outil: (o && (o.action || o.outil)) || "diagnostic", args: o || {} });
  } catch (e) {
    return "Freefall : " + String((e && e.message) || e);
  }
  const agent = await freefallEnLigne(ctx);
  if (!agent.en_ligne) {
    return "Freefall n'est pas joignable, Monsieur : l'agent Freefall n'est pas en ligne sur le PC. "
      + "Installe Freefall (github.com/walidboulanouar/freefall), ajoute FREEFALL_MCP_TOKEN dans le .env du PC, "
      + "puis lance Freefall-PC.cmd à côté de agent_pc.py. La page /freefall donne les étapes.";
  }
  let cree;
  try {
    cree = await creerAppel(ctx, appel.outil, appel.args);
  } catch (e) {
    return "Freefall : impossible d'enregistrer la demande (" + String((e && e.message) || e) + ").";
  }
  const row = await attendreAppel(ctx, cree.id, DELAI_APPEL_MS);
  if (!row) {
    return "Freefall : la demande « " + appel.outil + " » (n°" + cree.id + ") est partie sur le PC, mais l'agent n'a pas encore répondu (MCP Freefall injoignable ou occupé). "
      + "Ne la relance pas tout de suite : elle est peut-être encore en cours. Vérifie que Freefall tourne et que le pont Freefall-PC.cmd est lancé ; le résultat s'affichera dans la page Freefall.";
  }
  return formaterResultat(row);
}

/* ---------- cote agent PC (cle machine) ---------- */

export async function freefallAgent(ctx, o) {
  await freefallPreparer(ctx);
  const action = String((o && o.action) || "poll").toLowerCase();
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();

  if (action === "resultat") {
    const id = Number(o && o.id) || 0;
    const row = id ? await dbUn(ctx, "SELECT id, outil FROM freefall_appels WHERE id = ?", [id]) : null;
    if (!row) return { ok: false, erreur: "appel inconnu" };
    let resultat = o && o.resultat != null ? o.resultat : {};
    if (typeof resultat === "string") resultat = lireJson(resultat, resultat);
    const copie = resultat && typeof resultat === "object" && !Array.isArray(resultat) ? { ...resultat } : { texte: String(resultat == null ? "" : resultat) };
    const ok = !(o && o.ok === false) && copie.ok !== false;

    if (copie.image) {
      let image = String(copie.image || "");
      if (image.startsWith("data:")) image = image.replace(/^data:[^,]+,/, "");
      image = image.replace(/\s+/g, "");
      const mime = /^image\/(?:jpeg|jpg|png|webp)$/i.test(String(copie.mime || "")) ? String(copie.mime).toLowerCase().replace("image/jpg", "image/jpeg") : "image/jpeg";
      if (image.length > 100 && image.length <= MAX_IMAGE && /^[A-Za-z0-9+/=]+$/.test(image)) {
        const meta = { outil: String(row.outil || ""), texte: String(copie.texte || "").slice(0, 1500), donnees: copie.donnees != null ? copie.donnees : null };
        let metaJson = JSON.stringify(meta);
        if (metaJson.length > 8000) metaJson = JSON.stringify({ outil: meta.outil, texte: meta.texte, tronque: true });
        await dbExec(ctx,
          "INSERT INTO freefall_ecran (id, image, mime, meta, version, maj) VALUES (1, ?, ?, ?, 1, ?) "
          + "ON CONFLICT(id) DO UPDATE SET image = excluded.image, mime = excluded.mime, meta = excluded.meta, version = freefall_ecran.version + 1, maj = excluded.maj",
          [image, mime, metaJson, now]);
        copie.ecran = true;
        delete copie.image;
        copie.mime = mime;
      } else {
        delete copie.image;
      }
    }

    let json = JSON.stringify(copie);
    if (json.length > MAX_RESULTAT) {
      json = JSON.stringify({ ok: copie.ok !== false, texte: String(copie.texte || "").slice(0, 12000), erreur: String(copie.erreur || "").slice(0, 500), tronque: true, ecran: !!copie.ecran });
    }
    let erreur = "";
    if (!ok) erreur = texte(o && o.erreur ? o.erreur : (copie.erreur || copie.texte || "échec Freefall"), 500);
    await dbExec(ctx, "UPDATE freefall_appels SET statut = ?, resultat = ?, erreur = ?, maj = ? WHERE id = ?",
      [ok ? "fait" : "erreur", json, erreur, now, id]);
    return { ok: true, id };
  }

  // Battement de coeur : au plus une ecriture toutes les 5 s (par base).
  const memo = memoDb(ctx);
  if (nowMs - memo.battementMs > 5000 || action === "infos") {
    memo.battementMs = nowMs;
    await ecrireEtatCle(ctx, "freefall_vu", String(nowMs));
  }
  if (o && o.infos && typeof o.infos === "object") {
    const infos = assainirInfos(o.infos);
    const json = JSON.stringify(infos);
    if (json !== memo.infos) {
      memo.infos = json;
      await ecrireEtatCle(ctx, "freefall_infos", json.slice(0, 8000));
    }
  }
  if (action === "infos") return { ok: true };

  // Un appel parti sur un PC coupe ne doit pas rester bloque pour toujours.
  const limite = new Date(nowMs - DELAI_EN_COURS_MS).toISOString();
  try {
    await dbExec(ctx, "UPDATE freefall_appels SET statut = 'erreur', erreur = 'délai dépassé (agent interrompu)', maj = ? WHERE statut = 'en_cours' AND maj < ?", [now, limite]);
  } catch (e) { /* nettoyage facultatif */ }

  const ligne = await dbUn(ctx, "SELECT id, outil, args FROM freefall_appels WHERE statut = 'en_attente' ORDER BY id ASC LIMIT 1");
  if (!ligne) return { ok: true, commande: null };
  const pris = await dbExec(ctx, "UPDATE freefall_appels SET statut = 'en_cours', maj = ? WHERE id = ? AND statut = 'en_attente'", [now, ligne.id]);
  if (!pris || !pris.meta || Number(pris.meta.changes) !== 1) return { ok: true, commande: null };
  return {
    ok: true,
    commande: { id: Number(ligne.id), outil: String(ligne.outil || ""), args: lireJson(ligne.args, {}) },
  };
}
