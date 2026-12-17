/* JARVIS — proactivité avec jugement (P1.2).
   Un assistant utile ne parle pas pour rien : chaque signal est noté
   (urgence, importance, coût d'interruption), les heures calmes et le
   plafond quotidien sont respectés, les doublons sont écartés. Les briefs
   du matin et du soir sont actionnables (Oui / Non / reporter / appeler). */

export const REGLAGES_DEFAUT = Object.freeze({
  heuresCalmesDebut: 22,
  heuresCalmesFin: 7,
  plafondJour: 4,
  seuil: 55,
});

const schemasFaits = new WeakSet();

async function dbRun(env, sql, ...args) {
  const st = env.DB.prepare(sql);
  return args.length ? await st.bind(...args).run() : await st.run();
}

async function dbAll(env, sql, ...args) {
  try {
    const st = env.DB.prepare(sql);
    const r = args.length ? await st.bind(...args).all() : await st.all();
    return r.results || [];
  } catch (e) {
    return [];
  }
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

function sansAccents(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function jourParis(d = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
  } catch (e) {
    return new Date(d).toISOString().slice(0, 10);
  }
}

function heureParis(d = new Date()) {
  try {
    return Number(new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23",
    }).format(d));
  } catch (e) {
    return new Date(d).getHours();
  }
}

function ajouterJours(jour, n) {
  const d = new Date(String(jour || jourParis()) + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + Number(n || 0));
  return d.toISOString().slice(0, 10);
}

function borner(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function nombre(v, defaut) {
  const n = Number(v);
  return Number.isFinite(n) ? n : defaut;
}

function cleDe(signal) {
  if (signal && signal.cle) return String(signal.cle).slice(0, 160);
  const base = sansAccents(String((signal && (signal.source || "")) + " " + String((signal && signal.texte) || "")))
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
  return base || "signal";
}

export function scoreSignal({ urgence = 0, importance = 0, coutInterruption = 0, confiance = 100 } = {}) {
  const u = borner(nombre(urgence, 0), 0, 100);
  const i = borner(nombre(importance, 0), 0, 100);
  const c = borner(nombre(coutInterruption, 0), 0, 100);
  const f = borner(nombre(confiance, 100), 0, 100);
  // Urgence 45 %, importance 40 %, coût d'interruption 15 % (moins il coûte
  // cher d'interrompre, plus le signal monte), le tout pondéré par la confiance.
  const brut = u * 0.45 + i * 0.40 + (100 - c) * 0.15;
  return Math.round(borner(brut * (f / 100), 0, 100) * 10) / 10;
}

export function estHeureCalme(heure, reglages = REGLAGES_DEFAUT) {
  const r = { ...REGLAGES_DEFAUT, ...(reglages || {}) };
  const debut = borner(nombre(r.heuresCalmesDebut, REGLAGES_DEFAUT.heuresCalmesDebut), 0, 23);
  const fin = borner(nombre(r.heuresCalmesFin, REGLAGES_DEFAUT.heuresCalmesFin), 0, 23);
  let h = heure;
  if (heure instanceof Date) h = heure.getHours();
  else if (heure && typeof heure === "object" && "heure" in heure) h = heure.heure;
  h = nombre(h, 12);
  h = ((h % 24) + 24) % 24;
  if (debut === fin) return false;
  if (debut < fin) return h >= debut && h < fin;
  // Passage de minuit : 22 h → 7 h.
  return h >= debut || h < fin;
}

export function deciderSignaux(signaux, options = {}) {
  const reglages = { ...REGLAGES_DEFAUT, ...((options && options.reglages) || {}) };
  const maintenant = (options && options.maintenant) || new Date();
  const heure = options && options.heure !== undefined ? options.heure : heureParis(maintenant);
  const plafond = Math.max(0, Math.round(nombre(reglages.plafondJour, REGLAGES_DEFAUT.plafondJour)));
  const seuil = borner(nombre(reglages.seuil, REGLAGES_DEFAUT.seuil), 0, 100);
  const alertesEnvoyees = Math.max(0, Math.round(nombre(options && options.alertesEnvoyees, 0)));
  const calme = estHeureCalme(heure, reglages);
  const vues = new Set(Array.isArray(options && options.clesVues) ? options.clesVues.map(String) : []);
  const tries = (Array.isArray(signaux) ? signaux : []).map((s) => ({
    ...(s || {}),
    cle: cleDe(s),
    score: scoreSignal(s || {}),
  })).sort((a, b) => b.score - a.score);

  const acceptes = [];
  const rejetes = [];
  let restantes = Math.max(0, plafond - alertesEnvoyees);
  for (const s of tries) {
    if (vues.has(s.cle)) { rejetes.push({ ...s, motif: "doublon" }); continue; }
    if (s.score < seuil) { rejetes.push({ ...s, motif: "sous le seuil" }); continue; }
    if (calme) { rejetes.push({ ...s, motif: "heure calme" }); continue; }
    if (restantes <= 0) { rejetes.push({ ...s, motif: "plafond atteint" }); continue; }
    acceptes.push(s);
    vues.add(s.cle);
    restantes -= 1;
  }
  return { acceptes, rejetes, alertesRestantes: restantes, heure, heureCalme: calme, seuil, plafond };
}

export async function schemaProactivite(env) {
  if (!env || !env.DB) throw new Error("base absente");
  if (schemasFaits.has(env.DB)) return;
  await dbRun(env, "CREATE TABLE IF NOT EXISTS proactivite_alertes (jour TEXT, cle TEXT, score REAL, texte TEXT, cree TEXT, PRIMARY KEY (jour, cle))");
  await dbRun(env, "CREATE TABLE IF NOT EXISTS briefs_action (id INTEGER PRIMARY KEY AUTOINCREMENT, jour TEXT, type TEXT, texte TEXT, elements TEXT DEFAULT '[]', statut TEXT DEFAULT 'envoye', cree TEXT)");
  try { await dbRun(env, "CREATE INDEX IF NOT EXISTS idx_briefs_action_jour ON briefs_action(jour)"); } catch (e) { /* index deja present */ }
  schemasFaits.add(env.DB);
}

export async function lireReglages(env) {
  const defaut = { ...REGLAGES_DEFAUT };
  if (!env || !env.DB) return defaut;
  const row = await dbFirst(env, "SELECT valeur FROM reglages WHERE cle = ?", "proactivite");
  if (!row || !row.valeur) return defaut;
  try {
    const o = JSON.parse(row.valeur);
    return normaliserReglages({ ...defaut, ...(o || {}) });
  } catch (e) {
    return defaut;
  }
}

function normaliserReglages(o) {
  const r = { ...REGLAGES_DEFAUT, ...(o || {}) };
  return {
    heuresCalmesDebut: Math.round(borner(nombre(r.heuresCalmesDebut, REGLAGES_DEFAUT.heuresCalmesDebut), 0, 23)),
    heuresCalmesFin: Math.round(borner(nombre(r.heuresCalmesFin, REGLAGES_DEFAUT.heuresCalmesFin), 0, 23)),
    plafondJour: Math.round(borner(nombre(r.plafondJour, REGLAGES_DEFAUT.plafondJour), 0, 12)),
    seuil: Math.round(borner(nombre(r.seuil, REGLAGES_DEFAUT.seuil), 0, 100)),
  };
}

export async function ecrireReglages(env, patch = {}) {
  const actuel = await lireReglages(env);
  const propre = {};
  for (const k of Object.keys(REGLAGES_DEFAUT)) {
    if (patch && patch[k] !== undefined) propre[k] = patch[k];
  }
  const fusion = normaliserReglages({ ...actuel, ...propre });
  if (env && env.DB) {
    await dbRun(env, "CREATE TABLE IF NOT EXISTS reglages (cle TEXT PRIMARY KEY, valeur TEXT)");
    await dbRun(env,
      "INSERT INTO reglages (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
      "proactivite", JSON.stringify(fusion));
  }
  return fusion;
}

/* Rassemble les signaux disponibles sans jamais planter : chaque source est
   isolée. Les dépendances (agenda, météo, marées, école) sont injectées par
   le Worker ou les tests. */
export async function collecterSignaux(env, deps = {}) {
  const signaux = [];
  const d = deps || {};
  const aujourdHui = jourParis();

  // 1. Tâches de Mon espace non terminées.
  try {
    const taches = await dbAll(env, "SELECT id, titre, jour, heure, echeance, priorite, fait, reporte FROM espace_taches WHERE fait = 0 ORDER BY priorite DESC, id DESC LIMIT 40");
    for (const t of taches) {
      const quand = String(t.echeance || t.jour || "").slice(0, 10);
      const due = !!quand && quand <= aujourdHui;
      const enRetard = !!quand && quand < aujourdHui;
      const prio = Math.max(0, Math.min(3, nombre(t.priorite, 0)));
      signaux.push({
        cle: "tache:" + t.id + ":" + (quand || aujourdHui),
        source: "tache",
        texte: String(t.titre || "Tâche") + (enRetard ? " (en retard)" : due ? " (pour aujourd'hui)" : ""),
        urgence: enRetard ? 90 : due ? 78 : 40,
        importance: 55 + prio * 12,
        coutInterruption: 30,
        confiance: 92,
        meta: { id: t.id, echeance: quand, heure: t.heure || "" },
      });
    }
  } catch (e) { /* taches illisibles */ }

  // 2. Alertes déjà produites par le cerveau.
  try {
    const alertes = await dbAll(env, "SELECT id, jour, cle, texte, fait FROM espace_alertes WHERE fait = 0 ORDER BY id DESC LIMIT 10");
    for (const a of alertes) {
      signaux.push({
        cle: "alerte:" + (a.cle || a.id),
        source: "cerveau",
        texte: String(a.texte || "Alerte"),
        urgence: 76,
        importance: 68,
        coutInterruption: 35,
        confiance: 86,
        meta: { id: a.id, jour: a.jour || aujourdHui },
      });
    }
  } catch (e) { /* alertes illisibles */ }

  // 3. Agenda (fourni par le Worker ou les tests).
  if (typeof d.agenda === "function") {
    try {
      const evts = await d.agenda();
      const liste = Array.isArray(evts) ? evts : (evts && Array.isArray(evts.evenements) ? evts.evenements : []);
      for (const ev of liste.slice(0, 12)) {
        if (!ev || typeof ev !== "object") continue;
        const titre = String(ev.titre || ev.resume || ev.nom || "Rendez-vous");
        const dans = nombre(ev.dansMinutes, NaN);
        const proche = Number.isFinite(dans) && dans >= 0 && dans <= 90;
        signaux.push({
          cle: "agenda:" + (ev.jour || aujourdHui) + ":" + slugSimple(titre) + ":" + (ev.heure || ""),
          source: "agenda",
          texte: titre + (ev.heure ? " à " + ev.heure : "") + (Number.isFinite(dans) && dans >= 0 && dans <= 180 ? " (dans " + Math.round(dans) + " min)" : ""),
          urgence: proche ? 92 : 58,
          importance: 76,
          coutInterruption: proche ? 45 : 30,
          confiance: 90,
          meta: { heure: ev.heure || "", lieu: ev.lieu || "", dansMinutes: Number.isFinite(dans) ? dans : null },
        });
      }
    } catch (e) { /* agenda indisponible */ }
  }

  // 4. École (devoirs, notes, absences) fournie par le Worker.
  if (typeof d.ecole === "function") {
    try {
      const e = await d.ecole();
      const txt = typeof e === "string" ? e : (e && (e.texte || e.resume)) || "";
      if (txt) {
        signaux.push({
          cle: "ecole:" + aujourdHui + ":" + slugSimple(txt).slice(0, 50),
          source: "ecole",
          texte: String(txt).slice(0, 240),
          urgence: 68,
          importance: 72,
          coutInterruption: 40,
          confiance: 82,
          meta: {},
        });
      }
      const items = e && Array.isArray(e.items) ? e.items : [];
      for (const it of items.slice(0, 6)) {
        const t = typeof it === "string" ? it : (it && (it.texte || it.titre)) || "";
        if (!t) continue;
        signaux.push({
          cle: "ecole:" + aujourdHui + ":" + slugSimple(t).slice(0, 60),
          source: "ecole",
          texte: String(t).slice(0, 240),
          urgence: 70,
          importance: 70,
          coutInterruption: 40,
          confiance: 84,
          meta: it && typeof it === "object" ? { ...it } : {},
        });
      }
    } catch (e) { /* ecole indisponible */ }
  }

  // 5. Marées et météo : utiles au brief, rarement assez urgentes pour couper.
  if (typeof d.marees === "function") {
    try {
      const m = await d.marees();
      const txt = typeof m === "string" ? m : (m && (m.resume || m.texte)) || "";
      if (txt) {
        signaux.push({
          cle: "marees:" + aujourdHui,
          source: "marees",
          texte: String(txt).slice(0, 240),
          urgence: 38, importance: 48, coutInterruption: 55, confiance: 80, meta: {},
        });
      }
    } catch (e) { /* marees indisponibles */ }
  }
  if (typeof d.meteo === "function") {
    try {
      const m = await d.meteo();
      const txt = typeof m === "string" ? m : (m && (m.resume || m.texte)) || "";
      if (txt) {
        signaux.push({
          cle: "meteo:" + aujourdHui,
          source: "meteo",
          texte: String(txt).slice(0, 240),
          urgence: 42, importance: 50, coutInterruption: 50, confiance: 85, meta: {},
        });
      }
    } catch (e) { /* meteo indisponible */ }
  }

  return signaux;
}

function slugSimple(v) {
  return sansAccents(String(v || "")).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

function dateLisible(jour) {
  try {
    const d = new Date(String(jour) + "T12:00:00Z");
    return new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(d);
  } catch (e) {
    return String(jour || "");
  }
}

export async function briefActionnable(env, options = {}) {
  const type = options && options.type === "soir" ? "soir" : "matin";
  const deps = (options && options.deps) || {};
  const jour = jourParis();
  try { await schemaProactivite(env); } catch (e) { /* base facultative */ }
  const reglages = await lireReglages(env);
  const bruts = await collecterSignaux(env, deps);
  const scores = bruts.map((s) => ({ ...s, cle: cleDe(s), score: scoreSignal(s) }))
    .sort((a, b) => b.score - a.score);
  const retenus = scores.slice(0, 6);

  const elements = retenus.map((s) => ({
    id: s.cle,
    texte: s.texte,
    source: s.source,
    score: s.score,
    actions: ["oui", "non", "reporter", "appeler"],
    tel: (s.meta && s.meta.tel) || "",
  }));

  let texte = "";
  if (type === "matin") {
    texte += "Bonjour, Monsieur. Brief du " + dateLisible(jour) + ".\n";
    if (elements.length) {
      texte += "Priorités du jour :\n";
      elements.forEach((el, i) => { texte += (i + 1) + ". " + el.texte + "\n"; });
    } else {
      texte += "Rien d'urgent aujourd'hui : journée libre, Monsieur.\n";
    }
    if (deps && typeof deps.sujetsDemain === "string" && deps.sujetsDemain) {
      texte += "À préparer : " + deps.sujetsDemain + "\n";
    }
  } else {
    texte += "Bilan du soir, " + dateLisible(jour) + ", Monsieur.\n";
    const restants = retenus.filter((s) => s.source === "tache" || s.source === "agenda");
    if (restants.length) {
      texte += "Ce qui reste :\n";
      restants.forEach((s, i) => { texte += (i + 1) + ". " + s.texte + "\n"; });
    } else {
      texte += "Tout est à jour : rien ne reste en attente.\n";
    }
    const demain = ajouterJours(jour, 1);
    const pourDemain = scores.filter((s) => s.source === "tache" && s.meta && s.meta.echeance === demain);
    if (pourDemain.length) {
      texte += "Sujets de demain : " + pourDemain.slice(0, 4).map((s) => s.texte.replace(/\s*\(.*?\)\s*$/, "")).join(" ; ") + ".\n";
    } else if (deps && typeof deps.sujetsDemain === "string" && deps.sujetsDemain) {
      texte += "Sujets de demain : " + deps.sujetsDemain + "\n";
    }
  }
  texte = texte.trim();

  let id = 0;
  if (env && env.DB) {
    try {
      const r = await dbRun(env,
        "INSERT INTO briefs_action (jour, type, texte, elements, statut, cree) VALUES (?, ?, ?, ?, ?, ?)",
        jour, type, texte, JSON.stringify(elements), "envoye", new Date().toISOString());
      id = Number((r && r.meta && (r.meta.last_row_id || r.meta.lastRowId)) || 0);
    } catch (e) { /* brief non archivé */ }
  }
  return { ok: true, id, type, jour, texte, elements, genere: elements.length, reglages };
}

function elementTrouve(elements, elementId) {
  if (!Array.isArray(elements)) return null;
  if (elementId) return elements.find((e) => String(e.id) === String(elementId)) || null;
  return elements[0] || null;
}

export async function appliquerActionBrief(env, o = {}) {
  const action = String((o && o.action) || "").toLowerCase();
  if (!["oui", "non", "reporter", "appeler"].includes(action)) {
    return { ok: false, erreur: "action inconnue (oui, non, reporter, appeler)" };
  }
  const id = Number(o && o.id);
  let brief = null;
  try {
    if (env && env.DB) {
      brief = await dbFirst(env, "SELECT id, jour, type, texte, elements, statut FROM briefs_action WHERE id = ?", id);
    }
  } catch (e) { brief = null; }
  if (!brief && (o && o.id !== undefined && o.id !== null)) {
    return { ok: false, erreur: "brief introuvable" };
  }
  let elements = [];
  try {
    elements = typeof (brief && brief.elements) === "string" ? JSON.parse(brief.elements) : ((brief && brief.elements) || []);
  } catch (e) { elements = []; }
  if (!Array.isArray(elements)) elements = [];
  if (!elements.length && Array.isArray(o && o.elements)) elements = o.elements;
  const el = elementTrouve(elements, o && o.elementId);

  if (action === "appeler") {
    const tel = String((el && el.tel) || (o && o.tel) || "").replace(/[^\d+]/g, "");
    if (!tel) {
      return { ok: true, action, message: "Aucun numéro n'est associé à cet élément, Monsieur." };
    }
    return { ok: true, action, message: "J'appelle " + ((el && el.texte) || "ce contact") + ", Monsieur.", lien: "tel:" + tel };
  }

  const statut = action === "oui" ? "traite" : action === "non" ? "refuse" : "reporte";
  if (brief && env && env.DB) {
    try {
      await dbRun(env, "UPDATE briefs_action SET statut = ? WHERE id = ?", statut, id);
    } catch (e) { /* statut non enregistre */ }
  }
  if (action === "reporter" && el && String(el.id || "").startsWith("tache:")) {
    const tid = Number(String(el.id).split(":")[1]);
    if (Number.isFinite(tid) && tid > 0) {
      try {
        await dbRun(env, "UPDATE espace_taches SET reporte = 1, jour = ? WHERE id = ?", ajouterJours(jourParis(), 1), tid);
      } catch (e) { /* tache peut-etre absente */ }
    }
  }
  const messages = {
    oui: "Noté, Monsieur : je m'en occupe.",
    non: "Très bien, Monsieur : je laisse tomber cet élément.",
    reporter: "Reporté à demain, Monsieur.",
  };
  return { ok: true, action, statut, message: messages[action], element: el ? { id: el.id, texte: el.texte } : null };
}

export async function gererRoutesProactivite(request, env, url, deps = {}) {
  const chemin = url.pathname;
  try {
    if (chemin === "/proactivite/etat" && request.method === "GET") {
      try { await schemaProactivite(env); } catch (e) { /* base absente */ }
      const reglages = await lireReglages(env);
      const maintenant = new Date();
      const heure = heureParis(maintenant);
      const jour = jourParis(maintenant);
      let briefs = [];
      let alertesJour = [];
      if (env && env.DB) {
        briefs = await dbAll(env, "SELECT id, jour, type, texte, statut, cree FROM briefs_action ORDER BY id DESC LIMIT 6");
        alertesJour = await dbAll(env, "SELECT cle, score, texte, cree FROM proactivite_alertes WHERE jour = ? ORDER BY score DESC LIMIT 20", jour);
      }
      return json({
        ok: true,
        reglages,
        jour,
        heure,
        heureCalme: estHeureCalme(heure, reglages),
        alertesJour: alertesJour.length,
        briefs,
      });
    }

    if (chemin === "/proactivite/reglages" && request.method === "POST") {
      const b = await request.json().catch(() => ({}));
      const reglages = await ecrireReglages(env, b || {});
      return json({ ok: true, reglages, message: "Réglages de proactivité enregistrés." });
    }

    if (chemin === "/proactivite/signaux" && request.method === "GET") {
      const reglages = await lireReglages(env);
      const signaux = await collecterSignaux(env, deps || {});
      const decision = deciderSignaux(signaux, { reglages });
      const notes = signaux.map((s) => ({ ...s, cle: cleDe(s), score: scoreSignal(s) }));
      return json({ ok: true, reglages, signaux: notes, decision });
    }

    if (chemin === "/proactivite/decider" && request.method === "POST") {
      const b = await request.json().catch(() => ({}));
      const reglages = { ...(await lireReglages(env)), ...((b && b.reglages) || {}) };
      const op = {
        maintenant: new Date(),
        reglages,
        alertesEnvoyees: b && b.alertesEnvoyees,
        clesVues: b && b.clesVues,
      };
      if (b && b.heure !== undefined && b.heure !== null) op.heure = Number(b.heure);
      const decision = deciderSignaux((b && b.signaux) || [], op);
      if (env && env.DB && decision.acceptes.length) {
        try {
          await schemaProactivite(env);
          const jour = jourParis();
          for (const a of decision.acceptes) {
            await dbRun(env,
              "INSERT INTO proactivite_alertes (jour, cle, score, texte, cree) VALUES (?, ?, ?, ?, ?) ON CONFLICT(jour, cle) DO UPDATE SET score = excluded.score, texte = excluded.texte",
              jour, a.cle, a.score, a.texte || "", new Date().toISOString());
          }
        } catch (e) { /* journalisation facultative */ }
      }
      return json({ ok: true, ...decision });
    }

    if (chemin === "/brief/action" && request.method === "POST") {
      const b = await request.json().catch(() => ({}));
      const r = await appliquerActionBrief(env, b || {});
      return json(r, r.ok ? 200 : 400);
    }
  } catch (e) {
    return json({ ok: false, erreur: String((e && e.message) || e) }, 500);
  }
  return null;
}
