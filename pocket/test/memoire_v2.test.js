import test from "node:test";
import assert from "node:assert/strict";

import {
  FICHIERS_DEFAUT,
  normaliserTexte,
  similarite,
  estContradiction,
  schemaMemoireV2,
  lireFichiers,
  ecrireFichier,
  lireFaits,
  ajouterFait,
  invaliderFait,
  rechercherSouvenirs,
  citerSouvenirs,
  reverie,
  gererRoutesMemoireV2,
} from "../memoire_v2.js";

function baseFactice({ fil = [], taches = [], cerveau = true } = {}) {
  const etat = { fichiers: new Map(), faits: [], fil, taches, pensees: [], seq: 0 };

  function execAll(sql, args) {
    const q = sql.replace(/\s+/g, " ").trim();
    if (/^SELECT nom, contenu, maj FROM memoire_fichiers$/i.test(q)) {
      return [...etat.fichiers.entries()].map(([nom, v]) => ({ nom, contenu: v.contenu, maj: v.maj }));
    }
    if (/^SELECT \* FROM faits_v2/i.test(q)) {
      let rows = etat.faits.slice();
      if (/statut = 'actif'/.test(q)) rows = rows.filter((f) => f.statut === "actif");
      if (/texte_norm LIKE \?/.test(q)) {
        const motif = String(args[0] || "").replace(/%/g, "");
        rows = rows.filter((f) => f.texte_norm.includes(motif));
      }
      rows.sort((a, b) => b.confiance - a.confiance || b.id - a.id);
      const lim = Number(args[args.length - 1]) || 100;
      return rows.slice(0, lim).map((f) => ({ ...f }));
    }
    if (/^SELECT last_insert_rowid\(\) AS id$/i.test(q)) return [{ id: etat.seq }];
    if (/FROM fil/i.test(q)) {
      if (/substr\(cree, 1, 10\) = \?/i.test(q)) {
        return etat.fil.filter((m) => String(m.cree || "").slice(0, 10) === args[0]).map((m) => ({ ...m }));
      }
      if (/cree LIKE \?/i.test(q)) {
        const debut = String(args[0] || "").replace(/%/g, "");
        return etat.fil.filter((m) => String(m.cree || "").startsWith(debut)).map((m) => ({ ...m }));
      }
      return [];
    }
    if (/FROM espace_taches/i.test(q)) return etat.taches.map((t) => ({ ...t }));
    return [];
  }

  function execRun(sql, args) {
    const q = sql.replace(/\s+/g, " ").trim();
    if (/^CREATE /i.test(q)) return { success: true, meta: {} };
    if (/^INSERT INTO memoire_fichiers/i.test(q)) {
      etat.fichiers.set(args[0], { contenu: args[1], maj: args[2] });
      return { success: true, meta: { changes: 1 } };
    }
    if (/^INSERT INTO faits_v2/i.test(q)) {
      etat.seq += 1;
      const [texte, texte_norm, categorie, source, confiance, cree, maj] = args;
      etat.faits.push({
        id: etat.seq, texte, texte_norm, categorie, source, confiance,
        statut: "actif", cree, maj, invalide_le: "", remplace_par: null,
      });
      return { success: true, meta: { changes: 1, last_row_id: etat.seq } };
    }
    if (/^UPDATE faits_v2 SET statut = 'contredit'/i.test(q)) {
      const [maj, id] = args;
      let n = 0;
      for (const f of etat.faits) {
        if (f.id === id && f.statut === "actif") { f.statut = "contredit"; f.maj = maj; n += 1; }
      }
      return { success: true, meta: { changes: n } };
    }
    if (/^UPDATE faits_v2 SET statut = 'perime'/i.test(q)) {
      const [invalide_le, maj, remplace_par, id] = args;
      let n = 0;
      for (const f of etat.faits) {
        if (f.id === id && f.statut !== "perime") {
          f.statut = "perime"; f.invalide_le = invalide_le; f.maj = maj; f.remplace_par = remplace_par; n += 1;
        }
      }
      return { success: true, meta: { changes: n } };
    }
    if (/^INSERT OR IGNORE INTO cerveau_pensees/i.test(q)) {
      if (!cerveau) throw new Error("table absente");
      etat.pensees.push(args);
      return { success: true, meta: { changes: 1 } };
    }
    return { success: true, meta: { changes: 0 } };
  }

  const db = {
    prepare(sql) {
      let args = [];
      const s = {
        bind(...a) { args = a; return s; },
        async run() { return execRun(sql, args); },
        async all() { return { results: execAll(sql, args) }; },
        async first() { const r = execAll(sql, args); return r[0] || null; },
      };
      return s;
    },
    batch: async () => [],
  };
  return { etat, db };
}

function req(methode, chemin, corps) {
  const init = { method: methode, headers: { "Content-Type": "application/json" } };
  if (corps !== undefined) init.body = JSON.stringify(corps);
  return new Request("https://jarvis.test" + chemin, init);
}

test("normalisation, similarité et détection de contradictions", () => {
  assert.equal(normaliserTexte("  Le Café  de Monsieur ! "), "le cafe de monsieur");
  assert.ok(similarite("Monsieur aime le café", "Monsieur aime beaucoup le café") > 0.8);
  assert.equal(similarite("Monsieur aime le café", "Il pleut à Lancieux"), 0);
  assert.equal(estContradiction("Monsieur aime le café", "Monsieur n'aime pas le café"), true);
  assert.equal(estContradiction("Monsieur a 15 ans", "Monsieur a 16 ans"), true);
  assert.equal(estContradiction("Monsieur aime le café", "Monsieur aime le thé"), false);
  assert.equal(estContradiction("Monsieur aime le café", "Il pleut à Lancieux"), false);
  assert.equal(estContradiction("Monsieur aime le café", "Monsieur aime le café"), false);
});

test("fichiers mémoire : valeurs par défaut, écriture, validation", async () => {
  const { db } = baseFactice();
  const env = { DB: db };
  const fichiers = await lireFichiers(env);
  for (const nom of ["SOUL", "IDENTITY", "USER", "MEMORY"]) {
    assert.equal(fichiers[nom], FICHIERS_DEFAUT[nom]);
    assert.ok(fichiers[nom].length > 20);
  }
  const r = await ecrireFichier(env, "user", "# Profil\n- Aime le wing foil.");
  assert.equal(r.ok, true);
  assert.equal(r.nom, "USER");
  assert.equal((await lireFichiers(env)).USER, "# Profil\n- Aime le wing foil.");
  assert.equal((await ecrireFichier(env, "INCONNU", "x")).ok, false);
  assert.equal((await ecrireFichier(env, "SOUL", "x".repeat(20001))).ok, false);
  assert.equal((await ecrireFichier(env, "SOUL", "x".repeat(20000))).ok, true);
});

test("faits datés : ajout, déduplication, contradiction, invalidation", async () => {
  const { etat, db } = baseFactice();
  const env = { DB: db };
  await schemaMemoireV2(env);

  const a = await ajouterFait(env, { texte: "Monsieur aime le café", source: "test", confiance: 80 });
  assert.equal(a.ok, true);
  assert.equal(a.doublon, false);
  assert.ok(a.id > 0);
  assert.equal(a.a_verifier, false);

  const doublon = await ajouterFait(env, { texte: "Monsieur aime beaucoup le café", source: "test" });
  assert.equal(doublon.doublon, true);
  assert.equal(doublon.id, a.id);
  assert.equal(etat.faits.length, 1);

  const b = await ajouterFait(env, { texte: "Monsieur n'aime pas le café", source: "test", confiance: 90 });
  assert.equal(b.doublon, false);
  assert.deepEqual(b.conflit, [a.id]);
  assert.equal(b.a_verifier, true);
  assert.equal(etat.faits.find((f) => f.id === a.id).statut, "contredit");

  const actifs = await lireFaits(env, { actifs: true });
  assert.equal(actifs.length, 1);
  assert.equal(actifs[0].id, b.id);
  assert.equal(actifs[0].source, "test");
  assert.equal(actifs[0].confiance, 90);

  const inv = await invaliderFait(env, b.id);
  assert.equal(inv.ok, true);
  assert.equal(inv.modifie, true);
  assert.equal((await lireFaits(env, { actifs: true })).length, 0);
  assert.equal((await invaliderFait(env, b.id)).modifie, false);
  assert.equal((await invaliderFait(env, "abc")).ok, false);
  const historique = await lireFaits(env, { actifs: false });
  assert.equal(historique.length, 2);
  assert.equal(historique.find((f) => f.id === b.id).statut, "perime");
});

test("souvenirs pertinents et citation", async () => {
  const { db } = baseFactice();
  const env = { DB: db };
  await ajouterFait(env, { texte: "Monsieur fait du wing foil à Lancieux", source: "conversation" });
  await ajouterFait(env, { texte: "Le chat de Monsieur s'appelle Pixel", source: "conversation" });
  await ecrireFichier(env, "USER", "# Profil\n- Vacances à Lancieux chaque été.\n- Aime les documentaires.");

  const s1 = await rechercherSouvenirs(env, "Où est-ce que je fais du wing foil ?");
  assert.ok(s1.length >= 1);
  assert.equal(s1[0].type, "fait");
  assert.match(s1[0].texte, /wing foil/);
  assert.equal(s1[0].source, "conversation");

  const s2 = await rechercherSouvenirs(env, "Lancieux");
  assert.ok(s2.some((s) => s.type === "fichier" && s.fichier === "USER"));
  assert.equal(await rechercherSouvenirs(env, "").then((x) => x.length), 0);

  const citation = citerSouvenirs(s1);
  assert.match(citation, /^D'après mes souvenirs : « /);
  assert.equal(citerSouvenirs([]), "");
});

test("rêverie : résumé, MEMORY daté, contradictions, sujets, faits candidats", async () => {
  const { etat, db } = baseFactice({
    fil: [
      { role: "user", texte: "Je m'appelle Erwan et j'aime le wing foil", canal: "telephone", cree: "2026-12-17T08:00:00.000Z" },
      { role: "assistant", texte: "Bien noté, Monsieur.", canal: "telephone", cree: "2026-12-17T08:00:05.000Z" },
      { role: "user", texte: "Quelle heure est-il ?", canal: "telephone", cree: "2026-12-17T09:00:00.000Z" },
      { role: "user", texte: "Message d'un autre jour", canal: "telephone", cree: "2026-12-16T09:00:00.000Z" },
    ],
    taches: [{ titre: "Réviser les maths", echeance: "2026-12-17" }],
  });
  const env = { DB: db };
  await schemaMemoireV2(env);
  // Deux faits contradictoires insérés directement pour vérifier la détection.
  etat.seq = 2;
  etat.faits.push(
    { id: 1, texte: "Monsieur aime le café", texte_norm: "monsieur aime le cafe", categorie: "general", source: "a", confiance: 70, statut: "actif", cree: "", maj: "", invalide_le: "", remplace_par: null },
    { id: 2, texte: "Monsieur n'aime pas le café", texte_norm: "monsieur n aime pas le cafe", categorie: "general", source: "b", confiance: 70, statut: "actif", cree: "", maj: "", invalide_le: "", remplace_par: null },
  );

  let appele = 0;
  const r = await reverie(env, {
    jour: "2026-12-17",
    deps: { resumer: async (o) => { appele += 1; assert.equal(o.jour, "2026-12-17"); return "Résumé modèle de la journée."; } },
  });
  assert.equal(appele, 1);
  assert.equal(r.ok, true);
  assert.equal(r.jour, "2026-12-17");
  assert.equal(r.resume, "Résumé modèle de la journée.");
  assert.equal(r.fichierMaj, true);
  assert.equal(r.contradictions.length, 1);
  assert.deepEqual(r.contradictions[0].textes, ["Monsieur aime le café", "Monsieur n'aime pas le café"]);
  assert.ok(r.sujets.length >= 2 && r.sujets.length <= 3);
  assert.ok(r.sujets.some((s) => /Réviser les maths/.test(s)));
  assert.ok(r.faitsAjoutes.some((f) => /wing foil/.test(f.texte)));

  const memoire = (await lireFichiers(env)).MEMORY;
  assert.match(memoire, /## Rêverie du 2026-12-17/);
  assert.match(memoire, /Résumé modèle de la journée\./);
  assert.match(memoire, /Sujets du lendemain/);
  assert.equal(etat.pensees.length, 1);
  assert.equal(etat.pensees[0][1], "2026-12-17");

  // Sans modèle : résumé heuristique, et pas de plantage si le journal cerveau est absent.
  const { db: db2 } = baseFactice({ cerveau: false });
  const r2 = await reverie({ DB: db2 }, { jour: "2026-12-17" });
  assert.equal(r2.ok, true);
  assert.match(r2.resume, /Journée du 2026-12-17 : 0 échange/);
  assert.equal(r2.sujets.length, 3);
});

test("routes HTTP /memoire/v2", async () => {
  const { db } = baseFactice();
  const env = { DB: db };
  const url = (chemin) => new URL("https://jarvis.test" + chemin);

  const vide = await gererRoutesMemoireV2(req("GET", "/autre"), env, url("/autre"));
  assert.equal(vide, null);

  let r = await gererRoutesMemoireV2(req("GET", "/memoire/v2"), env, url("/memoire/v2"));
  assert.equal(r.status, 200);
  let d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.fichiers.length, 4);
  assert.equal(d.fichiers[0].nom, "SOUL");
  assert.deepEqual(d.faits, []);

  r = await gererRoutesMemoireV2(req("POST", "/memoire/v2", { fichier: "USER", contenu: "# Profil\n- Erwan" }), env, url("/memoire/v2"));
  assert.equal(r.status, 200);
  d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.nom, "USER");

  r = await gererRoutesMemoireV2(req("POST", "/memoire/v2", { fichier: "USER" }), env, url("/memoire/v2"));
  assert.equal(r.status, 400);

  r = await gererRoutesMemoireV2(req("POST", "/memoire/v2/faits", { texte: "Monsieur aime le café", source: "test" }), env, url("/memoire/v2/faits"));
  assert.equal(r.status, 200);
  d = await r.json();
  assert.equal(d.ok, true);
  const id = d.id;

  r = await gererRoutesMemoireV2(req("GET", "/memoire/v2/faits?q=café"), env, url("/memoire/v2/faits?q=caf%C3%A9"));
  d = await r.json();
  assert.equal(d.faits.length, 1);
  assert.equal(d.faits[0].id, id);

  r = await gererRoutesMemoireV2(req("GET", "/memoire/v2/souvenirs?texte=café"), env, url("/memoire/v2/souvenirs?texte=caf%C3%A9"));
  d = await r.json();
  assert.equal(d.ok, true);
  assert.ok(d.souvenirs.length >= 1);
  assert.match(d.citation, /café/);

  r = await gererRoutesMemoireV2(req("DELETE", "/memoire/v2/faits?id=" + id), env, url("/memoire/v2/faits?id=" + id));
  d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.modifie, true);

  r = await gererRoutesMemoireV2(req("POST", "/memoire/v2/reverie", { jour: "2026-12-17" }), env, url("/memoire/v2/reverie"));
  d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.jour, "2026-12-17");

  r = await gererRoutesMemoireV2(req("PUT", "/memoire/v2"), env, url("/memoire/v2"));
  assert.equal(r.status, 405);

  const sansBase = await gererRoutesMemoireV2(req("GET", "/memoire/v2"), {}, url("/memoire/v2"));
  assert.equal(sansBase.status, 500);
});
