import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  classerMail, extraireMoment, extraireTelephone, nomExpediteur, redigerAlerte,
  regrouperAlertes, sujetCourt, veilleGmail,
} from "../veille.js";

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

/* Faux Gmail : liste + metadonnees des mails d'une boite mutable. */
function fauxGmail(boite, ids) {
  return async (url) => {
    const u = String(url);
    if (!u.includes("gmail.googleapis.com")) return new Response("{}", { status: 404 });
    if (u.includes("/messages?maxResults=")) {
      return new Response(JSON.stringify({ messages: ids.map((id) => ({ id })) }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    }
    const m = u.match(/\/messages\/([^?]+)\?format=metadata/);
    if (m && boite[m[1]]) {
      const x = boite[m[1]];
      return new Response(JSON.stringify({
        internalDate: String(x.dateMs),
        snippet: x.extrait,
        labelIds: x.labels,
        payload: {
          headers: [
            { name: "From", value: x.de },
            { name: "Subject", value: x.objet },
            { name: "Date", value: new Date(x.dateMs).toUTCString() },
          ],
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  };
}

test("v185 : les mails importants sont reconnus (securite, rendez-vous, reponse, action)", () => {
  assert.equal(classerMail({
    de: "Google <no-reply@accounts.google.com>",
    objet: "Nouvelle connexion depuis Windows",
    extrait: "Une connexion depuis un Windows vient d'avoir lieu sur votre compte Google.",
  }), "securite");
  assert.equal(classerMail({
    de: "Google <no-reply@accounts.google.com>",
    objet: "Votre compte a bien été récupéré",
    extrait: "ton compte a bien été récupéré",
  }), "securite");
  assert.equal(classerMail({
    de: "YouGov <noreply@yougov.fr>",
    objet: "Votre compte est suspendu",
    extrait: "Après un contrôle qualité, votre compte est suspendu. Envoyez une pièce d'identité officielle via un navigateur pour le réactiver.",
  }), "verification", "une suspension de compte n'est pas une intrusion");
  assert.equal(classerMail({
    de: "Vmeta <support@vmeta.fr>",
    objet: "Re: Demande iMuse",
    extrait: "Vmeta a répondu à ta demande sur « iMuse » : pas disponible pour ton compte, et le support ne peut pas accélérer les accès. Ils ont fermé la demande.",
  }), "suivi");
  assert.equal(classerMail({
    de: "Barber Tim <contact@barber-tim.fr>",
    objet: "Votre rendez-vous",
    extrait: "Rappel : rendez-vous chez Barber Tim demain mercredi 16 à 14h30 (06 46 51 60 44).",
  }), "rendez_vous");
  assert.equal(classerMail({
    de: "Barber Tim <contact@barber-tim.fr>",
    objet: "Rendez-vous annulé",
    extrait: "Votre rendez-vous de demain mercredi 16 à 14h30 est annulé.",
  }), "action", "un rendez-vous annule ne doit pas etre ajoute a l'agenda");
  assert.equal(classerMail({
    de: "EDF <factures@edf.fr>",
    objet: "Votre facture d'électricité",
    extrait: "Montant à payer avant le 20 décembre.",
  }), "action");
  assert.equal(classerMail({
    de: "Boutique <promo@boutique.fr>",
    objet: "Offres de Noël",
    extrait: "Profitez de nos offres exceptionnelles.",
    labels: ["CATEGORY_PROMOTIONS"],
  }), "", "une promotion reste silencieuse");
  assert.equal(classerMail({
    de: "Google <no-reply@accounts.google.com>",
    objet: "Nouveautés Gemini",
    extrait: "Découvrez nos nouveautés.",
    labels: ["CATEGORY_PROMOTIONS"],
  }), "", "une actu promotionnelle Google n'est pas une alerte de securite");
  assert.equal(classerMail({
    de: "ami@example.fr",
    objet: "Salut",
    extrait: "On se voit ce week-end ?",
    labels: ["INBOX"],
  }), "");
  assert.equal(classerMail({
    de: "ami@example.fr",
    objet: "Re: week-end",
    extrait: "Oui, samedi me va.",
    labels: ["INBOX"],
  }), "", "une reponse personnelle n'est pas une demande a traiter");
  assert.equal(classerMail({
    de: "Google <no-reply@evil.example>",
    objet: "Nouvelle connexion depuis Windows",
    extrait: "Une connexion depuis un Windows.",
  }), "securite", "le classement reste prudent meme si le nom affiche imite Google");
  assert.equal(nomExpediteur("Google <no-reply@evil.example>"), "Evil", "le domaine reel prime sur le nom affiche");
  assert.equal(nomExpediteur("Google <no-reply@google.evil.com>"), "google.evil.com", "un sous-domaine trompeur reste visible");
  assert.equal(nomExpediteur("Google <no-reply@accounts.google.com>"), "Google");
  assert.equal(classerMail({
    de: "Google <no-reply@accounts.google.com>",
    objet: "Compte bloqué après une connexion suspecte",
    extrait: "Votre compte a été bloqué après une connexion suspecte.",
  }), "securite", "une connexion suspecte reste une alerte de securite");
});

test("v185 : dates, heures, telephones et noms sont extraits sans invention", () => {
  const texte = "Rappel : rendez-vous chez Barber Tim demain mercredi 16 à 14h30 (06 46 51 60 44).";
  assert.equal(extraireMoment(texte), "demain mercredi 16 à 14h30");
  assert.equal(extraireTelephone(texte), "06 46 51 60 44");
  assert.equal(extraireMoment("Confirme le créneau du 5 janvier à 9h15."), "5 janvier à 9h15");
  assert.equal(extraireTelephone("Aucun numéro ici."), "");
  assert.equal(nomExpediteur("Google <no-reply@accounts.google.com>"), "Google");
  assert.equal(nomExpediteur("Vmeta <support@vmeta.fr>"), "Vmeta");
  assert.equal(sujetCourt("Re: Demande iMuse"), "Demande iMuse");
  const dossier = {
    categorie: "rendez_vous",
    mails: [{ de: "Barber Tim <contact@barber-tim.fr>", objet: "Votre rendez-vous", extrait: texte, dateMs: Date.now() }],
  };
  const msg = redigerAlerte(dossier);
  assert.match(msg, /Barber Tim/);
  assert.match(msg, /mercredi 16 à 14h30/);
  assert.match(msg, /06 46 51 60 44/);
  assert.match(msg, /Voulez-vous que je l'ajoute à votre agenda \?/);
  const suspension = redigerAlerte({
    categorie: "verification",
    mails: [{
      de: "YouGov <noreply@yougov.fr>",
      objet: "Votre compte est suspendu",
      extrait: "Après un contrôle qualité, votre compte est suspendu. Envoyez une pièce d'identité officielle via un navigateur pour le réactiver.",
      dateMs: Date.now(),
    }],
  });
  assert.match(suspension, /YouGov/);
  assert.match(suspension, /vérifie le lien/);
  assert.doesNotMatch(suspension, /C'était vous/);
});

test("v185 : deux mails de securite du meme service sont regroupes en une alerte", () => {
  const t = Date.now();
  const dossiers = regrouperAlertes([
    { id: "s1", categorie: "securite", de: "Google <no-reply@accounts.google.com>", objet: "Nouvelle connexion depuis Windows", extrait: "...", dateMs: t - 60000 },
    { id: "a1", categorie: "action", de: "EDF <factures@edf.fr>", objet: "Facture", extrait: "à payer", dateMs: t - 30000 },
    { id: "s2", categorie: "securite", de: "Google <no-reply@accounts.google.com>", objet: "Votre compte a bien été récupéré", extrait: "...", dateMs: t - 20000 },
    { id: "r1", categorie: "rendez_vous", de: "Barber Tim <contact@barber-tim.fr>", objet: "Rendez-vous", extrait: "demain 14h30 au 06 46 51 60 44", dateMs: t - 40000 },
    { id: "u1", categorie: "suivi", de: "Vmeta <support@vmeta.fr>", objet: "Re: iMuse", extrait: "Réponse", dateMs: t - 50000 },
  ]);
  assert.equal(dossiers.length, 3, "trois alertes maximum, les plus importantes d'abord");
  assert.equal(dossiers[0].categorie, "securite");
  assert.equal(dossiers[0].mails.length, 2);
  assert.equal(dossiers[1].categorie, "rendez_vous");
  assert.equal(dossiers[2].categorie, "suivi");
  const msg = redigerAlerte(dossiers[0]);
  assert.match(msg, /^Deux mails de sécurité de Google/);
  assert.match(msg, /Nouvelle connexion depuis Windows/);
  assert.match(msg, /Votre compte a bien été récupéré/);
  assert.match(msg, /C'était vous \?/);
  assert.match(msg, /sécuriser le compte/);
});

test("v185 : veille Gmail alerte, regroupe, enregistre et ne repete pas", async () => {
  const original = globalThis.fetch;
  const env = { DB: new D1() };
  const maintenant = Date.now();
  const boite = {
    m1: { de: "Google <no-reply@accounts.google.com>", objet: "Nouvelle connexion depuis Windows", extrait: "Une connexion depuis un Windows vient d'avoir lieu.", dateMs: maintenant - 5 * 60000, labels: ["INBOX", "CATEGORY_UPDATES"], corps: "" },
    m2: { de: "Google <no-reply@accounts.google.com>", objet: "Votre compte a bien été récupéré", extrait: "ton compte a bien été récupéré", dateMs: maintenant - 2 * 60000, labels: ["INBOX", "CATEGORY_UPDATES"], corps: "" },
    m3: { de: "Vmeta <support@vmeta.fr>", objet: "Re: Demande iMuse", extrait: "Vmeta a répondu à ta demande sur « iMuse » : pas disponible pour ton compte, et le support ne peut pas accélérer les accès. Ils ont fermé la demande.", dateMs: maintenant - 8 * 60000, labels: ["INBOX"], corps: "" },
    m4: { de: "Boutique <promo@boutique.fr>", objet: "Offres de Noël", extrait: "Profitez de nos offres.", dateMs: maintenant - 2 * 3600000, labels: ["CATEGORY_PROMOTIONS"], corps: "" },
  };
  let ids = ["m1", "m2", "m3", "m4"];
  globalThis.fetch = fauxGmail(boite, ids);
  try {
    const fil = [];
    const telegram = [];
    const boucles = [];
    const ctx = {
      jetonGoogle: async () => "tok",
      ouvrirBoucle: async (e, o) => { boucles.push(o); return { ok: true, id: boucles.length, nouvelle: true }; },
      gmailLire: async (tok, a) => {
        const x = boite[a.id];
        if (!x) return "";
        // Meme format que le vrai gmailLire : en-tetes puis corps.
        return "De : " + x.de + "\nA : moi@example.fr\nDate : Tue, 15 Dec 2026 18:44:00 +0000\nObjet : " + x.objet + "\n\n" + (x.corps || "");
      },
      filEcrire: async (e, canal, role, texte) => { fil.push({ canal, role, texte }); return 1; },
      envoyerTelegram: async (e, texte) => { telegram.push(texte); return "message Telegram envoye."; },
    };
    const r1 = await veilleGmail(env, ctx);
    assert.equal(r1.ok, true);
    assert.equal(r1.nouveaux, 4);
    assert.equal(r1.alertes, 2, "securite Google groupee + reponse Vmeta");
    assert.equal(fil.length, 2);
    assert.equal(telegram.length, 2);
    assert.equal(boucles.length, 2, "chaque alerte ouvre une boucle dans le cerveau");
    assert.equal(boucles[0].type, "attente_reponse");
    assert.match(boucles[0].cle, /^mail:m[12]\+m[12]$/);
    assert.equal(boucles[1].type, "attente_validation");
    assert.match(boucles[1].sujet, /Demande iMuse/);
    assert.equal(fil[0].canal, "telephone");
    assert.equal(fil[0].role, "assistant");
    assert.match(fil[0].texte, /^Deux mails de sécurité de Google/);
    assert.match(fil[0].texte, /C'était vous \?/);
    assert.match(fil[0].texte, /sécuriser le compte/);
    assert.match(fil[1].texte, /Vmeta/);
    assert.match(fil[1].texte, /rédige une réponse/);
    assert.match(telegram[0], /^JARVIS — Deux mails de sécurité/);

    const alertes = env.DB.db.prepare("SELECT jour, cle, texte FROM espace_alertes ORDER BY id").all();
    assert.equal(alertes.length, 2);
    assert.match(alertes[0].cle, /^gmail-m[12]\+m[12]$/);
    const vus = env.DB.db.prepare("SELECT id, categorie, alerte FROM veille_emails ORDER BY id").all();
    assert.deepEqual(vus.map((x) => [x.id, x.categorie, x.alerte]), [
      ["m1", "securite", 1], ["m2", "securite", 1], ["m3", "suivi", 1], ["m4", "", 0],
    ]);

    const r2 = await veilleGmail(env, ctx);
    assert.equal(r2.saute, "recent", "la pause de 3 minutes evite d'interroger Gmail a chaque minute");
    const r3 = await veilleGmail(env, { ...ctx, forcer: true });
    assert.equal(r3.nouveaux, 0);
    assert.equal(r3.alertes, 0);
    assert.equal(fil.length, 2, "aucune alerte en double");
    assert.equal(telegram.length, 2);

    boite.m5 = {
      de: "Barber Tim <contact@barber-tim.fr>",
      objet: "Confirmation de rendez-vous",
      extrait: "Rappel : rendez-vous chez Barber Tim demain mercredi 16 à 14h30 (06 46 51 60 44).",
      dateMs: maintenant,
      labels: ["INBOX"],
      corps: "Bonjour, votre rendez-vous est confirmé demain mercredi 16 à 14h30 chez Barber Tim, téléphone 06 46 51 60 44.",
    };
    ids = ["m5", "m1", "m2", "m3", "m4"];
    globalThis.fetch = fauxGmail(boite, ids);
    fil.length = 0;
    telegram.length = 0;
    const r4 = await veilleGmail(env, { ...ctx, forcer: true });
    assert.equal(r4.nouveaux, 1);
    assert.equal(r4.alertes, 1);
    assert.match(r4.messages[0], /Rendez-vous/);
    assert.match(r4.messages[0], /Barber Tim/);
    assert.match(r4.messages[0], /mercredi 16 à 14h30/);
    assert.match(r4.messages[0], /06 46 51 60 44/);
    assert.match(r4.messages[0], /ajoute à votre agenda/);
    assert.doesNotMatch(r4.messages[0], /18h44/, "l'heure de l'en-tete ne remplace pas celle du rendez-vous");
    assert.equal(fil.length, 1);
    assert.equal(telegram.length, 1);
    assert.equal(boucles.length, 3, "le rendez-vous ouvre aussi sa boucle");
    assert.equal(boucles[2].type, "attente_validation");
    assert.match(boucles[2].sujet, /Confirmation de rendez-vous/);
    assert.match(boucles[2].echeance, /mercredi 16 à 14h30/);
  } finally {
    globalThis.fetch = original;
  }
});

test("v185 : une quatrieme alerte importante n'est pas perdue, elle sort au scan suivant", async () => {
  const original = globalThis.fetch;
  const maintenant = Date.now();
  const boite = {
    g1: { de: "Google <no-reply@accounts.google.com>", objet: "Nouvelle connexion depuis Windows", extrait: "Une connexion depuis un Windows.", dateMs: maintenant - 40000, labels: ["INBOX"], corps: "" },
    m1: { de: "Microsoft <account@outlook.com>", objet: "Nouvelle connexion", extrait: "Une connexion depuis un appareil.", dateMs: maintenant - 30000, labels: ["INBOX"], corps: "" },
    a1: { de: "Apple <no-reply@icloud.com>", objet: "Votre compte a été récupéré", extrait: "Votre compte a été récupéré.", dateMs: maintenant - 20000, labels: ["INBOX"], corps: "" },
    p1: { de: "PayPal <service@paypal.com>", objet: "Mot de passe modifié", extrait: "Votre mot de passe a été modifié.", dateMs: maintenant - 10000, labels: ["INBOX"], corps: "" },
  };
  const ids = ["g1", "m1", "a1", "p1"];
  globalThis.fetch = fauxGmail(boite, ids);
  try {
    const env = { DB: new D1() };
    const ctx = {
      jetonGoogle: async () => "tok",
      gmailLire: async () => "",
    };
    const r1 = await veilleGmail(env, ctx);
    assert.equal(r1.alertes, 3, "trois alertes maximum par scan");
    assert.equal(env.DB.db.prepare("SELECT COUNT(*) AS n FROM veille_emails").get().n, 3);
    const r2 = await veilleGmail(env, { ...ctx, forcer: true });
    assert.equal(r2.alertes, 1, "la quatrieme alerte sort au scan suivant");
    assert.equal(env.DB.db.prepare("SELECT COUNT(*) AS n FROM veille_emails").get().n, 4);
  } finally {
    globalThis.fetch = original;
  }
});

test("v185 : la veille utilise la reformulation IA si elle repond, sinon le message de secours", async () => {
  const original = globalThis.fetch;
  const maintenant = Date.now();
  const boite = {
    x1: { de: "Google <no-reply@accounts.google.com>", objet: "Nouvelle connexion depuis Windows", extrait: "Une connexion depuis un Windows.", dateMs: maintenant, labels: ["INBOX"], corps: "Nouvelle connexion depuis un Windows sur votre compte." },
  };
  globalThis.fetch = fauxGmail(boite, ["x1"]);
  try {
    let vu = null;
    const fil1 = [];
    const env1 = { DB: new D1() };
    await veilleGmail(env1, {
      jetonGoogle: async () => "tok",
      gmailLire: async () => boite.x1.corps,
      filEcrire: async (e, canal, role, texte) => { fil1.push(texte); return 1; },
      rediger: async (e, dossiers) => { vu = dossiers; return { 0: "Alerte IA : Google signale une connexion depuis Windows. C'était vous ?" }; },
    });
    assert.ok(vu && vu.length === 1);
    assert.equal(vu[0].categorie, "securite");
    assert.equal(vu[0].expediteur, "Google");
    assert.equal(fil1[0], "Alerte IA : Google signale une connexion depuis Windows. C'était vous ?");

    globalThis.fetch = fauxGmail(boite, ["x1"]);
    const fil2 = [];
    const env2 = { DB: new D1() };
    await veilleGmail(env2, {
      jetonGoogle: async () => "tok",
      gmailLire: async () => boite.x1.corps,
      filEcrire: async (e, canal, role, texte) => { fil2.push(texte); return 1; },
      rediger: async () => { throw new Error("Gemini indisponible"); },
    });
    assert.match(fil2[0], /^Mail de sécurité de Google/);
    assert.match(fil2[0], /C'était vous \?/);
  } finally {
    globalThis.fetch = original;
  }
});

test("v185 : sans Google connecte ou sans base, la veille ne bloque pas", async () => {
  const env = { DB: new D1() };
  const r = await veilleGmail(env, { jetonGoogle: async () => null });
  assert.equal(r.ok, true);
  assert.equal(r.ignore, "google non connecte");
  const vide = await veilleGmail({}, {});
  assert.equal(vide.ok, false);
  const desactive = await veilleGmail({ DB: new D1(), GMAIL_VEILLE: "0" }, {});
  assert.equal(desactive.ignore, "veille desactivee");
});
