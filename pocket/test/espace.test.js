import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { espaceAction, espaceExecuter, agentCapture, commandeDirecte, intentionLocale, reponseLocale, poulsEspace, pcPrendre, pcResultat, routinesExecuter, relaisClaude, pcNoterVu } from "../espace_serveur.js";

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

const PARTAGE = { env: { DB: new D1() }, jetonGoogle: async () => null, jetonGoogle2: async () => null };
const TABLES = ["espace_taches", "espace_projets", "espace_dossiers", "espace_notes",
  "espace_fichiers", "espace_objectifs", "espace_jalons", "espace_journal", "espace_alertes", "espace_actions_pc", "espace_routines"];

/* espacePreparer ne cree les tables qu'une fois par isolation : on partage donc
   une seule base et on la vide entre les tests. */
async function propre() {
  await espaceAction(PARTAGE, { action: "etat" });
  for (const t of TABLES) PARTAGE.env.DB.db.exec("DELETE FROM " + t);
  try { PARTAGE.env.DB.db.exec("DELETE FROM reglages WHERE cle = 'pc_vu'"); } catch (e) { /* table pas encore creee */ }
  await espaceAction(PARTAGE, { action: "etat" });
  return PARTAGE;
}

function jourDans(n) {
  const d = new Date(Date.now() + n * 86400000);
  return new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(d);
}

test("une tache creee peut etre annulee depuis le journal", async () => {
  const c = await propre();
  const t = await espaceAction(c, { action: "tache", op: "creer", titre: "ranger le bureau", jour: "" });
  assert.ok(t.id, "la tache recoit un identifiant");

  const j = await espaceAction(c, { action: "journal" });
  const ligne = j.journal[0];
  assert.match(ligne.resume, /ranger le bureau/);
  assert.equal(ligne.annulable, true);

  await espaceAction(c, { action: "annuler", id: ligne.id });
  const apres = await espaceAction(c, { action: "etat" });
  assert.equal(apres.taches.filter((x) => x.titre === "ranger le bureau").length, 0);
});

test("les missions rassemblent les demandes de code et les missions des agents", async () => {
  const c = await propre();
  c.env.DB.db.exec("CREATE TABLE IF NOT EXISTS propositions (id INTEGER PRIMARY KEY AUTOINCREMENT, demande TEXT, resume TEXT, statut TEXT, cible TEXT, cree TEXT, maj TEXT)");
  c.env.DB.db.exec("DELETE FROM propositions");
  c.env.DB.db.exec("INSERT INTO propositions (demande, resume, statut, cible, cree, maj) VALUES ('ajoute un onglet missions', '', 'deployee_cloudflare', 'web', '2026-12-13T00:00:00Z', '2026-12-13T00:00:00Z')");
  c.env.DB.db.exec("CREATE TABLE IF NOT EXISTS missions (id TEXT PRIMARY KEY, but TEXT, statut TEXT, erreur TEXT, cree TEXT, maj TEXT)");
  c.env.DB.db.exec("DELETE FROM missions");
  c.env.DB.db.exec("INSERT INTO missions (id, but, statut, erreur, cree, maj) VALUES ('m1', 'range mon bureau', 'fini', '', '2026-12-13T00:00:00Z', '2026-12-13T00:00:00Z')");

  const d = await espaceAction(c, { action: "missions" });
  assert.equal(d.ok, true);
  assert.equal(d.demandes.length, 1);
  assert.equal(d.demandes[0].demande, "ajoute un onglet missions");
  assert.equal(d.agents.length, 1);
  assert.equal(d.agents[0].but, "range mon bureau");
});

test("une suppression annulee remet la tache exactement comme avant", async () => {
  const c = await propre();
  const jour = jourDans(10);
  const t = await espaceAction(c, { action: "tache", op: "creer", titre: "appeler le dentiste", jour, priorite: 1 });
  await espaceAction(c, { action: "tache", op: "suppr", id: t.id });
  let etat = await espaceAction(c, { action: "etat" });
  assert.equal(etat.taches.length, 0);

  const j = await espaceAction(c, { action: "journal" });
  const suppr = j.journal.find((x) => /supprim/.test(x.resume));
  assert.ok(suppr, "la suppression est journalisee");
  await espaceAction(c, { action: "annuler", id: suppr.id });

  etat = await espaceAction(c, { action: "etat" });
  const retrouvee = etat.taches.find((x) => x.id === t.id);
  assert.ok(retrouvee, "la tache est revenue");
  assert.equal(retrouvee.titre, "appeler le dentiste");
  assert.equal(retrouvee.jour, jour);
  assert.equal(Number(retrouvee.priorite), 1);
});

test("une capture iPhone cree une tache, puis ne la duplique pas", async () => {
  const c = await propre();
  const texte = "capture de test " + Date.now();
  const r = await agentCapture(c, { type: "tache", texte, source: "test" });
  assert.equal(r.statut, "traite");
  assert.equal(r.taches.length, 1);
  const etat = await espaceAction(c, { action: "etat" });
  assert.ok(etat.taches.some((t) => t.titre === texte));

  const bis = await agentCapture(c, { type: "tache", texte, source: "test" });
  assert.equal(bis.deja, true);
  assert.equal((await espaceAction(c, { action: "etat" })).taches.filter((t) => t.titre === texte).length, 1);
});

test("une photo ecole devient des taches dans le projet Ecole", async () => {
  const c = await propre();
  const titre = "rendre le DM " + Date.now();
  const r = await agentCapture(c, {
    type: "ecole",
    source: "test",
    resume: "Une convocation et un devoir a rendre.",
    actions: [{ titre, jour: jourDans(3) }, { titre: "relire la lecon", jour: "" }],
  });
  assert.equal(r.statut, "traite");
  assert.equal(r.taches.length, 2);
  const etat = await espaceAction(c, { action: "etat" });
  assert.ok(etat.taches.some((t) => t.titre === titre));
  assert.ok(etat.projets.some((p) => p.titre === "Ecole"));
});

test("une capture texte devient une note dans Captures", async () => {
  const c = await propre();
  const texte = "note de test " + Date.now();
  const r = await agentCapture(c, { type: "note", texte, source: "test" });
  assert.equal(r.statut, "traite");
  const etat = await espaceAction(c, { action: "etat" });
  assert.ok(etat.notes.some((n) => n.contenu === texte));
  assert.ok(etat.dossiers.some((d) => d.nom === "Captures"));
});

test("objectif, jalons et progression", async () => {
  const c = await propre();
  const o = await espaceAction(c, {
    action: "objectif", op: "creer", titre: "Payer le velo", cible: "500 EUR",
    echeance: "2026-12-31", jalons: ["Ouvrir le livret", "Vendre le vieux"],
  });
  assert.ok(o.id);
  let l = await espaceAction(c, { action: "objectifs" });
  assert.equal(l.objectifs.length, 1);
  assert.equal(l.jalons.length, 2);

  const jalon = l.jalons[0];
  await espaceAction(c, { action: "jalon", op: "fait", id: jalon.id, fait: 1 });
  l = await espaceAction(c, { action: "objectifs" });
  assert.equal(l.jalons.filter((j) => Number(j.fait)).length, 1);

  await espaceAction(c, { action: "jalon", op: "creer", objectif_id: o.id, titre: "Economiser 20 EUR par mois" });
  l = await espaceAction(c, { action: "objectifs" });
  assert.equal(l.jalons.length, 3);

  await espaceAction(c, { action: "objectif", op: "suppr", id: o.id });
  l = await espaceAction(c, { action: "objectifs" });
  assert.equal(l.objectifs.length, 0);
  assert.equal(l.jalons.length, 0, "les jalons partent avec l'objectif");
});

test("le pouls signale le retard une seule fois par jour", async () => {
  const c = await propre();
  const t = await espaceAction(c, { action: "tache", op: "creer", titre: "rendre le dossier", jour: "2026-01-05" });
  assert.ok(t.id);

  const premier = await poulsEspace(c);
  assert.ok(premier.nouvelles.length >= 1, "au moins une alerte");
  assert.match(premier.nouvelles.join(" "), /retard/);

  const second = await poulsEspace(c);
  assert.equal(second.nouvelles.length, 0, "pas de doublon le meme jour");

  const vues = await espaceAction(c, { action: "alertes", op: "vu" });
  assert.equal(vues.ok, true);
  const reste = await espaceAction(c, { action: "alertes" });
  assert.equal(reste.alertes.length, 0);
});

test("un projet dort et le pouls le dit", async () => {
  const c = await propre();
  const p = await espaceAction(c, { action: "projet", op: "creer", titre: "Demenagement" });
  await c.env.DB.prepare("UPDATE espace_projets SET maj = ? WHERE id = ?").bind(jourDans(-30), p.id).run();

  const r = await poulsEspace(c);
  assert.match(r.nouvelles.join(" "), /Demenagement/);
  assert.match(r.nouvelles.join(" "), /n'a pas bougé/);
});

test("une action PC sure part seule, une action sensible attend un accord", async () => {
  const c = await propre();
  const url = await espaceAction(c, { action: "pc", op: "creer", action_pc: "ouvrir_url", cible: "https://example.com" });
  assert.equal(url.confirmation, false);

  const premiere = await pcPrendre(c);
  assert.equal(premiere.action, "ouvrir_url");
  assert.equal(premiere.cible, "https://example.com");
  assert.equal((await pcPrendre(c)).vide, true, "une seule action a la fois");

  await pcResultat(c, { id: premiere.id, ok: true, resultat: "ouvert" });
  const liste = await espaceAction(c, { action: "pc" });
  assert.equal(liste.actions[0].statut, "faite");
  assert.equal(liste.actions[0].resultat, "ouvert");

  const stop = await espaceAction(c, { action: "pc", op: "creer", action_pc: "eteindre" });
  assert.equal(stop.confirmation, true);
  assert.equal((await pcPrendre(c)).vide, true, "rien ne part sans confirmation");

  await espaceAction(c, { action: "pc", op: "confirmer", id: stop.id });
  const apres = await pcPrendre(c);
  assert.equal(apres.action, "eteindre");
});

test("le serveur refuse une URL douteuse et une action inconnue", async () => {
  const c = await propre();
  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "ouvrir_url", cible: "fichier:///etc/passwd" }), /URL/);
  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "formater_disque" }), /inconnue/);
});

test("les applications autorisees s'ouvrent, une commande libre est refusee", async () => {
  const c = await propre();
  const r = await espaceAction(c, { action: "pc", op: "creer", action_pc: "ouvrir_app", cible: "Chrome" });
  assert.equal(r.confirmation, false);
  const prise = await pcPrendre(c);
  assert.equal(prise.action, "ouvrir_app");
  assert.equal(prise.cible, "chrome");
  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "ouvrir_app", cible: "cmd /c calc" }), /application/);
});

test("l'outil action_pc propose bien une action au lieu de refuser", async () => {
  const c = await propre();
  const texte = await espaceExecuter(c, "action_pc", { action: "ouvrir_url", cible: "https://www.ecoledirecte.com" });
  assert.match(texte, /proposée/);
  assert.match(texte, /agent PC/);
  const liste = await espaceAction(c, { action: "pc" });
  assert.equal(liste.actions.length, 1);
  assert.equal(liste.actions[0].action, "ouvrir_url");
  assert.equal(liste.actions[0].statut, "attente");
});

test("« ouvre ecoledirecte.com » devient un ordre direct, pas un refus", () => {
  const r = commandeDirecte("ouvre ecoledirecte.com");
  assert.deepEqual(r, { outil: "ouvrir", args: { url: "https://ecoledirecte.com" } });

  const avecJarvis = commandeDirecte("Jarvis, ouvre https://example.com/a?b=1");
  assert.equal(avecJarvis.args.url, "https://example.com/a?b=1");

  assert.equal(commandeDirecte("ouvre École Directe").args.url, "https://www.ecoledirecte.com");
  assert.equal(commandeDirecte("ouvre le site de l'école directe").args.url, "https://www.ecoledirecte.com");
  // ce que la dictee entend souvent : sans le e final, sans accent, en majuscules
  assert.equal(commandeDirecte("ouvre école direct").args.url, "https://www.ecoledirecte.com");
  assert.equal(commandeDirecte("OK, ouvre école direct").args.url, "https://www.ecoledirecte.com");
  assert.equal(commandeDirecte("hey jarvis, ouvre youtube").args.url, "https://www.youtube.com");
  assert.equal(commandeDirecte("OUVRE ECOLE DIRECT").args.url, "https://www.ecoledirecte.com");
  assert.equal(commandeDirecte("Ouvre École Directe.").args.url, "https://www.ecoledirecte.com");

  assert.equal(commandeDirecte("éteins le pc").args.action, "eteindre");
  assert.equal(commandeDirecte("verrouille la session").args.action, "verrouiller");
  assert.equal(commandeDirecte("capture l'écran").args.action, "capture_ecran");
  assert.deepEqual(commandeDirecte("ouvre l'application chrome"), { outil: "action_pc", args: { action: "ouvrir_app", cible: "chrome" } });
  assert.deepEqual(commandeDirecte("ouvre Chrome"), { outil: "action_pc", args: { action: "ouvrir_app", cible: "chrome" } });
});

test("les phrases qui ne sont pas des ordres nets ne sont pas detournees", () => {
  for (const q of ["quel temps fait-il", "comment ça va", "ouvre-moi des perspectives", "parle-moi de l'école"]) {
    assert.equal(commandeDirecte(q), null, q);
  }
});

test("une salutation n'est pas prise pour un ordre direct", () => {
  for (const q of ["Salut Jarvis.", "bonjour", "Bonsoir, ça va ?"]) {
    assert.equal(commandeDirecte(q), null, q);
  }
});

test("un site inconnu ne part pas en recherche : on demande l'adresse", () => {
  const r = commandeDirecte("ouvre un machin flou");
  assert.equal(r.outil, "ouvrir");
  assert.equal(r.args.url, "");
  assert.match(r.args.demande, /machin/);
});

test("les salutations, l'heure et la date se repondent sans Gemini", () => {
  for (const q of ["Salut Jarvis.", "bonjour", "Bonsoir, ça va ?", "Salut Jarvis, ça va ?", "Jarvis, tu es là ?", "Tu m'entends, Javis ?", "merci beaucoup", "au revoir", "on est le combien", "le combien sommes-nous"]) {
    assert.ok(intentionLocale(q), q);
  }
  // Formulations vocales reelles : « Ok Jarvis tu m'entends ? », « Est-ce que ça va ? ».
  assert.equal(intentionLocale("Ok Jarvis, tu m'entends ?"), "presence");
  assert.equal(intentionLocale("Est-ce que tu m'entends ?"), "presence");
  assert.equal(intentionLocale("Est-ce que ça va ?"), "etat");
  assert.equal(intentionLocale("Jarvis, ça va ?"), "etat");
  assert.equal(intentionLocale("Comment tu vas ?"), "etat");
  assert.equal(intentionLocale("Sa va ?"), "etat");
  assert.equal(intentionLocale("Dis-moi, tu vas bien ?"), "etat");
  assert.equal(intentionLocale("Merci Jarvis."), "merci");
  assert.equal(intentionLocale("Ok Jarvis, bonjour."), "salutation");
  assert.equal(intentionLocale("Est-ce que tout va bien ?"), "etat");
  assert.equal(intentionLocale("Ça va et toi ?"), "etat");
  assert.equal(intentionLocale("Comment ça va aujourd'hui ?"), "etat");
  assert.equal(intentionLocale("Ok Jarvis"), "presence");
  assert.equal(intentionLocale("Allo ?"), "presence");
  assert.match(reponseLocale("capacites", new Date("2026-11-29T20:52:00+01:00")), /jours fériés/);
  for (const q of ["ouvre école directe", "explique Pythagore", "quel temps fait-il", "mon plan de la journée"]) {
    assert.equal(intentionLocale(q), null, q);
  }
  const d = new Date("2026-11-29T20:52:00+01:00");
  assert.equal(reponseLocale("heure", d), "Il est 20 h 52, Monsieur.");
  assert.match(reponseLocale("date", d), /^Nous sommes le .*29 novembre 2026\.$/);
  const saluts = [reponseLocale("salutation", d), reponseLocale("salutation", d), reponseLocale("salutation", d)];
  assert.match(saluts[0], /^Bonsoir/);
  assert.notEqual(saluts[0], saluts[1], "deux salutations consecutives ne doivent pas etre identiques");
  assert.notEqual(saluts[1], saluts[2], "deux salutations consecutives ne doivent pas etre identiques");
});

test("v180 : les nouvelles actions PC sont validees et classees par danger", async () => {
  const c = await propre();
  const tape = await espaceAction(c, { action: "pc", op: "creer", action_pc: "taper_texte", cible: "Bonjour\nà tous" });
  assert.equal(tape.confirmation, false);
  const prise = await pcPrendre(c);
  assert.equal(prise.action, "taper_texte");
  assert.equal(prise.cible, "Bonjour\nà tous", "le texte garde ses accents et ses retours a la ligne");
  await pcResultat(c, { id: prise.id, ok: true, resultat: "texte tape" });

  const racc = await espaceAction(c, { action: "pc", op: "creer", action_pc: "raccourci", cible: "Tout sélectionner" });
  assert.equal(racc.confirmation, false);
  assert.equal((await pcPrendre(c)).cible, "tout_selectionner");
  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "raccourci", cible: "executer" }), /raccourci/);

  const dossier = await espaceAction(c, { action: "pc", op: "creer", action_pc: "ouvrir_dossier", cible: "Téléchargements" });
  assert.equal(dossier.confirmation, false);
  assert.equal((await pcPrendre(c)).cible, "telechargements");
  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "ouvrir_dossier", cible: "telechargements/piege.exe" }), /dossier/);
  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "ouvrir_dossier", cible: "C:\\Temp\\piege.exe" }), /dossier/);
  const cheminDossier = await espaceAction(c, { action: "pc", op: "creer", action_pc: "ouvrir_dossier", cible: "C:\\Users\\Test\\Documents" });
  assert.equal(cheminDossier.confirmation, false);
  assert.equal((await pcPrendre(c)).cible, "C:\\Users\\Test\\Documents");

  for (const action of ["media_lecture", "media_suivant", "media_precedent", "media_muet", "volume_plus", "volume_moins", "copier_texte", "capture_ecran"]) {
    const r = await espaceAction(c, { action: "pc", op: "creer", action_pc: action, cible: action === "copier_texte" ? "salut" : "" });
    assert.equal(r.confirmation, false, action);
    const p = await pcPrendre(c);
    assert.equal(p.action, action);
    await pcResultat(c, { id: p.id, ok: true, resultat: "ok" });
  }

  const ferme = await espaceAction(c, { action: "pc", op: "creer", action_pc: "fermer_app", cible: "Spotify" });
  assert.equal(ferme.confirmation, true);
  assert.equal((await pcPrendre(c)).vide, true, "aucune action sensible ne part sans confirmation");
  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "fermer_app", cible: "explorateur" }), /application/);
  const redem = await espaceAction(c, { action: "pc", op: "creer", action_pc: "redemarrer" });
  assert.equal(redem.confirmation, true);
  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "taper_texte", cible: "   " }), /texte/);

  const liste = await espaceAction(c, { action: "pc" });
  assert.equal(liste.actions[0].statut, "attente_confirmation", "les actions a confirmer restent en tete");
});

test("v180 : ouvrir ses mails, sa musique, ses dossiers ou taper un texte part en ordre direct", () => {
  assert.deepEqual(commandeDirecte("ouvre mes mails"), { outil: "ouvrir", args: { url: "https://mail.google.com" } });
  assert.equal(commandeDirecte("ouvre ma boîte mail").args.url, "https://mail.google.com");
  assert.equal(commandeDirecte("ouvre un mail").args.url, "https://mail.google.com");
  assert.equal(commandeDirecte("ouvre mes mails non lus").args.url, "https://mail.google.com/mail/u/0/#search/is%3Aunread");
  assert.equal(commandeDirecte("ouvre mon agenda").args.url, "https://calendar.google.com");
  assert.deepEqual(commandeDirecte("ouvre mon dernier mail"), { outil: "gmail_ouvrir", args: { requete: "" } });
  assert.deepEqual(commandeDirecte("ouvre le mail de la banque"), { outil: "gmail_ouvrir", args: { requete: "from:la banque" } });
  assert.deepEqual(commandeDirecte("ouvre un mail de la banque"), { outil: "gmail_ouvrir", args: { requete: "from:la banque" } });
  assert.deepEqual(commandeDirecte("ouvre mes téléchargements"), { outil: "action_pc", args: { action: "ouvrir_dossier", cible: "telechargements" } });
  assert.deepEqual(commandeDirecte("ouvre le dossier corbeille"), { outil: "action_pc", args: { action: "ouvrir_dossier", cible: "corbeille" } });
  assert.deepEqual(commandeDirecte("pause"), { outil: "action_pc", args: { action: "media_lecture" } });
  assert.deepEqual(commandeDirecte("musique suivante"), { outil: "action_pc", args: { action: "media_suivant" } });
  assert.deepEqual(commandeDirecte("baisse le son"), { outil: "action_pc", args: { action: "volume_moins" } });
  assert.deepEqual(commandeDirecte("coupe le son"), { outil: "action_pc", args: { action: "media_muet" } });
  assert.deepEqual(commandeDirecte("monte le son"), { outil: "action_pc", args: { action: "volume_plus" } });
  assert.deepEqual(commandeDirecte("copie Bonjour dans le presse-papiers"), { outil: "action_pc", args: { action: "copier_texte", cible: "Bonjour" } });
  assert.deepEqual(commandeDirecte("tape : Salut à tous"), { outil: "action_pc", args: { action: "taper_texte", cible: "Salut à tous" } });
  assert.deepEqual(commandeDirecte("ferme Spotify"), { outil: "action_pc", args: { action: "fermer_app", cible: "spotify" } });
  assert.deepEqual(commandeDirecte("ferme l'onglet"), { outil: "action_pc", args: { action: "raccourci", cible: "fermer_onglet" } });
  assert.deepEqual(commandeDirecte("Ctrl + S"), { outil: "action_pc", args: { action: "raccourci", cible: "enregistrer" } });
  assert.deepEqual(commandeDirecte("réduis tout"), { outil: "action_pc", args: { action: "raccourci", cible: "bureau" } });
  assert.equal(commandeDirecte("cherche les horaires du cinéma sur google").args.url, "https://www.google.com/search?q=les%20horaires%20du%20cin%C3%A9ma");
  assert.equal(commandeDirecte("cherche du jazz sur YouTube").args.url, "https://www.youtube.com/results?search_query=du%20jazz");
  assert.equal(commandeDirecte("cherche une chaise sur le bon coin").args.url, "https://www.leboncoin.fr/recherche?text=une%20chaise");
  assert.deepEqual(commandeDirecte("redémarre le PC"), { outil: "action_pc", args: { action: "redemarrer" } });
  assert.equal(commandeDirecte("ferme la porte"), null);
  assert.equal(commandeDirecte("baisse les yeux"), null);
  assert.equal(commandeDirecte("ouvre un machin flou").args.url, "");
});

test("v181 : les actions du navigateur pilote sont validees et classees sans danger", async () => {
  const c = await propre();
  const ouvre = await espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_ouvrir", cible: "https://www.youtube.com" });
  assert.equal(ouvre.confirmation, false);
  const p1 = await pcPrendre(c);
  assert.equal(p1.action, "nav_ouvrir");
  assert.equal(p1.cible, "https://www.youtube.com/");
  await pcResultat(c, { id: p1.id, ok: true, resultat: "page ouverte" });

  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_ouvrir", cible: "javascript:alert(1)" }), /URL/);
  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_ouvrir", cible: "fichier:///C:/secret.txt" }), /URL/);
  const vide = await espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_ouvrir", cible: "" });
  assert.equal(vide.confirmation, false);
  assert.equal((await pcPrendre(c)).cible, "");

  const clic = await espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_cliquer", cible: "Accepter tout" });
  assert.equal(clic.confirmation, false);
  assert.equal((await pcPrendre(c)).cible, "Accepter tout");
  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_cliquer", cible: "   " }), /texte/);

  const tape = await espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_taper", cible: "Bonjour\nMonde" });
  assert.equal(tape.confirmation, false);
  assert.equal((await pcPrendre(c)).cible, "Bonjour\nMonde", "le texte tape dans le navigateur garde ses retours a la ligne");

  const touche = await espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_touche", cible: "Entrée" });
  assert.equal(touche.confirmation, false);
  assert.equal((await pcPrendre(c)).cible, "entree");
  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_touche", cible: "executer" }), /touche/);

  const defile = await espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_defiler", cible: "vers le bas" });
  assert.equal((await pcPrendre(c)).cible, "bas");
  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_defiler", cible: "gauche" }), /defilement/);

  const onglet = await espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_onglet", cible: "Suivant" });
  assert.equal((await pcPrendre(c)).cible, "suivant");
  await assert.rejects(() => espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_onglet", cible: "supprimer" }), /onglet/);

  for (const action of ["nav_lire", "nav_retour", "nav_rafraichir", "nav_capture"]) {
    const r = await espaceAction(c, { action: "pc", op: "creer", action_pc: action });
    assert.equal(r.confirmation, false, action);
    const p = await pcPrendre(c);
    assert.equal(p.action, action);
    await pcResultat(c, { id: p.id, ok: true, resultat: "ok" });
  }

  await espaceAction(c, { action: "pc", op: "creer", action_pc: "nav_lire" });
  const long = await pcPrendre(c);
  await pcResultat(c, { id: long.id, ok: true, resultat: "A".repeat(5000) });
  const vue = await espaceAction(c, { action: "pc" });
  const ligneVue = vue.actions.find((a) => a.id === long.id);
  assert.ok(ligneVue, "l'action longue figure dans la liste");
  assert.equal(ligneVue.resultat.length, 300, "la liste du pilote reste legere");
  const complet = await PARTAGE.env.DB.prepare("SELECT resultat FROM espace_actions_pc WHERE id = ?").bind(long.id).first();
  assert.equal(complet.resultat.length, 5000, "le resultat complet reste en base pour le modele");
});

test("v181 : lire la page ou lister les onglets attend le resultat du PC avant de repondre", async () => {
  const c = await propre();
  const attente = espaceExecuter(c, "action_pc", { action: "nav_lire" });
  await new Promise((r) => setTimeout(r, 120));
  const prise = await pcPrendre(c);
  assert.equal(prise.action, "nav_lire");
  await pcResultat(c, { id: prise.id, ok: true, resultat: "Titre : Page test\nURL : https://exemple.fr/\nTexte :\nBonjour" });
  const rep = await attente;
  assert.match(rep, /faite sur ton PC/);
  assert.match(rep, /Titre : Page test/);
  assert.match(rep, /Bonjour/);

  const liste = espaceExecuter(c, "action_pc", { action: "nav_onglet", cible: "liste" });
  await new Promise((r) => setTimeout(r, 120));
  const prise2 = await pcPrendre(c);
  assert.equal(prise2.action, "nav_onglet");
  await pcResultat(c, { id: prise2.id, ok: true, resultat: "Onglets ouverts :\n1. Page test" });
  assert.match(await liste, /Onglets ouverts/);

  const echec = espaceExecuter(c, "action_pc", { action: "nav_lire" });
  await new Promise((r) => setTimeout(r, 120));
  const prise3 = await pcPrendre(c);
  await pcResultat(c, { id: prise3.id, ok: false, resultat: "CDPErreur: connexion refusee" });
  assert.match(await echec, /échoué sur le PC.*connexion refusee/);
});

test("v181 : les ordres du navigateur partent en direct", () => {
  assert.deepEqual(commandeDirecte("ouvre le navigateur"), { outil: "action_pc", args: { action: "nav_ouvrir", cible: "" } });
  assert.deepEqual(commandeDirecte("ouvre mon navigateur"), { outil: "action_pc", args: { action: "nav_ouvrir", cible: "" } });
  assert.equal(commandeDirecte("clique sur le premier résultat"), null, "un clic positionnel laisse le modele lire la page");
  assert.equal(commandeDirecte("clique sur le deuxième lien"), null, "un clic positionnel laisse le modele lire la page");
  assert.deepEqual(commandeDirecte("ouvre YouTube dans le navigateur"), { outil: "action_pc", args: { action: "nav_ouvrir", cible: "https://www.youtube.com" } });
  assert.deepEqual(commandeDirecte("ouvre https://exemple.fr/a dans le navigateur"), { outil: "action_pc", args: { action: "nav_ouvrir", cible: "https://exemple.fr/a" } });
  assert.deepEqual(commandeDirecte("cherche du jazz sur YouTube dans le navigateur"), { outil: "action_pc", args: { action: "nav_ouvrir", cible: "https://www.youtube.com/results?search_query=du%20jazz" } });
  assert.deepEqual(commandeDirecte("clique sur Accepter tout"), { outil: "action_pc", args: { action: "nav_cliquer", cible: "Accepter tout" } });
  assert.deepEqual(commandeDirecte("clique sur le bouton Suivant."), { outil: "action_pc", args: { action: "nav_cliquer", cible: "le bouton Suivant" } });
  assert.deepEqual(commandeDirecte("retourne en arrière"), { outil: "action_pc", args: { action: "nav_retour" } });
  assert.deepEqual(commandeDirecte("rafraîchis la page"), { outil: "action_pc", args: { action: "nav_rafraichir" } });
  assert.deepEqual(commandeDirecte("défile vers le bas"), { outil: "action_pc", args: { action: "nav_defiler", cible: "bas" } });
  assert.deepEqual(commandeDirecte("remonte en haut"), { outil: "action_pc", args: { action: "nav_defiler", cible: "page_haut" } });
  assert.deepEqual(commandeDirecte("va tout en bas de la page"), { outil: "action_pc", args: { action: "nav_defiler", cible: "page_bas" } });
  assert.deepEqual(commandeDirecte("onglet suivant"), { outil: "action_pc", args: { action: "nav_onglet", cible: "suivant" } });
  assert.deepEqual(commandeDirecte("liste mes onglets"), { outil: "action_pc", args: { action: "nav_onglet", cible: "liste" } });
  // les ordres classiques gardent leur sens
  assert.deepEqual(commandeDirecte("ferme l'onglet"), { outil: "action_pc", args: { action: "raccourci", cible: "fermer_onglet" } });
  assert.equal(commandeDirecte("ouvre un machin flou").args.url, "");
  assert.deepEqual(commandeDirecte("baisse le son"), { outil: "action_pc", args: { action: "volume_moins" } });
  assert.equal(commandeDirecte("ouvre un truc dans le navigateur"), null, "une cible inconnue va au modele, pas de faux ordre");
});

test("v182 : les routines sont validees, programmees et lancees a heure dite", async () => {
  const c = await propre();
  // Creee depuis Mon espace (chemin utilisateur) : une action sensible est permise.
  await espaceAction(c, {
    action: "routine", op: "creer", nom: "Matin", heure: "7h30", jours: "lun, mer, ven",
    actions: [{ action: "nav_ouvrir", cible: "https://mail.google.com" }, { action: "verrouiller", cible: "" }],
  });
  const liste = await espaceAction(c, { action: "routine" });
  assert.equal(liste.routines.length, 1);
  assert.equal(liste.routines[0].heure, "07:30");
  assert.equal(liste.routines[0].jours, "135");
  assert.deepEqual(liste.routines[0].actions, [
    { action: "nav_ouvrir", cible: "https://mail.google.com/" },
    { action: "verrouiller", cible: "" },
  ]);
  const id = liste.routines[0].id;

  // Mauvais jour (mardi et jeudi) : rien ne part.
  assert.equal((await routinesExecuter(c, new Date("2026-12-15T06:30:00Z"))).lancees.length, 0);
  assert.equal((await routinesExecuter(c, new Date("2026-12-17T06:30:00Z"))).lancees.length, 0);

  // Mercredi 07:30 Paris (2026-12-16) : la routine part une seule fois.
  const mercredi = new Date("2026-12-16T06:30:00Z");
  const run = await routinesExecuter(c, mercredi);
  assert.equal(run.lancees.length, 1);
  assert.equal(run.lancees[0].actions, 2);
  const prise = await pcPrendre(c);
  assert.equal(prise.action, "nav_ouvrir");
  assert.equal(prise.cible, "https://mail.google.com/");
  await pcResultat(c, { id: prise.id, ok: true, resultat: "ok" });
  const prise2 = await pcPrendre(c);
  assert.equal(prise2.action, "verrouiller", "une routine explicite lance aussi une action sensible");
  assert.equal((await pcPrendre(c)).vide, true);
  assert.equal((await routinesExecuter(c, new Date("2026-12-16T06:30:40Z"))).lancees.length, 0, "pas de double lancement dans la meme minute");
  const apres = await espaceAction(c, { action: "routine" });
  assert.match(String(apres.routines[0].derniere_exec), /^2026-12-16 07:30/);
  const alertes = await espaceAction(c, { action: "alertes" });
  assert.ok(alertes.alertes.some((a) => /routine « Matin »/.test(a.texte)));

  // Pause : plus rien ne part au bon moment. Relance manuelle : 2 actions.
  await espaceExecuter(c, "espace_routine", { op: "actif", id, actif: false });
  assert.equal((await routinesExecuter(c, new Date("2026-12-18T06:30:00Z"))).lancees.length, 0);
  const manuel = await espaceAction(c, { action: "routine", op: "executer", id });
  assert.equal(manuel.lancees, 2);
  assert.equal((await espaceAction(c, { action: "routine" })).routines[0].actif, 0);

  // L'outil du modele cree des routines ordinaires mais refuse les actions sensibles.
  const outil = await espaceExecuter(c, "espace_routine", {
    op: "creer", nom: "Outils", heure: "08:00", jours: "lun-ven", actions: ["ouvrir_app|spotify", "ouvrir_app|spotify"],
  });
  assert.match(outil, /Routine « Outils » creee/);
  const avecOutil = (await espaceAction(c, { action: "routine" })).routines.find((x) => x.nom === "Outils");
  assert.equal(avecOutil.jours, "12345", "la plage lun-ven vaut du lundi au vendredi");
  assert.equal(avecOutil.actions.length, 2, "les actions peuvent se repeter");
  const refuse = await espaceExecuter(c, "espace_routine", { op: "creer", nom: "Danger", heure: "08:00", actions: ["verrouiller"] });
  assert.match(refuse, /erreur espace.*sensible/);
  assert.equal((await espaceAction(c, { action: "routine" })).routines.length, 2, "aucune routine sensible creee par l'outil");
  await espaceExecuter(c, "espace_routine", { op: "modifier", id: avecOutil.id, jours: "" });
  assert.equal((await espaceAction(c, { action: "routine" })).routines.find((x) => x.id === avecOutil.id).jours, "", "jours vide remet tous les jours");
  await espaceExecuter(c, "espace_routine", { op: "supprimer", id: avecOutil.id });
  await assert.rejects(() => espaceAction(c, { action: "routine", op: "actif", id }), /actif/);
  await espaceAction(c, { action: "routine", op: "creer", nom: "Plage", heure: "08:00", jours: "lundi au vendredi", actions: ["ouvrir_app|spotify"] });
  assert.equal((await espaceAction(c, { action: "routine" })).routines.find((x) => x.nom === "Plage").jours, "12345");
  const plageId = (await espaceAction(c, { action: "routine" })).routines.find((x) => x.nom === "Plage").id;
  await espaceAction(c, { action: "routine", op: "suppr", id: plageId });

  // Validation : heure, jours, liste vide, action inconnue, URL dangereuse.
  await assert.rejects(() => espaceAction(c, { action: "routine", op: "creer", nom: "X", heure: "99h", actions: ["verrouiller"] }), /heure/);
  await assert.rejects(() => espaceAction(c, { action: "routine", op: "creer", nom: "X", heure: "08:00", actions: [] }), /action/);
  await assert.rejects(() => espaceAction(c, { action: "routine", op: "creer", nom: "X", heure: "08:00", jours: "lol", actions: ["verrouiller"] }), /jours/);
  await assert.rejects(() => espaceAction(c, { action: "routine", op: "creer", nom: "X", heure: "08:00", actions: ["nav_ouvrir|javascript:alert(1)"] }), /URL/);
  await assert.rejects(() => espaceAction(c, { action: "routine", op: "creer", nom: "X", heure: "08:00", actions: ["action_inconnue"] }), /inconnue/);

  // Modification puis suppression.
  await espaceExecuter(c, "espace_routine", { op: "modifier", id, nom: "Reveil", heure: "06:15", jours: "semaine" });
  const m = await espaceAction(c, { action: "routine" });
  assert.equal(m.routines[0].nom, "Reveil");
  assert.equal(m.routines[0].heure, "06:15");
  assert.equal(m.routines[0].jours, "12345");
  await espaceExecuter(c, "espace_routine", { op: "supprimer", id });
  assert.equal((await espaceAction(c, { action: "routine" })).routines.length, 0);
});

test("v182 : une routine est rattrapee si le cron arrive en retard (30 min max)", async () => {
  const c = await propre();
  await espaceAction(c, { action: "routine", op: "creer", nom: "Retard", heure: "07:30", jours: "tous", actions: [{ action: "ouvrir_app", cible: "spotify" }] });
  // 07:45 Paris (06:45Z) : 15 min de retard, la routine part quand meme.
  const r = await routinesExecuter(c, new Date("2026-12-15T06:45:00Z"));
  assert.equal(r.lancees.length, 1);
  assert.equal((await pcPrendre(c)).action, "ouvrir_app");
  // Meme jour, 07:55 Paris : deja lancee, pas de doublon.
  assert.equal((await routinesExecuter(c, new Date("2026-12-15T06:55:00Z"))).lancees.length, 0);
  // Le lendemain 08:01 Paris (07:01Z) : 31 min de retard, elle ne part plus.
  assert.equal((await routinesExecuter(c, new Date("2026-12-16T07:01:00Z"))).lancees.length, 0);
});

test("v182 : lire_presse_papier attend le texte copie et le renvoie au modele", async () => {
  const c = await propre();
  const attente = espaceExecuter(c, "action_pc", { action: "lire_presse_papier" });
  await new Promise((r) => setTimeout(r, 120));
  const prise = await pcPrendre(c);
  assert.equal(prise.action, "lire_presse_papier");
  assert.equal((await pcPrendre(c)).vide, true);
  await pcResultat(c, { id: prise.id, ok: true, resultat: "Bonjour le monde" });
  const rep = await attente;
  assert.match(rep, /faite sur ton PC/);
  assert.match(rep, /Bonjour le monde/);
});

test("v183 : le relais Claude passe par l'agent PC et renvoie sa reponse", async () => {
  const c = await propre();
  // PC hors ligne : refus immediat, rien n'est mis en file.
  const hors = await relaisClaude(c, "Explique la photosynthese", 1000);
  assert.equal(hors.ok, false);
  assert.equal(hors.raison, "pc_absent");
  assert.equal((await pcPrendre(c)).vide, true);

  // L'agent PC vient de parler a JARVIS : le relais accepte la question.
  await pcNoterVu(c, true);
  const attente = relaisClaude(c, "Explique la photosynthese\nen 3 phrases.", 4000);
  await new Promise((r) => setTimeout(r, 150));
  const prise = await pcPrendre(c);
  assert.equal(prise.action, "claude_question");
  assert.equal(prise.cible, "Explique la photosynthese\nen 3 phrases.");
  await pcResultat(c, { id: prise.id, ok: true, resultat: "La photosynthese transforme la lumiere en sucre." });
  const rel = await attente;
  assert.equal(rel.ok, true);
  assert.match(rel.texte, /transforme la lumiere/);

  // Une erreur de l'agent remonte telle quelle.
  const attente2 = relaisClaude(c, "Une autre question", 4000);
  await new Promise((r) => setTimeout(r, 150));
  const prise2 = await pcPrendre(c);
  await pcResultat(c, { id: prise2.id, ok: false, resultat: "RuntimeError: Claude Code introuvable sur ce PC" });
  const rel2 = await attente2;
  assert.equal(rel2.ok, false);
  assert.equal(rel2.raison, "erreur");
  assert.match(rel2.texte, /introuvable/);

  // Question vide refusee, question longue bornee a 12 000 caracteres.
  await assert.rejects(() => relaisClaude(c, "   ", 500), /question/);
  const attente3 = relaisClaude(c, "A".repeat(13000), 4000);
  await new Promise((r) => setTimeout(r, 150));
  const prise3 = await pcPrendre(c);
  assert.equal(prise3.cible.length, 12000);
  await pcResultat(c, { id: prise3.id, ok: true, resultat: "ok" });
  assert.equal((await attente3).ok, true);

  // Une nouvelle question annule celle qui attendait encore.
  await pcNoterVu(c, true);
  const q1 = relaisClaude(c, "Premiere question", 1500);
  await new Promise((r) => setTimeout(r, 150));
  const p1 = await pcPrendre(c);
  assert.equal(p1.cible, "Premiere question");
  const q2 = relaisClaude(c, "Deuxieme question", 4000);
  const r1 = await q1;
  assert.equal(r1.ok, false);
  assert.equal(r1.raison, "annule");
  await new Promise((r) => setTimeout(r, 150));
  const p2 = await pcPrendre(c);
  assert.equal(p2.cible, "Deuxieme question", "seule la nouvelle question reste a executer");
  assert.equal((await pcPrendre(c)).vide, true);
  await pcResultat(c, { id: p2.id, ok: true, resultat: "Deux" });
  assert.equal((await q2).ok, true);

  // Delai depasse : la question est retiree de la file.
  await pcNoterVu(c, true);
  const q3 = await relaisClaude(c, "Trop lente", 350);
  assert.equal(q3.ok, false);
  assert.equal(q3.raison, "delai");
  assert.equal((await pcPrendre(c)).vide, true);
  // Le POST tardif de l'agent ne doit pas transformer l'echec en reussite.
  await pcResultat(c, { id: q3.id, ok: true, resultat: "Trop tard" });
  const tard = await c.env.DB.prepare("SELECT statut, resultat FROM espace_actions_pc WHERE id = ?").bind(q3.id).first();
  assert.equal(tard.statut, "annulee");
  assert.equal(tard.resultat, "delai depasse");

  // Outil du modele : la reponse de Claude revient formatee.
  await pcNoterVu(c, true);
  const outil = espaceExecuter(c, "action_pc", { action: "claude_question", cible: "Combien font 17 x 23 ?" });
  await new Promise((r) => setTimeout(r, 150));
  const p4 = await pcPrendre(c);
  assert.equal(p4.action, "claude_question");
  await pcResultat(c, { id: p4.id, ok: true, resultat: "391." });
  assert.match(await outil, /Réponse de Claude :\n391\./);
});

test("v188 : espace_tache transmet le rappel et le garde avec la tache", async () => {
  const c = await propre();
  const jour = jourDans(0);
  const cible = new Date(Date.now() + 10 * 60000).toISOString();
  const rep = await espaceExecuter(c, "espace_tache", {
    titre: "sortir le pain", jour, heure: "17:30", rappel: cible,
  });
  assert.match(rep, /Tache ajoutee pour /);
  const etat = await espaceAction(c, { action: "etat" });
  const t = etat.taches.find((x) => x.titre === "sortir le pain");
  assert.ok(t, "la tache existe");
  assert.equal(t.rappel, cible, "le rappel ISO est conserve en base");
  assert.equal(t.heure, "17:30");
  assert.equal(t.jour, jour);
});
