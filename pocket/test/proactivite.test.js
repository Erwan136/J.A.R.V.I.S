import test from "node:test";
import assert from "node:assert/strict";
import {
  REGLAGES_DEFAUT, scoreSignal, estHeureCalme, deciderSignaux,
  lireReglages, ecrireReglages, collecterSignaux, briefActionnable,
  appliquerActionBrief, schemaProactivite, gererRoutesProactivite,
} from "../proactivite.js";

function fauxDb(options = {}) {
  const journal = [];
  const p = {
    sql: "",
    args: [],
    bind(...args) { this.args = args; return this; },
    async all() {
      const sql = this.sql;
      journal.push({ type: "all", sql, args: this.args });
      if (options.all) return { results: await options.all(sql, this.args) };
      return { results: [] };
    },
    async first() {
      const sql = this.sql;
      journal.push({ type: "first", sql, args: this.args });
      if (options.first) return await options.first(sql, this.args);
      return null;
    },
    async run() {
      const sql = this.sql;
      journal.push({ type: "run", sql, args: this.args });
      if (options.run) return await options.run(sql, this.args);
      return { success: true, meta: { last_row_id: 42 } };
    },
  };
  return {
    journal,
    prepare(sql) { const q = Object.create(p); q.sql = sql; q.args = []; return q; },
    bind() { return p; },
  };
}

test("scoreSignal : urgence, importance et coût d'interruption pondérés", () => {
  assert.equal(scoreSignal({ urgence: 100, importance: 100, coutInterruption: 0, confiance: 100 }), 100);
  assert.equal(scoreSignal({ urgence: 0, importance: 0, coutInterruption: 100, confiance: 100 }), 0);
  assert.equal(scoreSignal({ urgence: 50, importance: 50, coutInterruption: 50, confiance: 100 }), 50);
  const fort = scoreSignal({ urgence: 90, importance: 80, coutInterruption: 20 });
  const faible = scoreSignal({ urgence: 40, importance: 40, coutInterruption: 80 });
  assert.ok(fort > faible, "un signal urgent et important marque plus");
  assert.ok(scoreSignal({ urgence: 100, importance: 100, coutInterruption: 0, confiance: 50 }) < 100, "la confiance tempère");
  assert.equal(scoreSignal({}), scoreSignal({ urgence: 0, importance: 0, coutInterruption: 0, confiance: 100 }) * 1, "borné");
  assert.ok(scoreSignal({ urgence: 300, importance: 300, coutInterruption: -50 }) <= 100, "borné à 100");
});

test("estHeureCalme : plage 22 h → 7 h, minuit compris", () => {
  assert.equal(estHeureCalme(23, REGLAGES_DEFAUT), true);
  assert.equal(estHeureCalme(0, REGLAGES_DEFAUT), true);
  assert.equal(estHeureCalme(6.9, REGLAGES_DEFAUT), true);
  assert.equal(estHeureCalme(7, REGLAGES_DEFAUT), false);
  assert.equal(estHeureCalme(12, REGLAGES_DEFAUT), false);
  assert.equal(estHeureCalme(21, REGLAGES_DEFAUT), false);
  assert.equal(estHeureCalme(22, REGLAGES_DEFAUT), true);
  assert.equal(estHeureCalme(12, { heuresCalmesDebut: 12, heuresCalmesFin: 14 }), true);
  assert.equal(estHeureCalme(15, { heuresCalmesDebut: 12, heuresCalmesFin: 14 }), false);
  assert.equal(estHeureCalme(5, { heuresCalmesDebut: 8, heuresCalmesFin: 8 }), false, "plage vide = jamais calme");
});

test("deciderSignaux : trie, écarte doublons, seuil, heures calmes et plafond", () => {
  const signaux = [
    { cle: "a", texte: "Urgent", urgence: 95, importance: 90, coutInterruption: 20, confiance: 100 },
    { cle: "b", texte: "Moyen", urgence: 70, importance: 60, coutInterruption: 40, confiance: 100 },
    { cle: "c", texte: "Faible", urgence: 30, importance: 30, coutInterruption: 80, confiance: 100 },
    { cle: "a", texte: "Doublon", urgence: 95, importance: 90, coutInterruption: 20, confiance: 100 },
  ];
  const d = deciderSignaux(signaux, { heure: 12, reglages: { ...REGLAGES_DEFAUT, plafondJour: 1 }, clesVues: [] });
  assert.equal(d.acceptes.length, 1);
  assert.equal(d.acceptes[0].cle, "a");
  assert.equal(d.rejetes.find((r) => r.texte === "Doublon").motif, "doublon");
  assert.equal(d.rejetes.find((r) => r.cle === "b").motif, "plafond atteint");
  assert.equal(d.rejetes.find((r) => r.cle === "c").motif, "sous le seuil");
  assert.equal(d.alertesRestantes, 0);
  assert.equal(d.heureCalme, false);

  const calme = deciderSignaux(signaux.slice(0, 1), { heure: 2 });
  assert.equal(calme.acceptes.length, 0);
  assert.equal(calme.rejetes[0].motif, "heure calme");
  assert.equal(calme.heureCalme, true);

  const deja = deciderSignaux(signaux.slice(0, 1), { heure: 12, clesVues: ["a"] });
  assert.equal(deja.acceptes.length, 0);
  assert.equal(deja.rejetes[0].motif, "doublon");

  const complet = deciderSignaux(signaux.slice(0, 1), { heure: 12, alertesEnvoyees: 4 });
  assert.equal(complet.rejetes[0].motif, "plafond atteint");
});

test("lireReglages / ecrireReglages : fusion, bornes et valeur par défaut", async () => {
  let stocke = null;
  const db = fauxDb({
    first: (sql) => (sql.includes("FROM reglages") && stocke ? { valeur: stocke } : null),
    run: (sql, args) => {
      if (sql.includes("INTO reglages")) stocke = args[1];
      return { success: true, meta: {} };
    },
  });
  const env = { DB: db };
  assert.deepEqual(await lireReglages(env), { ...REGLAGES_DEFAUT });
  const maj = await ecrireReglages(env, { plafondJour: 99, seuil: -20, heuresCalmesDebut: 23 });
  assert.equal(maj.plafondJour, 12);
  assert.equal(maj.seuil, 0);
  assert.equal(maj.heuresCalmesDebut, 23);
  assert.equal(maj.heuresCalmesFin, REGLAGES_DEFAUT.heuresCalmesFin);
  assert.ok(stocke && stocke.includes('"plafondJour":12'));
  const relu = await lireReglages(env);
  assert.equal(relu.plafondJour, 12);
  const sansBase = await lireReglages({});
  assert.deepEqual(sansBase, { ...REGLAGES_DEFAUT });
});

test("collecterSignaux : agrège tâches et alertes, résiste aux sources en panne", async () => {
  // Dates relatives à aujourd'hui (heure de Paris) : le test ne doit pas
  // expirer quand le calendrier change.
  const jourParis = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
  const aujourdHui = jourParis(new Date());
  const plusTardJour = jourParis(new Date(Date.now() + 3 * 86400000));
  const db = fauxDb({
    all: (sql) => {
      if (sql.includes("espace_taches")) {
        return [
          { id: 7, titre: "Réviser le brevet", jour: aujourdHui, echeance: aujourdHui, priorite: 2, fait: 0 },
          { id: 8, titre: "Ranger la chambre", jour: plusTardJour, echeance: plusTardJour, priorite: 0, fait: 0 },
        ];
      }
      if (sql.includes("espace_alertes")) {
        return [{ id: 1, jour: aujourdHui, cle: "colis", texte: "Colis arrivé", fait: 0 }];
      }
      return [];
    },
  });
  const signaux = await collecterSignaux({ DB: db }, {
    agenda: async () => [{ titre: "Rendez-vous dentiste", heure: "17:00", dansMinutes: 45, lieu: "Lancieux" }],
    ecole: async () => ({ items: ["Contrôle d'histoire jeudi"] }),
    marees: async () => "Pleine mer à 18 h 12.",
    meteo: async () => ({ resume: "Pluie en fin de journée." }),
  });
  assert.ok(signaux.some((s) => s.source === "tache" && s.texte.includes("Réviser")));
  const retard = signaux.find((s) => s.cle.startsWith("tache:7"));
  assert.equal(retard.urgence, 78, "tâche due aujourd'hui");
  const plusTard = signaux.find((s) => s.cle.startsWith("tache:8"));
  assert.ok(retard.urgence > plusTard.urgence, "une tâche due aujourd'hui est plus urgente");
  assert.ok(signaux.some((s) => s.source === "cerveau"));
  assert.ok(signaux.some((s) => s.source === "agenda"));
  assert.ok(signaux.some((s) => s.source === "ecole"));
  assert.ok(signaux.some((s) => s.source === "marees"));
  assert.ok(signaux.some((s) => s.source === "meteo"));

  const panne = await collecterSignaux({ DB: fauxDb() }, {
    agenda: async () => { throw new Error("panne"); },
    meteo: async () => { throw new Error("panne"); },
    ecole: async () => { throw new Error("panne"); },
  });
  assert.ok(Array.isArray(panne), "aucune source ne fait planter la collecte");
  const vide = await collecterSignaux({}, {});
  assert.deepEqual(vide, [], "sans base ni dépendance : liste vide");
});

test("briefActionnable : brief du matin et bilan du soir avec éléments actionnables", async () => {
  const db = fauxDb({
    all: (sql) => (sql.includes("espace_taches")
      ? [{ id: 3, titre: "Faire le sac de voile", jour: "2026-12-17", echeance: "2026-12-17", priorite: 1, fait: 0 }]
      : []),
    run: () => ({ success: true, meta: { last_row_id: 55 } }),
  });
  const matin = await briefActionnable({ DB: db }, { type: "matin", deps: { meteo: async () => "Grand soleil." } });
  assert.equal(matin.ok, true);
  assert.equal(matin.id, 55);
  assert.match(matin.texte, /Bonjour, Monsieur/);
  assert.match(matin.texte, /Faire le sac de voile/);
  assert.match(matin.texte, /Grand soleil/);
  assert.ok(matin.elements.length >= 1);
  assert.deepEqual(matin.elements[0].actions, ["oui", "non", "reporter", "appeler"]);

  const soir = await briefActionnable({ DB: db }, { type: "soir", deps: {} });
  assert.match(soir.texte, /Bilan du soir/);
  assert.match(soir.texte, /Ce qui reste/);

  const vide = await briefActionnable({}, { type: "matin", deps: {} });
  assert.equal(vide.ok, true);
  assert.match(vide.texte, /Rien d'urgent/);
  assert.equal(vide.elements.length, 0);
});

test("appliquerActionBrief : oui, non, reporter (reporte la tâche), appeler", async () => {
  const elements = [
    { id: "tache:3:2026-12-17", texte: "Faire le sac", source: "tache", actions: ["oui", "non", "reporter", "appeler"], tel: "" },
    { id: "alerte:appel", texte: "Appeler le dentiste", source: "cerveau", actions: ["oui", "non", "reporter", "appeler"], tel: "+33 2 96 86 12 34" },
  ];
  const journal = [];
  const db = fauxDb({
    first: (sql) => (sql.includes("briefs_action") ? { id: 9, jour: "2026-12-17", type: "matin", texte: "x", elements: JSON.stringify(elements), statut: "envoye" } : null),
    run: (sql, args) => { journal.push({ sql, args }); return { success: true, meta: {} }; },
  });
  const env = { DB: db };

  const r1 = await appliquerActionBrief(env, { id: 9, action: "oui", elementId: "tache:3:2026-12-17" });
  assert.equal(r1.ok, true);
  assert.equal(r1.statut, "traite");
  assert.match(r1.message, /je m'en occupe/i);

  const r2 = await appliquerActionBrief(env, { id: 9, action: "reporter", elementId: "tache:3:2026-12-17" });
  assert.equal(r2.statut, "reporte");
  const majTache = journal.find((j) => j.sql.includes("UPDATE espace_taches") && j.sql.includes("reporte"));
  assert.ok(majTache, "la tâche est marquée reportée");
  assert.equal(majTache.args[1], 3);

  const r3 = await appliquerActionBrief(env, { id: 9, action: "appeler", elementId: "alerte:appel" });
  assert.equal(r3.ok, true);
  assert.equal(r3.lien, "tel:+33296861234");

  const r4 = await appliquerActionBrief(env, { id: 9, action: "appeler", elementId: "tache:3:2026-12-17" });
  assert.equal(r4.ok, true);
  assert.equal(r4.lien, undefined);
  assert.match(r4.message, /Aucun numéro/);

  const r5 = await appliquerActionBrief(env, { id: 9, action: "inconnu" });
  assert.equal(r5.ok, false);
  const r6 = await appliquerActionBrief({ DB: fauxDb() }, { id: 404, action: "non" });
  assert.equal(r6.ok, false);
});

test("gererRoutesProactivite : routes JSON et null pour les autres chemins", async () => {
  const db = fauxDb({ run: () => ({ success: true, meta: { last_row_id: 12 } }) });
  const env = { DB: db };
  const requete = (chemin, methode = "GET", corps) => ({
    method: methode,
    url: new URL("https://jarvis.test" + chemin),
    json: async () => corps || {},
  });
  assert.equal(await schemaProactivite(env), undefined);

  const etat = await gererRoutesProactivite(requete("/proactivite/etat"), env, new URL("https://jarvis.test/proactivite/etat"));
  assert.equal(etat.status, 200);
  const dEtat = await etat.json();
  assert.equal(dEtat.ok, true);
  assert.ok(dEtat.reglages);
  assert.equal(typeof dEtat.heureCalme, "boolean");

  const reg = await gererRoutesProactivite(requete("/proactivite/reglages", "POST", { plafondJour: 5 }), env, new URL("https://jarvis.test/proactivite/reglages"));
  const dReg = await reg.json();
  assert.equal(dReg.ok, true);
  assert.equal(dReg.reglages.plafondJour, 5);

  const dec = await gererRoutesProactivite(
    requete("/proactivite/decider", "POST", { heure: 12, signaux: [{ cle: "x", texte: "Urgent", urgence: 90, importance: 90, coutInterruption: 10 }] }),
    env, new URL("https://jarvis.test/proactivite/decider"));
  const dDec = await dec.json();
  assert.equal(dDec.ok, true);
  assert.equal(dDec.acceptes.length, 1);

  const brief = await gererRoutesProactivite(requete("/brief/action", "POST", { id: 12, action: "non" }), env, new URL("https://jarvis.test/brief/action"));
  const dBrief = await brief.json();
  assert.equal(dBrief.ok, false, "brief inconnu dans cette base vide");

  const aucun = await gererRoutesProactivite(requete("/autre"), env, new URL("https://jarvis.test/autre"));
  assert.equal(aucun, null);

  const signaux = await gererRoutesProactivite(requete("/proactivite/signaux"), env, new URL("https://jarvis.test/proactivite/signaux"));
  const dS = await signaux.json();
  assert.equal(dS.ok, true);
  assert.ok(Array.isArray(dS.signaux));
});
