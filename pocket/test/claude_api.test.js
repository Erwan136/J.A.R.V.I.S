import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  claudeApi, projetDocumentsTexte, canalDeChat, titreDepuisMessage, normaliserIdChat, idProjetValide,
} from "../claude_api.js";

/* Petit D1 de bureau : SQLite en memoire, meme surface que Cloudflare D1. */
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

async function appel(env, chemin, methode = "GET", corps) {
  const url = new URL("https://jarvis.test" + chemin);
  const options = { method: methode };
  if (corps !== undefined) {
    options.body = JSON.stringify(corps);
    options.headers = { "Content-Type": "application/json" };
  }
  const r = await claudeApi(new Request(url, options), env, url);
  if (!r) return { statut: 0, corps: null };
  return { statut: r.status, corps: await r.json() };
}

async function preparerFil(env) {
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS fil (id INTEGER PRIMARY KEY AUTOINCREMENT, canal TEXT, role TEXT, texte TEXT, cree TEXT)").run();
}

async function ecrireFil(env, canal, role, texte) {
  await preparerFil(env);
  await env.DB.prepare("INSERT INTO fil (canal, role, texte, cree) VALUES (?, ?, ?, ?)")
    .bind(canal, role, texte, new Date().toISOString()).run();
}

test("les helpers bornent l'identifiant, le canal et le titre", () => {
  assert.equal(normaliserIdChat("Ab3/../x y"), "Ab3xy");
  assert.equal(canalDeChat("principal"), "telephone");
  assert.equal(canalDeChat(""), "telephone");
  assert.equal(canalDeChat("abc123"), "chat:abc123");
  assert.equal(titreDepuisMessage("  un   titre   long  "), "un titre long");
  assert.ok(titreDepuisMessage("a".repeat(100)).length <= 61);
  assert.equal(idProjetValide("4"), 4);
  assert.equal(idProjetValide("0"), 0);
  assert.equal(idProjetValide("-2"), 0);
});

test("/chats ignore une route inconnue et sert la conversation principale", async () => {
  const env = { DB: new D1() };
  assert.equal(await claudeApi(new Request("https://x/autre"), env, new URL("https://x/autre")), null);
  const { statut, corps } = await appel(env, "/chats");
  assert.equal(statut, 200);
  assert.ok(corps.chats.some((c) => c.id === "principal" && c.titre === "Conversation principale"));
});

test("une conversation apparait apres son premier message, avec un titre deduit", async () => {
  const env = { DB: new D1() };
  const cree = await appel(env, "/chats", "POST", { titre: "" });
  assert.equal(cree.statut, 200);
  const id = cree.corps.chat.id;
  assert.ok(id && id.length <= 16);

  let liste = await appel(env, "/chats");
  assert.equal(liste.corps.chats.some((c) => c.id === id), false, "une conversation vide reste cachee");

  await ecrireFil(env, "chat:" + id, "user", "Comment organiser mes revisions de maths ?");
  await ecrireFil(env, "chat:" + id, "assistant", "Voici un plan en trois etapes.");

  liste = await appel(env, "/chats");
  const chat = liste.corps.chats.find((c) => c.id === id);
  assert.ok(chat);
  assert.match(chat.titre, /revisions de maths/);
  assert.equal(chat.nb, 2);
  assert.match(chat.extrait, /trois etapes/);

  const msgs = await appel(env, "/chats/messages?id=" + id);
  assert.equal(msgs.statut, 200);
  assert.equal(msgs.corps.messages.length, 2);
  assert.equal(msgs.corps.messages[0].role, "user");
  assert.equal(msgs.corps.messages[1].role, "assistant");
});

test("les messages de la conversation principale sont lisibles sans l'avoir listee avant", async () => {
  const env = { DB: new D1() };
  await ecrireFil(env, "telephone", "user", "premier message");
  const msgs = await appel(env, "/chats/messages?id=principal");
  assert.equal(msgs.statut, 200);
  assert.equal(msgs.corps.messages.length, 1);
  assert.equal(msgs.corps.chat.titre, "Conversation principale");
});

test("renommer et supprimer une conversation", async () => {
  const env = { DB: new D1() };
  const cree = await appel(env, "/chats", "POST", {});
  const id = cree.corps.chat.id;
  await ecrireFil(env, "chat:" + id, "user", "bonjour");

  const renomme = await appel(env, "/chats", "PATCH", { id, titre: "Révisions" });
  assert.equal(renomme.statut, 200);
  assert.equal(renomme.corps.chat.titre, "Révisions");

  const supprime = await appel(env, "/chats?id=" + id, "DELETE");
  assert.equal(supprime.statut, 200);
  const reste = env.DB.db.prepare("SELECT COUNT(*) AS n FROM fil WHERE canal = ?").get("chat:" + id);
  assert.equal(Number(reste.n), 0, "les messages partent avec la conversation");
  assert.equal(env.DB.db.prepare("SELECT COUNT(*) AS n FROM chats WHERE id = ?").get(id).n, 0);
});

test("supprimer la conversation principale vide son fil sans supprimer la ligne", async () => {
  const env = { DB: new D1() };
  await ecrireFil(env, "telephone", "user", "vieux message");
  await appel(env, "/chats");
  const r = await appel(env, "/chats?id=principal", "DELETE");
  assert.equal(r.statut, 200);
  assert.equal(env.DB.db.prepare("SELECT COUNT(*) AS n FROM fil WHERE canal = 'telephone'").get().n, 0);
  assert.equal(env.DB.db.prepare("SELECT COUNT(*) AS n FROM chats WHERE id = 'principal'").get().n, 1);
});

test("un projet garde ses documents et les fournit au modele", async () => {
  const env = { DB: new D1() };
  const cree = await appel(env, "/projets", "POST", { titre: "Dossier maths", description: "Revisions" });
  assert.equal(cree.statut, 200);
  const id = cree.corps.projet.id;
  assert.equal(cree.corps.projet.docs.length, 0);

  const doc = await appel(env, "/projets/docs", "POST", { projet_id: id, nom: "chapitre 3.md", texte: "# Derivees\nLa derivee de x2 est 2x." });
  assert.equal(doc.statut, 200);
  assert.ok(doc.corps.doc.id);

  const liste = await appel(env, "/projets");
  const projet = liste.corps.projets.find((p) => p.id === id);
  assert.ok(projet);
  assert.equal(projet.docs.length, 1);
  assert.equal(projet.docs[0].nom, "chapitre 3.md");
  assert.ok(projet.docs[0].taille > 10);

  await appel(env, "/projets", "PATCH", { id, instructions: "Repondre avec des exemples." });
  const contexte = await projetDocumentsTexte(env, id);
  assert.match(contexte, /Dossier maths/);
  assert.match(contexte, /chapitre 3\.md/);
  assert.match(contexte, /Repondre avec des exemples/);
  assert.match(contexte, /derivee de x2/i);
});

test("les documents sont bornes et valides", async () => {
  const env = { DB: new D1() };
  const projet = (await appel(env, "/projets", "POST", { titre: "Gros projet" })).corps.projet;
  assert.equal((await appel(env, "/projets/docs", "POST", { projet_id: projet.id, nom: "vide.txt", texte: "   " })).statut, 400);
  assert.equal((await appel(env, "/projets/docs", "POST", { projet_id: 999, nom: "x.txt", texte: "abc" })).statut, 400);
  assert.equal((await appel(env, "/projets/docs", "POST", { projet_id: projet.id, nom: "long.txt", texte: "a".repeat(300001) })).statut, 413);

  for (let i = 0; i < 3; i++) {
    await appel(env, "/projets/docs", "POST", { projet_id: projet.id, nom: "doc" + i + ".txt", texte: "b".repeat(12000) });
  }
  const contexte = await projetDocumentsTexte(env, projet.id);
  assert.ok(contexte.length <= 18000, "le contexte reste borne");
});

test("retirer un document met a jour la date du projet", async () => {
  const env = { DB: new D1() };
  const projet = (await appel(env, "/projets", "POST", { titre: "Projet doc" })).corps.projet;
  const doc = (await appel(env, "/projets/docs", "POST", { projet_id: projet.id, nom: "a.txt", texte: "bonjour" })).corps.doc;
  env.DB.db.prepare("UPDATE projets_chat SET maj = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(projet.id);
  const r = await appel(env, "/projets/docs?id=" + doc.id, "DELETE");
  assert.equal(r.statut, 200);
  const maj = env.DB.db.prepare("SELECT maj FROM projets_chat WHERE id = ?").get(projet.id).maj;
  assert.ok(maj > "2000-01-01T00:00:00.000Z", "la date du projet bouge apres le retrait");
  assert.equal(env.DB.db.prepare("SELECT COUNT(*) AS n FROM projet_docs WHERE id = ?").get(doc.id).n, 0);
});

test("supprimer un projet detache ses conversations sans les effacer", async () => {
  const env = { DB: new D1() };
  const projet = (await appel(env, "/projets", "POST", { titre: "Projet test" })).corps.projet;
  const chat = (await appel(env, "/chats", "POST", { projet_id: projet.id })).corps.chat;
  await ecrireFil(env, "chat:" + chat.id, "user", "question du projet");

  const r = await appel(env, "/projets?id=" + projet.id, "DELETE");
  assert.equal(r.statut, 200);
  assert.equal(env.DB.db.prepare("SELECT COUNT(*) AS n FROM projets_chat WHERE id = ?").get(projet.id).n, 0);
  const ligne = env.DB.db.prepare("SELECT projet_id FROM chats WHERE id = ?").get(chat.id);
  assert.equal(ligne.projet_id, null);
  assert.equal(env.DB.db.prepare("SELECT COUNT(*) AS n FROM fil WHERE canal = ?").get("chat:" + chat.id).n, 1);
});

test("un jeton Google seul ne suffit pas pour dire connecte", async () => {
  const env = { DB: new D1(), GOOGLE_REFRESH_TOKEN: "jeton" };
  const { corps } = await appel(env, "/connecteurs");
  const google = corps.connecteurs.find((c) => c.id === "google");
  assert.equal(google.etat, "non");
});

test("les connecteurs disent la verite sur l'etat reel", async () => {
  const env = { DB: new D1(), GOOGLE_REFRESH_TOKEN: "jeton", GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" };
  const { statut, corps } = await appel(env, "/connecteurs");
  assert.equal(statut, 200);
  const parId = Object.fromEntries(corps.connecteurs.map((c) => [c.id, c]));
  assert.equal(parId.google.etat, "connecte");
  assert.equal(parId.google.url, "/google");
  assert.equal(parId.telegram.etat, "non");
  assert.equal(parId.github.etat, "connecte");
  assert.equal(parId.sites.etat, "non");
  for (const c of corps.connecteurs) {
    assert.ok(c.nom && c.description);
    if (c.etat === "bientot") { assert.equal(c.action, "bientot"); continue; }
    assert.ok(c.url && c.action);
    assert.ok(c.etat === "connecte" || c.etat === "non");
  }
});
