import test from "node:test";
import assert from "node:assert/strict";

import {
  detecterSequences, trouverRoutine, schemaRoutines, enregistrerRoutine,
  listerRoutines, executerRoutine, proposerRoutines, gererRoutesRoutines,
} from "../routines.js";
import {
  traficEstime, anticiper, enregistrerPosition, lirePosition,
  enregistrerEvenements, lireEvenements, construireContexteAmbiant, gererRoutesContexte,
} from "../contexte.js";
import {
  planifierMission, creerMissionLongue, avancerMissionLongue, validerEtape,
  annulerMissionLongue, listerMissionsLongues, gererRoutesMissionsLongues,
} from "../missions_longues.js";

/* Petite base D1 factice en memoire : gere les INSERT/SELECT/UPDATE/DELETE
   simples utilises par les trois modules. */
function baseFactice() {
  const tables = {};
  const autoInc = {};
  const dechiffrer = (v) => (v && typeof v === "object" && !Array.isArray(v) ? JSON.parse(JSON.stringify(v)) : v);
  function table(nom) {
    if (!tables[nom]) { tables[nom] = []; autoInc[nom] = 0; }
    return tables[nom];
  }
  function valeurs(sql) {
    const m = /INSERT INTO (\w+) \(([^)]+)\) VALUES \((.+?)\)/i.exec(sql);
    if (!m) return null;
    return { table: m[1], cols: m[2].split(",").map((c) => c.trim()), valsPart: m[3] };
  }
  function executer(sql, args) {
    const s = sql.trim();
    if (/^CREATE /i.test(s)) return { success: true, meta: {} };
    let m = valeurs(s);
    if (m) {
      const cols = m.cols;
      const parts = m.valsPart.split(",").map((c) => c.trim());
      const ligne = {};
      let k = 0;
      for (let i = 0; i < cols.length; i += 1) {
        const p = parts[i];
        if (p === "?") ligne[cols[i]] = dechiffrer(args[k++]);
        else if (/^'.*'$/.test(p)) ligne[cols[i]] = p.slice(1, -1);
        else if (/^-?\d+(\.\d+)?$/.test(p)) ligne[cols[i]] = Number(p);
        else ligne[cols[i]] = p;
      }
      const t = table(m.table);
      if (m.table !== "contexte_reglages" || true) {
        if (!cols.includes("id") && m.table !== "contexte_reglages") {
          autoInc[m.table] += 1;
          ligne.id = autoInc[m.table];
        }
      }
      if (m.table === "contexte_reglages" || m.table === "routines_propositions") {
        const cle = m.table === "contexte_reglages" ? "cle" : "cle";
        const idx = t.findIndex((r) => r[cle] === ligne[cle]);
        const surConflit = /ON CONFLICT\(cle\) DO UPDATE SET (.+)$/i.exec(s);
        if (idx >= 0) {
          if (surConflit) {
            const affect = surConflit[1].split(",").map((x) => x.trim().split("=")[0].trim());
            for (const col of affect) if (col && ligne[col] !== undefined) t[idx][col] = ligne[col];
            return { success: true, meta: { changes: 1 } };
          }
          if (m.table === "routines_propositions") {
            t[idx].occurrences = Math.max(Number(t[idx].occurrences) || 0, Number(ligne.occurrences) || 0);
            return { success: true, meta: { changes: 1 } };
          }
        }
      }
      t.push(ligne);
      return { success: true, meta: { last_row_id: ligne.id, changes: 1 } };
    }
    if (/^DELETE FROM (\w+) WHERE (\w+) = \?/i.test(s)) {
      m = /^DELETE FROM (\w+) WHERE (\w+) = \?/i.exec(s);
      const t = table(m[1]);
      const avant = t.length;
      const reste = t.filter((r) => String(r[m[2]]) !== String(args[0]));
      tables[m[1]] = reste;
      return { success: true, meta: { changes: avant - reste.length } };
    }
    if (/^UPDATE (\w+) SET (.+) WHERE (\w+) = \?/i.test(s)) {
      m = /^UPDATE (\w+) SET (.+) WHERE (\w+) = \?/i.exec(s);
      const [_, nom, setBrut, colWhere] = m;
      const t = table(nom);
      const cle = args[args.length - 1];
      const affect = setBrut.split(",").map((x) => x.trim());
      const r = t.find((x) => String(x[colWhere]) === String(cle));
      if (!r) return { success: true, meta: { changes: 0 } };
      let k = 0;
      for (const a of affect) {
        const [col, val] = a.split("=").map((x) => x.trim());
        if (val === "?") r[col] = dechiffrer(args[k++]);
        else if (new RegExp("^" + col + " \\+ 1$").test(val)) r[col] = (Number(r[col]) || 0) + 1;
        else if (/^-?\d+(\.\d+)?$/.test(val)) r[col] = Number(val);
        else if (/^'.*'$/.test(val)) r[col] = val.slice(1, -1);
      }
      return { success: true, meta: { changes: 1 } };
    }
    m = /^SELECT (.+?) FROM (\w+)(.*)$/i.exec(s);
    if (m) {
      const colsBrut = m[1].trim();
      const nom = m[2];
      const reste = m[3] || "";
      let rows = table(nom).slice();
      const w = /WHERE (.+?)(?= ORDER BY| LIMIT|$)/i.exec(reste);
      if (w) {
        const cond = w[1].trim();
        const eqq = /^(\w+) = \?/.exec(cond);
        const eqs = /^(\w+) = '([^']*)'/.exec(cond);
        if (eqq) rows = rows.filter((r) => String(r[eqq[1]]) === String(args[0]));
        else if (eqs) rows = rows.filter((r) => String(r[eqs[1]]) === eqs[2]);
      }
      const ord = /ORDER BY (\w+) (ASC|DESC)/i.exec(reste);
      if (ord) {
        const col = ord[1];
        rows.sort((a, b) => {
          const x = a[col], y = b[col];
          const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x || "").localeCompare(String(y || ""));
          return ord[2].toUpperCase() === "DESC" ? -cmp : cmp;
        });
      }
      if (/LIMIT \?/i.test(reste)) rows = rows.slice(0, Number(args[args.length - 1]) || 20);
      const cols = colsBrut === "*" ? null : colsBrut.split(",").map((c) => c.trim());
      return {
        results: rows.map((r) => {
          if (!cols) return { ...r };
          const o = {};
          for (const c of cols) o[c] = r[c];
          return o;
        }),
      };
    }
    return { results: [] };
  }
  return {
    tables,
    prepare(sql) {
      let args = [];
      const st = {
        bind(...a) { args = a; return st; },
        async run() { return executer(sql, args); },
        async all() { return executer(sql, args); },
        async first() { const r = executer(sql, args); return (r.results || [])[0] || null; },
      };
      return st;
    },
    async batch() { return []; },
  };
}

function envFactice() {
  return { DB: baseFactice() };
}

/* ---------- routines ---------- */

test("P2.5 : detecte une sequence d'actions repetee et nomme la routine", () => {
  const ouvrir = { outil: "ouvrir_url", args: { url: "https://ecoledirecte.com" } };
  const pc = { outil: "action_pc", args: { action: "verrouiller" } };
  const actions = [
    ouvrir, pc, { outil: "meteo", args: {} },
    ouvrir, pc, { outil: "meteo", args: {} },
    ouvrir, pc, { outil: "meteo", args: {} },
  ];
  const seq = detecterSequences(actions);
  assert.ok(seq.length >= 1);
  const principale = seq[0];
  assert.equal(principale.occurrences, 3);
  assert.equal(principale.etapes.length, 3, "la sequence la plus longue absorbe son prefixe");
  assert.match(principale.nom, /Ouvrir ecoledirecte\.com \+ Verrouiller le PC \+ Lire la météo/);
  assert.ok(principale.cle.startsWith("seq-"));
});

test("P2.5 : moins de trois repetitions ne propose rien", () => {
  const a = { outil: "ouvrir_url", args: { url: "https://exemple.fr" } };
  assert.deepEqual(detecterSequences([a, a, { outil: "meteo" }, a, a]), []);
});

test("P2.5 : trouverRoutine gere « comme d'habitude » et le nom", () => {
  const routines = [
    { id: 1, nom: "Soirée", declencheur: "prépare ma soirée", etapes: [{ outil: "action_pc", args: {} }], executions: 2 },
    { id: 2, nom: "Habituelle", declencheur: "comme d'habitude", etapes: [{ outil: "meteo", args: {} }], executions: 7 },
  ];
  assert.equal(trouverRoutine(routines, "Jarvis, comme d'habitude").id, 2);
  assert.equal(trouverRoutine(routines, "prépare ma soirée").id, 1);
  assert.equal(trouverRoutine([
    { id: 1, nom: "Soirée", declencheur: "prépare ma soirée", etapes: [{ outil: "action_pc", args: {} }], executions: 2 },
    { id: 3, nom: "Autre", declencheur: "autre chose", etapes: [{ outil: "meteo", args: {} }], executions: 9 },
  ], "comme d'habitude").id, 3, "sans routine habituelle nommée, « comme d'habitude » prend la plus utilisée");
  assert.equal(trouverRoutine(routines, "bonjour"), null);
  assert.equal(trouverRoutine([], "comme d'habitude"), null);
});

test("P2.5 : enregistrer, lister, executer une routine et s'arreter a l'erreur", async () => {
  const env = envFactice();
  await schemaRoutines(env);
  const cree = await enregistrerRoutine(env, {
    nom: "Matin",
    declencheur: "routine du matin",
    etapes: [{ outil: "meteo", args: { ville: "Lancieux" } }, { outil: "action_pc", args: { action: "volume", niveau: 30 } }],
  });
  assert.equal(cree.ok, true);
  assert.ok(cree.id > 0);
  const liste = await listerRoutines(env);
  assert.equal(liste.length, 1);
  assert.equal(liste[0].etapes.length, 2);

  const vus = [];
  const ok = await executerRoutine(env, cree.id, async (outil, args) => { vus.push([outil, args]); return { ok: true }; });
  assert.equal(ok.ok, true);
  assert.equal(vus.length, 2);
  assert.equal((await listerRoutines(env))[0].executions, 1, "l'execution est comptee");
  assert.ok((await listerRoutines(env))[0].utilisee, "la date d'utilisation est notee");

  const echec = await executerRoutine(env, cree.id, async (outil) => {
    if (outil === "action_pc") return { ok: false, erreur: "PC éteint" };
    return { ok: true };
  });
  assert.equal(echec.ok, false);
  assert.equal(echec.erreur, "PC éteint");
  assert.equal(echec.etape.index, 1);
  assert.equal((await listerRoutines(env))[0].executions, 1, "un echec ne compte pas comme une execution reussie");

  const injoignable = await executerRoutine(env, 999, async () => ({ ok: true }));
  assert.equal(injoignable.ok, false);
});

test("P2.5 : proposer puis accepter une routine via les routes", async () => {
  const env = envFactice();
  const actions = [];
  const a = { outil: "ouvrir_url", args: { url: "https://duolingo.com" } };
  const b = { outil: "action_pc", args: { action: "verrouiller" } };
  for (let i = 0; i < 3; i += 1) actions.push(a, b);
  const props = await proposerRoutines(env, actions);
  assert.equal(props.length, 1);

  const url = new URL("https://jarvis.test/routines/propositions");
  let r = await gererRoutesRoutines(new Request(url, { method: "GET" }), env, url);
  let d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.propositions.length, 1);

  r = await gererRoutesRoutines(new Request("https://jarvis.test/routines/propositions", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: d.propositions[0].id, decision: "accepter" }),
  }), env, url);
  d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.statut, "acceptee");
  assert.equal((await listerRoutines(env)).length, 1);

  const r2 = await gererRoutesRoutines(new Request("https://jarvis.test/routines/executer", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ texte: "comme d'habitude" }),
  }), env, new URL("https://jarvis.test/routines/executer"));
  const d2 = await r2.json();
  assert.equal(d2.ok, true);
  assert.equal(d2.resultats.length, 2);
  assert.equal(d2.resultats[0].simule, true);

  const r3 = await gererRoutesRoutines(new Request("https://jarvis.test/autre", { method: "GET" }), env, new URL("https://jarvis.test/autre"));
  assert.equal(r3, null);
});

/* ---------- contexte ---------- */

test("P2.4 : position validee et stockee", async () => {
  const env = envFactice();
  const mauvais = await enregistrerPosition(env, { lat: 120, lon: 0 });
  assert.equal(mauvais.ok, false);
  const bon = await enregistrerPosition(env, { lat: 48.61, lon: -2.18, domicile: true, nom: "Lancieux" });
  assert.equal(bon.ok, true);
  const p = await lirePosition(env);
  assert.equal(p.lat, 48.61);
  assert.equal(p.nom, "Lancieux");
  assert.equal(p.domicile, true);
});

test("P2.4 : traficEstime tient compte de la distance, de l'heure et de la pluie", () => {
  const urbainNuit = traficEstime(3, 22, false);
  const urbainPointe = traficEstime(3, 8, false);
  assert.ok(urbainPointe > urbainNuit, "la pointe ralentit");
  const route = traficEstime(30, 22, false);
  assert.ok(route > 15 && route < 40, "30 km sur route : environ 22-25 min");
  assert.ok(traficEstime(30, 22, true) > route, "la pluie ralentit");
  assert.equal(traficEstime(0, 8), 0);
});

test("P2.4 : anticiper un depart dans les 30 minutes", () => {
  const maintenant = new Date("2026-12-17T16:00:00Z");
  const evenements = [
    { titre: "Entraînement de voile", debut: "2026-12-17T16:35:00Z", trajetMin: 20 },
    { titre: "Réunion", debut: "2026-12-17T19:00:00Z", trajetMin: 15 },
  ];
  const alertes = anticiper({ evenements, maintenant });
  assert.equal(alertes.length, 1);
  assert.equal(alertes[0].type, "depart");
  assert.equal(alertes[0].minutesAvantDepart, 5);
  assert.match(alertes[0].texte, /^Tu pars dans 5 min pour Entraînement de voile \(trajet 20 min\)$/);
});

test("P2.4 : evenements stockes, tries, et contexte ambiant avec capteurs injectes", async () => {
  const env = envFactice();
  const r = await enregistrerEvenements(env, [
    { titre: "Cours", debut: "2026-12-17T18:00:00Z", trajetMin: 15 },
    { titre: "Trop loin", debut: "2026-12-20T10:00:00Z" },
    { titre: "", debut: "2026-12-17T18:00:00Z" },
  ]);
  assert.equal(r.ok, true);
  assert.equal(r.evenements.length, 2);
  assert.equal(r.evenements[0].titre, "Cours", "les événements sont tries par heure");
  assert.equal((await lireEvenements(env)).length, 2);

  const ctx = await construireContexteAmbiant(env, {
    maintenant: "2026-12-17T17:35:00Z",
    meteo: async () => ({ temperature: 12 }),
    marees: async () => ({ pleineMer: "18:12" }),
    taches: async () => [{ titre: "Sac de voile" }],
  });
  assert.equal(ctx.ok, true);
  assert.equal(ctx.meteo.temperature, 12);
  assert.equal(ctx.marees.pleineMer, "18:12");
  assert.equal(ctx.taches.length, 1);
  assert.equal(ctx.alertes.length, 1, "Cours à 18:00, trajet 15 + marge 10 -> départ dans 0-1 min");
});

test("P2.4 : routes contexte", async () => {
  const env = envFactice();
  let url = new URL("https://jarvis.test/contexte/position");
  let r = await gererRoutesContexte(new Request(url, { method: "POST", body: JSON.stringify({ lat: 48.6, lon: -2.18 }) }), env, url);
  assert.equal(r.status, 200);
  url = new URL("https://jarvis.test/contexte/evenements");
  r = await gererRoutesContexte(new Request(url, { method: "POST", body: JSON.stringify({ evenements: [{ titre: "Cours", debut: "2026-12-17T18:00:00Z", trajetMin: 15 }] }) }), env, url);
  assert.equal((await r.json()).evenements.length, 1);
  url = new URL("https://jarvis.test/contexte/anticiper");
  r = await gererRoutesContexte(new Request(url, { method: "POST", body: JSON.stringify({ maintenant: "2026-12-17T17:35:00Z" }) }), env, url);
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.alertes.length, 1);
  assert.equal(d.alertes[0].minutesAvantDepart, 0);
  url = new URL("https://jarvis.test/contexte");
  r = await gererRoutesContexte(new Request(url, { method: "GET" }), env, url);
  assert.equal((await r.json()).ok, true);
  assert.equal(await gererRoutesContexte(new Request("https://jarvis.test/x"), env, new URL("https://jarvis.test/x")), null);
});

/* ---------- missions longues ---------- */

test("P2.6 : planifierMission produit 3 a 5 etapes adaptees", () => {
  const simple = planifierMission("Préparer mon exposé sur les voiliers");
  assert.ok(simple.length >= 3 && simple.length <= 5);
  assert.equal(simple[0].role, "chercheur");
  assert.equal(simple[simple.length - 1].role, "verificateur");
  const technique = planifierMission("Créer un script pour trier mes photos");
  assert.ok(technique.length >= 4 && technique.length <= 5);
  assert.ok(technique.some((e) => e.role === "planificateur"));
});

test("P2.6 : une mission s'arrete a la validation, reprend, puis termine", async () => {
  const env = envFactice();
  const cree = await creerMissionLongue(env, { but: "Préparer mon exposé", budget: 5 });
  assert.equal(cree.ok, true);
  assert.equal(cree.mission.statut, "en_cours");
  assert.ok(cree.mission.etapes.length >= 3);
  const id = cree.id;

  const vus = [];
  const exec = async (etape, index) => { vus.push(index); return { ok: true, texte: "Résultat " + (index + 1) + " : " + etape.titre }; };
  let r = await avancerMissionLongue(env, id, exec);
  assert.equal(r.ok, true);
  assert.equal(r.attenteValidation, false, "étape 0, pas encore la validation");
  // etape_validation vaut 1 par defaut : apres l'etape 1, pause.
  r = await avancerMissionLongue(env, id, exec);
  assert.equal(r.ok, true);
  assert.equal(r.attenteValidation, true);
  assert.equal(r.mission.statut, "attente_validation");
  assert.equal(r.mission.appels, 2);
  assert.equal(r.mission.avancement, 50);

  // impossible d'avancer tant que Monsieur n'a pas valide
  r = await avancerMissionLongue(env, id, exec);
  assert.equal(r.attenteValidation, true);
  assert.equal(vus.length, 2);

  const v = await validerEtape(env, id, { ok: true, commentaire: "Bon départ" });
  assert.equal(v.ok, true);
  assert.equal(v.mission.statut, "en_cours");

  r = await avancerMissionLongue(env, id, exec);
  assert.equal(r.ok, true);
  assert.equal(r.attenteValidation, false);
  r = await avancerMissionLongue(env, id, exec);
  assert.equal(r.ok, true);
  assert.equal(r.termine, true);
  assert.equal(r.mission.statut, "fini");
  assert.equal(r.mission.avancement, 100);
  assert.match(r.mission.resultat, /Résultat 4/);
  assert.equal(r.mission.appels, 4);
});

test("P2.6 : budget epuise et arret propre", async () => {
  const env = envFactice();
  const cree = await creerMissionLongue(env, { but: "Analyse longue", budget: 1, validation: false });
  const exec = async () => ({ ok: true, texte: "fait" });
  let r = await avancerMissionLongue(env, cree.id, exec);
  assert.equal(r.ok, true);
  r = await avancerMissionLongue(env, cree.id, exec);
  assert.equal(r.ok, false);
  assert.match(r.erreur, /budget/i);
  assert.equal(r.mission.statut, "erreur");
  assert.match(r.mission.resultat, /Budget d'appels épuisé/);
});

test("P2.6 : validation refusee, annulation et absence d'executeur", async () => {
  const env = envFactice();
  const cree = await creerMissionLongue(env, { but: "Tâche à valider", budget: 4 });
  let r = await avancerMissionLongue(env, cree.id, null);
  assert.equal(r.ok, false);
  assert.equal(r.erreur, "aucun exécuteur disponible");
  await avancerMissionLongue(env, cree.id, async () => "a");
  await avancerMissionLongue(env, cree.id, async () => "b");
  const refus = await validerEtape(env, cree.id, { ok: false, commentaire: "À revoir" });
  assert.equal(refus.ok, true);
  assert.equal(refus.mission.statut, "en_attente_reprise");
  const ann = await annulerMissionLongue(env, cree.id);
  assert.equal(ann.ok, true);
  assert.equal(ann.mission.statut, "annule");
  assert.equal((await listerMissionsLongues(env)).length, 1);
});

test("P2.6 : routes missions longues", async () => {
  const env = envFactice();
  let url = new URL("https://jarvis.test/missions/longues");
  let r = await gererRoutesMissionsLongues(new Request(url, { method: "POST", body: JSON.stringify({ but: "Préparer un projet", validation: false, budget: 6 }) }), env, url);
  let d = await r.json();
  assert.equal(r.status, 201);
  assert.equal(d.ok, true);
  const id = d.id;

  url = new URL("https://jarvis.test/missions/longues/avancer");
  r = await gererRoutesMissionsLongues(new Request(url, { method: "POST", body: JSON.stringify({ id }) }), env, url);
  d = await r.json();
  assert.equal(d.ok, false, "pas d'exécuteur sans deps");
  assert.equal(d.erreur, "aucun exécuteur disponible");

  let appels = 0;
  for (let i = 0; i < 5; i += 1) {
    r = await gererRoutesMissionsLongues(new Request(url, { method: "POST", body: JSON.stringify({ id }) }), env, url, {
      executerEtape: async (etape) => { appels += 1; return { ok: true, texte: "ok " + etape.titre }; },
    });
    d = await r.json();
    if (d.termine) break;
  }
  assert.equal(appels, d.mission.etapes.length);
  assert.equal(d.termine, true);

  url = new URL("https://jarvis.test/missions/longues");
  r = await gererRoutesMissionsLongues(new Request(url, { method: "GET" }), env, url);
  assert.equal((await r.json()).missions.length, 1);
  assert.equal(await gererRoutesMissionsLongues(new Request("https://jarvis.test/autre"), env, new URL("https://jarvis.test/autre")), null);
});
