/* JARVIS — raccourcis appris et routines (P2.5).
   Detecte les sequences d'actions repetees dans le fil d'actions de Monsieur,
   propose de les enregistrer comme routine, puis les execute d'un mot
   (« comme d'habitude », ou le nom de la routine). Module autonome : D1
   uniquement, aucune dependance. */

const MAX_ETAPES = 8;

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

function maintenant() {
  return new Date().toISOString();
}

function sansAccents(s) {
  return String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function normaliser(s) {
  return sansAccents(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function hacher(txt) {
  let h = 5381;
  const s = String(txt || "");
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16);
}

function normaliserArgs(args) {
  if (args == null) return {};
  if (typeof args === "string") {
    try { args = JSON.parse(args); } catch (e) { return {}; }
  }
  if (typeof args !== "object" || Array.isArray(args)) return {};
  const out = {};
  for (const k of Object.keys(args).sort()) {
    const v = args[k];
    if (v === undefined || typeof v === "function") continue;
    if (typeof v === "string") out[k] = v.trim();
    else if (typeof v === "number" || typeof v === "boolean" || v === null) out[k] = v;
    else out[k] = v;
  }
  return out;
}

function etapeNormalisee(e) {
  if (!e || typeof e !== "object") return null;
  const outil = String(e.outil || e.outilNom || e.tool || "").trim();
  if (!outil) return null;
  return { outil, args: normaliserArgs(e.args) };
}

function cleEtape(etape) {
  return etape.outil + ":" + JSON.stringify(etape.args || {});
}

const LIBELLES_OUTILS = {
  ouvrir_url: "Ouvrir le site",
  nav_ouvrir: "Ouvrir le site",
  nav_lire: "Lire la page",
  action_pc: "Agir sur le PC",
  skydive: "Piloter l'écran",
  espace_tache: "Ajouter une tâche",
  espace_note: "Ajouter une note",
  espace_projet: "Ouvrir le projet",
  espace_lister: "Lister l'espace",
  espace_objectif: "Noter un objectif",
  espace_routine: "Routine de l'espace",
  espace_dossier: "Ranger un dossier",
  creer_evenement: "Ajouter à l'agenda",
  annuler_evenement: "Annuler l'événement",
  lister_taches: "Lister les tâches",
  creer_tache: "Créer une tâche",
  meteo: "Lire la météo",
  mer_lancieux: "Lire les marées",
  marees: "Lire les marées",
  itineraire: "Calculer un itinéraire",
  recherche_web: "Chercher sur le web",
  gmail_chercher: "Chercher dans les mails",
  gmail_brouillon: "Préparer un brouillon",
  envoyer_mail: "Envoyer un mail",
  telegram: "Envoyer un message Telegram",
  retenir: "Retenir un souvenir",
  mode_questions: "Passer en mode Questions",
  mode_conversation: "Passer en mode Conversation",
  veille: "Passer en veille",
};

export function libelleEtape(etape) {
  const nom = etape && etape.outil ? String(etape.outil) : "Action";
  const base = LIBELLES_OUTILS[nom] || nom.replace(/_/g, " ");
  const args = (etape && etape.args) || {};
  if (nom === "action_pc" && args.action) {
    const special = {
      verrouiller: "Verrouiller le PC",
      musique: "Lancer la musique",
      volume: "Régler le volume",
      ouvrir_url: "Ouvrir le site",
    };
    if (special[String(args.action)]) return special[String(args.action)];
  }
  if ((nom === "ouvrir_url" || nom === "nav_ouvrir") && args.url) {
    let hote = String(args.url);
    try { hote = new URL(hote).hostname.replace(/^www\./, ""); } catch (e) { /* texte brut */ }
    return "Ouvrir " + hote;
  }
  return base;
}

export function schemaRoutines(env) {
  if (!env || !env.DB) return Promise.reject(new Error("base absente"));
  return (async () => {
    await dbRun(env, "CREATE TABLE IF NOT EXISTS routines (id INTEGER PRIMARY KEY AUTOINCREMENT, nom TEXT, declencheur TEXT, etapes TEXT, cree TEXT, utilisee TEXT, executions INTEGER DEFAULT 0)");
    await dbRun(env, "CREATE TABLE IF NOT EXISTS routines_propositions (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, nom TEXT, etapes TEXT, occurrences INTEGER DEFAULT 1, statut TEXT DEFAULT 'proposee', cree TEXT)");
  })();
}

/* Trouve les sequences ordonnees de 2 a 4 actions qui reviennent au moins 3
   fois. Les sequences les plus longues absorbent leurs prefixes pour eviter
   de proposer a la fois « A+B » et « A+B+C ». */
export function detecterSequences(actions, minimum = 3) {
  const liste = (Array.isArray(actions) ? actions : [])
    .map((a) => (a && a.outil ? { outil: String(a.outil).trim(), args: normaliserArgs(a.args) } : null))
    .filter(Boolean);
  if (liste.length < 2) return [];
  const cles = liste.map(cleEtape);
  const candidates = [];
  for (let longueur = 2; longueur <= Math.min(4, liste.length); longueur += 1) {
    const vues = new Map();
    for (let i = 0; i + longueur <= liste.length; i += 1) {
      const tranche = cles.slice(i, i + longueur);
      const cleSeq = tranche.join(">");
      const deja = vues.get(cleSeq);
      if (deja) deja.occurrences += 1;
      else vues.set(cleSeq, {
        cleSeq,
        occurrences: 1,
        cles: tranche,
        etapes: liste.slice(i, i + longueur).map((e) => ({ outil: e.outil, args: e.args })),
      });
    }
    for (const v of vues.values()) {
      if (v.occurrences >= minimum) candidates.push({ ...v, longueur });
    }
  }
  // Les sequences les plus longues d'abord : un prefixe deja couvert disparait.
  candidates.sort((a, b) => b.longueur - a.longueur || b.occurrences - a.occurrences);
  const gardees = [];
  for (const c of candidates) {
    const couverte = gardees.some((g) => g.occurrences >= c.occurrences
      && g.longueur > c.longueur
      && c.cleSeq.split(">").every((k) => g.cles.includes(k))
      && g.cles.join(">").includes(c.cles.join(">")));
    if (!couverte) gardees.push(c);
  }
  return gardees
    .sort((a, b) => b.occurrences - a.occurrences || b.longueur - a.longueur)
    .map((c) => ({
      cle: "seq-" + hacher(c.cles.join(">")),
      nom: c.etapes.map(libelleEtape).join(" + ").slice(0, 120),
      etapes: c.etapes,
      occurrences: c.occurrences,
    }));
}

export async function proposerRoutines(env, actions) {
  const proposees = detecterSequences(actions);
  if (!proposees.length) return [];
  await schemaRoutines(env);
  const quand = maintenant();
  for (const p of proposees) {
    const etapes = JSON.stringify(p.etapes);
    const existe = await dbFirst(env, "SELECT id, occurrences FROM routines_propositions WHERE cle = ?", p.cle);
    if (existe) {
      await dbRun(env, "UPDATE routines_propositions SET occurrences = ?, nom = ?, etapes = ? WHERE cle = ?",
        Math.max(Number(existe.occurrences) || 0, p.occurrences), p.nom, etapes, p.cle);
    } else {
      await dbRun(env, "INSERT INTO routines_propositions (cle, nom, etapes, occurrences, statut, cree) VALUES (?, ?, ?, ?, 'proposee', ?)",
        p.cle, p.nom, etapes, p.occurrences, quand);
    }
  }
  return lirePropositions(env);
}

export async function lirePropositions(env) {
  await schemaRoutines(env);
  const rows = await dbAll(env, "SELECT * FROM routines_propositions WHERE statut = 'proposee' ORDER BY occurrences DESC");
  return rows.map((r) => ({
    id: r.id,
    cle: r.cle,
    nom: r.nom || "Routine",
    etapes: parserEtapes(r.etapes),
    occurrences: Number(r.occurrences) || 1,
    statut: r.statut || "proposee",
    cree: r.cree || "",
  }));
}

function parserEtapes(brut) {
  let liste = brut;
  if (typeof brut === "string") {
    try { liste = JSON.parse(brut); } catch (e) { liste = []; }
  }
  return (Array.isArray(liste) ? liste : []).map(etapeNormalisee).filter(Boolean);
}

export async function enregistrerRoutine(env, o = {}) {
  await schemaRoutines(env);
  const nom = String(o.nom || "").trim().slice(0, 80);
  if (!nom) return { ok: false, erreur: "nom de routine manquant" };
  const etapes = parserEtapes(o.etapes).slice(0, MAX_ETAPES);
  if (!etapes.length) return { ok: false, erreur: "la routine doit contenir au moins une étape" };
  const declencheur = String(o.declencheur || nom).trim().slice(0, 120);
  const cree = maintenant();
  const r = await dbRun(env,
    "INSERT INTO routines (nom, declencheur, etapes, cree, utilisee, executions) VALUES (?, ?, ?, ?, ?, 0)",
    nom, declencheur, JSON.stringify(etapes), cree, "");
  const id = r && r.meta && Number(r.meta.last_row_id) ? Number(r.meta.last_row_id) : 0;
  const routine = { id, nom, declencheur, etapes, cree, utilisee: "", executions: 0 };
  if (!id) {
    const rows = await dbAll(env, "SELECT * FROM routines ORDER BY id DESC LIMIT 1");
    if (rows[0]) routine.id = rows[0].id;
  }
  return { ok: true, id: routine.id, routine };
}

function ligneRoutine(r) {
  return {
    id: r.id,
    nom: r.nom || "Routine",
    declencheur: r.declencheur || "",
    etapes: parserEtapes(r.etapes),
    cree: r.cree || "",
    utilisee: r.utilisee || "",
    executions: Number(r.executions) || 0,
  };
}

export async function listerRoutines(env) {
  await schemaRoutines(env);
  const rows = await dbAll(env, "SELECT * FROM routines ORDER BY id DESC");
  return rows.map(ligneRoutine);
}

export async function lireRoutine(env, id) {
  await schemaRoutines(env);
  const r = await dbFirst(env, "SELECT * FROM routines WHERE id = ?", Number(id));
  return r ? ligneRoutine(r) : null;
}

export async function supprimerRoutine(env, id) {
  await schemaRoutines(env);
  const n = Number(id);
  if (!Number.isFinite(n) || n <= 0) return { ok: false, erreur: "identifiant invalide" };
  const r = await dbFirst(env, "SELECT id FROM routines WHERE id = ?", n);
  if (!r) return { ok: false, erreur: "routine introuvable" };
  await dbRun(env, "DELETE FROM routines WHERE id = ?", n);
  return { ok: true, id: n };
}

/* « comme d'habitude » : routine explicite habituelle, sinon la plus utilisee.
   Sinon on cherche le nom ou le declencheur de la routine dans la phrase. */
export function trouverRoutine(routines, texte) {
  const liste = (Array.isArray(routines) ? routines : []).map(ligneRoutine).filter((r) => r.etapes.length);
  if (!liste.length) return null;
  const t = normaliser(texte);
  if (/\bcomme d ?habitude\b|\bcomme toujours\b|\bhabituelle?\b|\bla meme chose\b/.test(t)) {
    const nommee = liste.find((r) => /\bhabitu/.test(normaliser(r.declencheur)) || /\bhabitu/.test(normaliser(r.nom)));
    if (nommee) return nommee;
    return liste.slice().sort((a, b) => b.executions - a.executions || a.id - b.id)[0];
  }
  let meilleure = null;
  for (const r of liste) {
    const n = normaliser(r.nom);
    const d = normaliser(r.declencheur);
    if (n.length >= 3 && t.includes(n)) {
      if (!meilleure || n.length > meilleure.taille) meilleure = { r, taille: n.length };
    } else if (d.length >= 3 && t.includes(d)) {
      if (!meilleure || d.length > meilleure.taille) meilleure = { r, taille: d.length };
    }
  }
  return meilleure ? meilleure.r : null;
}

export async function executerRoutine(env, id, executer) {
  if (typeof executer !== "function") return { ok: false, erreur: "exécuteur indisponible" };
  const routine = await lireRoutine(env, id);
  if (!routine) return { ok: false, erreur: "routine introuvable" };
  const resultats = [];
  for (let i = 0; i < routine.etapes.length; i += 1) {
    const etape = routine.etapes[i];
    try {
      const r = await executer(etape.outil, etape.args || {});
      if (r && typeof r === "object" && r.ok === false) {
        return { ok: false, etape: { index: i, ...etape }, erreur: String(r.erreur || "échec de l'étape"), resultats, nom: routine.nom };
      }
      resultats.push(r);
    } catch (e) {
      return { ok: false, etape: { index: i, ...etape }, erreur: String((e && e.message) || e), resultats, nom: routine.nom };
    }
  }
  const quand = maintenant();
  await dbRun(env, "UPDATE routines SET executions = executions + 1, utilisee = ? WHERE id = ?", quand, routine.id);
  return { ok: true, resultats, nom: routine.nom, id: routine.id };
}

function executerSimule() {
  return async (outil, args) => ({ ok: true, simule: true, outil, args });
}

export async function gererRoutesRoutines(request, env, url, deps = {}) {
  const chemin = url.pathname;
  const estRoutines = chemin === "/routines"
    || chemin === "/routines/supprimer"
    || chemin === "/routines/propositions"
    || chemin === "/routines/propositions/accepter"
    || chemin === "/routines/propositions/refuser"
    || chemin === "/routines/executer";
  if (!estRoutines) return null;
  if (!env || !env.DB) return json({ ok: false, erreur: "base absente" }, 500);

  try {
    await schemaRoutines(env);

    if (chemin === "/routines") {
      if (request.method === "GET") {
        return json({ ok: true, routines: await listerRoutines(env) });
      }
      if (request.method === "POST") {
        const o = (await request.json().catch(() => ({}))) || {};
        if (Array.isArray(o.actions)) {
          const propositions = await proposerRoutines(env, o.actions);
          return json({ ok: true, propositions });
        }
        const r = await enregistrerRoutine(env, o);
        if (!r.ok) return json(r, 400);
        return json({ ok: true, id: r.id, routine: r.routine }, 201);
      }
      if (request.method === "DELETE") {
        let id = url.searchParams.get("id");
        if (!id) {
          const o = await request.json().catch(() => ({}));
          id = o && o.id;
        }
        const r = await supprimerRoutine(env, id);
        return json(r, r.ok ? 200 : 404);
      }
      return json({ ok: false, erreur: "méthode inconnue" }, 405);
    }

    if (chemin === "/routines/supprimer" && request.method === "POST") {
      const o = (await request.json().catch(() => ({}))) || {};
      const r = await supprimerRoutine(env, o.id);
      return json(r, r.ok ? 200 : 404);
    }

    if (chemin === "/routines/propositions") {
      if (request.method === "GET") {
        return json({ ok: true, propositions: await lirePropositions(env) });
      }
      if (request.method === "POST") {
        const o = (await request.json().catch(() => ({}))) || {};
        const p = await dbFirst(env, "SELECT * FROM routines_propositions WHERE id = ?", Number(o.id));
        if (!p) return json({ ok: false, erreur: "proposition introuvable" }, 404);
        const decision = String(o.decision || "").toLowerCase();
        if (decision === "refuser" || decision === "refusee" || decision === "non") {
          await dbRun(env, "UPDATE routines_propositions SET statut = 'refusee' WHERE id = ?", Number(o.id));
          return json({ ok: true, statut: "refusee", id: Number(o.id) });
        }
        if (decision === "accepter" || decision === "acceptee" || decision === "oui") {
          const nom = String(o.nom || p.nom || "Routine").trim().slice(0, 80);
          const r = await enregistrerRoutine(env, {
            nom,
            declencheur: String(o.declencheur || p.nom || nom),
            etapes: parserEtapes(p.etapes),
          });
          if (!r.ok) return json(r, 400);
          await dbRun(env, "UPDATE routines_propositions SET statut = 'acceptee' WHERE id = ?", Number(o.id));
          return json({ ok: true, statut: "acceptee", routine: r.routine, id: r.id });
        }
        return json({ ok: false, erreur: "décision attendue : accepter ou refuser" }, 400);
      }
      return json({ ok: false, erreur: "méthode inconnue" }, 405);
    }

    if ((chemin === "/routines/propositions/accepter" || chemin === "/routines/propositions/refuser") && request.method === "POST") {
      const o = (await request.json().catch(() => ({}))) || {};
      o.decision = chemin.endsWith("/accepter") ? "accepter" : "refuser";
      const p = await dbFirst(env, "SELECT * FROM routines_propositions WHERE id = ?", Number(o.id));
      if (!p) return json({ ok: false, erreur: "proposition introuvable" }, 404);
      if (o.decision === "refuser") {
        await dbRun(env, "UPDATE routines_propositions SET statut = 'refusee' WHERE id = ?", Number(o.id));
        return json({ ok: true, statut: "refusee", id: Number(o.id) });
      }
      const nom = String(o.nom || p.nom || "Routine").trim().slice(0, 80);
      const r = await enregistrerRoutine(env, {
        nom,
        declencheur: String(o.declencheur || p.nom || nom),
        etapes: parserEtapes(p.etapes),
      });
      if (!r.ok) return json(r, 400);
      await dbRun(env, "UPDATE routines_propositions SET statut = 'acceptee' WHERE id = ?", Number(o.id));
      return json({ ok: true, statut: "acceptee", routine: r.routine, id: r.id });
    }

    if (chemin === "/routines/executer") {
      if (request.method !== "POST") return json({ ok: false, erreur: "méthode inconnue" }, 405);
      const o = (await request.json().catch(() => ({}))) || {};
      let routine = null;
      if (o.id) routine = await lireRoutine(env, o.id);
      else if (o.texte) {
        const liste = await listerRoutines(env);
        routine = trouverRoutine(liste, o.texte);
      }
      if (!routine) return json({ ok: false, erreur: "routine introuvable" }, 404);
      const executer = typeof deps.executer === "function" ? deps.executer : executerSimule();
      const r = await executerRoutine(env, routine.id, executer);
      return json(r, r.ok ? 200 : 502);
    }

    return null;
  } catch (e) {
    return json({ ok: false, erreur: String((e && e.message) || e) }, 500);
  }
}
