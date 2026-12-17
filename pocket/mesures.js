// JARVIS — mesures de latence et de cout (P0.6).
//
// Chaque tour vocal envoie ses durees (oreille, premier son, fin) a POST /mesures.
// Le Worker garde les 500 derniers tours dans D1 et expose p50 / p95 par etage
// dans /health et dans le panneau de bord. Sans mesure, pas de « 10x » credible.

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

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

export function percentile(valeurs, p = 0.5) {
  const t = (valeurs || []).map(Number).filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (!t.length) return null;
  const rang = Math.min(t.length - 1, Math.max(0, Math.ceil(p * t.length) - 1));
  return Math.round(t[rang] * 10) / 10;
}

export async function schemaMesures(env) {
  if (!env || !env.DB) return;
  await dbRun(env, "CREATE TABLE IF NOT EXISTS mesures (id INTEGER PRIMARY KEY AUTOINCREMENT, quand TEXT, oreille_ms REAL DEFAULT 0, silence_ms REAL DEFAULT 0, premier_jeton_ms REAL DEFAULT 0, premier_son_ms REAL DEFAULT 0, fin_ms REAL DEFAULT 0, interruption_ms REAL DEFAULT 0, barge INTEGER DEFAULT 0, local INTEGER DEFAULT 0, mode TEXT DEFAULT '', fournisseur TEXT DEFAULT '', voix TEXT DEFAULT '')");
  await dbRun(env, "CREATE INDEX IF NOT EXISTS idx_mesures_quand ON mesures(quand)");
  // Bases existantes (v197-v199) : ajoute les colonnes du barge-in sans perte.
  let noms = null;
  try {
    const cols = await dbAll(env, "PRAGMA table_info(mesures)");
    noms = (cols || []).map((c) => String(c.name || ""));
  } catch (e) { /* PRAGMA indisponible : on tente les ALTER directement */ }
  if (!noms || !noms.length || noms.indexOf("interruption_ms") < 0) {
    try { await dbRun(env, "ALTER TABLE mesures ADD COLUMN interruption_ms REAL DEFAULT 0"); } catch (e) {}
  }
  if (!noms || !noms.length || noms.indexOf("barge") < 0) {
    try { await dbRun(env, "ALTER TABLE mesures ADD COLUMN barge INTEGER DEFAULT 0"); } catch (e) {}
  }
}

export async function enregistrerMesure(env, o = {}) {
  if (!env || !env.DB) return { ok: false };
  await schemaMesures(env);
  const n = (v) => Math.max(0, Math.min(600000, Number(v) || 0));
  await dbRun(env,
    "INSERT INTO mesures (quand, oreille_ms, silence_ms, premier_jeton_ms, premier_son_ms, fin_ms, interruption_ms, barge, local, mode, fournisseur, voix) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    new Date().toISOString(), n(o.oreilleMs), n(o.silenceMs), n(o.premierJetonMs), n(o.premierSonMs), n(o.finMs),
    n(o.interruptionMs), o.barge ? 1 : 0,
    o.local ? 1 : 0, String(o.mode || "").slice(0, 20), String(o.fournisseur || "").slice(0, 30), String(o.voix || "").slice(0, 20));
  return { ok: true };
}

export async function resumeMesures(env, limite = 500) {
  if (!env || !env.DB) return { ok: false, nombre: 0 };
  await schemaMesures(env);
  const rows = await dbAll(env, "SELECT quand, oreille_ms, silence_ms, premier_jeton_ms, premier_son_ms, fin_ms, interruption_ms, barge, local, mode, fournisseur, voix FROM mesures ORDER BY id DESC LIMIT ?", Math.min(2000, Math.max(1, Number(limite) || 500)));
  const col = (k) => rows.map((r) => Number(r[k]) || 0);
  const nonZero = (k) => col(k).filter((v) => v > 0);
  const locaux = rows.filter((r) => Number(r.local) === 1).length;
  const parFournisseur = {};
  for (const r of rows) {
    const f = r.fournisseur || "inconnu";
    if (!parFournisseur[f]) parFournisseur[f] = { nombre: 0, oreille: [] };
    parFournisseur[f].nombre += 1;
    if (Number(r.oreille_ms) > 0) parFournisseur[f].oreille.push(Number(r.oreille_ms));
  }
  const fournisseurs = Object.fromEntries(Object.entries(parFournisseur).map(([f, v]) => [f, {
    nombre: v.nombre,
    oreilleP50: percentile(v.oreille, 0.5),
    oreilleP95: percentile(v.oreille, 0.95),
  }]));
  return {
    ok: true,
    nombre: rows.length,
    tauxLocal: rows.length ? Math.round((locaux / rows.length) * 1000) / 1000 : 0,
    p50: {
      oreilleMs: percentile(nonZero("oreille_ms"), 0.5),
      silenceMs: percentile(nonZero("silence_ms"), 0.5),
      premierJetonMs: percentile(nonZero("premier_jeton_ms"), 0.5),
      premierSonMs: percentile(nonZero("premier_son_ms"), 0.5),
      finMs: percentile(nonZero("fin_ms"), 0.5),
      interruptionMs: percentile(nonZero("interruption_ms"), 0.5),
    },
    p95: {
      oreilleMs: percentile(nonZero("oreille_ms"), 0.95),
      silenceMs: percentile(nonZero("silence_ms"), 0.95),
      premierJetonMs: percentile(nonZero("premier_jeton_ms"), 0.95),
      premierSonMs: percentile(nonZero("premier_son_ms"), 0.95),
      finMs: percentile(nonZero("fin_ms"), 0.95),
      interruptionMs: percentile(nonZero("interruption_ms"), 0.95),
    },
    bargeIn: rows.filter((r) => Number(r.barge) === 1).length,
    fournisseurs,
    dernieres: rows.slice(0, 12).map((r) => ({
      quand: r.quand, oreilleMs: r.oreille_ms, premierSonMs: r.premier_son_ms, finMs: r.fin_ms,
      interruptionMs: r.interruption_ms, barge: !!Number(r.barge),
      local: !!r.local, mode: r.mode, fournisseur: r.fournisseur, voix: r.voix,
    })),
  };
}

export async function gererRoutesMesures(request, env, url) {
  if (url.pathname === "/mesures" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    return json(await enregistrerMesure(env, b));
  }
  if ((url.pathname === "/mesures/resume" || url.pathname === "/cockpit/mesures") && request.method === "GET") {
    const n = Number(url.searchParams.get("n")) || 500;
    return json(await resumeMesures(env, n));
  }
  return null;
}
