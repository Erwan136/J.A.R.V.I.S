/* JARVIS — chaînes de repli et coûts (P1.7).
   Chaque brique (STT, LLM, TTS) a un ordre de repli clair selon les clés
   réellement configurées. Les coûts sont des ORDRES DE GRANDEUR (tarifs
   publics de décembre 2026, susceptibles de changer) : ils servent à voir la
   dépense du jour, pas à remplacer une facture. */

const schemasFaits = new WeakSet();

async function dbRun(env, sql, ...args) {
  const st = env.DB.prepare(sql);
  return args.length ? await st.bind(...args).run() : await st.run();
}

async function dbAll(env, sql, ...args) {
  try {
    const st = env.DB.prepare(sql);
    const r = args.length ? await st.bind(...args).all() : await st.all();
    return (r && r.results) || [];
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

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/* Prix indicatifs en dollars US (estime: true). Pour les modèles de langage,
   `entree` et `sortie` sont en dollars par million de jetons. Pour l'audio,
   `usd` est en dollars par minute. */
export const PRIX = {
  deepgram_flux: { unite: "minute", usd: 0.0078, estime: true, libelle: "Deepgram Flux multilingue" },
  deepgram_nova: { unite: "minute", usd: 0.0077, estime: true, libelle: "Deepgram Nova-3" },
  groq_stt: { unite: "minute", usd: 0.000667, estime: true, libelle: "Groq Whisper large-v3-turbo (≈0,04 $/h)" },
  gemini_stt: { unite: "minute", usd: 0, estime: true, libelle: "Gemini transcription (offre)" },
  gemini_flash_lite: { unite: "jeton", entree: 0.10, sortie: 0.40, estime: true, libelle: "Gemini Flash-Lite (par million de jetons)" },
  gemini_flash: { unite: "jeton", entree: 0.30, sortie: 2.50, estime: true, libelle: "Gemini Flash (par million de jetons)" },
  groq_llm: { unite: "jeton", entree: 0.05, sortie: 0.08, estime: true, libelle: "Groq Llama (par million de jetons)" },
  fish: { unite: "minute", usd: 0, estime: true, libelle: "Fish Audio s3-pro-free (gratuit)" },
  elevenlabs: { unite: "minute", usd: 0.10, estime: true, libelle: "ElevenLabs Flash (ordre de grandeur)" },
  claude_pc: { unite: "forfait", usd: 0, estime: true, libelle: "Claude sur le PC (abonnement)" },
  navigateur: { unite: "forfait", usd: 0, estime: true, libelle: "Voix de synthèse du navigateur (gratuit)" },
};

export const CHAINES_REPLI = {
  stt: ["deepgram_flux", "deepgram_nova", "groq_stt", "gemini_stt"],
  llm: ["gemini_flash_lite", "gemini_flash", "claude_pc", "groq_llm"],
  tts: ["fish", "elevenlabs", "navigateur"],
};

export function coutEstime(fournisseur, usage) {
  const p = PRIX[fournisseur];
  if (!p) return 0;
  const o = usage || {};
  let total = 0;
  const minutes = Number(o.minutes) || 0;
  const caracteres = Number(o.caracteres) || 0;
  const jetonsEntree = Number(o.jetonsEntree) || 0;
  const jetonsSortie = Number(o.jetonsSortie) || 0;
  if (typeof p.usd === "number") {
    if (p.unite === "caractere") total += p.usd * caracteres;
    else total += p.usd * minutes;
  }
  if (typeof p.entree === "number") total += (p.entree * jetonsEntree) / 1000000;
  if (typeof p.sortie === "number") total += (p.sortie * jetonsSortie) / 1000000;
  return Math.round(total * 1e6) / 1e6;
}

function aCleGemini(env) {
  return !!(env && (env.GEMINI_API_KEY || env.GEMINI_API_KEYS || env.GEMINI_API_KEY_2 || env.GEMINI_API_KEY_3));
}

export function fournisseurDisponible(env, fournisseur) {
  const f = String(fournisseur || "");
  if (!env) return f === "claude_pc" || f === "navigateur";
  if (f === "deepgram_flux" || f === "deepgram_nova") return !!env.DEEPGRAM_API_KEY;
  if (f === "groq_stt" || f === "groq_llm") return !!env.GROQ_API_KEY;
  if (f === "gemini_stt" || f === "gemini_flash_lite" || f === "gemini_flash") return aCleGemini(env);
  if (f === "fish") return !!env.FISH_API_KEY;
  if (f === "elevenlabs") return !!env.ELEVENLABS_API_KEY;
  if (f === "claude_pc" || f === "navigateur") return true;
  return false;
}

export function choisirFournisseur(env, type) {
  const ordre = CHAINES_REPLI[type] || [];
  const disponibles = ordre.filter((f) => fournisseurDisponible(env, f));
  const fournisseur = disponibles[0] || ordre[ordre.length - 1] || "";
  return { fournisseur, ordre: ordre.slice(), disponibles };
}

export function jourParis(d) {
  const date = d ? new Date(d) : new Date();
  try {
    const morceaux = new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(date).split("/");
    return morceaux[2] + "-" + morceaux[1] + "-" + morceaux[0];
  } catch (e) {
    return date.toISOString().slice(0, 10);
  }
}

export async function schemaCouts(env) {
  if (!env || !env.DB) return;
  if (schemasFaits.has(env.DB)) return;
  await dbRun(env, "CREATE TABLE IF NOT EXISTS couts_jour (jour TEXT, fournisseur TEXT, usage TEXT, appels INTEGER DEFAULT 0, unites REAL DEFAULT 0, cout_usd REAL DEFAULT 0, PRIMARY KEY (jour, fournisseur, usage))");
  await dbRun(env, "CREATE TABLE IF NOT EXISTS cache_reponses (cle TEXT PRIMARY KEY, reponse TEXT, expire TEXT, cree TEXT)");
  schemasFaits.add(env.DB);
}

function arrondi(n) {
  return Math.round((Number(n) || 0) * 1e6) / 1e6;
}

export async function enregistrerCout(env, o) {
  const d = o || {};
  if (!env || !env.DB) return { ok: false, erreur: "base absente" };
  await schemaCouts(env);
  const jour = String(d.jour || jourParis()).slice(0, 10);
  const fournisseur = String(d.fournisseur || "inconnu").slice(0, 60);
  const usage = String(d.usage || "defaut").slice(0, 60);
  const appels = Math.max(0, Number(d.appels == null ? 1 : d.appels) || 0);
  const unites = Number(d.unites) || 0;
  const coutUsd = arrondi(d.coutUsd);
  try {
    await dbRun(env, "INSERT INTO couts_jour (jour, fournisseur, usage, appels, unites, cout_usd) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(jour, fournisseur, usage) DO UPDATE SET appels = appels + excluded.appels, unites = unites + excluded.unites, cout_usd = cout_usd + excluded.cout_usd", jour, fournisseur, usage, appels, unites, coutUsd);
  } catch (e) {
    return { ok: false, erreur: String((e && e.message) || e) };
  }
  return { ok: true, jour, fournisseur, usage };
}

export async function resumeCouts(env, jour) {
  const j = String(jour || jourParis()).slice(0, 10);
  if (!env || !env.DB) return { jour: j, totalUsd: 0, appels: 0, parFournisseur: [] };
  await schemaCouts(env);
  const rows = await dbAll(env, "SELECT fournisseur, usage, appels, unites, cout_usd FROM couts_jour WHERE jour = ? ORDER BY cout_usd DESC, fournisseur ASC", j);
  const par = new Map();
  let total = 0;
  let appelsTotal = 0;
  for (const r of rows) {
    const f = String(r.fournisseur || "inconnu");
    if (!par.has(f)) par.set(f, { fournisseur: f, appels: 0, unites: 0, coutUsd: 0, usages: [] });
    const entree = par.get(f);
    const appels = Number(r.appels) || 0;
    const unites = Number(r.unites) || 0;
    const cout = Number(r.cout_usd) || 0;
    entree.appels += appels;
    entree.unites += unites;
    entree.coutUsd = arrondi(entree.coutUsd + cout);
    entree.usages.push({ usage: String(r.usage || "defaut"), appels, unites, coutUsd: arrondi(cout) });
    total += cout;
    appelsTotal += appels;
  }
  const parFournisseur = [...par.values()].sort((a, b) => b.coutUsd - a.coutUsd || a.fournisseur.localeCompare(b.fournisseur));
  return { jour: j, totalUsd: arrondi(total), appels: appelsTotal, parFournisseur };
}

export async function viderCouts(env) {
  if (!env || !env.DB) return { ok: false };
  await schemaCouts(env);
  try {
    await dbRun(env, "DELETE FROM couts_jour");
    return { ok: true };
  } catch (e) {
    return { ok: false, erreur: String((e && e.message) || e) };
  }
}

function empreinte(texte) {
  let h = 0x811c9dc5;
  const s = String(texte == null ? "" : texte);
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function cleCache(texte, mode) {
  const s = String(mode || "") + "|" + String(texte == null ? "" : texte).trim().toLowerCase().replace(/\s+/g, " ");
  return "c_" + empreinte(s) + "_" + s.length.toString(16);
}

export async function cacheLire(env, cle) {
  if (!env || !env.DB || !cle) return null;
  await schemaCouts(env);
  const r = await dbFirst(env, "SELECT reponse, expire FROM cache_reponses WHERE cle = ?", String(cle));
  if (!r) return null;
  const expire = Date.parse(r.expire || "");
  if (Number.isFinite(expire) && expire <= Date.now()) {
    try { await dbRun(env, "DELETE FROM cache_reponses WHERE cle = ?", String(cle)); } catch (e) { /* menage facultatif */ }
    return null;
  }
  return String(r.reponse == null ? "" : r.reponse);
}

export async function cacheEcrire(env, cle, reponse, ttlMs) {
  if (!env || !env.DB || !cle) return { ok: false };
  await schemaCouts(env);
  const duree = Math.max(0, Number(ttlMs == null ? 3600000 : ttlMs) || 0);
  const expire = new Date(Date.now() + duree).toISOString();
  const maintenant = new Date().toISOString();
  try {
    await dbRun(env, "INSERT INTO cache_reponses (cle, reponse, expire, cree) VALUES (?, ?, ?, ?) ON CONFLICT(cle) DO UPDATE SET reponse = excluded.reponse, expire = excluded.expire, cree = excluded.cree", String(cle), String(reponse == null ? "" : reponse).slice(0, 200000), expire, maintenant);
  } catch (e) {
    return { ok: false, erreur: String((e && e.message) || e) };
  }
  return { ok: true, cle: String(cle), expire };
}

export async function cacheVider(env) {
  if (!env || !env.DB) return { ok: false };
  await schemaCouts(env);
  try {
    await dbRun(env, "DELETE FROM cache_reponses");
    return { ok: true };
  } catch (e) {
    return { ok: false, erreur: String((e && e.message) || e) };
  }
}

export async function gererRoutesCouts(request, env, url) {
  const chemin = url.pathname;
  const method = request.method;
  const connu = chemin === "/couts/jour" || chemin === "/couts/repli" || chemin === "/couts/cache/vider";
  if (!connu) return null;
  if (!env || !env.DB) return json({ erreur: "base absente" }, 500);

  if (chemin === "/couts/jour") {
    if (method !== "GET") return json({ erreur: "méthode inconnue" }, 405);
    const resume = await resumeCouts(env, url.searchParams.get("jour") || "");
    return json({ ok: true, ...resume, prix: PRIX });
  }
  if (chemin === "/couts/repli") {
    if (method !== "GET") return json({ erreur: "méthode inconnue" }, 405);
    const disponibilite = {};
    for (const f of Object.keys(PRIX)) disponibilite[f] = fournisseurDisponible(env, f);
    const choix = {};
    for (const type of Object.keys(CHAINES_REPLI)) choix[type] = choisirFournisseur(env, type);
    return json({ ok: true, chaines: CHAINES_REPLI, disponibilite, choix, prix: PRIX });
  }
  if (chemin === "/couts/cache/vider") {
    if (method !== "POST") return json({ erreur: "méthode inconnue" }, 405);
    const r = await cacheVider(env);
    return json(r, r.ok ? 200 : 502);
  }
  return null;
}
