import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  schemaCerveau, analyserSituation, boucleOuvrir, boucleFermer, feedback,
  apprentissagesLire, percevoir, observerReponse, boucleCerveau, etatCerveau,
  contexte, etatLire,
} from "../cerveau.js";
import { jourParis } from "../veille.js";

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

function tablesEspace(env) {
  env.DB.db.exec(`
    CREATE TABLE IF NOT EXISTS espace_taches (id INTEGER PRIMARY KEY AUTOINCREMENT, titre TEXT, notes TEXT DEFAULT '', jour TEXT DEFAULT '', heure TEXT DEFAULT '', projet_id INTEGER, echeance TEXT DEFAULT '', priorite INTEGER DEFAULT 0, fait INTEGER DEFAULT 0, reporte INTEGER DEFAULT 0, rappel TEXT DEFAULT '', rappel_envoye INTEGER DEFAULT 0, cree TEXT, maj TEXT);
    CREATE TABLE IF NOT EXISTS espace_projets (id INTEGER PRIMARY KEY AUTOINCREMENT, titre TEXT, description TEXT DEFAULT '', statut TEXT DEFAULT 'actif', echeance TEXT DEFAULT '', cree TEXT, maj TEXT);
    CREATE TABLE IF NOT EXISTS espace_objectifs (id INTEGER PRIMARY KEY AUTOINCREMENT, titre TEXT, cible TEXT DEFAULT '', echeance TEXT DEFAULT '', statut TEXT DEFAULT 'actif', cree TEXT, maj TEXT);
    CREATE TABLE IF NOT EXISTS espace_jalons (id INTEGER PRIMARY KEY AUTOINCREMENT, objectif_id INTEGER, titre TEXT, fait INTEGER DEFAULT 0, cree TEXT);
    CREATE TABLE IF NOT EXISTS dim_intentions (id INTEGER PRIMARY KEY AUTOINCREMENT, texte TEXT, echeance TEXT DEFAULT '', statut TEXT DEFAULT 'active', cree TEXT, maj TEXT);
    CREATE TABLE IF NOT EXISTS fil (id INTEGER PRIMARY KEY AUTOINCREMENT, canal TEXT, role TEXT, texte TEXT, cree TEXT);
    CREATE TABLE IF NOT EXISTS memoire (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT, texte TEXT, categorie TEXT, importance INTEGER DEFAULT 3, source TEXT, cree TEXT, maj TEXT);
    CREATE TABLE IF NOT EXISTS relations (id INTEGER PRIMARY KEY AUTOINCREMENT, sujet TEXT, lien TEXT, objet TEXT, sujet_n TEXT, objet_n TEXT, confiance INTEGER DEFAULT 2, source TEXT, cree TEXT, maj TEXT);
    CREATE TABLE IF NOT EXISTS veille_emails (id TEXT PRIMARY KEY, recu TEXT, vu TEXT, categorie TEXT DEFAULT '', alerte INTEGER DEFAULT 0);
  `);
}

function todayPlus(n) {
  const d = new Date(jourParis() + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + Number(n || 0));
  return d.toISOString().slice(0, 10);
}

function situationVide() {
  return {
    today: jourParis(), maintenant: Date.now(), moment: "matin",
    taches: { retards: [], aujourdhui: [], demain: [], total: 0 },
    projets: { immobiles: [], echeanceProche: [], total: 0 },
    objectifs: { sansJalon: [], proches: [], total: 0 },
    intentions: { dues: [], total: 0 },
    alertes: [], mails: [], boucles: [], agenda: { aujourdhui: [], demain: [] },
    fil: { dernierUtilisateur: "", dernierAssistant: "", depuisUtilisateurMs: null, messages: 0 },
    memoire: { faits: [], relations: 0 }, apprentissages: {},
  };
}

test("v186 : le cerveau transforme les signaux en décisions priorisées", () => {
  const s = situationVide();
  const now = s.maintenant;
  s.boucles = [
    { id: 1, cle: "mail:abc", type: "attente_reponse", sujet: "Connexion Google", statut: "ouvert", cree: new Date(now - 5 * 3600000).toISOString(), relance: "" },
    { id: 2, cle: "mail:def", type: "attente_validation", sujet: "Rendez-vous Barber Tim", statut: "ouvert", cree: new Date(now - 7 * 3600000).toISOString(), relance: "" },
    { id: 3, cle: "engagement:dentiste", type: "engagement", sujet: "rappeler le dentiste", statut: "ouvert", cree: new Date(now - 25 * 3600000).toISOString(), relance: "" },
    { id: 4, cle: "mail:trop-recent", type: "attente_validation", sujet: "Trop récent", statut: "ouvert", cree: new Date(now - 1 * 3600000).toISOString(), relance: "" },
  ];
  s.taches.retards = [{ id: 10, titre: "Rendre le devoir", jour: todayPlus(-3) }];
  s.intentions.dues = [{ id: 20, texte: "Réviser les dérivées", echeance: s.today }];
  s.projets.immobiles = [{ id: 30, titre: "Site de JARVIS", jours: 18 }];
  s.agenda.aujourdhui = [{ id: "ev1", titre: "Dentiste", debut: new Date(now + 2 * 3600000).toISOString() }];

  const decisions = analyserSituation(s);
  assert.ok(decisions.length >= 3);
  assert.ok(decisions.length <= 3, "trois décisions maximum par cycle");
  assert.equal(decisions[0].categorie, "securite");
  assert.equal(decisions[0].boucle_id, 1);
  assert.match(decisions[0].message, /C'était toi/);
  assert.ok(decisions.some((d) => d.boucle_id === 2), "la validation en attente est reprise");
  assert.ok(!decisions.some((d) => d.boucle_id === 4), "une boucle d'une heure n'est pas relancée");
  assert.ok(decisions.some((d) => d.cle.startsWith("taches:retard:")), "les retards sont agrégés");
  assert.ok(!decisions.some((d) => d.source === "agenda"), "l'agenda est coupé par le plafond de 3");
  const s2 = situationVide();
  s2.boucles = [{ id: 3, cle: "engagement:dentiste", type: "engagement", sujet: "rappeler le dentiste", statut: "ouvert", cree: new Date(s2.maintenant - 25 * 3600000).toISOString(), relance: "" }];
  const dEng = analyserSituation(s2);
  assert.equal(dEng.length, 1);
  assert.equal(dEng[0].boucle_id, 3, "un engagement de plus de 24 h est repris");
  assert.match(dEng[0].message, /Tu m'avais dit vouloir/);
});

test("v186 : le cerveau apprend des refus et ne répète pas ce qui est ignoré", () => {
  const s = situationVide();
  const now = s.maintenant;
  s.boucles = [{ id: 1, cle: "mail:abc", type: "attente_validation", sujet: "Rendez-vous", statut: "ouvert", cree: new Date(now - 8 * 3600000).toISOString(), relance: "" }];
  s.apprentissages = { attente_validation: { oui: 0, non: 2, total: 2 } };
  assert.equal(analyserSituation(s).some((d) => d.boucle_id === 1), false, "deux refus : on n'insiste plus");
  s.apprentissages = { attente_validation: { oui: 1, non: 2, total: 3 } };
  const d = analyserSituation(s).find((x) => x.boucle_id === 1);
  assert.ok(d, "un oui passé autorise une nouvelle relance");
  assert.ok(d.confiance > 72, "un oui augmente la confiance");

  // Une alerte de sécurité n'est jamais supprimée par des « non » : ils
  // signifient « ce n'était pas moi », donc le risque reste prioritaire.
  s.boucles = [{ id: 9, cle: "mail:secu", type: "attente_reponse", sujet: "Connexion Google", statut: "ouvert", cree: new Date(now - 5 * 3600000).toISOString(), relance: "" }];
  s.apprentissages = { attente_reponse: { oui: 0, non: 5, total: 5 }, securite: { oui: 0, non: 5, total: 5 } };
  assert.ok(analyserSituation(s).some((x) => x.boucle_id === 9), "la sécurité n'apprend pas à se taire");

  // « Plus tard » reporte la boucle de 24 h puis la fait revenir.
  const sRep = situationVide();
  const rNow = sRep.maintenant;
  sRep.boucles = [{ id: 7, cle: "mail:rep", type: "attente_validation", sujet: "Rendez-vous", statut: "reporte", cree: new Date(rNow - 48 * 3600000).toISOString(), relance: new Date(rNow + 3600000).toISOString() }];
  assert.equal(analyserSituation(sRep).length, 0, "une boucle reportée ne revient pas avant l'heure");
  sRep.boucles[0].relance = new Date(rNow - 3600000).toISOString();
  assert.ok(analyserSituation(sRep).some((x) => x.boucle_id === 7), "une boucle reportée revient après 24 h");
});

test("v186 : objectifs et projets produisent des décisions", () => {
  const s = situationVide();
  s.objectifs.proches = [{ id: 1, titre: "Objectif proche", echeance: todayPlus(2), reste: 2 }];
  s.projets.echeanceProche = [{ id: 2, titre: "Projet proche", echeance: todayPlus(3) }];
  const ds = analyserSituation(s);
  assert.equal(ds.length, 2);
  assert.ok(ds.some((d) => d.source === "objectif") && ds.every((d) => d.confiance >= 65), "les objectifs sortent de l'ombre");
  assert.ok(ds.some((d) => d.source === "projet"));
});

test("v186 : ouvrir, fermer une boucle et enregistrer un retour", async () => {
  const env = { DB: new D1() };
  await schemaCerveau(env);
  const a = await boucleOuvrir(env, { cle: "mail:abc", type: "attente_validation", sujet: "Rendez-vous Barber Tim", contexte: "Message de veille" });
  assert.equal(a.nouvelle, true);
  const b = await boucleOuvrir(env, { cle: "mail:abc", type: "attente_validation", sujet: "Rendez-vous Barber Tim" });
  assert.equal(b.nouvelle, false, "une seule boucle par clé");
  const f = await feedback(env, { id: a.id, reponse: "non", effet: "Pas intéressé" });
  assert.equal(f.statut, "abandonne");
  const appr = await apprentissagesLire(env);
  assert.equal(appr.attente_validation.non, 1);
  const f2 = await feedback(env, { id: a.id, reponse: "plus_tard" });
  assert.equal(f2.statut, "abandonne", "une boucle fermée ne change plus de statut");
  assert.equal(f2.deja, true);
  assert.equal(f2.reponse, "plus_tard");
  assert.equal((await apprentissagesLire(env)).attente_validation.non, 1, "pas de double retour");
  const b2 = await boucleOuvrir(env, { cle: "mail:abc2", type: "attente_validation", sujet: "Rendez-vous suivant" });
  const f3 = await feedback(env, { id: b2.id, reponse: "plus_tard" });
  assert.equal(f3.statut, "reporte");
  assert.ok(Date.parse(f3.reprise) > Date.now() + 23 * 3600000, "plus tard reporte de 24 h");
  const b3 = await boucleOuvrir(env, { cle: "mail:abc3", type: "attente_validation", sujet: "Troisième rendez-vous" });
  const f4 = await feedback(env, { id: b3.id, reponse: "fait" });
  assert.equal(f4.statut, "fait");
  assert.equal((await apprentissagesLire(env)).attente_validation.oui, 1);
  await assert.rejects(() => feedback(env, { id: 999, reponse: "non" }));
  await assert.rejects(() => feedback(env, { id: b3.id, reponse: "peut-être" }));
});

test("v186 : une réponse de Monsieur ferme la boucle et un « je dois » crée un engagement", async () => {
  const env = { DB: new D1() };
  await schemaCerveau(env);
  const b = await boucleOuvrir(env, { cle: "mail:rdv", type: "attente_validation", sujet: "Rendez-vous Barber Tim" });
  const r = await observerReponse(env, "Oui, ajoute-le à mon agenda.");
  assert.equal(r.fermees.length, 1);
  assert.equal(r.fermees[0].statut, "repondu");
  const ligne = env.DB.db.prepare("SELECT statut FROM cerveau_boucles WHERE id = ?").get(b.id);
  assert.equal(ligne.statut, "repondu");
  assert.equal((await apprentissagesLire(env)).attente_validation.oui, 1);

  const b2 = await boucleOuvrir(env, { cle: "mail:securite", type: "attente_reponse", sujet: "Connexion Google" });
  const r2 = await observerReponse(env, "Non merci.");
  assert.equal(r2.fermees[0].statut, "repondu", "sur une alerte de sécurité, « non » est une réponse, pas un refus");

  const r3 = await observerReponse(env, "Je dois rappeler le dentiste demain.");
  assert.equal(r3.creees.length, 1);
  const engagement = env.DB.db.prepare("SELECT * FROM cerveau_boucles WHERE type = 'engagement'").get();
  assert.ok(engagement);
  assert.match(engagement.sujet, /rappeler le dentiste/);
  assert.equal(engagement.echeance, todayPlus(1));

  const r4 = await observerReponse(env, "Quelle heure est-il ?");
  assert.equal(r4.fermees.length, 0, "une question ordinaire ne ferme rien");

  // Un « ok merci » de politesse ne vaut pas validation.
  const bRdv = await boucleOuvrir(env, { cle: "mail:rdv2", type: "attente_validation", sujet: "Rendez-vous important" });
  const r5 = await observerReponse(env, "Ok merci");
  assert.equal(r5.fermees.length, 0);
  assert.equal(env.DB.db.prepare("SELECT statut FROM cerveau_boucles WHERE id = ?").get(bRdv.id).statut, "ouvert");
  const r6 = await observerReponse(env, "Oui, ajoute-le.");
  assert.equal(r6.fermees.length, 1);

  // Réponse à une alerte de sécurité : « non » veut dire « ce n'était pas moi ».
  const bSecu = await boucleOuvrir(env, { cle: "mail:secu2", type: "attente_reponse", sujet: "Connexion Google" });
  const r7 = await observerReponse(env, "Non, ce n'était pas moi.");
  assert.equal(r7.fermees[0].statut, "repondu");
  assert.notEqual(env.DB.db.prepare("SELECT statut FROM cerveau_boucles WHERE id = ?").get(bSecu.id).statut, "abandonne");
  const retour = env.DB.db.prepare("SELECT effet FROM cerveau_retours WHERE boucle_id = ? ORDER BY id DESC LIMIT 1").get(bSecu.id);
  assert.match(retour.effet, /pas lui/);
  assert.equal((await apprentissagesLire(env)).attente_reponse, undefined, "la sécurité n'est jamais comptée comme un refus");
  assert.match(await contexte(env), /pas lui/);
});

test("v186 : la boucle complète perçoit, décide, alerte, écrit et réfléchit", async () => {
  const env = { DB: new D1() };
  await schemaCerveau(env);
  tablesEspace(env);
  const today = jourParis();
  const now = new Date().toISOString();
  const hier = todayPlus(-3);
  env.DB.db.prepare("INSERT INTO espace_taches (titre, notes, jour, heure, fait, cree, maj) VALUES (?,?,?,?,0,?,?)")
    .run("Rendre le devoir", "", hier, "", now, now);
  env.DB.db.prepare("INSERT INTO espace_projets (titre, statut, maj, cree) VALUES (?,?,?,?)")
    .run("Site de JARVIS", "actif", new Date(Date.now() - 20 * 86400000).toISOString(), now);
  env.DB.db.prepare("INSERT INTO dim_intentions (texte, echeance, statut, cree, maj) VALUES (?,?,?,?,?)")
    .run("Réviser les dérivées", today, "active", now, now);
  await boucleOuvrir(env, { cle: "mail:secu", type: "attente_reponse", sujet: "Connexion Google", cree: new Date(Date.now() - 5 * 3600000).toISOString() });

  const fil = [];
  const telegram = [];
  const r = await boucleCerveau(env, {
    forcer: true,
    filEcrire: async (e, canal, role, texte) => { fil.push({ canal, role, texte }); return 1; },
    envoyerTelegram: async (e, texte) => { telegram.push(texte); return "message envoye."; },
  });
  assert.equal(r.ok, true);
  assert.ok(r.messages.length >= 2, "plusieurs décisions importantes sont annoncées");
  assert.equal(fil[0].canal, "telephone");
  assert.equal(fil[0].role, "assistant");
  assert.match(fil[0].texte, /C'était toi/);
  assert.equal(telegram.length, fil.length);
  const alertes = env.DB.db.prepare("SELECT cle, texte FROM espace_alertes ORDER BY id").all();
  assert.ok(alertes.length >= 2);
  assert.ok(alertes.some((a) => a.cle.includes("boucle:1")));
  const etat = await etatCerveau(env);
  assert.ok(etat.pensees.length >= 3);
  assert.ok(etat.pensees.some((p) => p.type === "decision" && p.fait === 1));
  assert.ok(etat.pensees.some((p) => p.type === "reflexion"));
  assert.ok(etat.etat.focus);
  assert.equal(etat.etat.humeur, "alerte");

  const r2 = await boucleCerveau(env, { filEcrire: async () => 1 });
  assert.equal(r2.saute, "recent", "pas deux cycles en moins de 5 minutes");

  const ctx = await contexte(env);
  assert.match(ctx, /Focus actuel/);
  assert.match(ctx, /Connexion Google/);
  assert.match(ctx, /Boucles ouvertes/);

  // Chaque proposition proactive est devenue une boucle suivie.
  const boucleTache = env.DB.db.prepare("SELECT * FROM cerveau_boucles WHERE categorie = 'echeance'").get();
  const boucleIntention = env.DB.db.prepare("SELECT * FROM cerveau_boucles WHERE categorie = 'intention'").get();
  assert.ok(boucleTache, "la proposition de report crée une boucle");
  assert.equal(boucleTache.type, "attente_validation");
  assert.ok(boucleIntention, "la proposition d'intention crée une boucle");
  const rep = await observerReponse(env, "Oui");
  assert.equal(rep.fermees[0].id, boucleIntention.id, "la réponse ferme la dernière proposition envoyée");
  assert.match(rep.fermees[0].effet, /Tâche créée/);
  const tacheCreee = env.DB.db.prepare("SELECT * FROM espace_taches WHERE titre = ?").get("Réviser les dérivées");
  assert.ok(tacheCreee, "le cerveau exécute l'action acceptée sans passer par le chat");
  assert.equal(tacheCreee.jour, today);
  assert.equal((await apprentissagesLire(env)).intention.oui, 1);
  await feedback(env, { id: boucleTache.id, reponse: "non" });
  assert.equal((await apprentissagesLire(env)).echeance.non, 1, "le refus est appris par catégorie");
  const ctxApres = await contexte(env);
  assert.match(ctxApres, /Dernier retour de Monsieur/);
  assert.match(ctxApres, /Monsieur a validé/);
});

test("v186 : percevoir lit les tâches, projets, objectifs, intentions, alertes et agenda", async () => {
  const env = { DB: new D1() };
  await schemaCerveau(env);
  tablesEspace(env);
  const today = jourParis();
  const now = new Date().toISOString();
  env.DB.db.prepare("INSERT INTO espace_taches (titre, jour, fait, cree, maj) VALUES (?,?,0,?,?)").run("Tâche aujourd'hui", today, now, now);
  env.DB.db.prepare("INSERT INTO espace_taches (titre, jour, fait, cree, maj) VALUES (?,?,0,?,?)").run("Tâche en retard", todayPlus(-2), now, now);
  env.DB.db.prepare("INSERT INTO espace_projets (titre, statut, echeance, maj, cree) VALUES (?,?,?,?,?)")
    .run("Projet immobile", "actif", todayPlus(3), new Date(Date.now() - 15 * 86400000).toISOString(), now);
  env.DB.db.prepare("INSERT INTO espace_objectifs (titre, echeance, statut, maj) VALUES (?,?,?,?)")
    .run("Objectif proche", todayPlus(2), "actif", now);
  env.DB.db.prepare("INSERT INTO dim_intentions (texte, echeance, statut, cree, maj) VALUES (?,?,?,?,?)")
    .run("Intention due", today, "active", now, now);
  env.DB.db.prepare("INSERT INTO espace_alertes (jour, cle, texte, fait, cree) VALUES (?,?,?,0,?)")
    .run(today, "gmail-x", "C'était vous ?", now);
  env.DB.db.prepare("INSERT INTO fil (canal, role, texte, cree) VALUES ('telephone','user','Bonjour',?)").run(now);

  const s = await percevoir(env, {
    chargerAgenda: () => [{ id: "ev1", titre: "Dentiste", debut: today + "T16:00:00.000Z" }],
  });
  assert.equal(s.taches.retards.length, 1);
  assert.equal(s.taches.aujourdhui.length, 1);
  assert.equal(s.projets.immobiles.length, 1);
  assert.equal(s.objectifs.proches.length, 1);
  assert.equal(s.intentions.dues.length, 1);
  assert.equal(s.alertes.length, 1);
  assert.equal(s.agenda.aujourdhui.length, 1);
  assert.equal(s.fil.dernierUtilisateur, "Bonjour");
  assert.ok(s.apprentissages);
  assert.equal(s.today, today);
});

test("v186 : le plafond de sécurité est cumulatif sur la journée", async () => {
  const env = { DB: new D1() };
  await schemaCerveau(env);
  const now = Date.now();
  for (let i = 0; i < 8; i++) {
    await boucleOuvrir(env, {
      cle: "mail:secu-" + i, type: "attente_reponse", sujet: "Alerte " + i,
      cree: new Date(now - 5 * 3600000).toISOString(),
    });
  }
  let total = 0;
  for (let c = 0; c < 4; c++) {
    const r = await boucleCerveau(env, { forcer: true, filEcrire: async () => 1 });
    total += r.messages.length;
  }
  assert.equal(total, 5, "cinq messages de sécurité par jour au maximum, tous cycles confondus");
  assert.equal(env.DB.db.prepare("SELECT COUNT(*) AS n FROM espace_alertes").get().n, 5);
});

test("v186 : les décisions sans budget restent dans le cerveau sans notifier", async () => {
  const env = { DB: new D1() };
  await schemaCerveau(env);
  tablesEspace(env);
  const today = jourParis();
  const now = new Date().toISOString();
  for (let i = 0; i < 4; i++) {
    env.DB.db.prepare("INSERT INTO espace_taches (titre, jour, fait, cree, maj) VALUES (?,?,0,?,?)")
      .run("Tâche " + i, todayPlus(-5), now, now);
    env.DB.db.prepare("INSERT INTO dim_intentions (texte, echeance, statut, cree, maj) VALUES (?,?,?,?,?)")
      .run("Intention " + i, today, "active", now, now);
  }
  const fil = [];
  const r = await boucleCerveau(env, { forcer: true, filEcrire: async (e, c, role, t) => { fil.push(t); return 1; } });
  assert.equal(fil.length, 3, "trois messages proactifs maximum par jour");
  assert.ok(r.decisions >= 3);
  assert.ok(r.messages.length <= 3);
});
