// JARVIS — mode conversation vocal v200 : transcription vive, fin de tour
// Flux immediate, barge-in et arret de generation. Fournisseurs simules.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import "../public/flux.js";
import { decoderMessageFlux, traiterTourVoix, lireLignesFlux, gererVoix } from "../voix_ws.js";
import { enregistrerMesure, resumeMesures, schemaMesures } from "../mesures.js";

const ICI = import.meta.dirname;
const lire = (rel) => fs.readFileSync(path.resolve(ICI, rel), "utf8");
const JarvisFlux = globalThis.JarvisFlux;

// Node refuse status 101 ; le runtime Cloudflare l'accepte pour un WebSocket.
async function lancerVoix(...args) {
  const Origine = globalThis.Response;
  globalThis.Response = class extends Origine {
    constructor(corps, init) { if (init && init.status === 101) init = { ...init, status: 200 }; super(corps, init); }
  };
  try { return await gererVoix(...args); } finally { globalThis.Response = Origine; }
}

function baseMemoire() {
  const db = new DatabaseSync(":memory:");
  return {
    prepare(sql) {
      let args = [];
      const p = {
        bind(...a) { args = a; return p; },
        all: async () => ({ results: db.prepare(sql).all(...args) }),
        first: async () => db.prepare(sql).get(...args) || null,
        run: async () => {
          const r = db.prepare(sql).run(...args);
          return { success: true, meta: { last_row_id: Number(r.lastInsertRowid) || 0, changes: Number(r.changes) || 0 } };
        },
        _run: () => db.prepare(sql).run(...args),
      };
      return p;
    },
    batch: async (requetes) => (requetes || []).map((p) => { try { p._run(); return { success: true, results: [] }; } catch (e) { return { success: false, error: String(e && e.message || e) }; } }),
    _db: db,
  };
}

test("v200 : decoderFlux distingue interim, eager, final et debut de tour", () => {
  const eager = JarvisFlux.decoderFlux(JSON.stringify({ type: "TurnInfo", event: "EagerEndOfTurn", transcript: "Bonjour Monsieur" }));
  assert.equal(eager.type, "tour");
  assert.equal(eager.eager, true);
  assert.equal(eager.fin, false);
  assert.equal(eager.interim, true);
  const final = JarvisFlux.decoderFlux(JSON.stringify({ type: "TurnInfo", event: "EndOfTurn", transcript: "Ouvre YouTube" }));
  assert.equal(final.fin, true);
  assert.equal(final.eager, false);
  assert.equal(final.texte, "Ouvre YouTube");
  const debut = JarvisFlux.decoderFlux(JSON.stringify({ type: "TurnInfo", event: "StartOfTurn" }));
  assert.equal(debut.debut, true);
  const update = JarvisFlux.decoderFlux(JSON.stringify({ type: "TurnInfo", event: "Update", transcript: "ouvre" }));
  assert.equal(update.eager, false);
  assert.equal(update.fin, false);
});

test("v200 : session Flux affiche les intermediaires et rend le final sans attendre CloseStream", async () => {
  const etats = [];
  const envois = [];
  let ws = null;
  class WSFactice {
    constructor() {
      this.readyState = 1;
      this.envois = [];
      ws = this;
    }
    send(d) { this.envois.push(d); }
    close() { this.readyState = 3; }
  }
  const AudioWorkletNodeOrigine = globalThis.AudioWorkletNode;
  globalThis.AudioWorkletNode = class {
    constructor() { this.port = { onmessage: null }; }
    connect() {}
    disconnect() {}
  };
  const ctx = {
    audioWorklet: { addModule: async () => {} },
    createGain: () => ({ gain: { value: 0 }, connect() {}, disconnect() {} }),
    destination: {},
  };
  const src = { connect() {} };
  const fetchImpl = async () => new Response(JSON.stringify({ ok: true, jeton: "jeton-test", url: "wss://exemple.test/flux", modele: "flux-general-multi" }), { status: 200, headers: { "Content-Type": "application/json" } });
  try {
    let surFinalTexte = "";
    const session = await JarvisFlux.demarrerSession({
      ctx, src, fetchImpl, WebSocketImpl: WSFactice,
      surEtat: (etat, texte) => etats.push([etat, texte]),
      surFinal: (texte) => { surFinalTexte = texte; },
    });
    assert.equal(session.actif, true);
    ws.onmessage({ data: JSON.stringify({ type: "TurnInfo", event: "StartOfTurn" }) });
    ws.onmessage({ data: JSON.stringify({ type: "TurnInfo", event: "Update", transcript: "Bonjour" }) });
    ws.onmessage({ data: JSON.stringify({ type: "TurnInfo", event: "EagerEndOfTurn", transcript: "Bonjour Monsieur" }) });
    assert.ok(etats.some(([e, t]) => e === "debut"));
    assert.ok(etats.some(([e, t]) => e === "interim" && t === "Bonjour"));
    assert.ok(etats.some(([e, t]) => e === "eager" && t === "Bonjour Monsieur"));
    assert.equal(surFinalTexte, "");

    ws.onmessage({ data: JSON.stringify({ type: "TurnInfo", event: "EndOfTurn", transcript: "Bonjour Monsieur, ouvre YouTube" }) });
    assert.equal(surFinalTexte, "Bonjour Monsieur, ouvre YouTube");
    assert.ok(etats.some(([e, t]) => e === "final" && t === "Bonjour Monsieur, ouvre YouTube"));

    const t0 = Date.now();
    const res = await session.terminer();
    assert.equal(res.ok, true);
    assert.equal(res.final, true);
    assert.equal(res.texte, "Bonjour Monsieur, ouvre YouTube");
    assert.ok(Date.now() - t0 < 150, "terminer() rend la main tout de suite si le final est deja recu");
    assert.ok(!ws.envois.some((m) => typeof m === "string" && m.includes("CloseStream")), "aucun CloseStream inutile");
  } finally {
    globalThis.AudioWorkletNode = AudioWorkletNodeOrigine;
  }
});

test("v200 : session Flux sans final attend le CloseStream puis retombe sur l'interimaire", async () => {
  let ws = null;
  class WSFactice {
    constructor() { this.readyState = 1; this.envois = []; ws = this; }
    send(d) { this.envois.push(d); }
    close() { this.readyState = 3; }
  }
  const AudioWorkletNodeOrigine = globalThis.AudioWorkletNode;
  globalThis.AudioWorkletNode = class { constructor() { this.port = { onmessage: null }; } connect() {} disconnect() {} };
  const ctx = { audioWorklet: { addModule: async () => {} }, createGain: () => ({ gain: { value: 0 }, connect() {}, disconnect() {} }), destination: {} };
  const src = { connect() {} };
  const fetchImpl = async () => new Response(JSON.stringify({ ok: true, jeton: "j", url: "wss://exemple.test/flux" }), { status: 200 });
  try {
    const session = await JarvisFlux.demarrerSession({ ctx, src, fetchImpl, WebSocketImpl: WSFactice });
    ws.onmessage({ data: JSON.stringify({ type: "TurnInfo", event: "Update", transcript: "ouvre you" }) });
    const promesse = session.terminer();
    assert.ok(ws.envois.some((m) => typeof m === "string" && m.includes("CloseStream")));
    ws.onmessage({ data: JSON.stringify({ type: "TurnInfo", event: "EndOfTurn", transcript: "ouvre youtube" }) });
    const res = await promesse;
    assert.equal(res.ok, true);
    assert.equal(res.texte, "ouvre youtube");
  } finally {
    globalThis.AudioWorkletNode = AudioWorkletNodeOrigine;
  }
});

test("v200 : lireLignesFlux annule le lecteur des que le signal du tour est coupe", async () => {
  const enc = new TextEncoder();
  const flux = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode(JSON.stringify({ t: "Bonjour " }) + "\n"));
      // Le flux ne se ferme jamais : sans annulation, la lecture resterait bloquee.
    },
  });
  const ctrl = new AbortController();
  const recus = [];
  const t0 = Date.now();
  await lireLignesFlux(new Response(flux, { status: 200 }), (o) => {
    recus.push(o);
    if (o.t) ctrl.abort();
  }, () => ctrl.signal.aborted, ctrl.signal);
  assert.ok(Date.now() - t0 < 200, "la lecture bloquee est debloquee par l'annulation");
  assert.deepEqual(recus, [{ t: "Bonjour " }]);
});

test("v200 : traiterTourVoix arrete net les jetons, le TTS et la fin apres barge-in", async () => {
  const enc = new TextEncoder();
  let arret = false;
  let appelsTts = 0;
  const envois = [];
  const flux = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode(JSON.stringify({ ack: "Un instant, Monsieur." }) + "\n"));
      c.enqueue(enc.encode(JSON.stringify({ t: "Bonjour " }) + "\n"));
      setTimeout(() => {
        try {
          c.enqueue(enc.encode(JSON.stringify({ t: "la suite qui ne doit pas sortir." }) + "\n"));
          c.enqueue(enc.encode(JSON.stringify({ fin: true, reponse: "Bonjour la suite." }) + "\n"));
          c.close();
        } catch (e) {}
      }, 30);
    },
  });
  const texte = await traiterTourVoix("salut", {}, {
    repondre: async () => new Response(flux, { status: 200 }),
    tts: async () => { appelsTts += 1; return { audio: new Uint8Array([1, 2, 3]).buffer, fournisseur: "fish" }; },
    arrete: () => arret,
  }, (m) => {
    envois.push(m);
    if (m.type === "token") arret = true;
  });
  assert.equal(texte, "");
  assert.equal(appelsTts, 0, "aucune synthese apres l'arret");
  assert.equal(envois.filter((m) => m.type === "token").length, 1);
  assert.ok(!envois.some((m) => m.type === "tts"));
  assert.ok(!envois.some((m) => m.type === "fin"));
  assert.ok(!envois.some((m) => typeof m.texte === "string" && m.texte.includes("la suite")));
});

test("v200 : /voice stop annule le tour en cours et laisse repartir un nouveau tour tout de suite", async () => {
  const cotes = [];
  function Paire() { this[0] = cote(0); this[1] = cote(1); }
  function cote(i) {
    const o = {
      envoyes: [], ecouteurs: {},
      accept() {},
      send(s) { o.envoyes.push(JSON.parse(s)); },
      addEventListener(t, f) { (o.ecouteurs[t] = o.ecouteurs[t] || []).push(f); },
      emettre(t, ev) { (o.ecouteurs[t] || []).forEach((f) => f(ev)); },
      close() {},
    };
    cotes[i] = o;
    return o;
  }
  const enc = new TextEncoder();
  let numero = 0;
  let flux1 = null;
  let appelsTts = 0;
  const signauxReponse = [];
  const signauxTts = [];
  const deps = {
    WebSocketPair: Paire,
    repondre: async (corps, signal) => {
      numero += 1;
      if (corps.text === "premier") {
        signauxReponse.push(signal);
        flux1 = new ReadableStream({
          start(c) {
            c.enqueue(enc.encode(JSON.stringify({ t: "Premier debut. " }) + "\n"));
            setTimeout(() => {
              try {
                c.enqueue(enc.encode(JSON.stringify({ t: "ANCIENNE SUITE." }) + "\n"));
                c.enqueue(enc.encode(JSON.stringify({ fin: true, reponse: "Premier debut. ANCIENNE SUITE." }) + "\n"));
                c.close();
              } catch (e) {}
            }, 40);
          },
        });
        return new Response(flux1, { status: 200 });
      }
      const rep = JSON.stringify({ ack: "Voila.", t: "Deuxieme reponse.", fin: true, reponse: "Deuxieme reponse." }) + "\n";
      return new Response(rep, { status: 200 });
    },
    tts: async (texte, e, opts) => { appelsTts += 1; signauxTts.push(opts && opts.signal); return { audio: new Uint8Array([1, 2, 3]).buffer, fournisseur: "fish" }; },
  };
  const requete = { headers: { get: (k) => (String(k).toLowerCase() === "upgrade" ? "websocket" : null) } };
  const r = await lancerVoix(requete, {}, {}, deps);
  assert.equal(r.status, 200);
  const serveur = cotes[1];
  await new Promise((res) => setTimeout(res, 10));
  assert.ok(serveur.envoyes.some((m) => m.type === "bienvenue"));

  // Premier tour : JARVIS commence a repondre.
  serveur.emettre("message", { data: JSON.stringify({ type: "texte", texte: "premier" }) });
  await new Promise((res) => setTimeout(res, 15));
  assert.ok(serveur.envoyes.some((m) => m.type === "token" && m.texte === "Premier debut. "), "le premier tour a commence");

  // Barge-in pendant que JARVIS parle.
  serveur.emettre("message", { data: JSON.stringify({ type: "stop" }) });
  await new Promise((res) => setTimeout(res, 5));
  assert.ok(serveur.envoyes.some((m) => m.type === "coupe"), "stop renvoie une coupe immediate");
  assert.ok(signauxReponse[0] && signauxReponse[0].aborted, "le signal du tour LLM est annule au stop");
  assert.ok(signauxTts.length >= 1 && signauxTts[0] && signauxTts[0].aborted, "le signal TTS du tour est annule au stop");

  // Nouveau tour immediat (l'ancien ne doit pas bloquer et sa suite ne doit pas sortir).
  serveur.emettre("message", { data: JSON.stringify({ type: "texte", texte: "deuxieme" }) });
  await new Promise((res) => setTimeout(res, 120));
  assert.ok(serveur.envoyes.some((m) => m.type === "token" && m.texte === "Deuxieme reponse."), "le nouveau tour repond");
  assert.ok(serveur.envoyes.some((m) => m.type === "fin" && m.reponse === "Deuxieme reponse."));
  assert.ok(!serveur.envoyes.some((m) => typeof m.texte === "string" && m.texte.includes("ANCIENNE SUITE")), "la suite de l'ancien tour est jetee");
  assert.ok(appelsTts >= 1);
});

test("v200 : /voice coupe le tour en cours quand Flux detecte une nouvelle fin de tour (barge-in)", async () => {
  const cotes = [];
  function Paire() { this[0] = cote(0); this[1] = cote(1); }
  function cote(i) {
    const o = {
      envoyes: [], ecouteurs: {},
      accept() {},
      send(s) { o.envoyes.push(JSON.parse(s)); },
      addEventListener(t, f) { (o.ecouteurs[t] = o.ecouteurs[t] || []).push(f); },
      emettre(t, ev) { (o.ecouteurs[t] || []).forEach((f) => f(ev)); },
      close() {},
    };
    cotes[i] = o;
    return o;
  }
  const enc = new TextEncoder();
  const wsFlux = {
    accept() {},
    ecouteurs: {},
    addEventListener(t, f) { (this.ecouteurs[t] = this.ecouteurs[t] || []).push(f); },
    emettre(t, ev) { (this.ecouteurs[t] || []).forEach((f) => f(ev)); },
    send() {},
    close() {},
  };
  let premierFlux = null;
  const deps = {
    WebSocketPair: Paire,
    fetchImpl: async () => ({ webSocket: wsFlux }),
    repondre: async (corps) => {
      if (corps.text === "question longue") {
        premierFlux = new ReadableStream({
          start(c) {
            c.enqueue(enc.encode(JSON.stringify({ t: "Reponse en cours " }) + "\n"));
            setTimeout(() => {
              try {
                c.enqueue(enc.encode(JSON.stringify({ t: "FIN OBSOLETE." }) + "\n"));
                c.enqueue(enc.encode(JSON.stringify({ fin: true, reponse: "Reponse en cours FIN OBSOLETE." }) + "\n"));
                c.close();
              } catch (e) {}
            }, 40);
          },
        });
        return new Response(premierFlux, { status: 200 });
      }
      return new Response(JSON.stringify({ t: "Nouvelle reponse.", fin: true, reponse: "Nouvelle reponse." }) + "\n", { status: 200 });
    },
    tts: async () => ({ audio: new Uint8Array([9]).buffer, fournisseur: "fish" }),
  };
  const requete = { headers: { get: (k) => (String(k).toLowerCase() === "upgrade" ? "websocket" : null) } };
  await lancerVoix(requete, { DEEPGRAM_API_KEY: "cle-test" }, {}, deps);
  const serveur = cotes[1];
  await new Promise((res) => setTimeout(res, 5));
  serveur.emettre("message", { data: JSON.stringify({ type: "config", mode: "cascade" }) });
  await new Promise((res) => setTimeout(res, 10));

  serveur.emettre("message", { data: JSON.stringify({ type: "texte", texte: "question longue" }) });
  await new Promise((res) => setTimeout(res, 15));
  assert.ok(serveur.envoyes.some((m) => m.type === "token" && m.texte === "Reponse en cours "));

  // Flux detecte que Monsieur parle : final avant la fin de la reponse en cours.
  wsFlux.emettre("message", { data: JSON.stringify({ type: "TurnInfo", event: "EndOfTurn", transcript: "autre chose" }) });
  await new Promise((res) => setTimeout(res, 120));
  assert.ok(serveur.envoyes.some((m) => m.type === "coupe"), "le tour en cours est coupe");
  assert.ok(serveur.envoyes.some((m) => m.type === "final" && m.texte === "autre chose"));
  assert.ok(serveur.envoyes.some((m) => m.type === "token" && m.texte === "Nouvelle reponse."));
  assert.ok(!serveur.envoyes.some((m) => typeof m.texte === "string" && m.texte.includes("FIN OBSOLETE")));
});

test("v200 : mesures enregistrent le delai de barge-in et migrent une ancienne table", async () => {
  const env = { DB: baseMemoire() };
  // Ancienne table sans interruption_ms (v199) : la migration doit l'ajouter.
  await env.DB.prepare("CREATE TABLE mesures (id INTEGER PRIMARY KEY AUTOINCREMENT, quand TEXT, oreille_ms REAL DEFAULT 0, silence_ms REAL DEFAULT 0, premier_jeton_ms REAL DEFAULT 0, premier_son_ms REAL DEFAULT 0, fin_ms REAL DEFAULT 0, local INTEGER DEFAULT 0, mode TEXT DEFAULT '', fournisseur TEXT DEFAULT '', voix TEXT DEFAULT '')").run();
  await schemaMesures(env);
  const cols = await env.DB.prepare("PRAGMA table_info(mesures)").all();
  const noms = cols.results.map((c) => c.name);
  assert.ok(noms.includes("interruption_ms"));
  assert.ok(noms.includes("barge"));

  await enregistrerMesure(env, { oreilleMs: 200, premierJetonMs: 120, premierSonMs: 500, finMs: 900, interruptionMs: 230, barge: 1, mode: "fluide", fournisseur: "flux" });
  await enregistrerMesure(env, { oreilleMs: 250, premierJetonMs: 150, premierSonMs: 550, finMs: 1000, mode: "fluide", fournisseur: "flux" });
  const res = await resumeMesures(env, 50);
  assert.equal(res.nombre, 2);
  assert.equal(res.p50.interruptionMs, 230);
  assert.equal(res.p95.interruptionMs, 230);
  assert.equal(res.bargeIn, 1);
  assert.equal(res.dernieres[0].interruptionMs, 0);
  assert.equal(res.dernieres[1].barge, true);
});

test("v200 : la page branche la transcription vive, le barge-in local et l'arret de generation", () => {
  const page = lire("../public/index.html");
  const refonte = lire("../public/refonte.js");
  const sw = lire("../public/sw.js");
  const worker = lire("../worker.js");

  // Transcription vive : barre dediee, mise a jour fluide sans troncature.
  assert.match(page, /id="transcription-vive"/);
  assert.match(page, /id="vive-texte"/);
  assert.match(page, /function majVive\(/);
  assert.match(page, /function fermerVive\(/);
  assert.match(page, /requestAnimationFrame/);
  assert.match(page, /class="vive-onde"/);
  assert.match(page, /aria-live="polite"/);

  // Fin de tour Flux immediate (sans attendre le silence local de 380 ms).
  assert.match(page, /const SILENCE_MS = 380;/);
  assert.match(page, /const MIN_MS = 300;/);
  assert.match(page, /surFinal:/);
  assert.match(page, /JarvisFlux\.demarrerSession/);
  assert.match(page, /motif = "flux"/);
  assert.match(page, /function demarrerViveNavigateur/);
  assert.match(page, /function arreterViveNavigateur/);

  // Barge-in local continu avec annulation d'echo, seuil adaptatif et arret LLM.
  assert.match(page, /echoCancellation: true/);
  assert.match(page, /registerProcessor\("barge-jarvis"/);
  assert.match(page, /dureeMs = p\.dureeMs \|\| 70/);
  assert.match(page, /gardeMs = p\.gardeMs \|\| 160/);
  assert.match(page, /function demarrerBargeIn/);
  assert.match(page, /function arreterBargeIn/);
  assert.match(page, /function bargeIn\(/);
  assert.match(page, /controleur\.abort\(\)/);
  assert.match(page, /function annulerTtsActifs/);
  assert.match(page, /ttsActifs\.add\(ctrl\)/);
  assert.match(page, /echoCancellation === false/);
  assert.match(page, /signalerDebut\(\);/);
  assert.match(page, /prononce\(\)/);
  assert.match(page, /try \{\s*for \(;;\) \{\s*const \{ done, value \} = await lecteur\.read\(\)/);
  assert.match(page, /if \(chien\) \{ clearTimeout\(chien\); chien = 0; \}/);
  assert.match(page, /interruptionMs:/);
  assert.match(page, /barge: 1/);
  assert.match(page, /bargeCoupe = true/);
  assert.match(page, /setTimeout\(reprendreEcouteBarge, 45\)/);
  assert.match(page, /demarrerBargeIn\(\)/);

  // Panneau 2.0 : file audio sequentielle, coupure immediate, mesures barge.
  assert.match(refonte, /function arreterAudioDirect/);
  assert.match(refonte, /fileTts/);
  assert.match(refonte, /id="jr-direct-vive"/);
  assert.match(refonte, /lancerFileDirect/);
  assert.match(refonte, /interruptionMs/);
  assert.match(refonte, /},\s*60\);/);

  // Version et cache.
  assert.match(worker, /const VERSION = "v200"/);
  assert.match(sw, /jarvis-coquille-v85/);
  assert.match(sw, /\/flux\.js\?v=200/);
  assert.match(page, /flux\.js\?v=200/);
});
