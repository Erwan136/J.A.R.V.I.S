import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  schemaDim, sm2, momentDe, ajouterJours, intentionAjouter, veilleLire, veilleRun,
  tuteurAjouter, tuteurRepondre, tuteurEtat, presenceMaj, presenceLire, organismeRevue,
} from "../dimensions.js";

class Stmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.args = []; }
  bind(...a) { this.args = a; return this; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.args) }; }
  async first() { return this.db.prepare(this.sql).get(...this.args); }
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
    for (const s of liste) out.push(await s.run());
    return out;
  }
}

test("sm2 : une réussite programme la révision, un échec la rapproche", () => {
  const premier = sm2({ niveau: 0, facilite: 2.5, intervalle: 1, essais: 0, reussites: 0 }, 4, "2026-11-29");
  assert.equal(premier.intervalle, 1);
  assert.equal(premier.prochaine, "2026-11-30");
  assert.equal(premier.essais, 1);

  const deuxieme = sm2({ ...premier, niveau: premier.niveau }, 5, "2026-11-29");
  assert.equal(deuxieme.intervalle, 6);
  assert.ok(deuxieme.facilite > premier.facilite);

  const echec = sm2({ ...deuxieme, niveau: deuxieme.niveau }, 1, "2026-11-29");
  assert.equal(echec.intervalle, 1);
  assert.ok(echec.facilite < deuxieme.facilite);
  assert.equal(echec.reussites, deuxieme.reussites);
});

test("momentDe couvre la journée et ajouterJours ne perd pas de jour", () => {
  assert.equal(momentDe(7), "matin");
  assert.equal(momentDe(10), "cours");
  assert.equal(momentDe(13), "midi");
  assert.equal(momentDe(16), "apresmidi");
  assert.equal(momentDe(20), "soir");
  assert.equal(momentDe(2), "nuit");
  assert.equal(ajouterJours("2026-11-29", 1), "2026-11-30");
  assert.equal(ajouterJours("2026-11-30", 1), "2026-12-01");
});

test("la veille retient les intentions et les tâches du jour", async () => {
  const env = { DB: new D1() };
  await schemaDim(env);
  await intentionAjouter(env, { texte: "réviser les dérivées", echeance: "2026-11-29" });
  const avant = await veilleLire(env);
  assert.equal(avant.intentions.length, 1);
  assert.equal(avant.intentions[0].texte, "réviser les dérivées");

  const run = await veilleRun(env, {
    maintenant: "2026-11-29T07:00:00Z",
    envoi: false,
    espace: { taches: [{ titre: "ranger le bureau", jour: "2026-11-29", fait: 0 }] },
  });
  assert.equal(run.type, "matin");
  assert.match(run.brief, /ranger le bureau/);
  assert.match(run.brief, /réviser les dérivées/);
  assert.equal(run.envoye, false);
  assert.equal(run.budget.utilise, 0);

  const relu = await veilleLire(env);
  assert.match(relu.etat.brief, /Bonjour Monsieur/);
  assert.equal(relu.journal.length, 1);
});

test("le précepteur ajoute une compétence, enregistre une note et la programme", async () => {
  const env = { DB: new D1() };
  await schemaDim(env);
  const c = await tuteurAjouter(env, { matiere: "Maths", nom: "dérivées composées" });
  assert.ok(c.id, "la compétence reçoit un identifiant");

  const r = await tuteurRepondre(env, {
    competence_id: c.id, note: 5, question: "Dérive (x²+1)³", reponse: "3(x²+1)²·2x",
  });
  assert.equal(r.intervalle, 1);
  assert.equal(r.essais, 1);
  assert.equal(r.niveau, 5);

  const etat = await tuteurEtat(env);
  assert.equal(etat.competences.length, 1);
  assert.equal(etat.tentatives.length, 1);
  assert.equal(etat.maitrise, 100);
});

test("la présence ne garde que les appareils récents", async () => {
  const env = { DB: new D1() };
  await presenceMaj(env, { appareil: "pc-test", nom: "PC", etat: "cockpit" });
  const p = await presenceLire(env);
  assert.equal(p.length, 1);
  assert.equal(p[0].nom, "PC");
});

test("la revue de l'organisme propose trois améliorations concrètes", async () => {
  const env = { DB: new D1() };
  await schemaDim(env);
  const r = await organismeRevue(env);
  assert.equal(r.propositions.length, 3);
  assert.ok(r.constats.length >= 1);
  assert.ok(r.propositions.every((x) => typeof x === "string" && x.length > 10));
});
