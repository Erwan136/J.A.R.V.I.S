import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

import {
  FREEFALL_MODES,
  FREEFALL_OUTILS,
  normaliserAppelFreefall,
  freefallAction,
  freefallAgent,
  freefallExecuter,
  freefallEnLigne,
} from "../freefall.js";
import { ESPACE_OUTILS, espaceExecuter } from "../espace_serveur.js";
import { REGISTRE_OUTILS } from "../outils.js";
import worker from "../worker.js";

const ICI = import.meta.dirname;
const POCKET = path.resolve(ICI, "..");
const RACINE = path.resolve(POCKET, "..");
const IMG = "A".repeat(400);

class Stmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.args = []; }
  bind(...a) { this.args = a; return this; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.args) }; }
  async first() { return this.db.prepare(this.sql).get(...this.args) || null; }
  async run() {
    const r = this.db.prepare(this.sql).run(...this.args);
    return { success: true, meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
  }
}
class D1 {
  constructor() { this.db = new DatabaseSync(":memory:"); }
  prepare(sql) { return new Stmt(this.db, sql); }
  async batch(liste) {
    const out = [];
    for (const s of liste || []) out.push(await s.run());
    return out;
  }
}
class D1Souple {
  constructor() { this.db = new DatabaseSync(":memory:"); }
  prepare(sql) {
    const reel = /CREATE TABLE|freefall_|reglages/i.test(sql);
    const db = this.db;
    const p = {
      args: [],
      bind(...a) { p.args = a; return p; },
      async all() {
        if (!reel) return { results: [] };
        try { return { results: db.prepare(sql).all(...p.args) }; } catch (e) { return { results: [] }; }
      },
      async first() {
        if (!reel) return null;
        try { return db.prepare(sql).get(...p.args) || null; } catch (e) { return null; }
      },
      async run() {
        if (!reel) return { success: true, meta: {} };
        try {
          const r = db.prepare(sql).run(...p.args);
          return { success: true, meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
        } catch (e) { return { success: true, meta: {} }; }
      },
    };
    return p;
  }
  async batch(liste) {
    const out = [];
    for (const s of liste || []) out.push(await s.run());
    return out;
  }
}
function neuf() { return { env: { DB: new D1() } }; }
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test("v201 : Freefall déclare ses modes, ses outils et normalise les appels", () => {
  assert.deepEqual(FREEFALL_MODES, ["dry-run", "background", "drive", "guide"]);
  assert.equal(FREEFALL_OUTILS.length, 12);
  for (const nom of ["freefall_observe", "freefall_run_task", "freefall_task_status", "freefall_tasks",
    "freefall_act", "freefall_decide", "freefall_point", "freefall_stop", "freefall_set_mode"]) {
    assert.ok(FREEFALL_OUTILS.some((o) => o.nom === nom), nom);
  }
  assert.equal(normaliserAppelFreefall({}).outil, "freefall_diagnostic");
  assert.deepEqual(normaliserAppelFreefall({ action: "tache", texte: "Ouvre Safari", mode: "GUIDE" }),
    { outil: "freefall_run_task", args: { text: "Ouvre Safari", mode: "guide" } });
  assert.deepEqual(normaliserAppelFreefall({ action: "voir" }), { outil: "freefall_observe", args: {} });
  assert.deepEqual(normaliserAppelFreefall({ action: "agir", lignes: "click 10 20\n\ntype \"Bonjour\"\n" }),
    { outil: "freefall_act", args: { lines: ["click 10 20", 'type "Bonjour"'] } });
  assert.deepEqual(normaliserAppelFreefall({ outil: "freefall_decide", args: { questions: [
    { name: "bouton", kind: "predicate", instructions: "Le bouton Envoyer est-il visible ?" },
    { kind: "choice", instructions: "Quel onglet ?", options: ["A", "B"] },
    { name: "score", kind: "score", instructions: "Note la lisibilité", levels: 5 },
  ] } }), { outil: "freefall_decide", args: { questions: [
    { name: "bouton", kind: "predicate", instructions: "Le bouton Envoyer est-il visible ?" },
    { name: "q2", kind: "choice", instructions: "Quel onglet ?", options: ["A", "B"] },
    { name: "score", kind: "score", instructions: "Note la lisibilité", levels: 5 },
  ] } });
  assert.deepEqual(normaliserAppelFreefall({ action: "pointer", instruction: "Clique sur OK" }),
    { outil: "freefall_point", args: { instruction: "Clique sur OK" } });
  assert.deepEqual(normaliserAppelFreefall({ action: "mode", mode: "drive" }),
    { outil: "freefall_set_mode", args: { mode: "drive" } });
  assert.deepEqual(normaliserAppelFreefall({ action: "statut", id: 12 }),
    { outil: "freefall_task_status", args: { id: 12 } });
  assert.deepEqual(normaliserAppelFreefall({ action: "stop" }), { outil: "freefall_stop", args: {} });
  assert.deepEqual(normaliserAppelFreefall({ action: "capacites" }), { outil: "freefall_capacites", args: {} });
  assert.deepEqual(normaliserAppelFreefall({ action: "modeles" }), { outil: "freefall_modeles", args: {} });

  assert.throws(() => normaliserAppelFreefall({ action: "inconnu" }), /inconnu/);
  assert.throws(() => normaliserAppelFreefall({ action: "tache", texte: "x" }), /2 caractères/);
  assert.throws(() => normaliserAppelFreefall({ action: "tache", texte: "Ok", mode: "turbo" }), /mode invalide/);
  assert.throws(() => normaliserAppelFreefall({ action: "agir", lignes: "  " }), /aucune commande/);
  assert.throws(() => normaliserAppelFreefall({ action: "agir", lignes: Array.from({ length: 31 }, () => "wait 1") }), /30 commandes/);
  assert.throws(() => normaliserAppelFreefall({ action: "decider", questions: [] }), /liste vide/);
  assert.throws(() => normaliserAppelFreefall({ action: "decider", questions: [{ kind: "autre", instructions: "?" }] }), /kind/);
  assert.throws(() => normaliserAppelFreefall({ action: "decider", questions: [{ instructions: "?" }].map((q) => ({ ...q, levels: 11 })) }), /levels/);
  assert.throws(() => normaliserAppelFreefall({ action: "pointer", instruction: "" }), /pointeur/);
  assert.throws(() => normaliserAppelFreefall({ action: "mode", mode: "xx" }), /mode invalide/);
  assert.throws(() => normaliserAppelFreefall({ action: "statut", id: "abc" }), /identifiant/);

  // L'outil est déclaré dans l'espace, dans le registre des risques et dans le worker.
  const outil = ESPACE_OUTILS.find((o) => o.name === "freefall");
  assert.ok(outil, "outil freefall déclaré pour le chat");
  assert.deepEqual(outil.parameters.properties.action.enum,
    ["tache", "voir", "taches", "statut", "agir", "decider", "pointer", "stop", "mode", "etat", "capacites", "modeles"]);
  assert.equal(REGISTRE_OUTILS.freefall.risque, "sensible");
  assert.match(REGISTRE_OUTILS.freefall.description, /Freefall/);
});

test("v201 : Freefall tourne de bout en bout dans D1 (appel, poll, resultat, capture)", async () => {
  const c = neuf();
  assert.equal((await freefallEnLigne(c)).en_ligne, false);
  let etat = await freefallAction(c, { op: "etat" });
  assert.equal(etat.ok, true);
  assert.equal(etat.agent_en_ligne, false);
  assert.equal(etat.modes.length, 4);
  assert.deepEqual(etat.journal, []);
  assert.equal(etat.dernier, null);

  // Le PC n'est pas joignable : l'outil de chat le dit sans attendre.
  const hors = await freefallExecuter(c, { action: "diagnostic" });
  assert.match(hors, /pas joignable/);
  assert.match(hors, /Freefall-PC\.cmd/);
  assert.match(await freefallExecuter(c, { action: "nimporte" }), /outil Freefall inconnu/);

  // Appel depuis la page /freefall.
  const cree = await freefallAction(c, { op: "appel", action: "tache", texte: "Ouvre Safari", mode: "guide" });
  assert.equal(cree.ok, true);
  assert.equal(cree.outil, "freefall_run_task");
  assert.deepEqual(cree.args, { text: "Ouvre Safari", mode: "guide" });
  assert.ok(cree.id > 0);

  // Le pont PC interroge, prend la commande, puis renvoie le resultat avec image.
  let poll = await freefallAgent(c, { action: "poll", infos: { version: "0.3.0", mode: "guide", plateforme: "darwin", mcp: true, cli: true, provider: "openai", outils: ["freefall_observe"] } });
  assert.equal(poll.commande.id, cree.id);
  assert.equal(poll.commande.outil, "freefall_run_task");
  assert.deepEqual(poll.commande.args, { text: "Ouvre Safari", mode: "guide" });
  poll = await freefallAgent(c, { action: "poll" });
  assert.equal(poll.commande, null, "la commande n'est prise qu'une fois");
  const res = await freefallAgent(c, { action: "resultat", id: cree.id, resultat: { ok: true, texte: "Tâche lancée", donnees: { task_id: 3 }, image: IMG, mime: "image/jpeg" } });
  assert.equal(res.ok, true);

  etat = await freefallAction(c, { op: "etat" });
  assert.equal(etat.agent_en_ligne, true);
  assert.equal(etat.infos.version, "0.3.0");
  assert.equal(etat.infos.mode, "guide");
  assert.equal(etat.infos.plateforme, "darwin");
  assert.equal(etat.ecran_version, 1);
  assert.equal(etat.dernier.id, cree.id);
  assert.equal(etat.dernier.statut, "fait");
  assert.equal(etat.dernier.resultat.texte, "Tâche lancée");
  assert.equal(etat.dernier.resultat.ecran, true);
  assert.equal(etat.dernier.resultat.image, undefined, "l'image est stockee a part, pas dans le journal");

  const ecran = await freefallAction(c, { op: "ecran" });
  assert.equal(ecran.version, 1);
  assert.equal(ecran.image, IMG);
  assert.equal(ecran.mime, "image/jpeg");
  assert.equal(ecran.meta.outil, "freefall_run_task");
  assert.match(ecran.meta.texte, /Tâche lancée/);

  const lu = await freefallAction(c, { op: "resultat", id: cree.id });
  assert.equal(lu.appel.resultat.donnees.task_id, 3);
  await assert.rejects(() => freefallAction(c, { op: "resultat", id: 9999 }), /introuvable/);
  await assert.rejects(() => freefallAction(c, { op: "inconnue" }), /inconnue/);

  // Erreur renvoyee par Freefall : statut erreur et message lisible via l'outil.
  const stop = await freefallAction(c, { op: "stop" });
  assert.equal(stop.outil, "freefall_stop");
  poll = await freefallAgent(c, { action: "poll" });
  assert.equal(poll.commande.id, stop.id);
  await freefallAgent(c, { action: "resultat", id: stop.id, resultat: { ok: false, erreur: "garde-fou : confirmation requise", image: "data:image/png;base64," + "B".repeat(400), mime: "image/png" } });
  const apres = await freefallAction(c, { op: "resultat", id: stop.id });
  assert.equal(apres.appel.statut, "erreur");
  assert.match(apres.appel.erreur, /garde-fou/);
  assert.equal(apres.appel.resultat.ecran, true);
  assert.equal(apres.appel.resultat.mime, "image/png");
  const e2 = await freefallAction(c, { op: "ecran" });
  assert.equal(e2.version, 2, "une deuxieme capture incremente la version");
  assert.equal(e2.mime, "image/png");
  assert.equal(e2.image, "B".repeat(400));

  // freefallExecuter attend le resultat du PC (reponse simulee en parallele).
  let txt = "";
  const attente = freefallExecuter(c, { action: "statut", id: 7 }).then((t) => { txt = t; });
  for (let i = 0; i < 30; i++) {
    const p = await freefallAgent(c, { action: "poll" });
    if (p.commande) {
      assert.equal(p.commande.outil, "freefall_task_status");
      assert.deepEqual(p.commande.args, { id: 7 });
      await freefallAgent(c, { action: "resultat", id: p.commande.id, resultat: { ok: true, texte: "Terminée", donnees: { statut: "done" } } });
      break;
    }
    await pause(30);
  }
  await attente;
  assert.match(txt, /État de la tâche Freefall/);
  assert.match(txt, /Terminée/);
  assert.match(txt, /"statut":"done"/);
});

test("v201 : outil freefall, routes du worker et flux lancent Freefall", async () => {
  const db = new D1Souple();
  const env = { DB: db, GEMINI_API_KEY: "gem", SERPER_API_KEY: "s", APP_TOKEN: "jeton-test" };
  const partage = { env, jetonGoogle: async () => null, jetonGoogle2: async () => null };

  // Hors ligne : l'outil de l'espace explique quoi faire.
  const outil = await espaceExecuter(partage, "freefall", { action: "diagnostic" });
  assert.match(outil, /pas joignable/);
  assert.match(outil, /Freefall-PC\.cmd/);
  assert.match(await espaceExecuter(partage, "freefall", { action: "zzz" }), /inconnu/);

  // POST /freefall : session ou cle machine obligatoire.
  const sans = await worker.fetch(new Request("https://jarvis.test/freefall", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: '{"op":"etat"}',
  }), env, {});
  assert.equal(sans.status, 401);
  const etatRoute = await worker.fetch(new Request("https://jarvis.test/freefall", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
    body: JSON.stringify({ op: "etat" }),
  }), env, {});
  assert.equal(etatRoute.status, 200);
  const etatJson = await etatRoute.json();
  assert.equal(etatJson.ok, true);
  assert.equal(etatJson.agent_en_ligne, false);

  // GET /freefall sans session : renvoie vers la connexion.
  const getSans = await worker.fetch(new Request("https://jarvis.test/freefall", {
    headers: { Accept: "text/html" },
  }), { DB: db, ASSETS: { fetch: async () => new Response("<html>freefall</html>", { status: 200 }) } }, {});
  assert.equal(getSans.status, 302);
  assert.match(getSans.headers.get("Location"), /\/connexion\?suite=%2Ffreefall/);

  // POST /freefall/agent : cle machine obligatoire.
  const agentSans = await worker.fetch(new Request("https://jarvis.test/freefall/agent", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  }), env, {});
  assert.equal(agentSans.status, 401);
  const agentOk = await worker.fetch(new Request("https://jarvis.test/freefall/agent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
    body: JSON.stringify({ action: "infos", infos: { version: "0.3.0", mode: "background", plateforme: "win32" } }),
  }), env, {});
  assert.equal(agentOk.status, 200);
  assert.equal((await agentOk.json()).ok, true);
  assert.equal((await freefallAction(partage, { op: "etat" })).infos.mode, "background");

  // Les deux fichiers PC de Freefall se telechargent sans session.
  const assets = { fetch: async () => new Response("ok", { status: 200 }) };
  for (const chemin of ["/freefall-pc.py", "/Freefall-PC.cmd"]) {
    const r = await worker.fetch(new Request("https://jarvis.test" + chemin), { DB: db, ASSETS: assets }, {});
    assert.equal(r.status, 200, chemin);
  }

  // Le chat appelle l'outil freefall : le worker attend le PC, puis signale freefall:true au flux.
  const original = globalThis.fetch;
  let fluxAppels = 0;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    vus.push({ url: u, body: String((init && init.body) || "") });
    if (u.includes(":streamGenerateContent")) {
      fluxAppels++;
      const parts = fluxAppels === 1
        ? [{ functionCall: { name: "freefall", args: { action: "tache", texte: "Range mon bureau", mode: "dry-run" } } }]
        : [{ text: "Je regarde l'écran avec Freefall, Monsieur." }];
      const sse = "data: " + JSON.stringify({ candidates: [{ content: { parts } }] }) + "\n\n";
      return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const flux = await worker.fetch(new Request("https://jarvis.test/ask?fmt=flux", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ text: "Range mon bureau", mode: "fluide" }),
    }), env, { waitUntil: () => {} });
    assert.equal(flux.status, 200);
    const lecteur = flux.body.getReader();
    const decoder = new TextDecoder();
    let brut = "";
    const pompe = (async () => {
      for (;;) {
        const { done, value } = await lecteur.read();
        if (done) break;
        brut += decoder.decode(value, { stream: true });
        const p = await freefallAgent(partage, { action: "poll" });
        if (p.commande) {
          assert.equal(p.commande.outil, "freefall_run_task");
          assert.deepEqual(p.commande.args, { text: "Range mon bureau", mode: "dry-run" });
          await freefallAgent(partage, { action: "resultat", id: p.commande.id, resultat: { ok: true, texte: "Tâche lancée", image: IMG, mime: "image/jpeg" } });
        }
      }
    })();
    await pompe;
    assert.match(brut, /"fin":true/);
    assert.match(brut, /"freefall":true/);
    assert.equal(fluxAppels, 2);
    assert.ok(vus.some((v) => v.url.includes(":streamGenerateContent")));
    const derniere = await db.db.prepare("SELECT * FROM freefall_appels ORDER BY id DESC LIMIT 1").get();
    assert.equal(derniere.outil, "freefall_run_task");
    assert.equal(derniere.statut, "fait");
  } finally {
    globalThis.fetch = original;
  }
});

test("v201 : pont PC Freefall, lanceurs Windows et pages sont coherents", () => {
  const py = path.join(RACINE, "freefall_pc.py");
  const pub = path.join(POCKET, "public", "freefall-pc.py");
  assert.equal(fs.readFileSync(pub, "utf8"), fs.readFileSync(py, "utf8"), "la copie publique est identique");
  const compile = spawnSync("python3", ["-m", "py_compile", py], { encoding: "utf8" });
  assert.equal(compile.status, 0, compile.stderr || "py_compile");

  const script = `
import importlib.util, json
spec = importlib.util.spec_from_file_location("freefall_pc", ${JSON.stringify(py)})
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
rep = {"jsonrpc":"2.0","id":3,"result":{"content":[
  {"type":"text","text":"{\\"mode\\":\\"drive\\",\\"tasks\\":[]}"},
  {"type":"image","data":"${"A".repeat(60)}","mimeType":"image/jpeg"}
]}}
sse = "event: message\\ndata: " + json.dumps({"jsonrpc":"2.0","method":"notifications/progress"}) + "\\n\\ndata: " + json.dumps(rep) + "\\n\\n"
brut = m.extraire_reponse_mcp(json.dumps(rep), "application/json")
depuis_sse = m.extraire_reponse_mcp(sse, "text/event-stream")
normal = m.normaliser_resultat_mcp(rep["result"])
err = m.normaliser_resultat_mcp({"isError": True, "content": [{"type":"text","text":"garde-fou"}]})
out = {
  "id_json": brut["id"],
  "id_sse": depuis_sse["id"],
  "normal": normal,
  "err": err,
  "url": m.url_sans_secret("http://127.0.0.1:8766/mcp?token=secret"),
  "vide": m.extraire_reponse_mcp("", ""),
  "principal": callable(getattr(m, "principal", None)),
}
print(json.dumps(out))
`;
  const r = spawnSync("python3", ["-c", script], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || "python");
  const d = JSON.parse(r.stdout.trim().split("\n").pop());
  assert.equal(d.id_json, 3);
  assert.equal(d.id_sse, 3);
  assert.equal(d.normal.ok, true);
  assert.equal(d.normal.donnees.mode, "drive");
  assert.equal(d.normal.image.length, 60);
  assert.equal(d.normal.mime, "image/jpeg");
  assert.equal(d.err.ok, false);
  assert.match(d.err.erreur, /garde-fou/);
  assert.ok(!d.url.includes("secret"), "l'URL loguee ne divulgue pas le jeton");
  assert.equal(d.vide, null);
  assert.equal(d.principal, true);

  const source = fs.readFileSync(py, "utf8");
  assert.match(source, /FREEFALL_MCP_TOKEN/);
  assert.match(source, /freefall mcp --http/);
  assert.match(source, /\/freefall\/agent/);
  assert.match(source, /FREEFALL_AUTO_MCP/);
  assert.match(source, /text\/event-stream/);

  for (const rel of ["Freefall-PC.cmd", path.join("pocket", "public", "Freefall-PC.cmd")]) {
    const cmd = fs.readFileSync(path.join(RACINE, rel), "utf8");
    assert.match(cmd, /freefall-pc\.py/);
    assert.match(cmd, /freefall_pc\.py/);
    assert.match(cmd, /--boucle/);
    assert.ok(cmd.includes("\r\n"), "le lanceur Windows est en CRLF");
  }
  const cmdPub = fs.readFileSync(path.join(POCKET, "public", "Freefall-PC.cmd"));
  const cmdRacine = fs.readFileSync(path.join(RACINE, "Freefall-PC.cmd"));
  assert.equal(cmdPub.toString("utf8"), cmdRacine.toString("utf8"), "les deux lanceurs sont identiques");

  const html = fs.readFileSync(path.join(POCKET, "public", "freefall.html"), "utf8");
  assert.match(html, /freefall\.css\?v=201/);
  assert.match(html, /freefall\.js\?v=201/);
  assert.match(html, /Freefall-PC\.cmd/);
  assert.match(html, /freefall-pc\.py/);
  const front = fs.readFileSync(path.join(POCKET, "public", "freefall.js"), "utf8");
  assert.match(front, /actionEnCours/);
  assert.doesNotMatch(front, /actionEnCours \+= 1;\s*\n\s*appeler\(/);
  const page = fs.readFileSync(path.join(POCKET, "public", "index.html"), "utf8");
  assert.match(page, /data-pilote="freefall"/);
  assert.match(page, /o\.fin && o\.freefall/);
  assert.match(page, /location\.href = "\/freefall"/);
  const sw = fs.readFileSync(path.join(POCKET, "public", "sw.js"), "utf8");
  assert.match(sw, /jarvis-coquille-v86/);
  assert.match(sw, /\/freefall\.js\?v=201/);
  assert.match(sw, /\/freefall\.css\?v=201/);
  const workerSrc = fs.readFileSync(path.join(POCKET, "worker.js"), "utf8");
  assert.match(workerSrc, /freefall: freefallLancee/);
  assert.match(workerSrc, /\/freefall\/agent/);
  assert.match(workerSrc, /const VERSION = "v201"/);
  assert.doesNotMatch(workerSrc, /import \{[^}]*freefallExecuter/ , "un seul executeur : espaceExecuter");

  // Page : statut de tache, fournisseur/decideur, questions multiples ; pas de telechargement d'image a chaque tour.
  assert.match(html, /id="ff-statut"/);
  assert.match(html, /id="ff-statut-id"/);
  assert.match(html, /id="ff-provider"/);
  assert.match(html, /id="ff-decideur"/);
  assert.match(html, /id="ff-dec-json"/);
  assert.match(front, /freefall_task_status/);
  assert.doesNotMatch(front, /if \(r\.ecran\) chargerEcran\(false\)/);
  assert.match(front, /questions: questions/);
  const espaceSrc = fs.readFileSync(path.join(POCKET, "espace_serveur.js"), "utf8");
  assert.match(espaceSrc, /provider: \{ type: "STRING"/);
  assert.match(espaceSrc, /decider: \{ type: "STRING"/);
});

test("v201 : le pont MCP HTTP se reconnecte apres un arret du serveur sans rejouer les actions", () => {
  const py = path.join(RACINE, "freefall_pc.py");
  const script = `
import importlib.util, json, os, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
spec = importlib.util.spec_from_file_location("freefall_pc", ${JSON.stringify(py)})
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
appels = []
class H(BaseHTTPRequestHandler):
    panne_act = False
    def log_message(self, *a):
        pass
    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        try:
            charge = json.loads(self.rfile.read(n).decode("utf-8"))
        except Exception:
            charge = {}
        meth = charge.get("method")
        if meth == "notifications/initialized":
            self.send_response(202); self.end_headers(); return
        if meth == "initialize":
            res = {"protocolVersion": "2025-03-26", "capabilities": {}, "serverInfo": {"name": "faux", "version": "1"}}
            out = {"jsonrpc": "2.0", "id": charge.get("id"), "result": res}
        elif meth == "tools/list":
            out = {"jsonrpc": "2.0", "id": charge.get("id"), "result": {"tools": [{"name": "freefall_tasks"}, {"name": "freefall_observe"}, {"name": "freefall_act"}]}}
        elif meth == "tools/call":
            nom = (charge.get("params") or {}).get("name")
            appels.append(nom)
            if nom == "freefall_act" and H.panne_act:
                H.panne_act = False
                self.close_connection = True
                try:
                    self.connection.close()
                except Exception:
                    pass
                return
            out = {"jsonrpc": "2.0", "id": charge.get("id"), "result": {"content": [{"type": "text", "text": json.dumps({"ok": True, "outil": nom})}]}}
        else:
            out = {"jsonrpc": "2.0", "id": charge.get("id"), "error": {"message": "inconnu"}}
        corps = json.dumps(out).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)
def demarrer(port=0):
    srv = ThreadingHTTPServer(("127.0.0.1", port), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv
srv = demarrer()
port = srv.server_address[1]
os.environ["FREEFALL_MCP_URL"] = "http://127.0.0.1:" + str(port) + "/mcp"
os.environ["FREEFALL_MCP_TOKEN"] = "t" * 40
os.environ["FREEFALL_AUTO_MCP"] = "0"
os.environ["FREEFALL_BIN"] = ""
client = m.McpFreefall()
r1 = client.appel_outil("freefall_tasks", {})
t1 = client.transport
srv.shutdown(); srv.server_close()
err_panne = ""
try:
    client.appel_outil("freefall_tasks", {})
except Exception as e:
    err_panne = type(e).__name__ + ":" + str(e)
srv2 = demarrer(port)
time.sleep(0.15)
r2 = client.appel_outil("freefall_tasks", {})
t2 = client.transport
H.panne_act = True
err_act = ""
try:
    client.appel_outil("freefall_act", {"lines": ["wait 10"]})
except Exception as e:
    err_act = type(e).__name__ + ":" + str(e)
r3 = client.appel_outil("freefall_tasks", {})
srv2.shutdown(); srv2.server_close()
out = {
  "ok1": r1.get("ok"), "ok2": r2.get("ok"), "ok3": r3.get("ok"),
  "t1": t1, "t2": t2, "transport": client.transport,
  "down": err_panne,
  "act_appels": appels.count("freefall_act"),
  "tasks": appels.count("freefall_tasks"),
  "err_act": err_act,
}
print(json.dumps(out))
`;
  const r = spawnSync("python3", ["-c", script], { encoding: "utf8", timeout: 30000 });
  assert.equal(r.status, 0, r.stderr || "python");
  const d = JSON.parse(r.stdout.trim().split("\n").pop());
  assert.equal(d.ok1, true);
  assert.equal(d.t1, "http");
  assert.match(d.down, /ConnectionError/);
  assert.equal(d.ok2, true, "reconnexion HTTP apres redemarrage du serveur MCP");
  assert.equal(d.t2, "http");
  assert.equal(d.transport, "http");
  assert.equal(d.ok3, true, "les appels suivants marchent apres la reconnexion");
  assert.equal(d.act_appels, 1, "une commande qui agit n'est jamais rejouee automatiquement");
  assert.match(d.err_act, /ConnectionError/);
  assert.match(d.err_act, /relance la demande/);
  assert.equal(d.tasks, 3);
});
