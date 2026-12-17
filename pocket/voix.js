// JARVIS — synthese vocale en flux (P0.3 / P1.7).
//
// Le texte est decoupe en phrases courtes : la premiere part chez Fish des
// qu'elle est prete, les suivantes sont preparees pendant que la voix parle.
// Chaine de repli : Fish -> ElevenLabs Flash (si cle) -> voix du navigateur
// (cote page). Le texte passe avant par personnalite.js (ton, pauses).

import { preparerTts, tonDe } from "./personnalite.js";

// Decoupe un texte en phrases prononcables. La premiere est plus courte (70
// caracteres) pour que le son sorte au plus vite.
export function decouperPhrases(texte, max = 160) {
  const morceaux = [];
  let reste = String(texte || "").replace(/[#*_>`|]/g, " ").replace(/\s+/g, " ").trim();
  let premier = true;
  while (reste.length) {
    const limite = premier ? Math.min(70, max) : max;
    if (reste.length <= limite) { morceaux.push(reste); break; }
    let coupe = reste.lastIndexOf(". ", limite);
    if (coupe < limite * 0.35) coupe = reste.lastIndexOf("! ", limite);
    if (coupe < limite * 0.35) coupe = reste.lastIndexOf("? ", limite);
    if (coupe < limite * 0.35) coupe = reste.lastIndexOf("… ", limite);
    if (coupe < limite * 0.3) coupe = reste.lastIndexOf(", ", limite);
    if (coupe < limite * 0.25) coupe = reste.lastIndexOf(" ", limite);
    if (coupe < 1) coupe = limite - 1;
    morceaux.push(reste.slice(0, coupe + 1).trim());
    reste = reste.slice(coupe + 1).trim();
    premier = false;
  }
  return morceaux.filter(Boolean);
}

// Combine le signal d'annulation du tour (barge-in) avec un delai maximum.
function signalAvecDelai(signal, ms) {
  const delai = typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(ms) : null;
  if (!signal) return delai || undefined;
  if (!delai) return signal;
  if (typeof AbortSignal.any === "function") { try { return AbortSignal.any([signal, delai]); } catch (e) {} }
  const c = new AbortController();
  const relais = () => { try { c.abort(); } catch (e) {} };
  if (signal.aborted || delai.aborted) relais();
  else {
    signal.addEventListener("abort", relais, { once: true });
    delai.addEventListener("abort", relais, { once: true });
  }
  return c.signal;
}

// ElevenLabs Flash : TTS de secours si Fish tombe. Retourne un ArrayBuffer MP3.
export async function demanderElevenLabs(texte, env, fetchImpl = globalThis.fetch, signal = null) {
  const cle = String((env && env.ELEVENLABS_API_KEY) || "").trim();
  if (!cle) throw new Error("ELEVENLABS_API_KEY manquant");
  const voix = String((env && (env.ELEVENLABS_VOICE_ID || env.ELEVENLABS_VOICE)) || "21m00Tcm4TlvDq8ikWAM").trim();
  const modele = String((env && env.ELEVENLABS_MODEL) || "eleven_flash_v2_5").trim();
  const r = await fetchImpl("https://api.elevenlabs.io/v1/text-to-speech/" + encodeURIComponent(voix) + "?output_format=mp3_44100_128", {
    method: "POST",
    headers: { "xi-api-key": cle, "Content-Type": "application/json" },
    body: JSON.stringify({ text: String(texte || "").slice(0, 2500), model_id: modele, language_code: "fr" }),
    signal: signalAvecDelai(signal, 9000),
  });
  if (!r.ok) throw new Error("ElevenLabs " + r.status);
  const audio = await r.arrayBuffer();
  if (!audio || !audio.byteLength) throw new Error("ElevenLabs vide");
  return audio;
}

// Chaine TTS : Fish (fourni par le Worker) puis ElevenLabs. Retourne
// {audio, fournisseur}. Leve une erreur si aucun fournisseur ne repond.
export async function demanderTts(texte, env, deps = {}) {
  const ton = deps.ton || tonDe(deps.demande || "");
  // brut : le texte est prononce tel quel (route /tts directe, tests).
  const phrase = deps.brut ? String(texte || "").trim() : preparerTts(texte, ton);
  if (!phrase) throw new Error("texte vide");
  const essais = [];
  if (typeof deps.fish === "function" && env && env.FISH_API_KEY) {
    essais.push(async () => ({ audio: await deps.fish(phrase, env, { signal: deps.signal }), fournisseur: "fish" }));
  }
  if (env && env.ELEVENLABS_API_KEY) {
    essais.push(async () => ({ audio: await demanderElevenLabs(phrase, env, deps.fetchImpl, deps.signal), fournisseur: "elevenlabs" }));
  }
  let derniere = null;
  for (const essai of essais) {
    if (deps.signal && deps.signal.aborted) throw new Error("tour annule");
    try {
      const r = await essai();
      if (r && r.audio && r.audio.byteLength) return { ...r, texte: phrase };
    } catch (e) {
      if (deps.signal && deps.signal.aborted) throw new Error("tour annule");
      derniere = e;
    }
  }
  throw derniere || new Error("aucune voix disponible (FISH_API_KEY ou ELEVENLABS_API_KEY)");
}

export function base64De(buffer) {
  const octets = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let s = "";
  for (let i = 0; i < octets.length; i += 32768) s += String.fromCharCode.apply(null, octets.subarray(i, i + 32768));
  return btoa(s);
}

export default { decouperPhrases, demanderTts, demanderElevenLabs, base64De };
