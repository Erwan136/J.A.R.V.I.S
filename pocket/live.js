// JARVIS — mode conversation « live » speech-to-speech (P2.1).
//
// Deux fournisseurs possibles, choisis par variable d'environnement :
//   - Gemini Live API (GEMINI_API_KEY, modele LIVE_MODEL) ;
//   - OpenAI Realtime (OPENAI_API_KEY, modele OPENAI_REALTIME_MODEL).
// Le modele live ne fait que parler : les outils et la memoire restent cote
// orchestrateur JARVIS. Le pont est branche dans /voice?mode=live ; si la
// connexion echoue, on retombe sur la cascade STT -> /ask -> TTS.

// Modele GA recommande par l'API Gemini (decembre 2026) : audio natif,
// transcription, VAD et outils. LIVE_MODEL permet de forcer un autre modele.
export const LIVE_GEMINI_DEFAUT = "gemini-live-1";
export const LIVE_OPENAI_DEFAUT = "gpt-realtime";

function cleGeminiLive(e) {
  const liste = String(e.GEMINI_API_KEYS || "").split(",").map((x) => x.trim()).filter(Boolean);
  for (const k of [e.GEMINI_API_KEY, e.GEMINI_API_KEY_2, e.GEMINI_API_KEY_3, ...liste]) {
    const v = String(k || "").trim();
    if (v) return v;
  }
  return "";
}

export function configLive(env) {
  const e = env || {};
  const gemini = cleGeminiLive(e);
  const openai = String(e.OPENAI_API_KEY || "").trim();
  if (gemini) {
    const modele = String(e.LIVE_MODEL || LIVE_GEMINI_DEFAUT).trim();
    return {
      disponible: true,
      fournisseur: "gemini-live",
      modele,
      url: "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=" + encodeURIComponent(gemini),
      voix: String(e.LIVE_VOICE || "Puck").trim(),
      entreeHz: 16000,
      sortieHz: 24000,
    };
  }
  if (openai) {
    const modele = String(e.OPENAI_REALTIME_MODEL || LIVE_OPENAI_DEFAUT).trim();
    return {
      disponible: true,
      fournisseur: "openai-realtime",
      modele,
      url: "wss://api.openai.com/v1/realtime?model=" + encodeURIComponent(modele),
      voix: String(e.LIVE_VOICE || "alloy").trim(),
      entreeHz: 24000,
      sortieHz: 24000,
    };
  }
  return { disponible: false, fournisseur: "aucun", modele: "", url: "", voix: "", entreeHz: 16000, sortieHz: 24000 };
}

// Message d'ouverture Gemini Live : modele, voix, consigne, transcription et
// outils (functionDeclarations au format OpenAPI allege).
export function messageSetupGemini(cfg, consigne = "", outils = []) {
  const setup = {
    model: "models/" + cfg.modele,
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: cfg.voix || "Puck" } } },
    },
    systemInstruction: { parts: [{ text: consigne || "Tu es JARVIS, l'assistant personnel de Monsieur. Reponds en francais, ton pose et bref, et appelle-le Monsieur." }] },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  };
  if (Array.isArray(outils) && outils.length) setup.tools = [{ functionDeclarations: outils }];
  return { setup };
}

export function messageSetupOpenAI(cfg, consigne = "") {
  return {
    type: "session.update",
    session: {
      modalities: ["audio", "text"],
      instructions: consigne || "Tu es JARVIS, l'assistant personnel de Monsieur. Reponds en francais, ton pose et bref, et appelle-le Monsieur.",
      voice: cfg.voix || "alloy",
      input_audio_format: "pcm16",
      output_audio_format: "pcm16",
      input_audio_transcription: { model: "whisper-1" },
    },
  };
}

// Traduit un evenement Gemini Live en message simple pour la page.
export function decoderGeminiLive(brut) {
  let d = null;
  try { d = typeof brut === "string" ? JSON.parse(brut) : brut; } catch (e) { return null; }
  if (!d || typeof d !== "object") return null;
  const out = [];
  const sc = d.serverContent || {};
  if (sc.inputTranscription && sc.inputTranscription.text) out.push({ type: "interim", texte: sc.inputTranscription.text });
  if (sc.outputTranscription && sc.outputTranscription.text) out.push({ type: "token", texte: sc.outputTranscription.text });
  const parts = (((sc.modelTurn || {}).parts) || []);
  for (const p of parts) {
    if (p && p.inlineData && p.inlineData.data) out.push({ type: "tts", audio: p.inlineData.data, mime: p.inlineData.mimeType || "audio/pcm;rate=24000" });
    if (p && typeof p.text === "string" && p.text) out.push({ type: "token", texte: p.text });
  }
  if (sc.interrupted) out.push({ type: "interruption" });
  if (sc.turnComplete) out.push({ type: "fin" });
  if (d.goAway) out.push({ type: "info", message: "session live bientôt fermée" });
  if (d.toolCall && Array.isArray(d.toolCall.functionCalls)) {
    for (const f of d.toolCall.functionCalls) out.push({ type: "outil", id: f.id, nom: f.name, args: f.args || {} });
  }
  return out;
}

// Traduit un evenement OpenAI Realtime en message simple pour la page.
export function decoderOpenAILive(brut) {
  let d = null;
  try { d = typeof brut === "string" ? JSON.parse(brut) : brut; } catch (e) { return null; }
  if (!d || typeof d !== "object") return null;
  const out = [];
  if (d.type === "response.audio.delta" && d.delta) out.push({ type: "tts", audio: d.delta, mime: "audio/pcm;rate=24000" });
  if (d.type === "response.audio_transcript.delta" && d.delta) out.push({ type: "token", texte: d.delta });
  if (d.type === "conversation.item.input_audio_transcription.completed" && d.transcript) out.push({ type: "interim", texte: d.transcript });
  if (d.type === "response.done") out.push({ type: "fin" });
  if (d.type === "response.function_call_arguments.done") out.push({ type: "outil", id: d.call_id, nom: d.name, args: (() => { try { return JSON.parse(d.arguments || "{}"); } catch (e) { return {}; } })() });
  return out;
}

// Ouvre la session live chez le fournisseur et relaie les evenements vers la
// page. Retourne un objet {envoyerAudio(buffer), close()}.
export async function pontLive(env, cfg, deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const entetes = cfg.fournisseur === "openai-realtime"
    ? { Upgrade: "websocket", Authorization: "Bearer " + String(env.OPENAI_API_KEY || "").trim() }
    : { Upgrade: "websocket" };
  const rep = await fetchImpl(cfg.url, { headers: entetes });
  const ws = rep && rep.webSocket;
  if (!ws) throw new Error("connexion live refusee");
  ws.accept();
  const envoyer = deps.envoyer || (() => {});
  const setup = cfg.fournisseur === "openai-realtime"
    ? messageSetupOpenAI(cfg, deps.consigne || "")
    : messageSetupGemini(cfg, deps.consigne || "", deps.outils || []);
  try { ws.send(JSON.stringify(setup)); } catch (e) {}
  ws.addEventListener("message", async (ev) => {
    const evenements = cfg.fournisseur === "openai-realtime" ? decoderOpenAILive(ev.data) : decoderGeminiLive(ev.data);
    for (const m of evenements || []) {
      if (m.type === "outil" && typeof deps.executerOutil === "function") {
        let resultat = "";
        try { resultat = await deps.executerOutil(m.nom, m.args); } catch (e) { resultat = "erreur : " + String((e && e.message) || e); }
        if (cfg.fournisseur === "gemini-live") {
          try { ws.send(JSON.stringify({ toolResponse: { functionResponses: [{ id: m.id, name: m.nom, response: { result: String(resultat).slice(0, 4000) } }] } })); } catch (e) {}
        } else {
          try {
            ws.send(JSON.stringify({ type: "conversation.item.create", item: { type: "function_call_output", call_id: m.id, output: String(resultat).slice(0, 4000) } }));
            ws.send(JSON.stringify({ type: "response.create" }));
          } catch (e) {}
        }
      } else {
        envoyer(m);
      }
    }
  });
  return {
    envoyerAudio(buffer) {
      try {
        // Le Worker envoie deja du base64 ; on accepte aussi un ArrayBuffer brut.
        let audio = buffer;
        if (typeof buffer !== "string") {
          const octets = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || 0);
          let s = "";
          for (let i = 0; i < octets.length; i += 32768) s += String.fromCharCode.apply(null, octets.subarray(i, i + 32768));
          audio = (typeof btoa === "function" ? btoa(s) : Buffer.from(octets).toString("base64"));
        }
        if (cfg.fournisseur === "gemini-live") {
          ws.send(JSON.stringify({ realtimeInput: { audio: { data: audio, mimeType: "audio/pcm;rate=16000" } } }));
        } else {
          ws.send(JSON.stringify({ type: "input_audio_buffer.append", audio }));
        }
      } catch (e) {}
    },
    close() { try { ws.close(); } catch (e) {} },
  };
}

export default { configLive, messageSetupGemini, messageSetupOpenAI, decoderGeminiLive, decoderOpenAILive, pontLive };
