/* JARVIS — orchestration multi-agents et missions longues (P2.6).
   Une mission longue a un objectif, un plan d'etapes, un budget d'appels,
   une etape de validation et un avancement. Elle continue en arriere-plan
   (cron) sans bloquer la conversation. Module autonome : D1. */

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

export async function schemaMissionsLongues(env) {
  if (!env || !env.DB) throw new Error("base absente");
  await dbRun(env, "CREATE TABLE IF NOT EXISTS missions_longues (id INTEGER PRIMARY KEY AUTOINCREMENT, but TEXT, statut TEXT DEFAULT 'en_cours', etapes TEXT, etape_index INTEGER DEFAULT 0, avancement INTEGER DEFAULT 0, budget_appels INTEGER DEFAULT 8, appels INTEGER DEFAULT 0, resultat TEXT DEFAULT '', etape_validation INTEGER DEFAULT 1, cree TEXT, maj TEXT)");
}

const ROLES = ["chercheur", "analyste", "redacteur", "planificateur", "verificateur"];

export function planifierMission(but) {
  const sujet = String(but || "").replace(/\s+/g, " ").trim().slice(0, 1500);
  const t = sansAccents(sujet).toLowerCase();
  const etapes = [
    {
      role: "chercheur",
      titre: "Rassembler les faits",
      instruction: "Rechercher et rassembler les informations utiles, verifiables et datees sur : " + sujet,
      resultat: "",
    },
  ];
  const technique = /\b(code|programme|application|site|script|api|bug|erreur|installer|configurer)\b/.test(t);
  if (technique) {
    etapes.push({
      role: "planificateur",
      titre: "Concevoir la solution",
      instruction: "Definir l'architecture, les etapes techniques et les risques pour : " + sujet,
      resultat: "",
    });
    etapes.push({
      role: "redacteur",
      titre: "Rediger la solution",
      instruction: "Rediger le code ou la marche a suivre complete et directement utilisable pour : " + sujet,
      resultat: "",
    });
  } else {
    etapes.push({
      role: "analyste",
      titre: "Analyser et comparer",
      instruction: "Analyser les options, les avantages, les limites et les risques pour : " + sujet,
      resultat: "",
    });
    etapes.push({
      role: "redacteur",
      titre: "Rediger la reponse",
      instruction: "Rediger une reponse claire, structuree et directement utilisable pour : " + sujet,
      resultat: "",
    });
  }
  etapes.push({
    role: "verificateur",
    titre: "Verifier",
    instruction: "Verifier les affirmations, corriger les erreurs et signaler ce qui reste incertain pour : " + sujet,
    resultat: "",
  });
  return etapes;
}

function etapesNormalisees(etapes) {
  return (Array.isArray(etapes) ? etapes : []).map((e, i) => {
    if (typeof e === "string") {
      return { role: "analyste", titre: "Etape " + (i + 1), instruction: e.slice(0, 1500), resultat: "" };
    }
    if (!e || typeof e !== "object") return null;
    const instruction = String(e.instruction || e.tache || e.titre || "").trim().slice(0, 1500);
    if (!instruction) return null;
    const role = ROLES.includes(String(e.role || "")) ? String(e.role) : "analyste";
    return {
      role,
      titre: String(e.titre || ("Etape " + (i + 1))).trim().slice(0, 120),
      instruction,
      resultat: String(e.resultat || "").slice(0, 6000),
    };
  }).filter(Boolean);
}

function ligneMission(r) {
  if (!r) return null;
  let etapes = [];
  try { etapes = JSON.parse(r.etapes || "[]"); } catch (e) { etapes = []; }
  return {
    id: Number(r.id),
    but: r.but || "",
    statut: r.statut || "en_cours",
    etapes: Array.isArray(etapes) ? etapes : [],
    etape_index: Number(r.etape_index) || 0,
    avancement: Number(r.avancement) || 0,
    budget_appels: Number(r.budget_appels) || 8,
    appels: Number(r.appels) || 0,
    resultat: r.resultat || "",
    etape_validation: Number.isFinite(Number(r.etape_validation)) ? Number(r.etape_validation) : 1,
    cree: r.cree || "",
    maj: r.maj || "",
  };
}

export async function lireMissionLongue(env, id) {
  await schemaMissionsLongues(env);
  const n = Number(id);
  if (!Number.isFinite(n) || n <= 0) return null;
  const r = await dbFirst(env, "SELECT * FROM missions_longues WHERE id = ?", n);
  return ligneMission(r);
}

export async function creerMissionLongue(env, o = {}) {
  await schemaMissionsLongues(env);
  const but = String(o.but || o.objectif || "").replace(/\s+/g, " ").trim().slice(0, 1500);
  if (but.length < 3) return { ok: false, erreur: "objectif trop court" };
  let etapes = etapesNormalisees(o.etapes);
  if (!etapes.length) etapes = planifierMission(but);
  if (!etapes.length) return { ok: false, erreur: "plan d'étapes vide" };
  const budget = Math.max(1, Math.min(50, Number.isFinite(Number(o.budget)) ? Math.floor(Number(o.budget)) : 8));
  const validation = o.validation === false ? -1 : (Number.isFinite(Number(o.validation)) ? Math.max(0, Math.min(etapes.length - 2, Math.floor(Number(o.validation)))) : Math.min(1, Math.max(0, etapes.length - 2)));
  const cree = maintenant();
  const r = await dbRun(env,
    "INSERT INTO missions_longues (but, statut, etapes, etape_index, avancement, budget_appels, appels, resultat, etape_validation, cree, maj) VALUES (?, 'en_cours', ?, 0, 0, ?, 0, '', ?, ?, ?)",
    but, JSON.stringify(etapes), budget, validation, cree, cree);
  let id = r && r.meta && Number(r.meta.last_row_id) ? Number(r.meta.last_row_id) : 0;
  if (!id) {
    const rows = await dbAll(env, "SELECT * FROM missions_longues ORDER BY id DESC LIMIT 1");
    id = rows[0] ? Number(rows[0].id) : 0;
  }
  const mission = await lireMissionLongue(env, id);
  return { ok: true, id, mission };
}

async function sauverMission(env, mission) {
  await dbRun(env,
    "UPDATE missions_longues SET statut = ?, etapes = ?, etape_index = ?, avancement = ?, appels = ?, resultat = ?, maj = ? WHERE id = ?",
    mission.statut, JSON.stringify(mission.etapes), mission.etape_index, mission.avancement,
    mission.appels, mission.resultat, mission.maj, mission.id);
  return mission;
}

/* Avance d'une etape. Retourne toujours l'etat de la mission :
   - attente_validation : Monsieur doit valider avant de continuer ;
   - termine : la derniere etape est finie ;
   - budget epuise : la mission s'arrete proprement en erreur. */
export async function avancerMissionLongue(env, id, executerEtape) {
  const mission = await lireMissionLongue(env, id);
  if (!mission) return { ok: false, erreur: "mission introuvable" };
  if (mission.statut === "attente_validation") {
    return { ok: true, attenteValidation: true, termine: false, mission };
  }
  if (mission.statut !== "en_cours") {
    return { ok: false, erreur: "mission " + mission.statut + " : elle ne peut pas avancer", mission };
  }
  if (mission.appels >= mission.budget_appels) {
    mission.statut = "erreur";
    mission.resultat = "Budget d'appels épuisé (" + mission.budget_appels + " appels)";
    mission.maj = maintenant();
    await sauverMission(env, mission);
    return { ok: false, erreur: "budget d'appels épuisé", mission };
  }
  if (typeof executerEtape !== "function") {
    return { ok: false, erreur: "aucun exécuteur disponible", mission };
  }
  const index = mission.etape_index;
  if (index >= mission.etapes.length) {
    mission.statut = "fini";
    mission.avancement = 100;
    mission.maj = maintenant();
    await sauverMission(env, mission);
    return { ok: true, termine: true, attenteValidation: false, mission };
  }
  const etape = mission.etapes[index];
  mission.appels += 1;
  let ok = true;
  let texte = "";
  let erreur = "";
  try {
    const r = await executerEtape({ ...etape }, index, { ...mission, etapes: mission.etapes.slice() });
    if (r && typeof r === "object") {
      ok = r.ok !== false;
      texte = String(r.texte ?? r.resultat ?? r.reponse ?? "");
      if (!ok) erreur = String(r.erreur || "échec de l'étape");
    } else if (typeof r === "string") {
      texte = r;
    }
  } catch (e) {
    ok = false;
    erreur = String((e && e.message) || e);
  }
  mission.etapes[index] = { ...etape, resultat: ok ? texte.slice(0, 6000) : ("Échec : " + erreur).slice(0, 6000) };
  mission.etape_index = index + 1;
  mission.avancement = Math.round((mission.etape_index / mission.etapes.length) * 100);
  mission.maj = maintenant();
  if (!ok) {
    mission.statut = "erreur";
    mission.resultat = "Échec à l'étape « " + (etape.titre || index + 1) + " » : " + erreur;
    await sauverMission(env, mission);
    return { ok: false, erreur: mission.resultat, mission };
  }
  const reste = mission.etape_index < mission.etapes.length;
  if (!reste) {
    const fin = texte || mission.etapes.map((e) => e.resultat).filter(Boolean).join("\n\n");
    mission.statut = "fini";
    mission.resultat = fin.slice(0, 12000);
    mission.avancement = 100;
    await sauverMission(env, mission);
    return { ok: true, termine: true, attenteValidation: false, mission };
  }
  if (mission.etape_validation >= 0 && index === mission.etape_validation) {
    mission.statut = "attente_validation";
    await sauverMission(env, mission);
    return { ok: true, termine: false, attenteValidation: true, mission };
  }
  await sauverMission(env, mission);
  return { ok: true, termine: false, attenteValidation: false, mission };
}

export async function validerEtape(env, id, o = {}) {
  const mission = await lireMissionLongue(env, id);
  if (!mission) return { ok: false, erreur: "mission introuvable" };
  if (mission.statut !== "attente_validation") {
    return { ok: false, erreur: "aucune validation attendue pour cette mission", mission };
  }
  const ok = o.ok !== false;
  const commentaire = String(o.commentaire || "").slice(0, 1000);
  const dernier = Math.max(0, mission.etape_index - 1);
  if (mission.etapes[dernier]) mission.etapes[dernier].validation = { ok, commentaire, quand: maintenant() };
  mission.statut = ok ? "en_cours" : "en_attente_reprise";
  mission.maj = maintenant();
  await sauverMission(env, mission);
  return { ok: true, mission };
}

export async function annulerMissionLongue(env, id) {
  const mission = await lireMissionLongue(env, id);
  if (!mission) return { ok: false, erreur: "mission introuvable" };
  if (mission.statut === "fini" || mission.statut === "annule") {
    return { ok: true, mission };
  }
  mission.statut = "annule";
  mission.maj = maintenant();
  await sauverMission(env, mission);
  return { ok: true, mission };
}

export async function supprimerMissionLongue(env, id) {
  await schemaMissionsLongues(env);
  const mission = await lireMissionLongue(env, id);
  if (!mission) return { ok: false, erreur: "mission introuvable" };
  await dbRun(env, "DELETE FROM missions_longues WHERE id = ?", mission.id);
  return { ok: true, id: mission.id };
}

export async function listerMissionsLongues(env, limite = 20) {
  await schemaMissionsLongues(env);
  const n = Math.max(1, Math.min(50, Number(limite) || 20));
  const rows = await dbAll(env, "SELECT * FROM missions_longues ORDER BY id DESC LIMIT ?", n);
  return rows.map(ligneMission).filter(Boolean);
}

/* Fait avancer la plus ancienne mission active : appelee par le cron, une
   etape par passage pour rester dans les limites de temps du Worker. */
export async function avancerMissionsLonguesCron(env, executerEtape) {
  let liste = [];
  try { liste = await listerMissionsLongues(env, 20); } catch (e) { liste = []; }
  const active = liste.filter((m) => m.statut === "en_cours").sort((a, b) => a.id - b.id)[0];
  if (!active) return null;
  return avancerMissionLongue(env, active.id, executerEtape);
}

export async function gererRoutesMissionsLongues(request, env, url, deps = {}) {
  const chemin = url.pathname;
  if (!chemin.startsWith("/missions/longues")) return null;
  if (!env || !env.DB) return json({ ok: false, erreur: "base absente" }, 500);
  try {
    await schemaMissionsLongues(env);

    if (chemin === "/missions/longues") {
      if (request.method === "GET") {
        return json({ ok: true, missions: await listerMissionsLongues(env, Number(url.searchParams.get("n")) || 20) });
      }
      if (request.method === "POST") {
        const o = (await request.json().catch(() => ({}))) || {};
        const r = await creerMissionLongue(env, o);
        return json(r, r.ok ? 201 : 400);
      }
      if (request.method === "DELETE") {
        let id = url.searchParams.get("id");
        if (!id) {
          const o = await request.json().catch(() => ({}));
          id = o && o.id;
        }
        const r = await supprimerMissionLongue(env, id);
        return json(r, r.ok ? 200 : 404);
      }
      return json({ ok: false, erreur: "méthode inconnue" }, 405);
    }

    if (request.method !== "POST") return json({ ok: false, erreur: "méthode inconnue" }, 405);
    const o = (await request.json().catch(() => ({}))) || {};

    if (chemin === "/missions/longues/avancer") {
      const executer = typeof deps.executerEtape === "function" ? deps.executerEtape
        : (typeof deps.executer === "function" ? deps.executer : null);
      if (!executer) return json({ ok: false, erreur: "aucun exécuteur disponible" });
      const r = await avancerMissionLongue(env, o.id, executer);
      return json(r, r.erreur === "mission introuvable" ? 404 : 200);
    }

    if (chemin === "/missions/longues/valider") {
      const r = await validerEtape(env, o.id, { ok: o.ok, commentaire: o.commentaire });
      return json(r, r.erreur === "mission introuvable" ? 404 : 200);
    }

    if (chemin === "/missions/longues/annuler") {
      const r = await annulerMissionLongue(env, o.id);
      return json(r, r.erreur === "mission introuvable" ? 404 : 200);
    }

    return null;
  } catch (e) {
    return json({ ok: false, erreur: String((e && e.message) || e) }, 500);
  }
}
