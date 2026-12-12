import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  ROLES_AGENTS, ROLES_TACHE, normaliserRole, planSecours, lirePlan,
  missionNeuve, progression, statutTexte, promptPlan, promptAgent,
  promptVerif, promptSynthese, texteTravaux, missionExecuter,
} from "../agents.js";

const ICI = import.meta.dirname;

test("agents : six roles uniques, dont quatre roles de travail", () => {
  const ids = ROLES_AGENTS.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const r of ["chercheur", "analyste", "redacteur", "planificateur"]) {
    assert.ok(ids.includes(r), r);
    assert.ok(ROLES_TACHE.includes(r), r);
  }
  assert.ok(ROLES_AGENTS.every((r) => r.nom && r.job));
});

test("agents : les synonymes de role sont reconnus", () => {
  assert.equal(normaliserRole("Recherche web"), "chercheur");
  assert.equal(normaliserRole("Rédaction"), "redacteur");
  assert.equal(normaliserRole("planification"), "planificateur");
  assert.equal(normaliserRole("contrôle qualité"), "verificateur");
  assert.equal(normaliserRole("inconnu"), "");
});

test("lirePlan : le JSON sous cloture est lu, les roles sont normalises et le plan est borne", () => {
  const brut = "```json\n" + JSON.stringify({
    taches: [
      { role: "Recherche web", titre: "Faits", tache: "Trouver les faits et les sources." },
      { role: "Analyse", titre: "Risques", tache: "Comparer les options et les risques." },
      { role: "Rédaction", titre: "Brouillon", tache: "Rédiger un brouillon clair." },
      { role: "Planification", titre: "Étapes", tache: "Donner des étapes concrètes." },
      { role: "Analyste", titre: "Trop", tache: "Une cinquième tâche doit être coupée." },
      { role: "Inconnu", titre: "Vide", tache: "" },
    ],
  }) + "\n```";
  const plan = lirePlan(brut, "but");
  assert.equal(plan.length, 4);
  assert.deepEqual(plan.map((t) => t.role), ["chercheur", "analyste", "redacteur", "planificateur"]);
  assert.ok(plan.every((t) => t.resultat === "" && t.fini === ""));
});

test("lirePlan : la cle « tâches » accentuee et les listes en chaine sont acceptees", () => {
  const plan = lirePlan(JSON.stringify({
    "tâches": [
      { role: "Chercheur", tache: "Chercher les faits." },
      { role: "Rédacteur", tache: "Rédiger la réponse." },
    ],
  }), "but");
  assert.deepEqual(plan.map((t) => t.role), ["chercheur", "redacteur"]);
  const plan2 = lirePlan(JSON.stringify({ taches: JSON.stringify([
    { role: "Analyste", tache: "Analyser les risques." },
    { role: "Planificateur", tache: "Donner les étapes." },
  ]) }), "but");
  assert.deepEqual(plan2.map((t) => t.role), ["analyste", "planificateur"]);
  const plan3 = lirePlan(JSON.stringify({ "tâches": [
    { "rôle": "Chercheur", "tâche": "Trouver les faits." },
    { "rôle": "Rédacteur", "tâche": "Écrire la réponse." },
  ] }), "but");
  assert.deepEqual(plan3.map((t) => t.role), ["chercheur", "redacteur"]);
});

test("lirePlan : un texte illisible ou trop court retombe sur le plan de secours", () => {
  for (const brut of ["", "je ne sais pas", '{"taches":[{"role":"chercheur","tache":"seule"}]}']) {
    const plan = lirePlan(brut, "Préparer un exposé");
    assert.equal(plan.length, 3, brut);
    assert.deepEqual(plan.map((t) => t.role), ["chercheur", "analyste", "redacteur"]);
    assert.match(plan[0].tache, /Préparer un exposé/);
  }
  assert.equal(planSecours("x").length, 3);
});

test("mission : l'etat neuf et la progression suivent les phases", () => {
  const m = missionNeuve("abc", "Faire quelque chose d'utile");
  assert.equal(m.id, "abc");
  assert.equal(m.statut, "plan");
  assert.equal(m.verrou, 0);
  assert.equal(progression(m), 5);

  m.statut = "travail";
  m.plan = [{ resultat: "fait" }, { resultat: "" }, { resultat: "" }];
  assert.equal(progression(m), 34);
  m.statut = "verif";
  assert.equal(progression(m), 82);
  m.statut = "synthese";
  assert.equal(progression(m), 90);
  m.statut = "fini";
  assert.equal(progression(m), 100);
  assert.match(statutTexte({ statut: "travail", plan: [{ role: "chercheur", titre: "Faits", resultat: "" }] }), /Chercheur/);
});

test("texteTravaux : le chef voit la fin des quatre travaux, pas seulement leur debut", () => {
  const m = missionNeuve("abc", "Mission longue");
  m.plan = ["chercheur", "analyste", "planificateur", "redacteur"].map((role, i) => ({
    role, titre: "Tâche " + i, tache: "Faire le travail " + i,
    resultat: "A".repeat(2500) + "FIN" + i, fini: "2026-12-12",
  }));
  const texte = texteTravaux(m, 4000);
  for (let i = 0; i < 4; i++) assert.match(texte, new RegExp("FIN" + i));
  assert.ok(texte.length > 9000, "le contexte ne doit pas etre coupe a 6 500 caracteres");
});

test("prompts : la mission, le travail et les reserves du verificateur sont transmis", () => {
  const m = missionNeuve("abc", "Choisir une méthode de révision");
  m.plan = [{
    role: "chercheur", titre: "Faits", tache: "Trouver les faits.",
    resultat: "Les fiches espacées sont efficaces.", fini: "2026-12-12",
  }];
  m.verif = "A REVOIR: la source n'est pas datée.";
  assert.match(promptPlan(m.but), /3 ou 4 tâches/);
  assert.match(promptAgent(m.plan[0], m, "contexte des autres"), /Trouver les faits/);
  assert.match(promptAgent(m.plan[0], m, "contexte des autres"), /Chercheur/);
  const v = promptVerif(m);
  assert.match(v, /Les fiches espacées/);
  assert.match(v, /OK/);
  const s = promptSynthese(m);
  assert.match(s, /A REVOIR/);
  assert.match(s, /250 à 450 mots/);
  assert.match(s, /Choisir une méthode de révision/);
});

function baseMission(row) {
  const etat = { plan: [], verif: "", reponse: "", erreur: "", verrou: 0, cree: new Date().toISOString(), maj: new Date().toISOString(), ...row };
  const db = {
    etat,
    prepare(sql) {
      const base = {
        first: async () => {
          if (sql.indexOf("SELECT * FROM missions WHERE id") >= 0) return { ...etat };
          return null;
        },
        all: async () => ({ results: [{ ...etat }] }),
        run: async () => {
          if (sql.indexOf("CREATE") >= 0) return { success: true };
          if (sql.indexOf("SET verrou = ?, erreur = '', maj = ?") >= 0) {
            const [fin, iso, id, now] = base.args || [];
            if (id !== etat.id || Number(etat.verrou) > Number(now)) return { meta: { changes: 0 } };
            etat.verrou = Number(fin);
            etat.erreur = "";
            etat.maj = iso;
            return { meta: { changes: 1 } };
          }
          if (sql.indexOf("SET statut = ?") >= 0) {
            const [statut, plan, verif, reponse, erreur, verrou, maj, id] = base.args || [];
            if (id !== etat.id) return { meta: { changes: 0 } };
            etat.statut = statut;
            etat.plan = JSON.parse(plan);
            etat.verif = verif;
            etat.reponse = reponse;
            etat.erreur = erreur;
            etat.verrou = Number(verrou);
            etat.maj = maj;
            return { meta: { changes: 1 } };
          }
          return { success: true };
        },
      };
      return {
        bind: (...args) => {
          base.args = args;
          return base;
        },
        run: base.run,
        first: base.first,
        all: base.all,
      };
    },
  };
  return db;
}

test("missionExecuter : la synthese termine la mission et libere le verrou", async () => {
  const db = baseMission({
    id: "abc", but: "Mission test", statut: "synthese",
    plan: [{ role: "redacteur", titre: "Brouillon", tache: "Écrire.", resultat: "Brouillon.", fini: "2026-12-12" }],
    verif: "OK",
  });
  const r = await missionExecuter({ DB: db }, "abc", {
    appel: async () => "Réponse finale structurée.",
    recherche: async () => "",
  });
  assert.equal(r.occupe, false);
  assert.equal(r.mission.statut, "fini");
  assert.equal(r.mission.reponse, "Réponse finale structurée.");
  assert.equal(r.mission.verrou, 0);
});

test("missionExecuter : un verrou recent empeche un deuxieme appel au modele", async () => {
  const db = baseMission({
    id: "abc", but: "Mission test", statut: "synthese", plan: [],
    verrou: Date.now() + 60000,
  });
  let appels = 0;
  const r = await missionExecuter({ DB: db }, "abc", {
    appel: async () => { appels++; return "jamais"; },
    recherche: async () => "",
  });
  assert.equal(r.occupe, true);
  assert.equal(appels, 0);
});

test("missionExecuter : une panne est visible, la mission peut etre reprise", async () => {
  const db = baseMission({ id: "abc", but: "Mission test", statut: "synthese", plan: [], verif: "OK" });
  const r = await missionExecuter({ DB: db }, "abc", {
    appel: async () => { throw new Error("panne du modele"); },
    recherche: async () => "",
  });
  assert.equal(r.mission.statut, "synthese");
  assert.match(r.mission.erreur, /panne du modele/);
  assert.equal(r.mission.verrou, 0);
});

test("agents_page.html : le script de la page se compile", () => {
  const html = fs.readFileSync(path.join(ICI, "..", "public", "agents_page.html"), "utf8");
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(m, "un script doit exister");
  new Function(m[1]);
});
