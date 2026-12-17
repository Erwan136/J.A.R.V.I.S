// JARVIS — mode local-first et hors-ligne (P2.3).
//
// Sur le PC de Monsieur, un petit serveur local (pocket/local/jarvis_local.py)
// expose Ollama (Qwen/Gemma), faster-whisper et Piper/Kokoro. Le Worker route
// vers lui les demandes « reste chez moi », « en local », « hors ligne » ou
// toutes les demandes si MODE_LOCAL=1. Sans serveur local joignable, on
// repond normalement via le cloud (aucune panne visible).

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export function adresseLocale(env) {
  const e = env || {};
  const base = String(e.LOCAL_URL || e.OLLAMA_URL || "http://127.0.0.1:11434").trim().replace(/\/+$/, "");
  return {
    base,
    ollama: String(e.OLLAMA_URL || base).trim().replace(/\/+$/, ""),
    modele: String(e.OLLAMA_MODEL || "qwen2.5:7b").trim(),
    stt: String(e.LOCAL_STT_URL || "").trim().replace(/\/+$/, ""),
    tts: String(e.LOCAL_TTS_URL || "").trim().replace(/\/+$/, ""),
    prioritaire: String(e.MODE_LOCAL || "") === "1" || String(e.MODE_LOCAL || "").toLowerCase() === "true",
  };
}

// Reconnait une demande qui doit rester sur la machine.
export function demandeLocale(texte) {
  const t = String(texte || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return /\b(?:reste chez moi|en local|localement|hors ligne|hors-ligne|sans internet|sans reseau|en prive|mode prive|offline)\b/.test(t);
}

export function nettoyerDemandeLocale(texte) {
  return String(texte || "")
    .replace(/\b(?:reste chez moi|en local|localement|hors ligne|hors-ligne|sans internet|sans reseau|en prive|mode prive|offline)\b[,.:;!?\s]*/gi, " ")
    .replace(/\s+/g, " ").trim();
}

// Interroge Ollama (API /api/chat). Retourne {ok, texte, modele} ou {ok:false}.
export async function discuterLocal(texte, env, deps = {}) {
  const cfg = adresseLocale(env);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const question = String(texte || "").trim();
  if (!question) return { ok: false, erreur: "texte vide" };
  try {
    const r = await fetchImpl(cfg.ollama + "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: cfg.modele,
        stream: false,
        messages: [
          { role: "system", content: "Tu es JARVIS, l'assistant personnel de Monsieur. Reponds en francais, ton pose, bref et clair, et appelle-le Monsieur." },
          { role: "user", content: question },
        ],
      }),
      signal: AbortSignal.timeout(Number((env && env.LOCAL_TIMEOUT_MS) || 20000)),
    });
    if (!r.ok) return { ok: false, erreur: "Ollama " + r.status };
    const d = await r.json().catch(() => ({}));
    const rep = String(((d.message || {}).content) || d.response || "").trim();
    if (!rep) return { ok: false, erreur: "reponse locale vide" };
    return { ok: true, texte: rep, modele: cfg.modele, fournisseur: "ollama" };
  } catch (e) {
    return { ok: false, erreur: String((e && e.message) || e) };
  }
}

export async function etatLocal(env, deps = {}) {
  const cfg = adresseLocale(env);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  let joignable = false;
  let modeles = [];
  try {
    const r = await fetchImpl(cfg.ollama + "/api/tags", { signal: AbortSignal.timeout(1500) });
    if (r.ok) {
      const d = await r.json().catch(() => ({}));
      modeles = (d.models || []).map((m) => m.name).filter(Boolean).slice(0, 20);
      joignable = true;
    }
  } catch (e) { joignable = false; }
  return {
    ok: true,
    joignable,
    modele: cfg.modele,
    modeles,
    stt: !!cfg.stt,
    tts: !!cfg.tts,
    prioritaire: cfg.prioritaire,
    adresse: cfg.ollama,
  };
}

export async function gererRoutesLocal(request, env, url, deps = {}) {
  if (url.pathname === "/local/etat" && request.method === "GET") {
    return json(await etatLocal(env, deps));
  }
  if (url.pathname === "/local/chat" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    const r = await discuterLocal(b.texte || b.text || "", env, deps);
    return json(r, r.ok ? 200 : 503);
  }
  return null;
}

export default { adresseLocale, demandeLocale, nettoyerDemandeLocale, discuterLocal, etatLocal, gererRoutesLocal };
