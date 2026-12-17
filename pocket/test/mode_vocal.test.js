// JARVIS — mode conversation vocal v202 : transcription vive, fin de tour
// Flux immediate, barge-in et arret de generation. Fournisseurs simules.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import "../public/flux.js";
import workerModule from "../worker.js";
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

test("v202 : decoderFlux distingue interim, eager, final et debut de tour", () => {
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

test("v202 : session Flux affiche les intermediaires et rend le final sans attendre CloseStream", async () => {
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

test("v202 : session Flux sans final attend le CloseStream puis retombe sur l'interimaire", async () => {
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

test("v202 : lireLignesFlux annule le lecteur des que le signal du tour est coupe", async () => {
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

test("v202 : traiterTourVoix arrete net les jetons, le TTS et la fin apres barge-in", async () => {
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

test("v202 : /voice stop annule le tour en cours et laisse repartir un nouveau tour tout de suite", async () => {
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

test("v202 : /voice coupe le tour en cours quand Flux detecte une nouvelle fin de tour (barge-in)", async () => {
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

test("v202 : mesures enregistrent le delai de barge-in et migrent une ancienne table", async () => {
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

test("v202 : /stt rejette les phrases inventees par Whisper sur du silence", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("api.groq.com")) {
      return new Response(JSON.stringify({ text: "Sous-titrage Société Radio-Canada" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 500, headers: { "Content-Type": "application/json" } });
  };
  try {
    const env = { DB: baseMemoire(), APP_TOKEN: "jeton-test", GROQ_API_KEY: "groq-test" };
    const r = await workerModule.fetch(new Request("https://jarvis.test/stt", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ audio: Buffer.from("audio-opus").toString("base64"), mime: "audio/webm;codecs=opus" }),
    }), env, { waitUntil: () => {} });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.texte, "", "une hallucination connue ne doit pas devenir un message");
  } finally { globalThis.fetch = original; }

  // Le filtre ne casse pas une vraie phrase.
  globalThis.fetch = async (url) => {
    if (String(url).includes("api.groq.com")) {
      return new Response(JSON.stringify({ text: "Ouvre YouTube s'il te plaît" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 500 });
  };
  try {
    const env = { DB: baseMemoire(), APP_TOKEN: "jeton-test", GROQ_API_KEY: "groq-test" };
    const r = await workerModule.fetch(new Request("https://jarvis.test/stt", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ audio: Buffer.from("audio-opus").toString("base64"), mime: "audio/webm;codecs=opus" }),
    }), env, { waitUntil: () => {} });
    const d = await r.json();
    assert.equal(d.texte, "Ouvre YouTube s'il te plaît");
  } finally { globalThis.fetch = original; }

  // « Silence » est un ordre vocal valable : il ne doit jamais etre filtre.
  globalThis.fetch = async (url) => {
    if (String(url).includes("api.groq.com")) {
      return new Response(JSON.stringify({ text: "Silence" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 500 });
  };
  try {
    const env = { DB: baseMemoire(), APP_TOKEN: "jeton-test", GROQ_API_KEY: "groq-test" };
    const r = await workerModule.fetch(new Request("https://jarvis.test/stt", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ audio: Buffer.from("audio-opus").toString("base64"), mime: "audio/webm;codecs=opus" }),
    }), env, { waitUntil: () => {} });
    const d = await r.json();
    assert.equal(d.texte, "Silence", "l'ordre vocal Silence ne doit pas etre avale comme une hallucination");
  } finally { globalThis.fetch = original; }
});

test("v202 : le VAD ignore les bruits courts et le barge-in ne s'arme que pendant la voix", () => {
  const page = lire("../public/index.html");
  function charger(code, nom, options) {
    const messages = [];
    class BaseProcesseur {
      constructor() { this.port = { postMessage: (m) => messages.push(m), onmessage: null }; }
    }
    let Classe = null;
    const enregistrer = (n, c) => { if (n === nom) Classe = c; };
    const fabrique = new Function("AudioWorkletProcessor", "registerProcessor", "sampleRate", code + "\nreturn " + nom + ";");
    const C = fabrique(BaseProcesseur, enregistrer, 48000);
    const inst = new C({ processorOptions: options || {} });
    return { inst, messages };
  }
  const trame = (v) => [[(new Float32Array(128)).fill(v)]];
  const nourrir = (inst, n, v) => { for (let i = 0; i < n; i++) inst.process(trame(v)); };

  // VAD : un clic court ne declenche ni parole ni fin de tour.
  const codeVad = /const CODE_VAD = `([\s\S]*?)`;/.exec(page)[1];
  const vad = charger(codeVad, "VadJarvis", { silenceMs: 380, minMs: 300, maxMs: 22000, videMs: 8000 });
  nourrir(vad.inst, 30, 0.004);
  nourrir(vad.inst, 30, 0.09); // ~80 ms de bruit fort
  nourrir(vad.inst, 300, 0.004);
  assert.ok(!vad.messages.some((m) => m.type === "parle"), "un bruit court ne declenche pas la parole");
  assert.ok(!vad.messages.some((m) => m.type === "fin" && m.raison === "silence"), "pas de fin de tour sur du bruit");

  // VAD : une vraie phrase (>= 120 ms de voix) declenche parole puis fin de silence.
  const vad2 = charger(codeVad, "VadJarvis", { silenceMs: 380, minMs: 300, maxMs: 22000, videMs: 8000 });
  nourrir(vad2.inst, 10, 0.004);
  nourrir(vad2.inst, 60, 0.08);
  assert.ok(vad2.messages.some((m) => m.type === "parle"), "la vraie parole est detectee");
  nourrir(vad2.inst, 180, 0.004);
  const finVad = vad2.messages.find((m) => m.type === "fin");
  assert.ok(finVad && finVad.raison === "silence");
  assert.ok(finVad.dureeParole >= 120, "la duree de parole est transmise");

  // Barge-in : rien tant que JARVIS ne parle pas, meme avec du bruit fort.
  const codeBarge = /const CODE_BARGE = `([\s\S]*?)`;/.exec(page)[1];
  const barge = charger(codeBarge, "BargeJarvis", {});
  nourrir(barge.inst, 200, 0.2);
  assert.equal(barge.messages.length, 0, "aucune coupure quand JARVIS est silencieux");

  // Barge-in : pendant la voix, un clic court ne coupe pas...
  barge.inst.port.onmessage({ data: { type: "audio", actif: true } });
  nourrir(barge.inst, 60, 0.004); // garde de 160 ms
  nourrir(barge.inst, 20, 0.2);   // ~53 ms
  nourrir(barge.inst, 100, 0.004);
  assert.equal(barge.messages.length, 0, "un clic court pendant la voix ne coupe pas JARVIS");

  // ...mais une parole soutenue (>= 90 ms apres la garde) le coupe.
  const barge2 = charger(codeBarge, "BargeJarvis", {});
  barge2.inst.port.onmessage({ data: { type: "audio", actif: true } });
  nourrir(barge2.inst, 60, 0.004);
  nourrir(barge2.inst, 45, 0.2);
  const coupe = barge2.messages.find((m) => m.type === "barge");
  assert.ok(coupe, "la parole soutenue coupe JARVIS");
  assert.ok(coupe.ms >= 80 && coupe.ms <= 320, "le delai mesure reste sous 300 ms apres le debut de la voix");
});

test("v202 : « ça va » et « tu m'entends » repondent tout de suite, sans modele", async () => {
  const original = globalThis.fetch;
  let appels = 0;
  globalThis.fetch = async () => { appels += 1; throw new Error("aucun appel reseau attendu"); };
  try {
    const cas = [
      ["Est-ce que ça va ?", /Tout va bien|Je vais bien|Tout est en ordre/],
      ["Ok Jarvis, tu m'entends ?", /Cinq sur cinq|Oui, Monsieur, je vous entends|Présent/],
      ["Jarvis, ça va ?", /Tout va bien|Je vais bien|Tout est en ordre/],
      ["Est-ce que tout va bien ?", /Tout va bien|Je vais bien|Tout est en ordre/],
      ["Ok Jarvis", /Cinq sur cinq|Oui, Monsieur, je vous entends|Présent/],
    ];
    for (const [q, attendu] of cas) {
      const r = await workerModule.fetch(new Request("https://jarvis.test/ask?fmt=flux", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
        body: JSON.stringify({ text: q, mode: "fluide" }),
      }), { DB: baseMemoire(), GEMINI_API_KEY: "gem", APP_TOKEN: "jeton-test" }, { waitUntil: () => {} });
      assert.equal(r.status, 200, q);
      const lignes = (await r.text()).trim().split("\n").map((l) => JSON.parse(l));
      assert.ok(lignes.some((l) => l.local === true), "reponse locale pour : " + q);
      const t = lignes.find((l) => typeof l.t === "string" && l.t);
      assert.ok(t, "texte envoye pour : " + q);
      assert.match(t.t, attendu);
      assert.ok(!lignes.some((l) => l.ack), "aucun « Un instant » pour : " + q);
    }
    assert.equal(appels, 0, "aucun appel au modele pour ces petites phrases");
  } finally { globalThis.fetch = original; }
});

test("v202 : le minuteur de parler() lit monControleur declare hors du try", () => {
  const page = lire("../public/index.html");
  assert.match(page, /let monControleur = null;[\s\S]{0,240}?\n\s*try \{/);
  assert.match(page, /controleur = new AbortController\(\);\s*monControleur = controleur;/);
  assert.ok(!/controleur = new AbortController\(\);\s*const monControleur/.test(page), "monControleur ne doit pas rester bloque dans le try");
});

test("v202 : filtre d'hallucinations et anti-echo exercés directement", () => {
  const page = lire("../public/index.html");
  const debut = page.indexOf("function texteHallucine(");
  const fin = page.indexOf("async function traiterTexte(");
  assert.ok(debut > 0 && fin > debut);
  const code = page.slice(debut, fin);
  const sansAccentsTest = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  let maintenant = 1000;
  const perf = { now: () => maintenant };
  const f = new Function("sansAccents", "performance", "let memoireVoixJarvis = { texte: '', t: 0 };\n" + code + "\nreturn { texteHallucine, echoRecentJarvis, setMemoire: (x) => { memoireVoixJarvis = x; } };")(sansAccentsTest, perf);

  assert.equal(f.texteHallucine("Sous-titrage Société Radio-Canada"), true);
  assert.equal(f.texteHallucine("[Musique]"), true);
  assert.equal(f.texteHallucine("Silence"), false, "l'ordre vocal Silence doit passer");
  assert.equal(f.texteHallucine("Musique"), false);
  assert.equal(f.texteHallucine("Ouvre YouTube s'il te plaît"), false);

  f.setMemoire({ texte: "Je vous écoute Monsieur voici la réponse complète", t: 1000 });
  assert.equal(f.echoRecentJarvis("je vous ecoute monsieur voici la reponse"), true, "l'echo de JARVIS est reconnu");
  assert.equal(f.echoRecentJarvis("ouvre youtube s'il te plait"), false, "une vraie demande n'est pas prise pour un echo");
  maintenant = 1000 + 13000;
  assert.equal(f.echoRecentJarvis("je vous ecoute monsieur voici la reponse"), false, "la fenetre anti-echo expire apres 12 s");
});

test("v202 : la page branche la transcription vive, le barge-in local et l'arret de generation", () => {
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
  assert.match(page, /seuilMin = p\.seuilMin \|\| 0\.05/);
  assert.match(page, /dureeMs = p\.dureeMs \|\| 90/);
  assert.match(page, /gardeMs = p\.gardeMs \|\| 160/);
  assert.match(page, /this\.audioActif = on/);
  assert.match(page, /function signalerAudioJarvis/);
  assert.match(page, /signalerAudioJarvis\(true\)/);
  assert.match(page, /function demarrerBargeIn/);
  assert.match(page, /function arreterBargeIn/);
  assert.match(page, /function bargeIn\(/);
  assert.match(page, /controleur\.abort\(\)/);
  assert.match(page, /function annulerTtsActifs/);
  assert.match(page, /ttsActifs\.add\(ctrl\)/);
  assert.match(page, /echoCancellation !== true/);
  assert.match(page, /signalerDebut\(\);/);

  // Filtre anti-bruit et anti-hallucination.
  assert.match(page, /this\.voixMs >= 120/);
  assert.match(page, /dureeParole: Math\.round\(this\.voixTotal\)/);
  assert.match(page, /dureeParole < 180/);
  assert.match(page, /blob\.size < 2000/);
  assert.match(page, /function texteHallucine/);
  assert.match(page, /function echoRecentJarvis/);
  assert.match(page, /memoireVoixJarvis/);
  assert.match(page, /u\.onstart = \(\) => \{\s*memoireVoixJarvis = \{ texte: phrase/);
  assert.match(page, /signalerAudioJarvis\(false\);\s*if \(minuteur\)/);
  assert.match(page, /let dureeBase = 0;/);
  assert.match(page, /if \(parle && !dureeParole\) dureeParole = Math\.round\(dureeBase/);
  assert.match(page, /const fluxValide = but === "veille" \|\| \(!voixInsuffisante && blob\.size >= 2000\);/);
  assert.ok(page.includes("/^[\\[(](?:musique|silence|applaudissements?|rires?)[\\])]$/i.test(brut)"), "la page rejette les annotations [Musique]/[Silence] sans avaler l'ordre Silence");
  assert.ok(worker.includes("/^[\\[(](?:musique|silence|applaudissements?|rires?)[\\])]$/i.test(brut)"), "le Worker rejette les annotations sans avaler Silence");
  assert.match(worker, /function estHallucinationStt/);
  assert.match(worker, /m\.qui === "moi" && estHallucinationStt\(m\.texte\)/);
  assert.match(worker, /m\.qui === "moi" && estHallucinationStt\(m\.texte\)/);
  assert.match(page, /messages\.filter\(\(m\) => !\(m\.qui === "moi" && texteHallucine\(m\.texte\)\)\)/);
  assert.match(page, /prononce\(\)/);
  assert.match(page, /try \{\s*for \(;;\) \{\s*const \{ done, value \} = await lecteur\.read\(\)/);
  assert.match(page, /if \(chien\) \{ clearTimeout\(chien\); chien = 0; \}/);
  assert.match(page, /interruptionMs:/);
  assert.match(page, /barge: 1/);
  assert.match(page, /bargeCoupe = true/);
  assert.match(page, /setTimeout\(reprendreEcouteBarge, 45\)/);
  assert.match(page, /demarrerBargeIn\(\)/);

  // Un signe de vie du serveur (attente/ack) repousse le minuteur de silence :
  // un relais Claude de 75 s ne doit plus finir en « trop long, j'ai arrete ».
  assert.match(page, /if \(o\.attente\) \{\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*dernierSigne = performance\.now\(\);/);
  assert.match(page, /dernierSigne = performance\.now\(\);\s*ackDit = o\.ack;/);
  assert.match(page, /performance\.now\(\) - t0 > 180000/);

  // Panneau 2.0 : file audio sequentielle, coupure immediate, mesures barge.
  assert.match(refonte, /function arreterAudioDirect/);
  assert.match(refonte, /fileTts/);
  assert.match(refonte, /id="jr-direct-vive"/);
  assert.match(refonte, /lancerFileDirect/);
  assert.match(refonte, /interruptionMs/);
  assert.match(refonte, /},\s*60\);/);
  assert.match(refonte, /!d\.lecture \|\| !d\.echoOk/);
  assert.match(refonte, /Date\.now\(\) - \(d\.debutLecture \|\| 0\) < 160/);

  // Version et cache.
  assert.match(worker, /const VERSION = "v202"/);
  assert.match(sw, /jarvis-coquille-v87/);
  assert.match(sw, /\/flux\.js\?v=202/);
  assert.match(page, /flux\.js\?v=202/);
});
