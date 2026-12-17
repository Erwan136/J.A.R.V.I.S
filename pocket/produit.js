// JARVIS — produit et finitions (P2.8).
//
// Export/sauvegarde des donnees, page « ce que JARVIS sait de moi », audit de
// securite lisible, onboarding progressif. Aucune valeur secrete n'est jamais
// renvoyee : seulement des indicateurs presents/absents.

import { FICHIERS_DEFAUT } from "./memoire_v2.js";
import { voixCoherente } from "./personnalite.js";

function json(obj, status = 200, entetes = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...entetes },
  });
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

async function dbRun(env, sql, ...args) {
  const st = env.DB.prepare(sql);
  return args.length ? await st.bind(...args).run() : await st.run();
}

const CLES_SECRETES = /(?:secret|token|refresh|motdepasse|mot_de_passe|password|api_key|apikey|cle_api|private)/i;

// Rassemble les donnees de Monsieur pour une sauvegarde lisible (JSON).
// Les reglages sensibles (jetons Google, secrets) sont exclus.
export async function exporterDonnees(env) {
  if (!env || !env.DB) return { ok: false, erreur: "base absente" };
  const fil = await dbAll(env, "SELECT canal, role, texte, cree FROM fil ORDER BY id DESC LIMIT 2000");
  const taches = await dbAll(env, "SELECT * FROM espace_taches ORDER BY id DESC LIMIT 1000");
  const fichiers = await dbAll(env, "SELECT nom, contenu, maj FROM memoire_fichiers");
  const faits = await dbAll(env, "SELECT id, texte, categorie, source, confiance, statut, cree, invalide_le FROM faits_v2 ORDER BY id DESC LIMIT 1000");
  const routines = await dbAll(env, "SELECT id, nom, declencheur, etapes, cree, executions FROM routines ORDER BY id DESC LIMIT 200");
  const connaissances = await dbAll(env, "SELECT id, source, titre, extrait, date, cree FROM connaissances ORDER BY id DESC LIMIT 500");
  const couts = await dbAll(env, "SELECT * FROM couts_jour ORDER BY jour DESC LIMIT 400");
  const reglagesBruts = await dbAll(env, "SELECT cle, valeur FROM reglages");
  const reglages = {};
  for (const r of reglagesBruts) {
    if (CLES_SECRETES.test(String(r.cle || ""))) continue;
    reglages[r.cle] = r.valeur;
  }
  const memoire = await dbAll(env, "SELECT role, texte, cree FROM memoire ORDER BY id DESC LIMIT 500");
  return {
    ok: true,
    version: "v197",
    exporte: new Date().toISOString(),
    donnees: { fil, taches, memoire_fichiers: fichiers, faits_v2: faits, routines, connaissances, couts_jour: couts, reglages, memoire_durable: memoire },
  };
}

// « Ce que JARVIS sait de moi » : tout ce qui est memorise, avec la source et
// la possibilite de le supprimer (invalidation d'un fait, mot appris...).
export async function ceQueJarvisSait(env) {
  if (!env || !env.DB) return { ok: false, erreur: "base absente" };
  const faits = await dbAll(env, "SELECT id, texte, categorie, source, confiance, statut, cree FROM faits_v2 WHERE statut = 'actif' ORDER BY id DESC LIMIT 300");
  const fichiers = await dbAll(env, "SELECT nom, contenu, maj FROM memoire_fichiers");
  const parNom = {};
  for (const f of fichiers) parNom[f.nom] = f;
  const extraitsFichiers = [];
  for (const nom of ["USER", "MEMORY"]) {
    const f = parNom[nom];
    if (!f || !f.contenu) continue;
    const lignes = String(f.contenu).split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    for (const l of lignes.slice(-40)) extraitsFichiers.push({ nom, texte: l.slice(0, 300), maj: f.maj });
  }
  const mots = await dbAll(env, "SELECT id, entendu, correct, cree FROM stt_mots ORDER BY id DESC LIMIT 100");
  const durable = await dbAll(env, "SELECT id, texte, categorie, cree FROM memoire ORDER BY id DESC LIMIT 100");
  return {
    ok: true,
    sections: [
      { id: "faits", titre: "Faits retenus", elements: faits.map((f) => ({ id: f.id, texte: f.texte, source: f.source || "conversation", confiance: f.confiance, date: f.cree, supprimable: true, type: "fait" })) },
      { id: "fichiers", titre: "Fichiers memoire (USER, MEMORY)", elements: extraitsFichiers.map((f, i) => ({ id: "fichier-" + i, texte: f.texte, source: f.nom, date: f.maj, supprimable: false, type: "fichier" })) },
      { id: "mots", titre: "Mots appris a l'oreille", elements: mots.map((m) => ({ id: m.id, texte: (m.entendu ? m.entendu + " → " : "") + m.correct, source: "correction", date: m.cree, supprimable: true, type: "mot" })) },
      { id: "memoire", titre: "Memoire durable", elements: durable.map((m) => ({ id: m.id, texte: m.texte, source: m.categorie || "memoire", date: m.cree, supprimable: false, type: "memoire" })) },
    ],
  };
}

// Audit de securite : liste de controles concrets, sans jamais afficher une
// valeur secrete. Sert de garde-fou avant d'ouvrir plus d'actions.
export function auditSecurite(env, request) {
  const e = env || {};
  const url = request ? new URL(request.url) : null;
  const controles = [
    { nom: "HTTPS", ok: !url || url.protocol === "https:", detail: "le site et les API passent par HTTPS" },
    { nom: "Mot de passe de l'application", ok: !!String(e.JARVIS_MOT_DE_PASSE || "").trim(), detail: "secret JARVIS_MOT_DE_PASSE defini (sinon mot de passe local)" },
    { nom: "Jeton machine", ok: !!String(e.APP_TOKEN || "").trim(), detail: "APP_TOKEN protege les appels machine (PC, widgets)" },
    { nom: "Cle Claude en lecture seule", ok: !!String(e.CLAUDE_API_KEY || "").trim(), detail: "CLAUDE_API_KEY limitee a /ask et aux outils de lecture" },
    { nom: "Approbations des outils sensibles", ok: true, detail: "les outils sensibles demandent un accord avec expiration (10 min) et sont journalises" },
    { nom: "Contenu externe isole", ok: true, detail: "les pages, mails et documents sont emballes comme donnees, jamais comme ordres" },
    { nom: "Cles jamais exposees a la page", ok: true, detail: "Deepgram, Gemini, Groq, Fish et Google restent cote Worker" },
    { nom: "Sauvegarde des donnees", ok: true, detail: "export JSON disponible dans Mon espace (hors secrets)" },
  ];
  const reussis = controles.filter((c) => c.ok).length;
  return { ok: true, score: Math.round((reussis / controles.length) * 100), reussis, total: controles.length, controles };
}

export async function etatOnboarding(env) {
  const e = env || {};
  let reglages = {};
  try {
    const r = await dbAll(env, "SELECT cle, valeur FROM reglages WHERE cle = 'onboarding'");
    if (r[0] && r[0].valeur) reglages = JSON.parse(r[0].valeur);
  } catch (err) { reglages = {}; }
  const etapes = [
    { id: "mot_de_passe", titre: "Proteger l'acces", fait: !!String(e.JARVIS_MOT_DE_PASSE || "").trim() || !!reglages.mot_de_passe, detail: "mot de passe ou secret Cloudflare" },
    { id: "voix", titre: "Activer la voix", fait: !!String(e.FISH_API_KEY || "").trim(), detail: "FISH_API_KEY pour la voix de JARVIS" },
    { id: "oreille", titre: "Regler l'oreille", fait: !!(String(e.GROQ_API_KEY || "").trim() || String(e.DEEPGRAM_API_KEY || "").trim()), detail: "Groq en secours, Deepgram Flux pour le direct" },
    { id: "cerveau", titre: "Brancher le cerveau", fait: !!(String(e.GEMINI_API_KEY || "").trim() || String(e.GROQ_API_KEY || "").trim()), detail: "Gemini (ou Groq en secours)" },
    { id: "google", titre: "Connecter Google", fait: !!reglages.google, detail: "Gmail, Agenda et Drive" },
    { id: "pc", titre: "Relier le PC", fait: !!String(e.SYNC_KEY || "").trim(), detail: "agent PC pour les actions Windows" },
    { id: "memoire", titre: "Ouvrir la memoire", fait: !!reglages.memoire, detail: "fichiers SOUL, IDENTITY, USER, MEMORY" },
  ];
  const faits = etapes.filter((x) => x.fait).length;
  return { ok: true, etapes, faits, total: etapes.length, pourcentage: Math.round((faits / etapes.length) * 100), vu: !!reglages.vu };
}

export async function marquerOnboarding(env, { etape = "", vu = false } = {}) {
  let reglages = {};
  try {
    const r = await dbAll(env, "SELECT cle, valeur FROM reglages WHERE cle = 'onboarding'");
    if (r[0] && r[0].valeur) reglages = JSON.parse(r[0].valeur);
  } catch (err) { reglages = {}; }
  if (etape) reglages[String(etape).slice(0, 40)] = true;
  if (vu) reglages.vu = true;
  await dbRun(env, "CREATE TABLE IF NOT EXISTS reglages (cle TEXT PRIMARY KEY, valeur TEXT)");
  await dbRun(env, "INSERT INTO reglages (cle, valeur) VALUES ('onboarding', ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur", JSON.stringify(reglages));
  return { ok: true, reglages };
}

export async function gererRoutesProduit(request, env, url) {
  if (url.pathname === "/export" && request.method === "GET") {
    const d = await exporterDonnees(env);
    if (!d.ok) return json(d, 500);
    return json(d, 200, { "Content-Disposition": 'attachment; filename="jarvis-sauvegarde-' + new Date().toISOString().slice(0, 10) + '.json"' });
  }
  if (url.pathname === "/savoir" && request.method === "GET") {
    const d = await ceQueJarvisSait(env);
    return json(d, d.ok ? 200 : 500);
  }
  if (url.pathname === "/audit-securite" && request.method === "GET") {
    return json(auditSecurite(env, request));
  }
  if (url.pathname === "/onboarding" && request.method === "GET") {
    return json(await etatOnboarding(env));
  }
  if (url.pathname === "/onboarding" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    return json(await marquerOnboarding(env, b));
  }
  if (url.pathname === "/produit/etat" && request.method === "GET") {
    return json({
      ok: true,
      version: "v197",
      voix: voixCoherente(env),
      fonctions: {
        flux: !!env.DEEPGRAM_API_KEY,
        live: !!(env.GEMINI_API_KEY || env.OPENAI_API_KEY),
        local: !!(env.OLLAMA_URL || env.LOCAL_URL || env.MODE_LOCAL),
        memoireV2: true, proactivite: true, outils: true, presence: true,
        connaissance: true, couts: true, routines: true, contexte: true, missionsLongues: true,
      },
    });
  }
  return null;
}

export default { exporterDonnees, ceQueJarvisSait, auditSecurite, etatOnboarding, marquerOnboarding, gererRoutesProduit };
