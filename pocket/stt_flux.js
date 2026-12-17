// JARVIS — oreille en streaming (P0.1) et evaluation de la transcription (P0.4).
//
// Deepgram Flux ecoute le micro en continu (WebSocket /v2/listen) et detecte
// lui-meme la fin de tour (~260 ms annonces). La cle Deepgram ne quitte jamais
// le Worker : la page demande un jeton ephemere a POST /stt/jeton, puis ouvre
// le WebSocket directement avec ce jeton (sous-protocole "bearer").
// Groq /stt reste l'oreille de secours si le WebSocket echoue.
//
// Ce module porte aussi :
//   - le calcul du WER (taux d'erreur par mots) ;
//   - le corpus audio de reference (table stt_corpus) et son evaluation ;
//   - les mots appris par correction (table stt_mots), ajoutes en amorce Groq
//     et en keyterms Flux.

export const FLUX_URL = "wss://api.deepgram.com/v2/listen";
export const FLUX_MODELE = "flux-general-multi";
export const FLUX_LANGUE = "fr";
export const FLUX_EOT = "0.7";
export const FLUX_EOT_TIMEOUT_MS = "3000";
export const FLUX_TTL_JETON_S = 60;

let cacheJeton = { jeton: "", expire: 0 };

export function reinitialiserJetonFlux() {
  cacheJeton = { jeton: "", expire: 0 };
}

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

async function dbFirst(env, sql, ...args) {
  try {
    const st = env.DB.prepare(sql);
    return args.length ? await st.bind(...args).first() : await st.first();
  } catch (e) {
    return null;
  }
}

/* ---------- URL Flux et jeton ephemere ---------- */

// Construit l'URL WebSocket Flux. Les mots appris (keyterms) aident le modele
// sur les noms propres (Lancieux, Skystile, EcoleDirecte...).
export function urlFlux(env, mots = []) {
  const e = env || {};
  const modele = String(e.DEEPGRAM_FLUX_MODEL || FLUX_MODELE).trim() || FLUX_MODELE;
  const p = new URLSearchParams();
  p.set("model", modele);
  p.set("encoding", "linear16");
  p.set("sample_rate", "16000");
  p.set("eot_threshold", String(e.DEEPGRAM_EOT || FLUX_EOT));
  p.set("eot_timeout_ms", String(e.DEEPGRAM_EOT_TIMEOUT_MS || FLUX_EOT_TIMEOUT_MS));
  if (/multi/i.test(modele)) p.set("language_hint", String(e.DEEPGRAM_LANGUE || FLUX_LANGUE));
  const liste = (Array.isArray(mots) ? mots : []).map((m) => String(m || "").trim()).filter(Boolean).slice(0, 20);
  for (const m of liste) p.append("keyterm", m.slice(0, 60));
  return FLUX_URL + "?" + p.toString();
}

// Demande un jeton temporaire (JWT) a Deepgram. Mis en cache jusqu'a expiration.
// La cle API reste cote Worker ; le jeton ne sert qu'a ouvrir le WebSocket.
export async function jetonDeepgram(env, fetchImpl = globalThis.fetch) {
  const cle = String((env && env.DEEPGRAM_API_KEY) || "").trim();
  if (!cle) return null;
  const maintenant = Date.now();
  if (cacheJeton.jeton && cacheJeton.expire - 5000 > maintenant) {
    return { jeton: cacheJeton.jeton, expire: Math.round((cacheJeton.expire - maintenant) / 1000) };
  }
  const r = await fetchImpl("https://api.deepgram.com/v1/auth/grant", {
    method: "POST",
    headers: { Authorization: "Token " + cle, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl_seconds: FLUX_TTL_JETON_S }),
    signal: AbortSignal.timeout(5000),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) {
    throw new Error("jeton Deepgram refuse (" + r.status + ")");
  }
  const ttl = Math.max(5, Number(d.expires_in) || FLUX_TTL_JETON_S);
  cacheJeton = { jeton: String(d.access_token), expire: maintenant + ttl * 1000 };
  return { jeton: cacheJeton.jeton, expire: ttl };
}

/* ---------- WER (taux d'erreur par mots) ---------- */

export function normaliserMots(texte) {
  return String(texte || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// WER = (substitutions + suppressions + insertions) / mots de reference.
// 0 = parfait, 1 = tout est faux (ou hypothese vide). Au-dela de 1, il y a
// plus de mots inventes que de mots attendus.
export function wer(reference, hypothese) {
  const ref = normaliserMots(reference).split(" ").filter(Boolean);
  const hyp = normaliserMots(hypothese).split(" ").filter(Boolean);
  if (!ref.length) return hyp.length ? 1 : 0;
  const n = ref.length;
  const m = hyp.length;
  const d = Array.from({ length: n + 1 }, (_, i) => [i, ...new Array(m).fill(0)]);
  for (let j = 0; j <= m; j += 1) d[0][j] = j;
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const cout = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cout);
    }
  }
  return d[n][m] / n;
}

/* ---------- Mots appris par correction ---------- */

export async function schemaStt(env) {
  if (!env || !env.DB) return;
  await dbRun(env, "CREATE TABLE IF NOT EXISTS stt_mots (id INTEGER PRIMARY KEY AUTOINCREMENT, entendu TEXT, correct TEXT, source TEXT DEFAULT '', utilise INTEGER DEFAULT 0, cree TEXT)");
  await dbRun(env, "CREATE TABLE IF NOT EXISTS stt_corpus (id INTEGER PRIMARY KEY AUTOINCREMENT, texte TEXT, audio TEXT, mime TEXT DEFAULT 'audio/wav', categorie TEXT DEFAULT 'general', cree TEXT)");
  await dbRun(env, "CREATE TABLE IF NOT EXISTS stt_eval (id INTEGER PRIMARY KEY AUTOINCREMENT, quand TEXT, resultat TEXT)");
}

export async function listerMots(env) {
  await schemaStt(env);
  return await dbAll(env, "SELECT id, entendu, correct, source, utilise, cree FROM stt_mots ORDER BY id DESC LIMIT 200");
}

export async function ajouterMot(env, { entendu = "", correct = "", source = "correction" } = {}) {
  await schemaStt(env);
  const mal = String(entendu || "").trim().slice(0, 80);
  const bon = String(correct || "").trim().slice(0, 80);
  if (!bon) return { ok: false, erreur: "mot correct vide" };
  const deja = await dbFirst(env, "SELECT id FROM stt_mots WHERE lower(entendu) = lower(?) AND lower(correct) = lower(?)", mal, bon);
  if (deja) return { ok: true, id: deja.id, doublon: true };
  const r = await dbRun(env, "INSERT INTO stt_mots (entendu, correct, source, cree) VALUES (?, ?, ?, ?)", mal, bon, String(source || "correction").slice(0, 40), new Date().toISOString());
  return { ok: true, id: (r && r.meta && r.meta.last_row_id) || 0 };
}

export async function supprimerMot(env, id) {
  await schemaStt(env);
  await dbRun(env, "DELETE FROM stt_mots WHERE id = ?", Number(id) || 0);
  return { ok: true };
}

// Texte d'amorce pour Groq : les mots corrects appris, separes par des virgules.
export async function motsApprisTexte(env) {
  try {
    const rows = await dbAll(env, "SELECT correct FROM stt_mots ORDER BY id DESC LIMIT 40");
    return rows.map((r) => String(r.correct || "").trim()).filter(Boolean).join(", ");
  } catch (e) {
    return "";
  }
}

/* ---------- Deepgram en lot (repli / evaluation) ---------- */

export async function transcrireDeepgram(base64, mime, env) {
  const cle = String((env && env.DEEPGRAM_API_KEY) || "").trim();
  if (!cle) throw new Error("DEEPGRAM_API_KEY manquant");
  const octets = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const modele = String(env.DEEPGRAM_STT_MODEL || "nova-3").trim();
  const url = "https://api.deepgram.com/v1/listen?model=" + encodeURIComponent(modele)
    + "&language=fr&smart_format=true&punctuate=true";
  const r = await fetch(url, {
    method: "POST",
    headers: { Authorization: "Token " + cle, "Content-Type": mime || "audio/wav" },
    body: octets,
    signal: AbortSignal.timeout(12000),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Deepgram stt " + r.status + " " + JSON.stringify(d).slice(0, 160));
  const alt = (((d.results || {}).channels || [])[0] || {}).alternatives || [];
  return String((alt[0] && alt[0].transcript) || "").trim();
}

/* ---------- Routes /stt/jeton, /stt/mots, /stt/corpus, /stt/eval ---------- */

export async function gererRoutesStt(request, env, url, deps = {}) {
  const chemin = url.pathname;
  if (!chemin.startsWith("/stt/")) return null;

  if (chemin === "/stt/jeton") {
    if (request.method !== "POST") return json({ ok: false, erreur: "methode inconnue" }, 405);
    if (!env.DEEPGRAM_API_KEY) {
      return json({ ok: false, erreur: "transcription en direct non configurée (DEEPGRAM_API_KEY absent)" }, 503);
    }
    try {
      const j = await jetonDeepgram(env);
      if (!j) return json({ ok: false, erreur: "jeton indisponible" }, 503);
      let mots = [];
      try {
        const rows = await dbAll(env, "SELECT correct FROM stt_mots ORDER BY id DESC LIMIT 20");
        mots = rows.map((r) => r.correct).filter(Boolean);
      } catch (e) { mots = []; }
      return json({ ok: true, jeton: j.jeton, expire: j.expire, url: urlFlux(env, mots), modele: String(env.DEEPGRAM_FLUX_MODEL || FLUX_MODELE) });
    } catch (e) {
      return json({ ok: false, erreur: String((e && e.message) || e) }, 502);
    }
  }

  if (chemin === "/stt/mots") {
    if (request.method === "GET") return json({ ok: true, mots: await listerMots(env) });
    if (request.method === "POST") {
      const b = await request.json().catch(() => ({}));
      const r = await ajouterMot(env, { entendu: b.entendu || b.audio || "", correct: b.correct || b.texte || "", source: b.source || "correction" });
      return json(r, r.ok ? 200 : 400);
    }
    if (request.method === "DELETE") {
      const id = url.searchParams.get("id") || (await request.json().catch(() => ({}))).id;
      return json(await supprimerMot(env, id));
    }
    return json({ ok: false, erreur: "methode inconnue" }, 405);
  }

  if (chemin === "/stt/corpus") {
    await schemaStt(env);
    if (request.method === "GET") {
      const rows = await dbAll(env, "SELECT id, texte, mime, categorie, cree, length(audio) AS taille FROM stt_corpus ORDER BY id DESC LIMIT 300");
      return json({ ok: true, extraits: rows, nombre: rows.length });
    }
    if (request.method === "POST") {
      const b = await request.json().catch(() => ({}));
      const texte = String(b.texte || "").trim().slice(0, 600);
      const audio = String(b.audio || "").replace(/^data:[^,]+,/, "");
      if (!texte || !audio) return json({ ok: false, erreur: "texte et audio requis" }, 400);
      if (audio.length > 4000000) return json({ ok: false, erreur: "extrait trop gros (3 Mo max)" }, 413);
      const r = await dbRun(env, "INSERT INTO stt_corpus (texte, audio, mime, categorie, cree) VALUES (?, ?, ?, ?, ?)",
        texte, audio, String(b.mime || "audio/wav").slice(0, 60), String(b.categorie || "general").slice(0, 40), new Date().toISOString());
      return json({ ok: true, id: (r && r.meta && r.meta.last_row_id) || 0 });
    }
    if (request.method === "DELETE") {
      const id = Number(url.searchParams.get("id")) || 0;
      await dbRun(env, "DELETE FROM stt_corpus WHERE id = ?", id);
      return json({ ok: true });
    }
    return json({ ok: false, erreur: "methode inconnue" }, 405);
  }

  if (chemin === "/stt/eval") {
    await schemaStt(env);
    if (request.method === "GET") {
      const r = await dbFirst(env, "SELECT quand, resultat FROM stt_eval ORDER BY id DESC LIMIT 1");
      return json({ ok: true, dernier: r ? { quand: r.quand, ...JSON.parse(r.resultat || "{}") } : null });
    }
    if (request.method !== "POST") return json({ ok: false, erreur: "methode inconnue" }, 405);
    const b = await request.json().catch(() => ({}));
    const limite = Math.min(100, Math.max(1, Number(b.limite) || 100));
    const extraits = await dbAll(env, "SELECT id, texte, audio, mime, categorie FROM stt_corpus ORDER BY id LIMIT ?", limite);
    if (!extraits.length) return json({ ok: false, erreur: "corpus vide : enregistre d'abord des extraits dans Mon espace" }, 400);
    const fournisseurs = [];
    if (env.DEEPGRAM_API_KEY) fournisseurs.push("deepgram");
    if (env.GROQ_API_KEY && typeof deps.transcrireGroq === "function") fournisseurs.push("groq");
    if (typeof deps.transcrireGemini === "function") fournisseurs.push("gemini");
    const totaux = {};
    for (const f of fournisseurs) totaux[f] = { wer: 0, n: 0 };
    const details = [];
    for (const ex of extraits) {
      const ligne = { id: ex.id, texte: ex.texte, categorie: ex.categorie || "general", fournisseurs: {} };
      for (const f of fournisseurs) {
        let hypothese = "";
        let erreur = "";
        try {
          if (f === "deepgram") hypothese = await transcrireDeepgram(ex.audio, ex.mime, env);
          else if (f === "groq") hypothese = await deps.transcrireGroq(ex.audio, ex.mime, env);
          else if (f === "gemini") hypothese = await deps.transcrireGemini(ex.audio, ex.mime, env, deps.attente);
        } catch (e) {
          erreur = String((e && e.message) || e).slice(0, 120);
        }
        const w = erreur ? null : Math.round(wer(ex.texte, hypothese) * 10000) / 10000;
        ligne.fournisseurs[f] = { texte: hypothese, wer: w, erreur };
        if (w != null) { totaux[f].wer += w; totaux[f].n += 1; }
      }
      details.push(ligne);
    }
    const moyenne = {};
    for (const f of fournisseurs) moyenne[f] = totaux[f].n ? Math.round((totaux[f].wer / totaux[f].n) * 10000) / 10000 : null;
    const resultat = { nombre: extraits.length, moyenne, details };
    await dbRun(env, "INSERT INTO stt_eval (quand, resultat) VALUES (?, ?)", new Date().toISOString(), JSON.stringify(resultat));
    return json({ ok: true, ...resultat });
  }

  return null;
}
