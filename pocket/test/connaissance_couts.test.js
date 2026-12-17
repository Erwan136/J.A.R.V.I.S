import test from "node:test";
import assert from "node:assert/strict";

import {
  schemaConnaissance, decouperEnChunks, extraireMotsCles, entitesDe, cosinus, motDansTexte,
  indexerDocument, rechercher, formaterSources, editerGoogle, gererRoutesConnaissance,
} from "../connaissance.js";

import {
  PRIX, CHAINES_REPLI, coutEstime, fournisseurDisponible, choisirFournisseur, jourParis,
  schemaCouts, enregistrerCout, resumeCouts, viderCouts, cleCache, cacheLire, cacheEcrire,
  cacheVider, gererRoutesCouts,
} from "../couts.js";

/* Base D1 factice : journalise les requêtes et simule les tables utiles. */
function fauxDb(options = {}) {
  const journal = [];
  const etat = { cache: new Map(), connaissances: [] };

  function executer(sql, args, mode) {
    journal.push({ sql, args, mode });
    if (options.repondre) {
      const r = options.repondre(sql, args, mode);
      if (r !== undefined) return r;
    }
    if (/INSERT INTO connaissances \(/.test(sql) && mode === "run") {
      const id = etat.connaissances.length + 1;
      etat.connaissances.push({
        id, source: args[0], titre: args[1], extrait: args[2], texte: args[3],
        embedding: args[4], date: args[5], cree: args[6],
      });
      return { success: true, meta: { last_row_id: id } };
    }
    if (/SELECT id FROM connaissances_fts WHERE connaissances_fts MATCH/.test(sql) && mode === "all") {
      return { results: options.fts || [] };
    }
    if (/SELECT id FROM connaissances WHERE /.test(sql) && mode === "all") {
      return { results: options.like || [] };
    }
    if (/SELECT id, source, titre, extrait, texte, embedding FROM connaissances WHERE id = \?/.test(sql) && mode === "first") {
      const doc = etat.connaissances.find((d) => d.id === Number(args[0]))
        || (options.docs && options.docs[Number(args[0])]) || null;
      return doc || null;
    }
    if (/SELECT id, embedding FROM connaissances WHERE embedding/.test(sql) && mode === "all") {
      const locaux = etat.connaissances.filter((d) => d.embedding).map((d) => ({ id: d.id, embedding: d.embedding }));
      return { results: locaux.concat(options.vecteurs || []) };
    }
    if (/SELECT id, source, titre, extrait, date, cree FROM connaissances/.test(sql) && mode === "all") {
      return {
        results: etat.connaissances.map((d) => ({
          id: d.id, source: d.source, titre: d.titre, extrait: d.extrait, date: d.date, cree: d.cree,
        })),
      };
    }
    if (/INSERT INTO cache_reponses/.test(sql) && mode === "run") {
      etat.cache.set(args[0], { reponse: args[1], expire: args[2] });
      return { success: true, meta: {} };
    }
    if (/SELECT reponse, expire FROM cache_reponses/.test(sql) && mode === "first") {
      return etat.cache.get(args[0]) || null;
    }
    if (/SELECT fournisseur, usage, appels, unites, cout_usd FROM couts_jour/.test(sql) && mode === "all") {
      return { results: options.couts || [] };
    }
    if (/DELETE FROM cache_reponses/.test(sql) && mode === "run") {
      etat.cache.clear();
      return { success: true, meta: {} };
    }
    if (/SELECT id, nom, type, mentions FROM graphe_entites/.test(sql) && mode === "all") {
      return { results: options.entites || [] };
    }
    if (/SELECT id, source, cible, relation, poids FROM graphe_liens/.test(sql) && mode === "all") {
      return { results: options.liens || [] };
    }
    if (mode === "all") return { results: [] };
    if (mode === "first") return null;
    return { success: true, meta: {} };
  }

  return {
    journal,
    etat,
    prepare(sql) {
      let args = [];
      return {
        bind(...a) { args = a; return this; },
        all: async () => executer(sql, args, "all"),
        first: async () => executer(sql, args, "first"),
        run: async () => executer(sql, args, "run"),
      };
    },
    batch: async () => [],
  };
}

/* ---------- Connaissance personnelle (P1.6) ---------- */

test("connaissance : découpage en morceaux et mots-clés", () => {
  const texte = "Phrase une. Phrase deux. " + "mot ".repeat(100);
  const morceaux = decouperEnChunks(texte, 120);
  assert.ok(morceaux.length >= 2, "le texte long est découpé");
  assert.ok(morceaux.every((m) => m.length <= 120), "aucun morceau ne dépasse la limite");
  assert.deepEqual(decouperEnChunks(""), []);
  assert.deepEqual(decouperEnChunks("   "), []);

  const mots = extraireMotsCles("Les mathématiques et la physique pour Erwan, avec les mathématiques.");
  assert.ok(mots.includes("mathematiques"));
  assert.ok(mots.includes("physique"));
  assert.ok(mots.includes("erwan"));
  assert.equal(mots.filter((m) => m === "mathematiques").length, 1, "pas de doublon");
  assert.ok(!mots.includes("avec"), "les mots vides sont retirés");
  assert.ok(!mots.includes("les"), "les mots courts sont retirés");
});

test("connaissance : entités (personnes, lieux, matières, projets)", () => {
  const entites = entitesDe("Hier, Erwan est allé à Lancieux pour réviser les mathématiques avec le projet Skydive.");
  const parNom = Object.fromEntries(entites.map((e) => [e.nom, e.type]));
  assert.equal(parNom["Lancieux"], "lieu");
  assert.equal(parNom["Erwan"], "personne");
  assert.equal(parNom["Mathématiques"], "matiere");
  assert.equal(parNom["Skydive"], "projet");
  const avecTiret = entitesDe("Le bateau part de Saint-Malo demain.");
  assert.ok(avecTiret.some((e) => e.nom === "Saint-Malo" && e.type === "lieu"));
  assert.deepEqual(entitesDe(""), []);
});

test("connaissance : cosinus, mots dans le texte et format des sources", () => {
  assert.equal(cosinus([1, 0], [1, 0]), 1);
  assert.equal(cosinus([1, 0], [0, 1]), 0);
  assert.equal(cosinus([], []), 0);
  assert.equal(cosinus([1, 2], [1, 2, 3]), 0, "dimensions différentes");
  assert.equal(motDansTexte("math", "Les mathématiques"), true);
  assert.equal(motDansTexte("physique", "Les mathématiques"), false);
  assert.equal(formaterSources([{ titre: "Les dérivées", source: "cours-maths" }]), "Sources : 1. Les dérivées (cours-maths)");
  assert.equal(formaterSources([]), "");
});

test("connaissance : indexation d'un document (D1, FTS, graphe, embedding facultatif)", async () => {
  const db = fauxDb();
  const env = { DB: db };
  const r = await indexerDocument(env, {
    source: "cours",
    titre: "Maths",
    texte: "Erwan révise les mathématiques à Lancieux. Le projet Skydive avance. ".repeat(8),
  });
  assert.equal(r.ok, true);
  assert.ok(r.chunks >= 1);
  assert.ok(r.entites >= 3);
  assert.equal(db.etat.connaissances.length, r.chunks);
  assert.ok(db.journal.some((j) => /INSERT INTO connaissances \(/.test(j.sql)));
  assert.ok(db.journal.some((j) => /INSERT INTO connaissances_fts/.test(j.sql)));
  assert.ok(db.journal.some((j) => /INSERT INTO graphe_entites/.test(j.sql)));
  assert.ok(db.journal.some((j) => /INSERT INTO graphe_liens/.test(j.sql)));
  assert.ok(db.journal.some((j) => /CREATE VIRTUAL TABLE IF NOT EXISTS connaissances_fts/.test(j.sql)));

  const vide = await indexerDocument(env, { source: "cours", titre: "Vide", texte: "   " });
  assert.equal(vide.ok, false);
  const sansBase = await indexerDocument({}, { texte: "abc" });
  assert.equal(sansBase.ok, false);

  let appels = 0;
  const db2 = fauxDb();
  const r2 = await indexerDocument({ DB: db2 }, { titre: "Ondes", texte: "La physique des ondes sonores." }, {
    embedding: async () => { appels += 1; return [1, 0, 0]; },
  });
  assert.equal(r2.ok, true);
  assert.ok(appels >= 1);
  assert.match(db2.etat.connaissances[0].embedding, /\[1,0,0\]/);
});

test("connaissance : recherche hybride (mots + vecteurs) avec origine", async () => {
  const doc1 = {
    id: 1, source: "cours-maths", titre: "Les dérivées",
    extrait: "La dérivée d'une fonction mesure la pente.",
    texte: "La dérivée d'une fonction mesure la pente. Les mathématiques expliquent les variations.",
    embedding: "[1,0,0]",
  };
  const doc2 = {
    id: 2, source: "notes", titre: "La physique des ondes",
    extrait: "Les ondes sonores se propagent dans l'air.",
    texte: "Les ondes sonores se propagent dans l'air.",
    embedding: "[0,0,1]",
  };
  const db = fauxDb({
    fts: [{ id: 1 }],
    docs: { 1: doc1, 2: doc2 },
    vecteurs: [{ id: 1, embedding: "[1,0,0]" }, { id: 2, embedding: "[0,0,1]" }],
  });
  const res = await rechercher({ DB: db }, "Comment calculer une dérivée en mathématiques ?", {
    embedding: async () => [1, 0, 0],
  });
  assert.ok(res.length >= 1);
  assert.equal(res[0].id, 1);
  assert.equal(res[0].origine, "hybride");
  assert.ok(res[0].score > 0.5);
  assert.ok(!("texte" in res[0]), "seul l'extrait est renvoyé");

  const db2 = fauxDb({ like: [{ id: 2 }], docs: { 2: doc2 } });
  const res2 = await rechercher({ DB: db2 }, "ondes sonores");
  assert.equal(res2.length, 1);
  assert.equal(res2[0].id, 2);
  assert.equal(res2[0].origine, "mots");
  assert.equal((await rechercher({ DB: db2 }, "   ")).length, 0);
});

test("connaissance : édition Google Docs/Sheets par le PC (ou message clair)", async () => {
  const sans = await editerGoogle({}, { type: "doc", id: "abc", operation: "ajouter", contenu: "x" });
  assert.equal(sans.ok, false);
  assert.match(sans.erreur, /PC hors ligne/);
  let vu = null;
  const avec = await editerGoogle({}, { type: "sheet", id: "123", operation: "remplacer", contenu: "a,b" }, {
    envoyerActionPC: async (a) => { vu = a; return { ok: true }; },
  });
  assert.equal(avec.ok, true);
  assert.equal(vu.action, "google_editer");
  assert.equal(vu.type, "sheet");
  const mauvais = await editerGoogle({}, { type: "pdf", id: "123" }, { envoyerActionPC: async () => ({ ok: true }) });
  assert.equal(mauvais.ok, false);
});

test("connaissance : routes HTTP", async () => {
  const db = fauxDb();
  const env = { DB: db };
  const inconnu = await gererRoutesConnaissance(new Request("https://x/inconnu"), env, new URL("https://x/inconnu"));
  assert.equal(inconnu, null);

  let r = await gererRoutesConnaissance(new Request("https://x/connaissance/ajouter", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source: "cours", titre: "Énergie", texte: "La physique de l'énergie avec Erwan à Lancieux.", date: "2026-12-17" }),
  }), env, new URL("https://x/connaissance/ajouter"));
  let d = await r.json();
  assert.equal(r.status, 200);
  assert.equal(d.ok, true);
  assert.equal(d.chunks, 1);

  r = await gererRoutesConnaissance(new Request("https://x/connaissance/ajouter", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texte: "  " }),
  }), env, new URL("https://x/connaissance/ajouter"));
  assert.equal(r.status, 400);

  r = await gererRoutesConnaissance(new Request("https://x/connaissance"), env, new URL("https://x/connaissance"));
  d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.documents.length, 1);
  assert.ok(!("texte" in d.documents[0]), "la liste ne renvoie pas le texte complet");

  r = await gererRoutesConnaissance(new Request("https://x/connaissance/rechercher", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "physique énergie" }),
  }), env, new URL("https://x/connaissance/rechercher"));
  d = await r.json();
  assert.equal(d.ok, true);
  assert.ok(Array.isArray(d.resultats));
  assert.ok("sources" in d);

  r = await gererRoutesConnaissance(new Request("https://x/connaissance/rechercher?q="), env, new URL("https://x/connaissance/rechercher?q="));
  assert.equal(r.status, 400);

  r = await gererRoutesConnaissance(new Request("https://x/connaissance/supprimer", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: 1 }),
  }), env, new URL("https://x/connaissance/supprimer"));
  d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.supprime, 1);
  assert.ok(db.journal.some((j) => /DELETE FROM connaissances WHERE id = \?/.test(j.sql)));

  r = await gererRoutesConnaissance(new Request("https://x/graphe"), env, new URL("https://x/graphe"));
  d = await r.json();
  assert.equal(d.ok, true);
  assert.ok(Array.isArray(d.entites));
  assert.ok(Array.isArray(d.liens));

  r = await gererRoutesConnaissance(new Request("https://x/connaissance/google", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "doc", id: "abc", operation: "ajouter", contenu: "x" }),
  }), env, new URL("https://x/connaissance/google"));
  d = await r.json();
  assert.equal(d.ok, false);
  assert.match(d.erreur, /PC hors ligne/);
});

/* ---------- Chaînes de repli et coûts (P1.7) ---------- */

test("couts : prix estimés et calculs", () => {
  assert.ok(PRIX.deepgram_flux.estime);
  assert.ok(Math.abs(coutEstime("deepgram_flux", { minutes: 10 }) - 0.078) < 1e-9);
  assert.ok(Math.abs(coutEstime("gemini_flash_lite", { jetonsEntree: 1000000, jetonsSortie: 1000000 }) - 0.5) < 1e-9);
  assert.ok(Math.abs(coutEstime("gemini_flash", { jetonsEntree: 1000000, jetonsSortie: 0 }) - 0.30) < 1e-9);
  assert.equal(coutEstime("fish", { minutes: 100 }), 0);
  assert.equal(coutEstime("claude_pc", { minutes: 50 }), 0);
  assert.equal(coutEstime("inconnu", { minutes: 5 }), 0);
  assert.match(jourParis(new Date("2026-12-17T23:30:00Z")), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(CHAINES_REPLI.stt[0], "deepgram_flux");
  assert.equal(CHAINES_REPLI.tts[CHAINES_REPLI.tts.length - 1], "navigateur");
});

test("couts : disponibilité des fournisseurs et choix de la chaîne de repli", () => {
  assert.equal(fournisseurDisponible({}, "deepgram_flux"), false);
  assert.equal(fournisseurDisponible({ DEEPGRAM_API_KEY: "d" }, "deepgram_flux"), true);
  assert.equal(fournisseurDisponible({ GROQ_API_KEY: "g" }, "groq_stt"), true);
  assert.equal(fournisseurDisponible({ GEMINI_API_KEYS: "a,b" }, "gemini_flash"), true);
  assert.equal(fournisseurDisponible({ FISH_API_KEY: "f" }, "fish"), true);
  assert.equal(fournisseurDisponible({ ELEVENLABS_API_KEY: "e" }, "elevenlabs"), true);
  assert.equal(fournisseurDisponible({}, "claude_pc"), true);
  assert.equal(fournisseurDisponible({}, "navigateur"), true);

  const ttsVide = choisirFournisseur({}, "tts");
  assert.equal(ttsVide.fournisseur, "navigateur");
  assert.deepEqual(ttsVide.disponibles, ["navigateur"]);
  assert.equal(choisirFournisseur({ FISH_API_KEY: "f" }, "tts").fournisseur, "fish");
  assert.equal(choisirFournisseur({ GROQ_API_KEY: "g" }, "stt").fournisseur, "groq_stt");
  assert.equal(choisirFournisseur({ GEMINI_API_KEY: "g" }, "llm").fournisseur, "gemini_flash_lite");
  assert.equal(choisirFournisseur({ GEMINI_API_KEY: "g", DEEPGRAM_API_KEY: "d" }, "stt").fournisseur, "deepgram_flux");
  assert.equal(choisirFournisseur({}, "llm").fournisseur, "claude_pc");
  assert.deepEqual(choisirFournisseur({ DEEPGRAM_API_KEY: "d" }, "stt").disponibles, ["deepgram_flux", "deepgram_nova"]);
});

test("couts : enregistrement et résumé du jour", async () => {
  const db = fauxDb();
  const env = { DB: db };
  const r = await enregistrerCout(env, { fournisseur: "deepgram_flux", usage: "stt", unites: 1.5, coutUsd: 0.0117, jour: "2026-12-17" });
  assert.equal(r.ok, true);
  assert.equal(r.jour, "2026-12-17");
  assert.ok(db.journal.some((j) => /INSERT INTO couts_jour .* ON CONFLICT\(jour, fournisseur, usage\)/.test(j.sql)));
  assert.equal((await enregistrerCout({}, {})).ok, false);

  const db2 = fauxDb({
    couts: [
      { fournisseur: "deepgram_flux", usage: "stt", appels: 3, unites: 1.5, cout_usd: 0.0117 },
      { fournisseur: "fish", usage: "tts", appels: 5, unites: 0, cout_usd: 0 },
    ],
  });
  const resume = await resumeCouts({ DB: db2 }, "2026-12-17");
  assert.equal(resume.jour, "2026-12-17");
  assert.equal(resume.totalUsd, 0.0117);
  assert.equal(resume.appels, 8);
  assert.equal(resume.parFournisseur.length, 2);
  assert.equal(resume.parFournisseur[0].fournisseur, "deepgram_flux");
  assert.equal(resume.parFournisseur[0].usages[0].usage, "stt");
  const vide = await viderCouts(env);
  assert.equal(vide.ok, true);
});

test("couts : cache de réponses (clé stable, TTL, vidage)", async () => {
  const db = fauxDb();
  const env = { DB: db };
  const cle = cleCache("Bonjour JARVIS", "conversation");
  assert.equal(cle, cleCache("  bonjour   jarvis ", "conversation"));
  assert.notEqual(cle, cleCache("Bonjour JARVIS", "autre"));
  assert.equal(await cacheLire(env, cle), null);

  await cacheEcrire(env, cle, "réponse en cache", 60000);
  assert.equal(await cacheLire(env, cle), "réponse en cache");

  const cleExpiree = cleCache("expire");
  await cacheEcrire(env, cleExpiree, "vieux", -1000);
  assert.equal(await cacheLire(env, cleExpiree), null, "une entrée expirée n'est pas servie");
  assert.ok(db.journal.some((j) => /DELETE FROM cache_reponses WHERE cle = \?/.test(j.sql)));

  await cacheEcrire(env, cleExpiree, "neuf", 60000);
  assert.equal(await cacheLire(env, cleExpiree), "neuf");
  await cacheVider(env);
  assert.equal(await cacheLire(env, cle), null);
});

test("couts : routes HTTP", async () => {
  const db = fauxDb({ couts: [{ fournisseur: "groq_stt", usage: "stt", appels: 2, unites: 0.5, cout_usd: 0.000333 }] });
  const env = { DB: db, DEEPGRAM_API_KEY: "d", GEMINI_API_KEY: "g" };
  assert.equal(await gererRoutesCouts(new Request("https://x/ailleurs"), env, new URL("https://x/ailleurs")), null);

  let r = await gererRoutesCouts(new Request("https://x/couts/jour?jour=2026-12-17"), env, new URL("https://x/couts/jour?jour=2026-12-17"));
  let d = await r.json();
  assert.equal(r.status, 200);
  assert.equal(d.ok, true);
  assert.equal(d.jour, "2026-12-17");
  assert.equal(d.totalUsd, 0.000333);
  assert.ok(d.prix && d.prix.gemini_flash);

  r = await gererRoutesCouts(new Request("https://x/couts/repli"), env, new URL("https://x/couts/repli"));
  d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.choix.stt.fournisseur, "deepgram_flux");
  assert.equal(d.choix.llm.fournisseur, "gemini_flash_lite");
  assert.equal(d.choix.tts.fournisseur, "navigateur");
  assert.equal(d.disponibilite.elevenlabs, false);

  r = await gererRoutesCouts(new Request("https://x/couts/cache/vider", { method: "POST" }), env, new URL("https://x/couts/cache/vider"));
  d = await r.json();
  assert.equal(d.ok, true);
  assert.ok(db.journal.some((j) => /DELETE FROM cache_reponses/.test(j.sql)));

  r = await gererRoutesCouts(new Request("https://x/couts/jour", { method: "POST" }), env, new URL("https://x/couts/jour"));
  assert.equal(r.status, 405);
});

test("schémas : création idempotente", async () => {
  const db = fauxDb();
  const env = { DB: db };
  await schemaConnaissance(env);
  const avant = db.journal.length;
  await schemaConnaissance(env);
  assert.equal(db.journal.length, avant, "le schéma n'est créé qu'une fois par base");
  assert.ok(db.journal.some((j) => /CREATE TABLE IF NOT EXISTS connaissances/.test(j.sql)));
  assert.ok(db.journal.some((j) => /CREATE TABLE IF NOT EXISTS graphe_entites/.test(j.sql)));
  await schemaCouts(env);
  const apres = db.journal.length;
  await schemaCouts(env);
  assert.equal(db.journal.length, apres, "le schéma des coûts n'est créé qu'une fois par base");
  assert.ok(db.journal.some((j) => /CREATE TABLE IF NOT EXISTS couts_jour/.test(j.sql)));
  assert.ok(db.journal.some((j) => /CREATE TABLE IF NOT EXISTS cache_reponses/.test(j.sql)));
});
