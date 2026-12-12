// Agents IA de JARVIS.
//
// Le chef d'orchestre decoupe une mission, les agents travaillent chacun sur
// leur tache, le verificateur controle, puis le chef signe la reponse. Tout
// tourne dans le Worker Cloudflare avec la base D1 : le PC peut rester eteint.
//
// Une etape = un appel de modele. La page appelle /agents/run plusieurs fois,
// ce qui evite de bloquer une requete pendant une minute et permet de reprendre
// une mission interrompue.

export const ROLES_AGENTS = [
  { id: "chef", nom: "Chef d'orchestre", job: "Découpe la mission, contrôle la cohérence et signe la réponse finale." },
  { id: "chercheur", nom: "Chercheur", job: "Cherche les faits, les chiffres et les sources sur le web." },
  { id: "analyste", nom: "Analyste", job: "Compare, argumente, repère les risques et les limites." },
  { id: "redacteur", nom: "Rédacteur", job: "Rédige un brouillon clair, structuré et directement utilisable." },
  { id: "planificateur", nom: "Planificateur", job: "Transforme la mission en étapes concrètes et en checklist." },
  { id: "verificateur", nom: "Vérificateur", job: "Contrôle les affirmations et signale ce qui n'est pas prouvé." },
];

export const ROLES_TACHE = ["chercheur", "analyste", "redacteur", "planificateur"];

const NOM_ROLE = {
  chercheur: "Chercheur",
  analyste: "Analyste",
  redacteur: "Rédacteur",
  planificateur: "Planificateur",
};

const SYNONYMES = {
  chef: "chef", orchestre: "chef", coordinateur: "chef", coordination: "chef",
  chercheur: "chercheur", recherche: "chercheur", rechercher: "chercheur",
  documentaliste: "chercheur", web: "chercheur", sources: "chercheur",
  analyste: "analyste", analyse: "analyste", analyser: "analyste",
  expert: "analyste", critique: "analyste", avis: "analyste",
  redacteur: "redacteur", redaction: "redacteur", rediger: "redacteur",
  ecrivain: "redacteur", synthese: "redacteur", redactionniste: "redacteur",
  planificateur: "planificateur", planification: "planificateur",
  plan: "planificateur", organisateur: "planificateur", etapes: "planificateur",
  verificateur: "verificateur", verification: "verificateur", controle: "verificateur",
};

function sansAccent(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function normaliserRole(valeur) {
  const cle = sansAccent(valeur).replace(/[^a-z0-9]+/g, " ").trim();
  if (!cle) return "";
  if (SYNONYMES[cle]) return SYNONYMES[cle];
  const premier = cle.split(" ")[0];
  return SYNONYMES[premier] || "";
}

function devinerRole(texte) {
  const t = sansAccent(texte);
  if (/(cherch|recherch|source|document|web|actualit)/.test(t)) return "chercheur";
  if (/(planifi|organis|etape|calendrier|checklist|programme)/.test(t)) return "planificateur";
  if (/(redig|ecri|brouillon|texte|synthese|formul)/.test(t)) return "redacteur";
  return "analyste";
}

function titreRole(role) {
  return NOM_ROLE[role] || "Agent";
}

export function planSecours(but) {
  const sujet = String(but || "").trim().slice(0, 500);
  return [
    {
      role: "chercheur",
      titre: "Faits et sources",
      tache: "Rassembler les faits vérifiables, les chiffres et les sources utiles sur : " + sujet,
      resultat: "", fini: "",
    },
    {
      role: "analyste",
      titre: "Analyse et limites",
      tache: "Analyser les options, les risques et les limites pour : " + sujet,
      resultat: "", fini: "",
    },
    {
      role: "redacteur",
      titre: "Brouillon de réponse",
      tache: "Rédiger une réponse claire, structurée et directement utilisable pour : " + sujet,
      resultat: "", fini: "",
    },
  ];
}

function jsonPossible(txt) {
  try {
    return JSON.parse(txt);
  } catch (e) { /* on cherche un objet dans le texte */ }
  for (const [a, b] of [["{", "}"], ["[", "]"]]) {
    const i = txt.indexOf(a);
    const j = txt.lastIndexOf(b);
    if (i >= 0 && j > i) {
      try {
        return JSON.parse(txt.slice(i, j + 1));
      } catch (e2) { /* essai suivant */ }
    }
  }
  return null;
}

export function lirePlan(brut, but) {
  const txt = String(brut || "").replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const data = jsonPossible(txt);
  let liste = [];
  if (Array.isArray(data)) liste = data;
  else if (data && typeof data === "object") {
    // Les modeles ecrivent parfois « tâches » avec l'accent, ou renvoient la
    // liste sous forme de chaine JSON. On accepte les deux avant de secourir.
    for (const cle of ["taches", "tâches", "taches_agents", "tasks", "plan", "etapes", "étapes", "travaux", "agents"]) {
      const valeur = data[cle];
      if (Array.isArray(valeur)) { liste = valeur; break; }
      if (typeof valeur === "string") {
        const parse = jsonPossible(valeur);
        if (Array.isArray(parse)) { liste = parse; break; }
      }
    }
  }

  const vues = new Set();
  const taches = [];
  const champ = (obj, noms) => {
    if (!obj || typeof obj !== "object") return "";
    for (const n of noms) if (obj[n] !== undefined && obj[n] !== null && obj[n] !== "") return obj[n];
    return "";
  };
  for (const x of liste) {
    const estTexte = typeof x === "string";
    if (!estTexte && (!x || typeof x !== "object")) continue;
    const tache = String(estTexte ? x : champ(x, ["tache", "tâche", "task", "description", "objectif", "mission"]))
      .trim().slice(0, 420);
    if (!tache) continue;
    const role = normaliserRole(estTexte ? "" : champ(x, ["role", "rôle", "agent", "agent_id", "agentId"])) || devinerRole(tache);
    if (ROLES_TACHE.indexOf(role) < 0) continue;
    const cle = sansAccent(tache).slice(0, 140);
    if (vues.has(cle)) continue;
    vues.add(cle);
    taches.push({
      role,
      titre: String(estTexte ? "" : champ(x, ["titre", "title", "nom"])).trim().slice(0, 100) || titreRole(role),
      tache,
      resultat: "",
      fini: "",
    });
    if (taches.length >= 4) break;
  }
  return taches.length >= 2 ? taches : planSecours(but);
}

export function progression(mission) {
  if (!mission) return 0;
  if (mission.statut === "fini") return 100;
  if (mission.statut === "synthese") return 90;
  if (mission.statut === "verif") return 82;
  if (mission.statut === "travail") {
    const total = Math.max(1, (mission.plan || []).length);
    const faites = (mission.plan || []).filter((t) => t.resultat).length;
    return 12 + Math.round((66 * faites) / total);
  }
  return 5;
}

export function statutTexte(mission) {
  if (!mission) return "";
  if (mission.statut === "fini") return "Mission terminée";
  if (mission.statut === "synthese") return "Le chef rédige la réponse finale";
  if (mission.statut === "verif") return "Le vérificateur contrôle le travail";
  if (mission.statut === "travail") {
    const t = (mission.plan || []).find((x) => !x.resultat);
    return t ? (NOM_ROLE[t.role] || "Agent") + " travaille : " + t.titre : "Les agents ont fini";
  }
  if (mission.statut === "plan") return "Le chef prépare le plan";
  if (mission.statut === "erreur") return "Mission arrêtée";
  return "Mission en attente";
}

const SYSTEME_COMMUN = [
  "Tu es un agent de JARVIS, l'assistant personnel de Monsieur.",
  "Tu écris en français simple, précis et direct. Tu ne flattes pas et tu ne fais pas de préambule.",
  "Tu distingues le certain, le probable et l'inconnu.",
  "Tu n'inventes jamais une source, un chiffre, une date ou une action.",
  "Tu n'as pas accès au PC, à la messagerie ni au calendrier : tu ne dis jamais que tu as ouvert une application ou envoyé un message.",
].join(" ");

export const SYSTEME_CHEF = SYSTEME_COMMUN
  + " Tu es le chef d'orchestre. Tu découpes la mission et tu signes la réponse finale. Tu ne fais pas le travail des autres agents.";

export const SYSTEME_AGENT = SYSTEME_COMMUN
  + " Tu es un agent spécialisé. Tu réponds à ton chef, pas à Monsieur. Ton texte est une brique de travail, pas la réponse finale.";

export const SYSTEME_VERIF = SYSTEME_COMMUN
  + " Tu es le vérificateur. Tu ne réécris pas la réponse. Tu contrôles seulement ce qui est prouvé, ce qui manque et ce qui est risqué.";

export function promptPlan(but) {
  return [
    "Mission de Monsieur : \"" + String(but || "").slice(0, 600) + "\"",
    "",
    "Découpe cette mission en 3 ou 4 tâches confiées à des agents différents.",
    "Rôles possibles, un seul rôle par tâche :",
    "- chercheur : faits, chiffres, sources web ;",
    "- analyste : comparaison, arguments, risques, limites ;",
    "- redacteur : brouillon structuré et lisible ;",
    "- planificateur : étapes concrètes, durées, checklist.",
    "N'inclus pas la vérification : elle est automatique après le travail.",
    "Chaque tâche doit être autonome, précise et utile à la mission.",
    "Réponds UNIQUEMENT avec ce JSON, sans texte autour :",
    '{"taches":[{"role":"chercheur","titre":"...","tache":"..."}]}',
  ].join("\n");
}

export function texteTravaux(mission, maxPar) {
  const cap = Math.max(200, Math.min(Number(maxPar) || 3000, 4000));
  return (mission.plan || []).map((t, i) => {
    const role = NOM_ROLE[t.role] || "Agent";
    return (i + 1) + ". " + (t.titre || role) + " — " + role
      + "\nTâche : " + String(t.tache || "").slice(0, 500)
      + "\nRésultat : " + String(t.resultat || "(aucun)").slice(0, cap);
  }).join("\n\n").slice(0, 20000);
}

export function promptAgent(tache, mission, contexte) {
  const role = tache && tache.role || "analyste";
  const t = tache || {};
  const consignes = {
    chercheur: "Rassemble des faits vérifiables. Cite les URLs exactes que le web a données. Si la recherche ne donne rien, dis-le ; n'invente aucune source.",
    analyste: "Donne 3 à 5 points d'analyse. Dis ce qui est solide, ce qui est discutable, les risques et ce qui ferait changer d'avis.",
    redacteur: "Écris un brouillon de 150 à 250 mots, structuré, sans préambule. Il sera relu par le chef.",
    planificateur: "Donne des étapes numérotées, avec une durée réaliste et un critère clair pour dire que l'étape est finie.",
  };
  return [
    "Mission : " + String(mission.but || "").slice(0, 600),
    "Ta tâche : " + String(t.tache || "").slice(0, 500),
    "Ton rôle : " + (NOM_ROLE[role] || "Agent"),
    "",
    "Ce que les autres agents ont déjà trouvé (ne le répète pas, appuie-toi dessus) :",
    String(contexte || "").slice(0, 7000) || "(rien pour l'instant)",
    "",
    "Consigne de ton rôle : " + (consignes[role] || consignes.analyste),
    "Reste dans ta tâche. Ne rédige pas la réponse finale. Maximum 300 mots.",
  ].join("\n");
}

export function promptVerif(mission) {
  return [
    "Mission : " + String(mission.but || "").slice(0, 600),
    "",
    "Travail des agents :",
    texteTravaux(mission, 4000),
    "",
    "Contrôle : chaque affirmation utile est-elle appuyée par un résultat ? Les sources citées sont-elles réelles ?",
    "La mission est-elle vraiment traitée ? Y a-t-il une action impossible, un chiffre non vérifié ou une contradiction ?",
    "Réponds \"OK\" si tout est acceptable. Sinon réponds \"A REVOIR:\" suivi de 1 à 3 points précis.",
    "Ne réécris pas la réponse et ne propose pas de nouvelle mission.",
  ].join("\n");
}

export function promptSynthese(mission) {
  return [
    "Mission : " + String(mission.but || "").slice(0, 600),
    "",
    "Travail des agents :",
    texteTravaux(mission, 4000),
    "",
    "Avis du vérificateur :",
    String(mission.verif || "(aucun avis)").slice(0, 1200),
    "",
    "Tu es le chef d'orchestre. Rédige la réponse finale pour Monsieur.",
    "- Commence par la réponse directe, pas par « voici ».",
    "- Structure en sections courtes avec des titres utiles.",
    "- Garde les faits, les chiffres et les liens utiles. Supprime les répétitions.",
    "- Signale les limites et ce qui n'est pas vérifié.",
    "- Si le vérificateur a signalé un problème, corrige-le ou mentionne la réserve.",
    "- 250 à 450 mots. Pas de flatterie. Termine par une action concrète.",
    "Si un agent a échoué, dis ce qui manque au lieu de combler le vide.",
  ].join("\n");
}

function maintenant() {
  return new Date().toISOString();
}

function nouvelId() {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export function missionNeuve(id, but) {
  const t = maintenant();
  return {
    id: id || nouvelId(),
    but: String(but || "").slice(0, 600),
    statut: "plan",
    plan: [],
    verif: "",
    reponse: "",
    erreur: "",
    verrou: 0,
    cree: t,
    maj: t,
  };
}

const preparees = new WeakSet();

export async function agentsPreparer(env) {
  if (!env || !env.DB) throw new Error("base absente");
  if (preparees.has(env.DB)) return;
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS missions ("
    + "id TEXT PRIMARY KEY, but TEXT NOT NULL, statut TEXT DEFAULT 'plan', "
    + "plan TEXT DEFAULT '[]', verif TEXT DEFAULT '', reponse TEXT DEFAULT '', "
    + "erreur TEXT DEFAULT '', verrou INTEGER DEFAULT 0, cree TEXT, maj TEXT)",
  ).run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_missions_maj ON missions(maj)").run();
  preparees.add(env.DB);
}

function normaliserMission(r) {
  if (!r) return null;
  let plan = [];
  try {
    const p = typeof r.plan === "string" ? JSON.parse(r.plan) : r.plan;
    if (Array.isArray(p)) plan = p;
  } catch (e) { /* plan illisible : on repart de zero */ }
  return {
    id: String(r.id || ""),
    but: String(r.but || ""),
    statut: String(r.statut || "plan"),
    plan: plan.map((t) => ({
      role: String(t && t.role || "analyste"),
      titre: String(t && t.titre || "").slice(0, 100),
      tache: String(t && t.tache || "").slice(0, 420),
      resultat: String(t && t.resultat || "").slice(0, 4000),
      fini: String(t && t.fini || ""),
    })),
    verif: String(r.verif || ""),
    reponse: String(r.reponse || ""),
    erreur: String(r.erreur || ""),
    verrou: Number(r.verrou) || 0,
    cree: String(r.cree || ""),
    maj: String(r.maj || ""),
  };
}

export async function missionLire(env, id) {
  await agentsPreparer(env);
  const r = await env.DB.prepare("SELECT * FROM missions WHERE id = ?").bind(String(id || "")).first();
  return normaliserMission(r);
}

export async function missionCreer(env, but) {
  await agentsPreparer(env);
  const m = missionNeuve("", but);
  await env.DB.prepare(
    "INSERT INTO missions (id, but, statut, plan, verif, reponse, erreur, verrou, cree, maj) "
    + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(m.id, m.but, m.statut, "[]", "", "", "", 0, m.cree, m.maj).run();
  return m;
}

export async function missionSauver(env, m) {
  await env.DB.prepare(
    "UPDATE missions SET statut = ?, plan = ?, verif = ?, reponse = ?, erreur = ?, verrou = ?, maj = ? WHERE id = ?",
  ).bind(
    m.statut, JSON.stringify(m.plan || []), m.verif || "", m.reponse || "",
    m.erreur || "", Number(m.verrou) || 0, m.maj || maintenant(), m.id,
  ).run();
}

export async function missionSupprimer(env, id) {
  await agentsPreparer(env);
  await env.DB.prepare("DELETE FROM missions WHERE id = ?").bind(String(id || "")).run();
}

export async function missionsLire(env, limite) {
  await agentsPreparer(env);
  const n = Math.max(1, Math.min(Number(limite) || 12, 30));
  const r = await env.DB.prepare("SELECT * FROM missions ORDER BY maj DESC LIMIT ?").bind(n).all();
  return (r.results || []).map(normaliserMission).filter(Boolean).map((m) => ({
    id: m.id,
    but: m.but,
    statut: m.statut,
    progression: progression(m),
    taches: m.plan.length,
    faites: m.plan.filter((t) => t.resultat).length,
    erreur: m.erreur,
    cree: m.cree,
    maj: m.maj,
  }));
}

export async function agentsCompter(env) {
  try {
    await agentsPreparer(env);
    const debut = new Date();
    debut.setUTCHours(0, 0, 0, 0);
    const r = await env.DB.prepare(
      "SELECT COUNT(*) AS totales, "
      + "SUM(CASE WHEN statut NOT IN ('fini','annulee') AND (erreur IS NULL OR erreur = '') THEN 1 ELSE 0 END) AS actives, "
      + "SUM(CASE WHEN cree >= ? THEN 1 ELSE 0 END) AS jour FROM missions",
    ).bind(debut.toISOString()).first();
    return {
      actives: Number(r && r.actives) || 0,
      totales: Number(r && r.totales) || 0,
      jour: Number(r && r.jour) || 0,
    };
  } catch (e) {
    return { actives: 0, totales: 0, jour: 0 };
  }
}

async function etape(mission, deps) {
  if (mission.statut === "plan") {
    const brut = await deps.appel({
      systeme: SYSTEME_CHEF,
      invite: promptPlan(mission.but),
      temperature: 0.2,
      max: 4000,
    });
    mission.plan = lirePlan(brut, mission.but);
    mission.statut = "travail";
    return;
  }

  if (mission.statut === "travail") {
    const t = (mission.plan || []).find((x) => !x.resultat);
    if (!t) {
      mission.statut = "verif";
      return;
    }
    const deja = mission.plan
      .filter((x) => x.resultat)
      .map((x, i) => (i + 1) + ". " + (NOM_ROLE[x.role] || "Agent") + " : " + String(x.resultat).slice(0, 1400))
      .join("\n\n");
    let web = "";
    if (t.role === "chercheur") {
      // La question de Monsieur, pas la consigne interne : sinon la recherche
      // part sur « rassembler des faits » et ramene des actualites hors sujet.
      web = await deps.recherche((mission.but + " " + (t.titre || "")).slice(0, 320));
    }
    const texte = await deps.appel({
      systeme: SYSTEME_AGENT,
      invite: promptAgent(t, mission, [deja, web ? "Recherche web :\n" + String(web).slice(0, 2500) : ""].filter(Boolean).join("\n\n")),
      temperature: 0.35,
      max: 3000,
    });
    if (!String(texte || "").trim()) throw new Error("l'agent " + t.role + " a rendu une réponse vide");
    t.resultat = String(texte).trim().slice(0, 4000);
    t.fini = maintenant();
    if (!mission.plan.some((x) => !x.resultat)) mission.statut = "verif";
    return;
  }

  if (mission.statut === "verif") {
    const avis = await deps.appel({
      systeme: SYSTEME_VERIF,
      invite: promptVerif(mission),
      temperature: 0.1,
      max: 2000,
    });
    mission.verif = String(avis || "").trim().slice(0, 2000) || "Vérification indisponible.";
    mission.statut = "synthese";
    return;
  }

  if (mission.statut === "synthese") {
    const texte = await deps.appel({
      systeme: SYSTEME_CHEF,
      invite: promptSynthese(mission),
      temperature: 0.35,
      max: 4000,
    });
    if (!String(texte || "").trim()) throw new Error("le chef a rendu une réponse vide");
    mission.reponse = String(texte).trim().slice(0, 8000);
    mission.statut = "fini";
    return;
  }
}

export async function missionExecuter(env, id, deps) {
  await agentsPreparer(env);
  const m = await missionLire(env, id);
  if (!m) throw new Error("mission inconnue");
  if (m.statut === "fini") return { mission: m, occupe: false };
  const maintenantMs = Date.now();
  if (Number(m.verrou) > maintenantMs) return { mission: m, occupe: true };

  const fin = maintenantMs + 50000;
  const prise = await env.DB.prepare(
    "UPDATE missions SET verrou = ?, erreur = '', maj = ? WHERE id = ? AND verrou < ?",
  ).bind(fin, new Date(maintenantMs).toISOString(), m.id, maintenantMs).run();
  if (Number(prise && prise.meta && prise.meta.changes) < 1) {
    const frais = await missionLire(env, m.id);
    return { mission: frais || m, occupe: true };
  }
  m.verrou = fin;
  m.erreur = "";
  try {
    await etape(m, deps);
  } catch (e) {
    m.erreur = String((e && e.message) || e).slice(0, 220);
  } finally {
    m.verrou = 0;
    m.maj = maintenant();
    await missionSauver(env, m);
  }
  return { mission: m, occupe: false };
}
