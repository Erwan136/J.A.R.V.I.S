// JARVIS — pipeline /voice unifie en WebSocket (P0.2 / P0.3).
//
// Un seul WebSocket porte tout le tour de parole :
//   micro (PCM16 16 kHz) -> Deepgram Flux (STT streaming, fin de tour
//   semantique) -> /ask (meme logique que le texte, en interne) -> jetons ->
//   phrases -> TTS -> audio MP3 dans le meme flux.
//
// Le client n'a plus qu'a jouer les morceaux recus. Si Deepgram n'est pas
// configure ou si le WebSocket tombe, le serveur repond {type:"indisponible"}
// et la page repasse sans bruit sur l'oreille en lot (/stt) ou sur le
// WebSocket direct avec jeton ephemere (P0.1).
//
// Le mode "live" (P2.1) branche le meme flux sur Gemini Live / OpenAI Realtime
// quand un fournisseur est configure ; sinon il retombe sur la cascade.

import { urlFlux } from "./stt_flux.js";
import { decouperPhrases, demanderTts, base64De } from "./voix.js";
import { configLive, pontLive } from "./live.js";

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// Traduit un message Deepgram Flux en evenement simple pour la page.
export function decoderMessageFlux(brut) {
  let d = null;
  try { d = typeof brut === "string" ? JSON.parse(brut) : brut; } catch (e) { return null; }
  if (!d || typeof d !== "object") return null;
  if (d.type === "TurnInfo") {
    const ev = String(d.event || "");
    const texte = String(d.transcript || "").trim();
    if (ev === "StartOfTurn" || ev === "Update") return { type: "interim", texte };
    if (ev === "EagerEndOfTurn") return { type: "eager", texte, confiance: d.end_of_turn_confidence };
    if (ev === "TurnResumed") return { type: "reprise", texte };
    if (ev === "EndOfTurn") return { type: "final", texte, confiance: d.end_of_turn_confidence };
    return null;
  }
  if (d.type === "Error") return { type: "erreur", message: String(d.description || d.code || "erreur Flux") };
  if (d.type === "Connected") return { type: "connecte" };
  return null;
}

// Lit un flux SSE/NDJSON ligne par ligne et appelle onLigne pour chaque objet.
// Si `arrete()` devient vrai (barge-in), on annule la lecture tout de suite.
export async function lireLignesFlux(reponse, onLigne, arrete, signal) {
  if (!reponse || !reponse.body) return;
  const lecteur = reponse.body.getReader();
  const dec = new TextDecoder();
  let tampon = "";
  const fini = () => (typeof arrete === "function" && arrete()) || !!(signal && signal.aborted);
  // Annule le lecteur des que le tour est coupe : un read() en attente se
  // debloque tout de suite, sans attendre le prochain morceau du LLM.
  const surAnnule = () => { try { lecteur.cancel().catch(() => {}); } catch (e) {} };
  if (signal) {
    if (signal.aborted) { surAnnule(); return; }
    try { signal.addEventListener("abort", surAnnule, { once: true }); } catch (e) {}
  }
  try {
    for (;;) {
      if (fini()) { try { await lecteur.cancel(); } catch (e) {} return; }
      const { done, value } = await lecteur.read();
      if (done) break;
      if (fini()) { try { await lecteur.cancel(); } catch (e) {} return; }
      tampon += dec.decode(value, { stream: true });
      const lignes = tampon.split("\n");
      tampon = lignes.pop() || "";
      for (const ligne of lignes) {
        if (fini()) { try { await lecteur.cancel(); } catch (e) {} return; }
        const l = ligne.trim();
        if (!l) continue;
        try { onLigne(JSON.parse(l)); } catch (e) { /* ligne partielle ignoree */ }
      }
    }
    const l = tampon.trim();
    if (l && !fini()) { try { onLigne(JSON.parse(l)); } catch (e) { /* ignore */ } }
  } finally {
    if (signal) { try { signal.removeEventListener("abort", surAnnule); } catch (e) {} }
  }
}

// Execute le tour complet pour un texte deja transcrit : /ask -> jetons ->
// phrases -> TTS. `envoyer` envoie un objet JSON a la page. Retourne le texte.
export async function traiterTourVoix(texte, env, deps, envoyer) {
  const signal = deps.signal;
  const reponse = await deps.repondre({ text: texte, mode: deps.mode || "fluide", canal: "voix" }, signal);
  if (!reponse || !reponse.ok) {
    if (signal && signal.aborted) return "";
    envoyer({ type: "erreur", message: "reponse indisponible (" + (reponse ? reponse.status : 0) + ")" });
    return "";
  }
  const arrete = () => (typeof deps.arrete === "function" && deps.arrete()) || !!(signal && signal.aborted);
  let complet = "";
  let ack = "";
  let local = false;
  let reste = "";
  let premier = true;
  let enChaine = Promise.resolve();
  // TTS au fil du streaming : chaque phrase part chez Fish des qu'elle est
  // complete, sans attendre la fin de la reponse. La chaine garde l'ordre.
  const pousserTts = (phrase) => {
    const p = String(phrase || "").trim();
    if (!p) return;
    enChaine = enChaine.then(async () => {
      if (arrete()) return;
      try {
        const tts = await deps.tts(p, env, { demande: texte, signal: signal });
        if (arrete()) return;
        if (tts && tts.audio && tts.audio.byteLength) {
          envoyer({ type: "tts", audio: base64De(tts.audio), texte: p, premier, fournisseur: tts.fournisseur || "" });
          premier = false;
        }
      } catch (e) {
        if (!arrete()) envoyer({ type: "tts_erreur", message: String((e && e.message) || e) });
      }
    });
  };
  const avaler = (morceau, force) => {
    reste += String(morceau || "");
    let m;
    while ((m = reste.match(/^([\s\S]*?[.!?…]+)(\s+|$)/))) {
      pousserTts(m[1]);
      reste = reste.slice(m[0].length);
    }
    if (reste.length > 160) {
      const i = reste.lastIndexOf(" ", 160);
      if (i > 40) { pousserTts(reste.slice(0, i)); reste = reste.slice(i + 1); }
    }
    if (force) {
      if (reste.trim()) pousserTts(reste);
      reste = "";
    }
  };
  await lireLignesFlux(reponse, (o) => {
    if (!o || typeof o !== "object" || arrete()) return;
    if (typeof o.ack === "string" && o.ack) {
      ack = o.ack;
      envoyer({ type: "ack", texte: o.ack });
    }
    if (o.local) local = true;
    if (typeof o.t === "string" && o.t) {
      complet += o.t;
      envoyer({ type: "token", texte: o.t });
      avaler(o.t, false);
    }
    if (o.fin) {
      if (typeof o.reponse === "string" && o.reponse.trim()) complet = o.reponse;
      if (o.local) local = true;
    }
  }, arrete, signal);
  if (arrete()) return "";
  complet = String(complet || ack || "").trim();
  if (!complet) {
    await enChaine;
    envoyer({ type: "erreur", message: "reponse vide" });
    return "";
  }
  avaler("", true);
  await enChaine;
  if (arrete()) return "";
  envoyer({ type: "fin", reponse: complet, local, ack, coupe: false });
  return complet;
}

// Gestionnaire du WebSocket /voice. deps : { repondre(corps)->Response,
// tts(texte, env, opts), fish, fetchImpl, WebSocketPair }.
export async function gererVoix(request, env, execution, deps = {}) {
  const upgrade = String(request.headers.get("Upgrade") || "").toLowerCase();
  if (upgrade !== "websocket") return json({ ok: false, erreur: "WebSocket attendu" }, 426);
  const Paire = deps.WebSocketPair || (typeof WebSocketPair !== "undefined" ? WebSocketPair : null);
  if (!Paire) return json({ ok: false, erreur: "WebSocket indisponible" }, 501);
  const [client, serveur] = Object.values(new Paire());
  serveur.accept();

  const etat = {
    flux: null, live: null, enCours: false, annule: false, tour: 0, mode: "cascade",
    canal: "voix", texte: "", tts: deps.tts || demanderTts, controleur: null,
  };
  const annulerTour = () => {
    try { if (etat.controleur) etat.controleur.abort(); } catch (e) {}
    etat.controleur = null;
  };
  const envoyer = (o) => {
    try { serveur.send(JSON.stringify(o)); } catch (e) { /* socket ferme */ }
  };
  // Memoire du tour live : Gemini envoie la transcription d'entree par
  // morceaux et le texte de sortie en jetons. A la fin du tour, on enregistre
  // l'echange dans le fil de conversation (comme /ask) pour que JARVIS s'en
  // souvienne et que l'historique de la page le retrouve.
  let liveDit = "";
  let liveRepondu = "";
  const ajouterMorceau = (ancien, morceau) => {
    const t = String(morceau || "").trim();
    const a = String(ancien || "").trim();
    if (!t) return a;
    if (!a) return t;
    if (t.startsWith(a)) return t;
    if (a.endsWith(t)) return a;
    return a + (/^[.,!?;:]/.test(t) ? "" : " ") + t;
  };
  const envoyerLive = (m) => {
    if (m && typeof m === "object") {
      if (m.type === "interim" && m.texte) liveDit = ajouterMorceau(liveDit, m.texte);
      else if (m.type === "final" && m.texte) liveDit = String(m.texte).trim();
      else if (m.type === "token" && m.texte) liveRepondu += String(m.texte);
      else if (m.type === "fin") {
        const u = liveDit.trim();
        const a = liveRepondu.trim();
        liveDit = "";
        liveRepondu = "";
        if (u && a && typeof deps.memoriser === "function") {
          try {
            const p = deps.memoriser(u, a);
            if (p && typeof p.catch === "function") p.catch(() => {});
          } catch (e) { /* la memoire ne bloque jamais la voix */ }
        }
      }
    }
    envoyer(m);
  };
  const fermerFlux = () => {
    try { if (etat.flux) etat.flux.close(); } catch (e) {}
    etat.flux = null;
  };

  const lancerReponse = async (texte) => {
    const propre = String(texte || "").trim();
    if (!propre) return;
    // Un nouveau tour pendant que JARVIS parle interrompt le precedent :
    // on incremente le tour pour bloquer tous ses jetons et sa voix.
    if (etat.enCours) {
      etat.tour += 1;
      etat.annule = true;
      annulerTour();
      envoyer({ type: "coupe" });
    }
    const monTour = ++etat.tour;
    etat.enCours = true;
    etat.annule = false;
    const controleur = new AbortController();
    etat.controleur = controleur;
    // Tout ce qui sort de l'ancien tour est jete, meme si le flux /ask
    // continue quelques millisecondes a se vider.
    const envoyerTour = (o) => { if (monTour === etat.tour) envoyer(o); };
    try {
      await traiterTourVoix(propre, env, {
        repondre: deps.repondre, tts: etat.tts, mode: etat.mode === "live" ? "fluide" : etat.mode,
        arrete: () => etat.annule || monTour !== etat.tour,
        signal: controleur.signal,
      }, envoyerTour);
    } catch (e) {
      if (monTour === etat.tour && !controleur.signal.aborted) {
        envoyerTour({ type: "erreur", message: String((e && e.message) || e) });
      }
    } finally {
      if (monTour === etat.tour) { etat.enCours = false; if (etat.controleur === controleur) etat.controleur = null; }
    }
  };

  const ouvrirFlux = async () => {
    const cle = String((env && env.DEEPGRAM_API_KEY) || "").trim();
    if (!cle) {
      envoyer({ type: "indisponible", raison: "DEEPGRAM_API_KEY absent" });
      return;
    }
    try {
      const fetchImpl = deps.fetchImpl || globalThis.fetch;
      const rep = await fetchImpl(urlFlux(env, deps.mots || []), {
        headers: { Upgrade: "websocket", Authorization: "Token " + cle },
      });
      const ws = rep && rep.webSocket;
      if (!ws) throw new Error("connexion Flux refusee");
      ws.accept();
      etat.flux = ws;
      ws.addEventListener("message", (ev) => {
        const m = decoderMessageFlux(ev.data);
        if (!m) return;
        if (m.type === "interim") envoyer({ type: "interim", texte: m.texte });
        else if (m.type === "eager") envoyer({ type: "eager", texte: m.texte });
        else if (m.type === "reprise") envoyer({ type: "reprise", texte: m.texte });
        else if (m.type === "final") {
          if (m.texte) {
            // Si Monsieur parle pendant que JARVIS repond, Flux detecte la
            // fin de sa phrase : on coupe la voix en cours avant de repondre.
            if (etat.enCours) {
              etat.tour += 1;
              etat.annule = true;
              etat.enCours = false;
              annulerTour();
              envoyer({ type: "coupe" });
            }
            envoyer({ type: "final", texte: m.texte });
            lancerReponse(m.texte);
          }
        } else if (m.type === "erreur") envoyer({ type: "erreur", message: m.message });
      });
      ws.addEventListener("close", () => { if (etat.flux === ws) etat.flux = null; });
      envoyer({ type: "pret", mode: etat.mode, fournisseur: "deepgram-flux" });
    } catch (e) {
      envoyer({ type: "indisponible", raison: String((e && e.message) || e) });
    }
  };

  serveur.addEventListener("message", async (ev) => {
    const data = ev.data;
    if (typeof data !== "string") {
      // Audio PCM16 16 kHz : chez Flux en cascade, en base64 chez le fournisseur Live.
      if (etat.mode === "live" && etat.live) {
        try {
          const octets = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer || data);
          etat.live.envoyerAudio(base64De(octets));
        } catch (e) { /* audio live ignore */ }
        return;
      }
      try { if (etat.flux && etat.flux.readyState === 1) etat.flux.send(data); } catch (e) {}
      return;
    }
    let m = null;
    try { m = JSON.parse(data); } catch (e) { return; }
    if (!m || typeof m !== "object") return;
    if (m.type === "config") {
      etat.mode = m.mode === "live" ? "live" : "cascade";
      etat.canal = String(m.canal || "voix").slice(0, 30);
      if (etat.mode === "live") {
        const cfg = configLive(env);
        if (cfg.disponible) {
          try {
            const consigne = typeof deps.consigne === "function" ? await deps.consigne() : (deps.consigne || "");
            const outils = typeof deps.outils === "function" ? await deps.outils() : (deps.outils || []);
            etat.live = await pontLive(env, cfg, {
              fetchImpl: deps.fetchImpl,
              envoyer: envoyerLive,
              repondre: deps.repondre,
              executerOutil: deps.executerOutil,
              consigne: String(consigne || ""),
              outils: Array.isArray(outils) ? outils : [],
            });
            envoyer({ type: "pret", mode: "live", fournisseur: cfg.fournisseur, modele: cfg.modele });
            return;
          } catch (e) {
            envoyer({ type: "info", message: "mode live indisponible, retour a la cascade" });
            etat.mode = "cascade";
          }
        } else {
          envoyer({ type: "info", message: "aucune cle Live configuree, mode cascade" });
          etat.mode = "cascade";
        }
      }
      await ouvrirFlux();
      return;
    }
    if (m.type === "texte") { await lancerReponse(m.texte); return; }
    if (m.type === "stop") {
      // Barge-in : stoppe net la generation et la voix du tour en cours, et
      // libere tout de suite la place pour le tour suivant.
      etat.annule = true;
      etat.tour += 1;
      etat.enCours = false;
      annulerTour();
      envoyer({ type: "coupe" });
      return;
    }
    if (m.type === "ping") { envoyer({ type: "pong" }); return; }
  });

  serveur.addEventListener("close", () => { fermerFlux(); try { if (etat.live) etat.live.close(); } catch (e) {} });
  envoyer({ type: "bienvenue", version: "voice-1" });
  return new Response(null, { status: 101, webSocket: client });
}

export default { gererVoix, decoderMessageFlux, traiterTourVoix, lireLignesFlux };
