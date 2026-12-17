import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

import {
  SKYDIVE_CONSIGNE,
  analyserDecisionSkydive,
  validerActionsSkydive,
  normaliserRaccourciSkydive,
  resumeActionsSkydive,
  skydiveAction,
  skydiveAgent,
  skydivePreparer,
} from "../skydive.js";
import { espaceExecuter } from "../espace_serveur.js";
import worker from "../worker.js";

const ICI = import.meta.dirname;
const POCKET = path.resolve(ICI, "..");
const RACINE = path.resolve(POCKET, "..");
const FRAME = "A".repeat(2000);

/* Petit D1 de bureau : SQLite en memoire, meme surface que Cloudflare D1. */
class Stmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.args = []; }
  bind(...a) { this.args = a; return this; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.args) }; }
  async first() { return this.db.prepare(this.sql).get(...this.args) || null; }
  async run() {
    const r = this.db.prepare(this.sql).run(...this.args);
    return { meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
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

/* D1 souple pour les routes du worker : les tables Skydive sont reelles,
   le reste (fil, traces, memoire) repond comme une base vide. */
class D1Souple {
  constructor() { this.db = new DatabaseSync(":memory:"); }
  prepare(sql) {
    const reel = /CREATE TABLE|skydive_sessions|reglages/i.test(sql);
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

function neuf() {
  return { env: { DB: new D1() } };
}

test("v195 : Skydive valide les actions du modèle et borne les coordonnées", () => {
  assert.match(SKYDIVE_CONSIGNE, /mode Skydive/);
  assert.match(SKYDIVE_CONSIGNE, /0 à 1000/);
  assert.match(SKYDIVE_CONSIGNE, /"sensible" : true/);
  assert.match(SKYDIVE_CONSIGNE, /"fini" : true/);

  const brut = "```json\n" + JSON.stringify({
    dis: "Je clique dans le champ.",
    actions: [
      { type: "clic", x: 1200, y: -20, bouton: "double" },
      { type: "taper", texte: "Bonjour" },
      { type: "raccourci", nom: "win+r" },
      { type: "raccourci", nom: "Ctrl+Maj+S" },
      { type: "touche", nom: "Entrée" },
      { type: "defiler", sens: "bas", quantite: 99 },
      { type: "ouvrir", quoi: "app", cible: "powershell" },
      { type: "ouvrir", quoi: "url", cible: "https://example.com" },
      { type: "inconnu" },
    ],
    fini: false,
  }) + "\n```";
  const d = analyserDecisionSkydive(brut);
  assert.equal(d.dis, "Je clique dans le champ.");
  assert.equal(d.fini, false);
  assert.equal(d.actions.length, 6, "six actions valides au maximum");
  assert.deepEqual(d.actions[0], { type: "clic", x: 1000, y: 0, bouton: "double" });
  assert.deepEqual(d.actions[1], { type: "taper", texte: "Bonjour" });
  assert.deepEqual(d.actions[2], { type: "raccourci", nom: "ctrl+shift+s" });
  assert.deepEqual(d.actions[3], { type: "touche", nom: "entree" });
  assert.deepEqual(d.actions[4], { type: "defiler", x: 500, y: 500, sens: "bas", quantite: 10 });
  assert.deepEqual(d.actions[5], { type: "ouvrir", quoi: "url", cible: "https://example.com" });

  const ann = analyserDecisionSkydive(JSON.stringify({
    dis: "C'est ici.",
    actions: [{
      type: "annoter",
      formes: [
        { type: "cercle", x: 500, y: 500, r: 999 },
        { type: "texte", x: 10, y: 10, texte: "Clique ici", couleur: "rouge" },
        { type: "rectangle", x: 10, y: 10, w: 100, h: 50 },
        { type: "trait", x1: 0, y1: 0, x2: 1000, y2: 1000 },
        { type: "cercle" },
      ],
    }],
  }));
  assert.equal(ann.actions[0].formes.length, 4);
  assert.equal(ann.actions[0].formes[0].r, 160);
  assert.equal(ann.actions[0].formes[1].couleur, "rouge");
  assert.deepEqual(ann.actions[0].formes[2], { type: "rectangle", x: 10, y: 10, x2: 110, y2: 60, couleur: "or" });

  const q = analyserDecisionSkydive('{"dis":"Quel dossier ?","question":true,"actions":[]}');
  assert.equal(q.question, true);
  assert.equal(q.questionTexte, "");
  assert.equal(q.actions.length, 0);
  const f = analyserDecisionSkydive('{"dis":"","fini":true,"reponse":"Ton bureau est rangé."}');
  assert.equal(f.fini, true);
  assert.equal(f.reponse, "Ton bureau est rangé.");
  assert.equal(analyserDecisionSkydive("je ne sais pas").erreur, "json");
  assert.equal(analyserDecisionSkydive("").erreur, "vide");
  assert.equal(validerActionsSkydive("pas une liste").length, 0);

  assert.equal(normaliserRaccourciSkydive("win+r"), "");
  assert.equal(normaliserRaccourciSkydive("ctrl+alt+supprimer"), "");
  assert.equal(normaliserRaccourciSkydive("alt+f4"), "alt+f4");
  assert.equal(normaliserRaccourciSkydive("Ctrl + C"), "ctrl+c");
  assert.equal(normaliserRaccourciSkydive("alt+tab"), "alt+tabulation");
  assert.match(resumeActionsSkydive(d.actions), /double-clic\(1000,0\)/);
  assert.match(resumeActionsSkydive(d.actions), /taper « Bonjour »/);
});

test("v195 : session Skydive complète — démarrage, capture, décision, fin", async () => {
  const c = neuf();
  const avant = await skydiveAction(c, { op: "etat" });
  assert.equal(avant.agent_en_ligne, false);
  assert.equal(avant.session, null);
  assert.equal((await skydivePreparer(c)) === undefined, true);

  const dem = await skydiveAction(c, { op: "demarrer", objectif: "Range mon bureau", vitesse: "rapide" });
  assert.equal(dem.session.statut, "active");
  assert.equal(dem.session.vitesse, "rapide");
  assert.equal(dem.session.objectif, "Range mon bureau");

  // Ronde inactive : rien à faire, aucune capture demandée.
  const attente = await skydiveAgent(c, { pret: false }, {});
  assert.equal(attente.statut, "active");
  assert.equal(attente.besoin_frame, true);
  assert.equal(attente.actions, undefined);

  const etat1 = await skydiveAction(c, { op: "etat" });
  assert.equal(etat1.agent_en_ligne, true, "le battement de coeur de l'agent est vu");

  const vus = [];
  const modele = async (corps) => {
    vus.push(corps);
    return JSON.stringify({ dis: "Je regarde le bureau.", actions: [{ type: "clic", x: 400, y: 500 }], fini: false });
  };
  const r1 = await skydiveAgent(c, { pret: true, frame: FRAME, img_w: 1280, img_h: 720, ecran_w: 1920, ecran_h: 1080 }, { appelModele: modele });
  assert.equal(r1.statut, "active");
  assert.equal(r1.actions.length, 1);
  assert.equal(r1.dis, "Je regarde le bureau.");
  assert.equal(vus.length, 1);
  assert.match(vus[0].systemInstruction.parts[0].text, /mode Skydive/);
  assert.match(vus[0].contents[0].parts[0].text, /Range mon bureau/);
  assert.match(vus[0].contents[0].parts[0].text, /1920x1080/);
  assert.deepEqual(vus[0].contents[0].parts[1].inline_data, { mime_type: "image/jpeg", data: FRAME });
  assert.equal(vus[0].generationConfig.responseMimeType, "application/json");
  assert.equal(vus[0].generationConfig.thinkingConfig.thinkingLevel, "low");

  const etat2 = await skydiveAction(c, { op: "etat" });
  assert.equal(etat2.session.statut, "active");
  assert.equal(etat2.session.etapes, 1);
  assert.equal(etat2.session.frame_version, 1);
  assert.equal(etat2.session.ecran_w, 1920);
  assert.ok(etat2.session.journal.some((m) => m.qui === "jarvis" && m.texte === "Je regarde le bureau."));

  const fr = await skydiveAction(c, { op: "frame", id: dem.id });
  assert.equal(fr.frame, FRAME);
  assert.equal(fr.ecran_w, 1920);
  assert.equal(fr.img_w, 1280);

  vus.length = 0;
  const r2 = await skydiveAgent(c, {
    pret: true, frame: FRAME, img_w: 1280, img_h: 720, ecran_w: 1920, ecran_h: 1080,
    retour: [{ i: 0, type: "clic", ok: false, erreur: "refus" }],
  }, {
    appelModele: async (corps) => {
      vus.push(corps);
      return JSON.stringify({ dis: "C'est rangé.", fini: true, reponse: "Ton bureau est rangé." });
    },
  });
  assert.equal(r2.statut, "termine");
  assert.equal(r2.reponse, "Ton bureau est rangé.");
  assert.match(vus[0].contents[0].parts[0].text, /Échec d'une action/);
  assert.match(vus[0].contents[0].parts[0].text, /clic : refus/);

  const etat3 = await skydiveAction(c, { op: "etat" });
  assert.equal(etat3.session.statut, "termine");
  assert.equal(etat3.session.dis, "Ton bureau est rangé.");
  const fr2 = await skydiveAction(c, { op: "frame", id: dem.id });
  assert.equal(fr2.frame, "", "l'image est effacée à la fin");
  const vide = await skydiveAgent(c, { pret: false }, {});
  assert.equal(vide.vide, true);
});

test("v195 : une action sensible attend la confirmation puis s'exécute", async () => {
  const c = neuf();
  await skydiveAction(c, { op: "demarrer", objectif: "Envoie le mail à Paul" });
  let appels = 0;
  const decision = async () => {
    appels++;
    return JSON.stringify({
      dis: "Je vais envoyer le mail à Paul.",
      sensible: true,
      actions: [{ type: "clic", x: 900, y: 950 }, { type: "taper", texte: "Bonjour Paul" }],
    });
  };
  const r = await skydiveAgent(c, { pret: true, frame: FRAME }, { appelModele: decision });
  assert.equal(r.statut, "confirme");
  assert.equal(r.actions.length, 2);
  assert.equal(appels, 1);

  // L'agent redemande : toujours en attente, rien n'est exécuté.
  const att = await skydiveAgent(c, { pret: false }, { appelModele: decision });
  assert.equal(att.statut, "confirme");
  assert.equal(att.actions.length, 2);
  assert.equal(appels, 1, "le modèle n'est pas rappelé pendant la confirmation");
  const etat = await skydiveAction(c, { op: "etat" });
  assert.equal(etat.session.statut, "confirme");
  assert.equal(etat.session.actions.length, 2);

  const conf = await skydiveAction(c, { op: "confirmer" });
  assert.equal(conf.session.statut, "active");
  // L'agent récupère les actions validées sans nouveau passage chez le modèle.
  const pretes = await skydiveAgent(c, { pret: false }, { appelModele: decision });
  assert.equal(pretes.statut, "active");
  assert.equal(pretes.actions.length, 2);
  assert.equal(pretes.confirme, true);
  assert.equal(appels, 1);

  // Étape suivante : le modèle est rappelé et voit l'action confirmée dans le déroulé.
  let vu = "";
  const suite = await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async (corps) => {
      vu = corps.contents[0].parts[0].text;
      return JSON.stringify({ dis: "", fini: true, reponse: "Mail envoyé." });
    },
  });
  assert.equal(suite.statut, "termine");
  assert.match(vu, /Je vais envoyer le mail à Paul/);

  // Refus : l'action est abandonnée et le modèle en est informé.
  await skydiveAction(c, { op: "demarrer", objectif: "Supprime le dossier" });
  const r2 = await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async () => JSON.stringify({
      dis: "Je vais supprimer le dossier.", sensible: true, actions: [{ type: "raccourci", nom: "ctrl+a" }],
    }),
  });
  assert.equal(r2.statut, "confirme");
  const ref = await skydiveAction(c, { op: "refuser" });
  assert.equal(ref.session.statut, "active");
  assert.equal(ref.session.dis, "D'accord, je ne le fais pas.");
  let vu2 = "";
  const suite2 = await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async (corps) => {
      vu2 = corps.contents[0].parts[0].text;
      return JSON.stringify({ dis: "", question: true, actions: [] });
    },
  });
  assert.equal(suite2.statut, "pause");
  assert.match(vu2, /Non, ne fais pas ça/);

  // Une nouvelle consigne pendant la confirmation abandonne l'action en attente.
  await skydiveAction(c, { op: "demarrer", objectif: "Réserve un billet" });
  await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async () => JSON.stringify({
      dis: "Je vais réserver.", sensible: true, actions: [{ type: "touche", nom: "entree" }],
    }),
  });
  const d = await skydiveAction(c, { op: "dire", texte: "Plutôt demain" });
  assert.equal(d.session.statut, "active");
  assert.ok(!d.session.actions || d.session.actions.length === 0);
  assert.ok(d.session.journal.some((m) => m.qui === "moi" && m.texte === "Plutôt demain"));
});

test("v195 : question, reprise en main, arrêt d'urgence et limite d'étapes", async () => {
  const c = neuf();
  await skydiveAction(c, { op: "demarrer", objectif: "Installe-moi un dossier" });
  const q = await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async () => JSON.stringify({ dis: "Dans quel dossier ?", question: true, actions: [] }),
  });
  assert.equal(q.statut, "pause");
  assert.equal(q.question, "Dans quel dossier ?");

  // En pause, l'agent ne relance pas le modèle.
  const p = await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async () => { throw new Error("ne doit pas être appelé"); },
  });
  assert.equal(p.statut, "pause");

  const rep = await skydiveAction(c, { op: "dire", texte: "Dans Documents" });
  assert.equal(rep.session.statut, "active");
  let vu = "";
  const suite = await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async (corps) => {
      vu = corps.contents[0].parts[0].text;
      return JSON.stringify({ dis: "D'accord.", actions: [{ type: "ouvrir", quoi: "dossier", cible: "documents" }] });
    },
  });
  assert.equal(suite.statut, "active");
  assert.match(vu, /Monsieur : Dans Documents/);
  assert.match(vu, /JARVIS : Dans quel dossier \?/);

  // Reprise en main : pause immédiate.
  const pm = await skydiveAgent(c, { pret: false, prise_main: true }, {});
  assert.equal(pm.statut, "pause");
  assert.match(pm.question, /repris la main/);
  await skydiveAction(c, { op: "dire", texte: "continue" });

  // Arrêt par le bouton de la page.
  const st = await skydiveAction(c, { op: "stop" });
  assert.equal(st.session.statut, "arrete");
  const apres = await skydiveAgent(c, { pret: false }, {});
  assert.equal(apres.vide, true);

  // Arrêt local (Échap ×2 sur le PC).
  await skydiveAction(c, { op: "demarrer", objectif: "Autre chose" });
  const al = await skydiveAgent(c, { pret: false, arret_local: true }, {});
  assert.equal(al.statut, "arrete");
  const e = await skydiveAction(c, { op: "etat" });
  assert.equal(e.session.statut, "arrete");
  assert.ok(e.session.journal.some((m) => /Échap/.test(m.texte)));

  // Limite de 40 étapes : arrêt net sans nouvel appel au modèle.
  await skydiveAction(c, { op: "demarrer", objectif: "Tourne en boucle" });
  c.env.DB.db.prepare("UPDATE skydive_sessions SET etapes = 40 WHERE statut = 'active'").run();
  let appele = false;
  const lim = await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async () => { appele = true; return "{}"; },
  });
  assert.equal(lim.statut, "arrete");
  assert.match(lim.reponse, /40 étapes/);
  assert.equal(appele, false);
});

test("v195 : erreurs du modèle, capture invalide et arrêt pendant la réflexion", async () => {
  const c = neuf();
  await skydiveAction(c, { op: "demarrer", objectif: "Ouvre mes photos" });

  // Capture manquante ou trop grosse.
  let appele = false;
  const sans = await skydiveAgent(c, { pret: true, frame: "trop court" }, {
    appelModele: async () => { appele = true; return "{}"; },
  });
  assert.equal(sans.statut, "pause");
  assert.match(sans.question, /capture a échoué/);
  assert.equal(appele, false);
  await skydiveAction(c, { op: "dire", texte: "continue" });
  const enorme = await skydiveAgent(c, { pret: true, frame: "A".repeat(1100001) }, {
    appelModele: async () => { appele = true; return "{}"; },
  });
  assert.equal(enorme.statut, "pause");
  assert.equal(appele, false);
  await skydiveAction(c, { op: "dire", texte: "continue" });

  // Erreur modèle (réseau ou quota) : pause, détail journalisé, reprise possible.
  const err = await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async () => { throw new Error("quota 429"); },
  });
  assert.equal(err.statut, "pause");
  assert.match(err.question, /réfléchir/);
  const e1 = await skydiveAction(c, { op: "etat" });
  assert.ok(e1.session.journal.some((m) => /quota 429/.test(m.texte)));
  await skydiveAction(c, { op: "dire", texte: "continue" });

  // Réponse illisible.
  const bad = await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async () => "pas du json du tout",
  });
  assert.equal(bad.statut, "pause");
  assert.match(bad.question, /pas réussi à décider/);
  await skydiveAction(c, { op: "dire", texte: "continue" });

  // Arrêt pendant l'appel au modèle : aucune action n'est jouée.
  const stopAuMilieu = await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async () => {
      await skydiveAction(c, { op: "stop" });
      return JSON.stringify({ dis: "Je clique.", actions: [{ type: "clic", x: 10, y: 10 }] });
    },
  });
  assert.equal(stopAuMilieu.statut, "arrete");
  assert.equal(stopAuMilieu.vide, true);
  assert.equal(stopAuMilieu.actions, undefined);

  // Garde-fous d'API.
  await assert.rejects(() => skydiveAction(c, { op: "inconnue" }), /inconnue/);
  await assert.rejects(() => skydiveAction(c, { op: "demarrer", objectif: "" }), /dis-moi/);
  await assert.rejects(() => skydiveAction(c, { op: "confirmer" }), /rien à confirmer/);
  await skydiveAction(c, { op: "demarrer", objectif: "Test" });
  await assert.rejects(() => skydiveAgent(c, { pret: true, frame: FRAME }, {}), /modèle indisponible/);
});

test("v195 : session expirée, confirmation périmée et actions confirmées réservées une seule fois", async () => {
  const c = neuf();
  // Session sans activité pendant plus de 10 minutes : arrêtée et capture effacée.
  await skydiveAction(c, { op: "demarrer", objectif: "Reste ouvert" });
  c.env.DB.db.prepare("UPDATE skydive_sessions SET frame = 'AAAA', frame_version = 1, maj = ? WHERE statut = 'active'")
    .run(new Date(Date.now() - 11 * 60000).toISOString());
  const fr = await skydiveAction(c, { op: "frame" });
  assert.equal(fr.frame, "", "une session expirée ne montre plus d'image");
  const etat = await skydiveAction(c, { op: "etat" });
  assert.equal(etat.session.statut, "arrete");
  assert.match(etat.session.dis, /expirée/);
  const row = c.env.DB.db.prepare("SELECT frame, statut, journal FROM skydive_sessions ORDER BY id DESC LIMIT 1").get();
  assert.equal(row.frame, "");
  assert.equal(row.statut, "arrete");
  assert.match(row.journal, /expirée/);

  // Confirmation arrivée trop tard : JARVIS revérifie au lieu d'agir à l'aveugle.
  await skydiveAction(c, { op: "demarrer", objectif: "Envoie le message" });
  await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async () => JSON.stringify({ dis: "J'envoie.", sensible: true, actions: [{ type: "touche", nom: "entree" }] }),
  });
  c.env.DB.db.prepare("UPDATE skydive_sessions SET maj = ? WHERE statut = 'confirme'")
    .run(new Date(Date.now() - 3 * 60000).toISOString());
  const tard = await skydiveAction(c, { op: "confirmer" });
  assert.equal(tard.trop_tard, true);
  assert.equal(tard.session.statut, "active");
  let appele = 0;
  const r0 = await skydiveAgent(c, { pret: false }, { appelModele: async () => { appele++; return "{}"; } });
  assert.equal(r0.actions, undefined, "aucune action périmée n'est jouée");
  assert.equal(appele, 0);
  const r1 = await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async () => { appele++; return JSON.stringify({ dis: "", fini: true, reponse: "Vérifié." }); },
  });
  assert.equal(appele, 1);
  assert.equal(r1.statut, "termine");

  // Deux agents en même temps ne récupèrent qu'une fois l'action confirmée.
  await skydiveAction(c, { op: "demarrer", objectif: "Clique sur Envoyer" });
  await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async () => JSON.stringify({ dis: "Je vais cliquer.", sensible: true, actions: [{ type: "clic", x: 800, y: 900 }] }),
  });
  await skydiveAction(c, { op: "confirmer" });
  const [a, b2] = await Promise.all([
    skydiveAgent(c, { pret: false }, {}),
    skydiveAgent(c, { pret: false }, {}),
  ]);
  const jeux = [a, b2].filter((x) => Array.isArray(x.actions) && x.actions.length);
  assert.equal(jeux.length, 1, "un seul agent reçoit l'action confirmée");
  assert.equal(jeux[0].actions[0].x, 800);
  assert.ok([a, b2].some((x) => x.vide === true));

  // Une consigne envoyée juste après « Oui » annule l'action non encore jouée.
  await skydiveAction(c, { op: "demarrer", objectif: "Réserve la table" });
  await skydiveAgent(c, { pret: true, frame: FRAME }, {
    appelModele: async () => JSON.stringify({ dis: "Je réserve.", sensible: true, actions: [{ type: "clic", x: 100, y: 100 }] }),
  });
  await skydiveAction(c, { op: "confirmer" });
  await skydiveAction(c, { op: "dire", texte: "Attends, plutôt demain !" });
  const r2 = await skydiveAgent(c, { pret: false }, { appelModele: async () => { appele++; return "{}"; } });
  assert.equal(r2.actions, undefined);
  assert.equal(r2.besoin_frame, true);
  assert.equal(appele, 1, "seule l'étape précédente a appelé le modèle");
  const st = await skydiveAgent(c, { pret: false, statut_seul: true }, {});
  assert.equal(st.statut, "active");
});

test("v195 : l'outil skydive, les routes du worker et le flux lancent la session", async () => {
  const db = new D1Souple();
  const env = { DB: db, GEMINI_API_KEY: "gem", SERPER_API_KEY: "s", APP_TOKEN: "jeton-test" };
  const partage = { env, jetonGoogle: async () => null, jetonGoogle2: async () => null };

  // Outil appelé par le chat : la session est créée et le texte guide Monsieur.
  const outil = await espaceExecuter(partage, "skydive", { objectif: "Range mon bureau" });
  assert.match(outil, /Skydive est lance/);
  assert.match(outil, /pas en ligne/);
  const etat = await skydiveAction(partage, { op: "etat" });
  assert.equal(etat.session.objectif, "Range mon bureau");
  assert.equal(etat.session.statut, "active");
  const outilVide = await espaceExecuter(partage, "skydive", { objectif: "  " });
  assert.match(outilVide, /objectif vide/);

  // POST /skydive : session ou clé machine obligatoire.
  const sans = await worker.fetch(new Request("https://jarvis.test/skydive", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: '{"op":"etat"}',
  }), env, {});
  assert.equal(sans.status, 401);
  const etatRoute = await worker.fetch(new Request("https://jarvis.test/skydive", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
    body: JSON.stringify({ op: "etat" }),
  }), env, {});
  assert.equal(etatRoute.status, 200);
  assert.equal((await etatRoute.json()).session.objectif, "Range mon bureau");

  // GET /skydive sans session : renvoie vers la connexion.
  const getSans = await worker.fetch(new Request("https://jarvis.test/skydive", {
    headers: { Accept: "text/html" },
  }), { DB: db, ASSETS: { fetch: async () => new Response("<html>skydive</html>", { status: 200 }) } }, {});
  assert.equal(getSans.status, 302);
  assert.match(getSans.headers.get("Location"), /\/connexion\?suite=%2Fskydive/);

  // POST /skydive/agent : clé machine obligatoire.
  const agentSans = await worker.fetch(new Request("https://jarvis.test/skydive/agent", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  }), env, {});
  assert.equal(agentSans.status, 401);

  // Les deux fichiers Windows de Skydive se téléchargent sans session.
  const assets = { fetch: async () => new Response("ok", { status: 200 }) };
  for (const chemin of ["/skydive-pc.py", "/Skydive-PC.cmd"]) {
    const r = await worker.fetch(new Request("https://jarvis.test" + chemin), { DB: db, ASSETS: assets }, {});
    assert.equal(r.status, 200, chemin);
  }

  // L'agent envoie une capture : le worker appelle Gemini et renvoie les actions.
  // Le chat lance Skydive par l'outil et le flux le signale à la page.
  const original = globalThis.fetch;
  const vus = [];
  let fluxAppels = 0;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const body = String((init && init.body) || "");
    vus.push({ url: u, body });
    if (u.includes(":streamGenerateContent")) {
      fluxAppels++;
      const parts = fluxAppels === 1
        ? [{ functionCall: { name: "skydive", args: { objectif: "Range mon bureau" } } }]
        : [{ text: "Je m'en occupe, Monsieur." }];
      const sse = "data: " + JSON.stringify({ candidates: [{ content: { parts } }] }) + "\n\n";
      return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
    if (u.includes("generativelanguage.googleapis.com")) {
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ dis: "Je clique sur le bureau.", actions: [{ type: "clic", x: 500, y: 500 }] }) }] } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const rAgent = await worker.fetch(new Request("https://jarvis.test/skydive/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ pret: true, frame: FRAME, img_w: 1280, img_h: 720, ecran_w: 1920, ecran_h: 1080 }),
    }), env, {});
    assert.equal(rAgent.status, 200);
    const d = await rAgent.json();
    assert.equal(d.statut, "active");
    assert.equal(d.actions.length, 1);
    assert.ok(vus.some((v) => /gemini-3\.5-flash:generateContent/.test(v.url)), "Gemini Flash est appelé");
    assert.match(vus[0].body, /Skydive/);
    assert.match(vus[0].body, /"mime_type":"image\/jpeg"/);

    const flux = await worker.fetch(new Request("https://jarvis.test/ask?fmt=flux", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ text: "Range mon bureau", mode: "fluide" }),
    }), env, { waitUntil: () => {} });
    assert.equal(flux.status, 200);
    const brutFlux = await flux.text();
    assert.match(brutFlux, /"fin":true/);
    assert.match(brutFlux, /"skydive":true/);
    const derniere = await db.db.prepare("SELECT * FROM skydive_sessions ORDER BY id DESC LIMIT 1").get();
    assert.equal(derniere.objectif, "Range mon bureau");
    assert.equal(derniere.statut, "active");
  } finally {
    globalThis.fetch = original;
  }
});

test("v195 : l'agent Windows Skydive compile et ses outils purs fonctionnent", () => {
  const py = path.join(RACINE, "skydive_pc.py");
  const pub = path.join(POCKET, "public", "skydive-pc.py");
  assert.equal(fs.readFileSync(pub, "utf8"), fs.readFileSync(py, "utf8"), "la copie publique est identique");
  const compile = spawnSync("python3", ["-m", "py_compile", py], { encoding: "utf8" });
  assert.equal(compile.status, 0, compile.stderr || "py_compile");
  const script = `
import importlib.util, json
spec = importlib.util.spec_from_file_location("skydive_pc", ${JSON.stringify(py)})
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
interdit = False
try:
    m.touches_raccourci("ctrl+alt+supprimer")
except ValueError:
    interdit = True
out = {
  "version": m.SKYDIVE_VERSION,
  "dim": m.analyser_ligne_capture("DIM 1920 1080 1280 720"),
  "frame": m.analyser_ligne_capture("F " + "A" * 80)[0],
  "rien": m.analyser_ligne_capture("E capture"),
  "ctrl_s": m.touches_raccourci("ctrl+shift+s"),
  "alt_tab": m.touches_raccourci("alt+tab"),
  "interdit": interdit,
  "vtexte": m.version_du_texte('SKYDIVE_VERSION = "3"'),
  "vzero": m.version_du_texte("rien"),
  "action": m.formater_action({"type": "clic", "x": 10, "y": 20, "bouton": "droit"}),
}
import threading
class FauxControle:
    def __init__(self):
        self.arrete = threading.Event()
chien = m.Chien(FauxControle(), None)
out["inter_avant"] = chien.interrompu()
chien.controle.arrete.set()
out["inter_apres"] = chien.interrompu()
ov = m.Overlay()
ov.effacer_dans(4.0)
out["clear_dans"] = ov.file.get_nowait()
print(json.dumps(out))
`;
  const r = spawnSync("python3", ["-c", script], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || "python");
  const d = JSON.parse(r.stdout.trim().split("\n").pop());
  assert.equal(d.version, "1");
  assert.deepEqual(d.dim, ["dim", 1920, 1080, 1280, 720]);
  assert.equal(d.frame, "frame");
  assert.equal(d.rien, null);
  assert.deepEqual(d.ctrl_s, [[17, false], [16, false], [83, false]]);
  assert.deepEqual(d.alt_tab, [[18, false], [9, false]]);
  assert.equal(d.interdit, true);
  assert.equal(d.vtexte, 3);
  assert.equal(d.vzero, 0);
  assert.match(d.action, /clic droit \(10,20\)/);
  assert.equal(d.inter_avant, false);
  assert.equal(d.inter_apres, true);
  assert.equal(d.clear_dans.op, "clear_dans");
  assert.equal(d.clear_dans.duree, 4.0);

  const source = fs.readFileSync(py, "utf8");
  assert.match(source, /Échap ×2/);
  assert.match(source, /SetProcessDPIAware/);
  assert.match(source, /transparentcolor/);
  assert.match(source, /WS_EX_NOACTIVATE|0x08000000/);
  assert.match(source, /self\.controle\.arrete\.set\(\)/);
  assert.match(source, /def decision_interruptible\(/);
  assert.match(source, /def effacer_dans\(/);
  assert.match(source, /statut_seul/);

  const cmd = fs.readFileSync(path.join(POCKET, "public", "Skydive-PC.cmd"), "utf8");
  assert.match(cmd, /skydive-pc\.py/);
  assert.match(cmd, /skydive_pc\.py/);
  assert.match(cmd, /--boucle/);
  assert.ok(cmd.includes("\r\n"), "le lanceur Windows est en CRLF");
  const page = fs.readFileSync(path.join(POCKET, "public", "skydive.html"), "utf8");
  assert.match(page, /skydive\.css\?v=199/);
  assert.match(page, /skydive\.js\?v=199/);
});
