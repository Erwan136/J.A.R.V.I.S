import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

import { ressemblance, mecontentement, modelePrincipal, clesGemini, detailsQuota, finJourParis, consigneMode, cleMemoire, categorieMemoire, doitMemoriserAuto, extraitMemoireLocale, memoireDirecte, correspondMemoire, memoireTroisieme, memoireSansConflit, relationMemoire, relationQuestionMemoire, estDouteTache, secoursGratuit, messagesSecours, secoursPossible, lireFluxSecours, appelGemini, envoyerAuSecours, discuterFlux, modeExpert, consigneExpert, besoinRechercheWeb, veutRechercheWeb, statutDemandeWeb, etatAgentCode, fusionEstPubliee, extraireIdentifiantsGoogle, gmailOuvrir, gmailBrouillon } from "../worker.js";
import worker from "../worker.js";
import { CATALOGUE as catalogue } from "../catalogue.js";
import { demandeClaude, promptRelaisClaude, messageClaudeIndisponible, questionSimple, modeleFish, meteo, qualiteAir, merLancieux, carburants, itineraire, actualites, change } from "../worker.js";
import { normaliserHeure } from "../espace_serveur.js";

const ICI = import.meta.dirname;
const POCKET = path.resolve(ICI, "..");

test("ressemblance : deux listes reformulees sont reconnues comme du radotage", () => {
  const a = "Monsieur, voici de vraies pistes a coder : Generateur de fiches flash textuelles, "
    + "Minuteur Pomodoro de bureau integre, Journaling de reeducation minimaliste, "
    + "Calculateur d'allures de course a pied.";
  const b = "Monsieur, recentrons-nous sur le code : Generateur de fiches-syntheses de cours, "
    + "Compteur de revisions chronometre, Journaling de reeducation et de sport, "
    + "Suivi des objectifs sportifs 5 km 10 km.";
  assert.ok(ressemblance(a, b) >= 0.2, "les deux listes doivent se ressembler");
});

test("ressemblance : deux sujets differents ne se ressemblent pas", () => {
  const a = "Voici des fonctionnalites a coder pour l'assistant : fiches de revision, minuteur, journaling.";
  const b = "Le vent a Lancieux sera etabli a 18 noeuds ouest, rafales 25, houle 1 metre.";
  assert.ok(ressemblance(a, b) < 0.15);
});

test("mecontentement : un rejet explicite est detecte", () => {
  for (const phrase of [
    "regle ce probleme",
    "nan pas des connexions plutot des fonctionnalites supplémentaires",
    "non mais je voulais dire demain",
    "tu te répètes",
  ]) {
    assert.equal(mecontentement(phrase), true, phrase);
  }
});

test("mecontentement : une question normale ne declenche rien", () => {
  for (const phrase of ["Quelle heure est-il ?", "Donne-moi la meteo demain", "Explique le theoreme de Pythagore"]) {
    assert.equal(mecontentement(phrase), false, phrase);
  }
});

test("les modes conversation et questions imposent des formats distincts", () => {
  const conversation = consigneMode({});
  assert.match(conversation, /CONVERSATION ORALE/);
  assert.doesNotMatch(conversation, /soixante mots/i, "plus de plafond a soixante mots");
  assert.match(conversation, /explication complète et claire/, "une vraie question a droit a une vraie reponse");
  assert.match(conversation, /Ne renvoie jamais Monsieur vers un autre mode/);
  assert.doesNotMatch(conversation, /sections courtes/);

  const questions = consigneMode({ riche: true });
  assert.match(questions, /MODE QUESTIONS/);
  assert.match(questions, /sections courtes/);
  assert.match(questions, /etapes numerotees|étapes numérotées/);

  assert.equal(consigneMode({ revisions: true }), "");
});

test("cleMemoire : deux formulations du meme fait donnent la meme cle", () => {
  assert.equal(cleMemoire("Je préfère réviser le matin"), cleMemoire("je prefere reviser le matin"));
  assert.notEqual(cleMemoire("j'aime le ski"), cleMemoire("je n'aime pas le ski"));
});

test("categorieMemoire : les categories utiles sont reconnues", () => {
  assert.equal(categorieMemoire("préférence"), "preference");
  assert.equal(categorieMemoire("mon prof de maths"), "personne");
  assert.equal(categorieMemoire("objectif de progression"), "projet");
  assert.equal(categorieMemoire("inconnu"), "autre");
});

test("doitMemoriserAuto : un fait personnel durable passe, une question non", () => {
  assert.equal(doitMemoriserAuto("Je m'appelle Antoine et j'habite à Rennes."), true);
  assert.equal(doitMemoriserAuto("Qu'est-ce que j'aime déjà ?"), false);
  assert.equal(doitMemoriserAuto("Bonjour"), false);
  assert.equal(doitMemoriserAuto("Dis-moi ce que je prefere le soir."), false);
});

test("extraitMemoireLocale : garde les phrases personnelles, pas les questions", () => {
  const m = extraitMemoireLocale("Je m'appelle Antoine. J'habite à Rennes. Tu peux me dire l'heure ?");
  assert.equal(m.length, 2);
  assert.match(m[0].texte, /Antoine/);
  assert.match(m[1].texte, /Rennes/);
  assert.equal(extraitMemoireLocale("Dis-moi ce que je prefere le soir.").length, 0);
  assert.equal(extraitMemoireLocale("En fait, je prefere le soir.").length, 1);
});

test("memoireTroisieme : une confidence devient une ligne de memoire lisible", () => {
  assert.equal(memoireTroisieme("Je préfère réviser le matin."), "Monsieur préfère réviser le matin");
  assert.equal(memoireTroisieme("mon objectif est de courir le 5 km"), "L'objectif de Monsieur est de courir le 5 km");
  assert.equal(memoireTroisieme("Monsieur prefere le soir"), "Monsieur prefere le soir");
  assert.equal(memoireTroisieme("Non, en fait je suis en Terminale."), "Monsieur est en Terminale");
});

test("memoireSansConflit : la classe la plus recente remplace l'ancienne", () => {
  assert.equal(relationMemoire("Monsieur est en Terminale."), "classe");
  assert.equal(relationMemoire("Monsieur prefere reviser le soir."), "moment:reviser");
  const rows = [
    { texte: "Monsieur est en Terminale", maj: "2026-12-12T18:00:00.000Z" },
    { texte: "Monsieur est en Premiere", maj: "2026-12-01T18:00:00.000Z" },
  ];
  assert.deepEqual(memoireSansConflit(rows).map((x) => x.texte), ["Monsieur est en Terminale"]);
});

test("relationQuestionMemoire : une question directe, pas une phrase qui parle du sujet", () => {
  assert.equal(relationQuestionMemoire("En quelle classe suis-je ?"), "classe");
  assert.equal(relationQuestionMemoire("Quel est mon objectif sportif ?"), "objectif");
  assert.equal(relationQuestionMemoire("Mon objectif sportif est-il realiste ?"), "");
});

test("estDouteTache : « je la vois pas » parle d'une tache, pas d'autre chose", () => {
  assert.equal(estDouteTache("je la vois pas"), true);
  assert.equal(estDouteTache("je ne la trouve pas dans mes taches"), true);
  assert.equal(estDouteTache("je ne vois pas le rapport"), false);
});

test("correspondMemoire : une question reformulee retrouve le souvenir", () => {
  assert.equal(correspondMemoire("Monsieur prefere les reponses courtes et directes.", "mes preferences de reponse"), true);
  assert.equal(correspondMemoire("Monsieur habite a Rennes.", "mes preferences de reponse"), false);
  assert.equal(correspondMemoire("Monsieur est en Terminale.", "ma classe"), true);
  assert.equal(correspondMemoire("Monsieur a 17 ans.", "mon age"), true);
});

test("memoireDirecte : une phrase ordinaire ne declenche aucune commande memoire", async () => {
  assert.equal(await memoireDirecte({}, "Je préfère les réponses courtes et directes."), null);
  assert.equal(await memoireDirecte({}, "Quelle heure est-il ?"), null);
});

test("memoireDirecte : un oubli sans base repond proprement au lieu de planter", async () => {
  assert.match(await memoireDirecte({}, "Oublie le ski."), /rien/i);
});

test("normaliserHeure : 13h et 13h30 deviennent des heures lisibles", () => {
  assert.equal(normaliserHeure("13h"), "13:00");
  assert.equal(normaliserHeure("13 h 30"), "13:30");
  assert.equal(normaliserHeure("09:05"), "09:05");
  assert.equal(normaliserHeure("25h"), "");
});

test("modelePrincipal : le modele lite n'est jamais choisi comme principal", () => {
  assert.equal(modelePrincipal({ GEMINI_MODEL: "gemini-3.5-flash-lite" }), "gemini-3.5-flash");
  assert.equal(modelePrincipal({}), "gemini-3.5-flash");
  assert.equal(modelePrincipal({ GEMINI_MODEL: "gemini-3.5-pro" }), "gemini-3.5-pro");
});

test("modeExpert : une question de sante passe en mode documente", () => {
  assert.equal(modeExpert("Quels sont les symptômes de la grippe ?"), "sante");
  assert.equal(modeExpert("J'ai mal au ventre depuis hier, que faire ?"), "sante");
  assert.equal(modeExpert("Est-ce que le Doliprane est dangereux ?"), "sante");
  assert.equal(modeExpert("Mon fils a de la fièvre depuis deux jours."), "sante");
});

test("besoinRechercheWeb : un prix ou un produit declenche une recherche, pas une action ni une question de temps", () => {
  for (const phrase of [
    "Combien coûte une Sky Style SLS neuve ?",
    "Quel est le prix de la Duotone Sky Style SLS ?",
    "Où acheter une Sky Style SLS 2026 ?",
    "Elle est dispo en stock ?",
  ]) assert.equal(besoinRechercheWeb(phrase), true, phrase);
  for (const phrase of [
    "Quelle heure est-il ?",
    "Combien de temps dure un match ?",
    "Explique le théorème de Pythagore",
    "Ajoute une tâche pour acheter du pain",
    "Salut, ça va ?",
  ]) assert.equal(besoinRechercheWeb(phrase), false, phrase);
});

test("veutRechercheWeb : une demande explicite de recherche est reconnue", () => {
  for (const phrase of [
    "regarde sur internet",
    "cherche sur le web le Sky Style SLS",
    "vérifie sur internet la disponibilité",
    "Trouve-moi une fiche technique",
  ]) assert.equal(veutRechercheWeb(phrase), true, phrase);
  for (const phrase of [
    "Quelle heure est-il ?",
    "Raconte-moi une histoire",
    "Ajoute une tâche pour acheter du pain",
  ]) assert.equal(veutRechercheWeb(phrase), false, phrase);
});

test("modeExpert : une question de prix passe en mode questions source", () => {
  assert.equal(modeExpert("Combien coûte une Sky Style SLS neuve ?"), "savoir");
  assert.equal(modeExpert("Quel est le prix de la Duotone Sky Style SLS ?"), "savoir");
  assert.equal(modeExpert("Ajoute une tâche pour acheter du pain"), "");
});

test("modeExpert : une question de fond passe en expert, pas une action ni une salutation", () => {
  assert.equal(modeExpert("Pourquoi le ciel est bleu ?"), "savoir");
  assert.equal(modeExpert("Explique-moi la différence entre un virus et une bactérie."), "savoir");
  assert.equal(modeExpert("Ajoute une tâche pour appeler le médecin demain."), "");
  assert.equal(modeExpert("Salut, ça va ?"), "");
  assert.equal(modeExpert("je la vois pas"), "");
  assert.equal(modeExpert("Quelle heure est-il ?"), "");
  assert.equal(modeExpert("Quels sont mes tâches demain ?"), "");
  assert.equal(modeExpert("Quels sont les devoirs à rendre ?"), "");
  assert.equal(modeExpert("Quels sont les avantages du vélo ?"), "savoir");
});

test("modeExpert : les faux amis ne partent pas en mode sante", () => {
  assert.equal(modeExpert("Mon traitement de texte ne marche plus."), "");
  assert.equal(modeExpert("Le traitement de mes données est lent."), "");
  assert.equal(modeExpert("Je regarde une série médicale."), "");
  assert.equal(modeExpert("Quelle dose de café ?"), "");
  assert.equal(modeExpert("Programme un rappel pour prendre mon médicament."), "");
  assert.equal(modeExpert("Quelle dose de Doliprane pour un enfant ?"), "sante");
});

test("consigneExpert : la sante impose structure, urgence et sources", () => {
  const c = consigneExpert("sante");
  for (const mot of ["MODE SANTÉ", "15", "112", "sources réelles", "médecin", "Pas de diagnostic"]) {
    assert.match(c, new RegExp(mot));
  }
  assert.match(consigneExpert("savoir"), /MODE EXPERT/);
  assert.equal(consigneExpert(""), "");
});

function fauxDbComplet() {
  const p = {
    bind: () => p,
    all: async () => ({ results: [] }),
    first: async () => null,
    run: async () => ({ success: true, meta: {} }),
  };
  return { prepare: () => p, batch: async () => [] };
}

test("discuterFlux : une question de sante recoit la consigne sante et le modele principal", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    vus.push({ url: String(url), body: String((init && init.body) || "") });
    const sse = 'data: {"candidates":[{"content":{"parts":[{"text":"Réponse santé."}]}}]}\n\n';
    return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  try {
    const rep = await discuterFlux(
      "Quels sont les symptômes de la grippe ?",
      { DB: fauxDbComplet(), GEMINI_API_KEY: "gem" },
      "",
      "telephone",
      { riche: true, expert: "sante" },
      null,
      () => {},
    );
    assert.equal(rep, "Réponse santé.");
    assert.ok(vus.some((v) => v.url.includes("gemini-3.5-flash:streamGenerateContent")), "le modele principal doit etre utilise");
    assert.match(vus[0].body, /MODE SANTÉ/);
    assert.match(vus[0].body, /Je ne remplace pas un médecin/);
  } finally {
    globalThis.fetch = original;
  }
});

test("discuterFlux : un prix passe par la recherche web, cite la source et ne laisse pas le modele inventer", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    vus.push({ url: String(url), body: String((init && init.body) || "") });
    const d = {
      candidates: [{
        content: { parts: [{ text: "La Duotone Sky Style SLS neuve coûte 2 099 € pour 2027 et 1 434 € pour 2026." }] },
        groundingMetadata: { groundingChunks: [{ web: { title: "GlissEvolution", uri: "https://www.glissevolution.fr/sky-style-sls" } }] },
      }],
    };
    return new Response(JSON.stringify(d), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const morceaux = [];
    const rep = await discuterFlux(
      "Combien coûte une Sky Style SLS neuve ?",
      { DB: fauxDbComplet(), GEMINI_API_KEY: "gem" },
      "",
      "telephone",
      {},
      null,
      (t) => morceaux.push(t),
    );
    assert.match(rep, /2 099/);
    assert.match(rep, /1 434/);
    assert.match(rep, /Sources :/);
    assert.match(rep, /GlissEvolution/);
    assert.equal(morceaux.join(""), rep, "le texte source doit partir dans le flux");
    assert.equal(vus.length, 1, "la recherche remplace l'appel au modele, elle ne s'y ajoute pas");
    assert.ok(vus[0].url.includes("gemini-3.5-flash:generateContent"));
  } finally {
    globalThis.fetch = original;
  }
});

test("discuterFlux : Serper fournit un prix source sans appeler Gemini", async () => {
  const original = globalThis.fetch;
  const vus = [];
  const entetesSerper = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("google.serper.dev")) {
      entetesSerper.push((init && init.headers) || {});
    }
    vus.push(String(url));
    if (String(url).includes("google.serper.dev/shopping")) {
      return new Response(JSON.stringify({
        shopping: [{
          title: "Duotone Sky Style SLS 2027",
          price: "2 099,00 €",
          source: "Welcome Surf Shop",
          link: "https://www.welcomesurfshop.com/products/duotone-sky-style-sls-2027",
        }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (String(url).includes("google.serper.dev/search")) {
      return new Response(JSON.stringify({
        organic: [{
          title: "Duotone Sky Style SLS 2026",
          link: "https://www.swelladdiction.com/duotone-sky-style-sls-2026",
          snippet: "La Sky Style SLS 2026 est à 1 434,30 €.",
        }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  };
  try {
    const rep = await discuterFlux(
      "Combien coûte une Planche Test SLS 2027 neuve ?",
      { DB: fauxDbComplet(), SERPER_API_KEY: "serper-test" },
      "",
      "telephone",
      {},
      null,
      () => {},
    );
    assert.match(rep, /2[^\d]{0,3}099/);
    assert.match(rep, /Welcome Surf Shop/);
    assert.match(rep, /Sources :/);
    assert.ok(vus.length > 0 && vus.every((u) => u.includes("google.serper.dev")), "aucun appel Gemini quand Serper repond");
    assert.ok(entetesSerper.length > 0, "Serper doit recevoir au moins un appel");
    assert.ok(
      entetesSerper.every((h) => h["X-API-KEY"] === "serper-test"),
      "chaque appel Serper doit porter la cle X-API-KEY",
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("discuterFlux : une recherche ignore les resultats hors sujet et garde le bon prix", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("google.serper.dev/shopping")) {
      return new Response(JSON.stringify({
        shopping: [
          { title: "Trottinette électrique SLS 500W", price: "499,00 €", source: "Scooter Shop", link: "https://scooter.test/sls-500" },
          { title: "Duotone Sky Style SLS 2027", price: "2 099,00 €", source: "Welcome Surf Shop", link: "https://www.welcomesurfshop.com/products/duotone-sky-style-sls-2027" },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (String(url).includes("google.serper.dev/search")) {
      return new Response(JSON.stringify({
        organic: [
          { title: "Trottinette freestyle pas chère", link: "https://scooter.test/freestyle", snippet: "Une trottinette à 399,00 €." },
          { title: "Duotone Sky Style SLS 2027", link: "https://glissevolution.test/sky-style-sls", snippet: "La planche de wing foil est à 2 149,00 €." },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  };
  try {
    const rep = await discuterFlux(
      "Combien coûte une Skystyle SLS ?",
      { DB: fauxDbComplet(), SERPER_API_KEY: "serper-test" },
      "",
      "telephone",
      {},
      null,
      () => {},
    );
    assert.match(rep, /2[^\d]{0,3}099/);
    assert.doesNotMatch(rep, /499|399/);
    assert.match(rep, /Sources :/);
    assert.match(rep, /welcomesurfshop/);
  } finally {
    globalThis.fetch = original;
  }
});

test("discuterFlux : « regarde sur internet » cherche vraiment et transmet les liens au modele", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    vus.push({ url: String(url), body: String((init && init.body) || "") });
    if (String(url).includes("google.serper.dev/shopping")) {
      return new Response(JSON.stringify({ shopping: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (String(url).includes("google.serper.dev/search")) {
      return new Response(JSON.stringify({
        organic: [{
          title: "Duotone Sky Style SLS 2099",
          link: "https://glissevolution.test/sky-style-sls-2099",
          snippet: "Planche de wing foil freestyle, sept tailles de 30 à 95 litres.",
        }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    const sse = 'data: {"candidates":[{"content":{"parts":[{"text":"Réponse avec source."}]}}]}\n\n';
    return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  try {
    const rep = await discuterFlux(
      "regarde sur internet la Sky Style SLS 2099",
      { DB: fauxDbComplet(), SERPER_API_KEY: "serper-test", GEMINI_API_KEY: "gem" },
      "",
      "telephone",
      { riche: true },
      null,
      () => {},
    );
    assert.equal(rep, "Réponse avec source.");
    const gemini = vus.filter((v) => v.url.includes("generativelanguage.googleapis.com"));
    assert.ok(gemini.length > 0, "le modele doit repondre apres la recherche");
    assert.match(gemini[0].body, /Résultats de recherche web réels/);
    assert.match(gemini[0].body, /glissevolution\.test/);
  } finally {
    globalThis.fetch = original;
  }
});

test("discuterFlux : sans Gemini, un prix passe quand meme par Serper", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url) => {
    vus.push(String(url));
    if (String(url).includes("google.serper.dev/shopping")) {
      return new Response(JSON.stringify({
        shopping: [{ title: "Duotone Sky Style SLS 2026", price: "2 049,00 €", source: "Boardhouse", link: "https://boardhouse.test/sls-2026" }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (String(url).includes("google.serper.dev/search")) {
      return new Response(JSON.stringify({ organic: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  };
  try {
    const rep = await discuterFlux(
      "Quel est le prix de la Sky Style SLS 2026 ?",
      { DB: fauxDbComplet(), SERPER_API_KEY: "serper-test" },
      "",
      "telephone",
      { sansGemini: true },
      null,
      () => {},
    );
    assert.match(rep, /2[^\d]{0,3}049/);
    assert.match(rep, /Sources :/);
    assert.ok(vus.some((u) => u.includes("google.serper.dev")), "Serper doit etre appele sans Gemini");
    assert.ok(!vus.some((u) => u.includes("generativelanguage.googleapis.com")), "aucun appel Gemini");
    assert.doesNotMatch(rep, /quota|pas accès|aucun accès/i);
  } finally {
    globalThis.fetch = original;
  }
});

test("discuterFlux : une recherche generale ne bloque pas la recherche de prix suivante", async () => {
  const original = globalThis.fetch;
  let appelsShopping = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes("google.serper.dev/shopping")) {
      appelsShopping++;
      const prix = appelsShopping > 1;
      return new Response(JSON.stringify({
        shopping: prix
          ? [{ title: "Duotone Sky Style SLS 2088", price: "2 099,00 €", source: "Welcome Surf Shop", link: "https://welcomesurfshop.test/sls-2088" }]
          : [],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (String(url).includes("google.serper.dev/search")) {
      return new Response(JSON.stringify({
        organic: [{
          title: "Duotone Sky Style SLS 2088",
          link: "https://glissevolution.test/sls-2088",
          snippet: appelsShopping > 1 ? "La planche est à 2 099,00 €." : "Planche de wing foil freestyle, sept tailles.",
        }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    const sse = 'data: {"candidates":[{"content":{"parts":[{"text":"Voici la planche."}]}}]}\n\n';
    return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  try {
    const generale = await discuterFlux(
      "regarde sur internet la Sky Style SLS 2088",
      { DB: fauxDbComplet(), SERPER_API_KEY: "serper-test", GEMINI_API_KEY: "gem" },
      "",
      "telephone",
      { riche: true },
      null,
      () => {},
    );
    assert.equal(generale, "Voici la planche.");
    const prix = await discuterFlux(
      "Combien coûte une Sky Style SLS 2088 ?",
      { DB: fauxDbComplet(), SERPER_API_KEY: "serper-test", GEMINI_API_KEY: "gem" },
      "",
      "telephone",
      {},
      null,
      () => {},
    );
    assert.match(prix, /2[^\d]{0,3}099/);
    assert.match(prix, /Sources :/);
    assert.equal(appelsShopping, 2, "la recherche de prix doit appeler Serper meme apres une recherche generale");
  } finally {
    globalThis.fetch = original;
  }
});

test("discuterFlux : « c'est quoi le Skystyle SLS » cherche le sujet nomme avant le modele", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    vus.push({ url: String(url), body: String((init && init.body) || "") });
    if (String(url).includes("google.serper.dev/shopping")) {
      return new Response(JSON.stringify({ shopping: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (String(url).includes("google.serper.dev/search")) {
      return new Response(JSON.stringify({
        organic: [{
          title: "Duotone Sky Style SLS 2077",
          link: "https://duotone.test/sls-2077",
          snippet: "Planche de wing foil freestyle pour le saut et les rotations.",
        }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    const sse = 'data: {"candidates":[{"content":{"parts":[{"text":"Une planche de wing foil freestyle."}]}}]}\n\n';
    return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  try {
    const rep = await discuterFlux(
      "C'est quoi le Skystyle SLS 2077 ?",
      { DB: fauxDbComplet(), SERPER_API_KEY: "serper-test", GEMINI_API_KEY: "gem" },
      "",
      "telephone",
      { riche: true },
      null,
      () => {},
    );
    assert.equal(rep, "Une planche de wing foil freestyle.");
    assert.ok(vus.some((v) => v.url.includes("google.serper.dev/search")), "le sujet nomme doit partir en recherche");
    const gemini = vus.find((v) => v.url.includes("generativelanguage.googleapis.com"));
    assert.ok(gemini, "le modele repond apres la recherche");
    assert.match(gemini.body, /Résultats de recherche web réels/);
  } finally {
    globalThis.fetch = original;
  }
});

test("/ask : la sante part en expert et le logiciel reste en conversation", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    vus.push({ url: String(url), body: String((init && init.body) || "") });
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: "Réponse de test." }] } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const env = { DB: fauxDbComplet(), GEMINI_API_KEY: "gem", APP_TOKEN: "jeton-test" };
    const attentes = [];
    const ctx = { waitUntil: (p) => attentes.push(p) };
    const demande = (texte) => new Request("https://jarvis.test/ask?fmt=text", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ text: texte }),
    });

    const r1 = await worker.fetch(demande("Quels sont les symptômes de la grippe ?"), env, ctx);
    assert.equal(r1.status, 200);
    const d1 = await r1.json();
    assert.equal(d1.reponse, "Réponse de test.");
    assert.ok(vus.some((v) => v.body.includes("MODE SANTÉ")), "le prompt sante doit partir");
    assert.ok(vus.some((v) => v.url.includes("gemini-3.5-flash:generateContent")), "le modele principal doit etre utilise");

    vus.length = 0;
    const r2 = await worker.fetch(demande("Mon traitement de texte ne marche plus."), env, ctx);
    assert.equal(r2.status, 200);
    assert.ok(!vus.some((v) => v.body.includes("MODE SANTÉ")), "un logiciel ne doit pas partir en mode sante");
    await Promise.allSettled(attentes);
  } finally {
    globalThis.fetch = original;
  }
});

test("/agents : la route est fermee sans jeton, ouverte avec le jeton machine", async () => {
  const env = { DB: fauxDbComplet(), APP_TOKEN: "jeton-test" };
  const ctx = { waitUntil: () => {} };
  const sans = await worker.fetch(new Request("https://jarvis.test/agents"), env, ctx);
  assert.equal(sans.status, 401);
  const avec = await worker.fetch(new Request("https://jarvis.test/agents", {
    headers: { "X-Token": "jeton-test" },
  }), env, ctx);
  assert.equal(avec.status, 200);
  const d = await avec.json();
  assert.deepEqual(d.missions, []);
  assert.equal(d.roles.length, 6);
});

test("/agents : creation avec jeton, plafond de missions actives et plafond du jour", async () => {
  const ctx = { waitUntil: () => {} };
  const demande = (but) => new Request("https://jarvis.test/agents", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
    body: JSON.stringify({ but }),
  });
  const env = { DB: fauxDbComplet(), APP_TOKEN: "jeton-test" };
  const r = await worker.fetch(demande("Préparer un exposé sur les volcans"), env, ctx);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.mission.but, "Préparer un exposé sur les volcans");
  assert.equal(d.mission.statut, "plan");
  assert.equal(d.roles.length, 6);

  const plein = { prepare: () => { const p = { bind: () => p, all: async () => ({ results: [] }), first: async () => ({ actives: 3, totales: 3, jour: 3 }), run: async () => ({ success: true }) }; return p; } };
  const r2 = await worker.fetch(demande("Une autre mission assez longue"), { DB: plein, APP_TOKEN: "jeton-test" }, ctx);
  assert.equal(r2.status, 429);

  const jour = { prepare: () => { const p = { bind: () => p, all: async () => ({ results: [] }), first: async () => ({ actives: 0, totales: 8, jour: 8 }), run: async () => ({ success: true }) }; return p; } };
  const r3 = await worker.fetch(demande("Une mission encore plus longue"), { DB: jour, APP_TOKEN: "jeton-test" }, ctx);
  assert.equal(r3.status, 429);
});

test("secoursGratuit : Groq est retenu seulement si sa cle existe", () => {
  assert.equal(secoursGratuit({}), null);
  assert.equal(secoursGratuit({ GROQ_API_KEY: "   " }), null);
  const f = secoursGratuit({ GROQ_API_KEY: " gsk_test " });
  assert.equal(f.nom, "groq");
  assert.equal(f.modele, "openai/gpt-oss-120b");
  assert.match(f.url, /^https:\/\/api\.groq\.com\//);
  assert.equal(secoursGratuit({ GROQ_API_KEY: "k", GROQ_MODEL: "openai/gpt-oss-20b" }).modele, "openai/gpt-oss-20b");
});

test("messagesSecours : le format Gemini devient un dialogue OpenAI", () => {
  const messages = messagesSecours("Consigne", [
    { role: "user", parts: [{ text: "Salut" }] },
    { role: "model", parts: [{ text: "Bonjour" }, { functionCall: { name: "x" } }] },
    { role: "user", parts: [{ functionResponse: { name: "x", response: {} } }] },
  ]);
  assert.deepEqual(messages, [
    { role: "system", content: "Consigne" },
    { role: "user", content: "Salut" },
    { role: "assistant", content: "Bonjour" },
  ]);
});

test("messagesSecours : la longue histoire est coupee, la question recente reste", () => {
  const contents = [];
  for (let i = 0; i < 20; i++) {
    contents.push({ role: i % 2 ? "model" : "user", parts: [{ text: "m" + i + " " + "x".repeat(1800) }] });
  }
  const m = messagesSecours("Consigne", contents);
  assert.ok(m.length <= 9, "au plus 8 messages apres la consigne");
  assert.equal(m[0].role, "system");
  assert.match(m[m.length - 1].content, /^m19/);
  const taille = m.reduce((n, x) => n + x.content.length, 0);
  assert.ok(taille <= 12800, "le total doit rester sous le plafond, vu " + taille);
});

test("envoyerAuSecours : le mode secours interdit de pretendre avoir agi", async () => {
  const original = globalThis.fetch;
  let corps = "";
  globalThis.fetch = async (url, init) => {
    corps = String((init && init.body) || "");
    return new Response('data: {"choices":[{"delta":{"content":"Je ne peux pas le faire."}}]}\n\ndata: [DONE]\n\n', {
      status: 200, headers: { "Content-Type": "text/event-stream" },
    });
  };
  try {
    const texte = await envoyerAuSecours(
      { GROQ_API_KEY: "gsk" },
      {
        systemInstruction: { parts: [{ text: "Tu es JARVIS." }] },
        contents: [{ role: "user", parts: [{ text: "Ajoute une tache demain" }] }],
        sansOutils: true,
      },
    );
    assert.match(texte, /Je ne peux pas/);
    assert.match(corps, /mode secours/);
  } finally {
    globalThis.fetch = original;
  }
});

test("secoursPossible : ni image ni tour d'outil ne passent au secours", () => {
  assert.equal(secoursPossible({ contents: [{ role: "user", parts: [{ text: "x" }] }] }), true);
  assert.equal(secoursPossible({ contents: [{ role: "user", parts: [{ inlineData: {} }] }] }), false);
  assert.equal(secoursPossible({ contents: [{ role: "user", parts: [{ functionResponse: {} }] }] }), false);
});

test("appelGemini : une panne Gemini bascule sur le secours Groq", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    vus.push({ url: u, body: String((init && init.body) || "") });
    if (u.includes("generativelanguage.googleapis.com")) {
      return new Response(JSON.stringify({ error: { message: "UNAVAILABLE" } }), { status: 503 });
    }
    return new Response('data: {"choices":[{"delta":{"content":"Bonjour"}}]}\n\ndata: [DONE]\n\n', {
      status: 200, headers: { "Content-Type": "text/event-stream" },
    });
  };
  try {
    const parts = await appelGemini(
      { GEMINI_API_KEY: "gem", GROQ_API_KEY: "gsk" },
      {
        systemInstruction: { parts: [{ text: "Tu es JARVIS." }] },
        contents: [{ role: "user", parts: [{ text: "Salut" }] }],
      },
      "chat", null,
    );
    assert.equal(parts[0].text, "Bonjour");
    const groq = vus.find((v) => v.url.includes("api.groq.com"));
    assert.ok(groq, "le secours doit etre appele");
    assert.match(groq.body, /openai\/gpt-oss-120b/);
    assert.match(groq.body, /Tu es JARVIS\./);
  } finally {
    globalThis.fetch = original;
  }
});

async function geminiEnPanne(corps) {
  const original = globalThis.fetch;
  let groq = false;
  globalThis.fetch = async (url) => {
    if (String(url).includes("generativelanguage.googleapis.com")) {
      return new Response(JSON.stringify({ error: { message: "UNAVAILABLE" } }), { status: 503 });
    }
    groq = true;
    return new Response("data: [DONE]\n\n", { status: 200 });
  };
  try {
    await assert.rejects(appelGemini({ GEMINI_API_KEY: "gem", GROQ_API_KEY: "gsk" }, corps, "chat", null));
    assert.equal(groq, false, "un tour d'outil ne doit pas partir au secours");
  } finally {
    globalThis.fetch = original;
  }
}

test("appelGemini : un tour d'outil ne part pas au secours sans son resultat", async () => {
  await geminiEnPanne({
    contents: [{ role: "user", parts: [{ functionResponse: { name: "espace_tache", response: { resultat: "ok" } } }] }],
  });
});

test("appelGemini : maxTokens reste hors du corps envoye a Gemini", async () => {
  const original = globalThis.fetch;
  let corps = "";
  globalThis.fetch = async (url, init) => {
    corps = String((init && init.body) || "");
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const out = await appelGemini(
      { GEMINI_API_KEY: "gem" },
      { contents: [{ role: "user", parts: [{ text: "travail" }] }], maxTokens: 1234, generationConfig: { maxOutputTokens: 4000 } },
      "agent",
      null,
    );
    assert.equal(out[0].text, "ok");
    assert.ok(!corps.includes("maxTokens"), "Gemini refuse un champ inconnu");
    assert.ok(corps.includes("maxOutputTokens"));
  } finally {
    globalThis.fetch = original;
  }
});

test("appelGemini : une image ne part pas au secours sans vision", async () => {
  await geminiEnPanne({
    contents: [{ role: "user", parts: [{ text: "Décris cette image" }, { inlineData: { mimeType: "image/jpeg", data: "abc" } }] }],
  });
});

function fauxDb() {
  const p = {
    bind: () => p,
    all: async () => ({ results: [] }),
    first: async () => null,
    run: async () => ({ success: true }),
  };
  return { prepare: () => p };
}

test("discuterFlux : en mode quota, le secours repond et interdit les fausses actions", async () => {
  const original = globalThis.fetch;
  let corps = "";
  globalThis.fetch = async (url, init) => {
    corps = String((init && init.body) || "");
    return new Response(
      'data: {"choices":[{"delta":{"content":"Je ne peux pas le faire."}}]}\n\ndata: [DONE]\n\n',
      { status: 200, headers: { "Content-Type": "text/event-stream" } },
    );
  };
  try {
    let vu = "";
    const rep = await discuterFlux(
      "Ajoute une tache demain",
      { DB: fauxDb(), GROQ_API_KEY: "gsk" },
      "",
      "telephone",
      { sansGemini: true },
      null,
      (t) => { vu += t; },
    );
    assert.equal(rep, "Je ne peux pas le faire.");
    assert.equal(vu, rep);
    assert.match(corps, /mode secours/);
    assert.match(corps, /sans aucun outil/);
  } finally {
    globalThis.fetch = original;
  }
});

test("discuterFlux : si le secours echoue aussi, la page recoit le message de quota", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response("panne", { status: 500 });
  try {
    let vu = "";
    const rep = await discuterFlux(
      "Explique les fractions",
      { DB: fauxDb(), GROQ_API_KEY: "gsk" },
      "",
      "telephone",
      { sansGemini: true },
      null,
      (t) => { vu += t; },
    );
    assert.match(rep, /quota/i);
    assert.equal(vu, rep, "le message doit partir dans le flux, sinon la page affiche un vide");
  } finally {
    globalThis.fetch = original;
  }
});

test("lireFluxSecours : le texte arrive morceau par morceau, meme coupe", async () => {
  const morceaux = [
    'data: {"choices":[{"delta":{"content":"Bon"}}]}\n\ndata: {"choices":[{"del',
    'ta":{"content":"jour"}}]}\n\ndata: [DONE]\n\n',
  ];
  const reponse = new Response(new ReadableStream({
    start(c) {
      const e = new TextEncoder();
      for (const m of morceaux) c.enqueue(e.encode(m));
      c.close();
    },
  }));
  let vu = "";
  const texte = await lireFluxSecours(reponse, (t) => { vu += t; });
  assert.equal(texte, "Bonjour");
  assert.equal(vu, "Bonjour");
});

test("clesGemini : plusieurs cles, dedoublonnees, dans l'ordre", () => {
  assert.deepEqual(clesGemini({ GEMINI_API_KEYS: "cleA, cleB", GEMINI_API_KEY: "cleC" }), ["cleA", "cleB", "cleC"]);
  assert.deepEqual(clesGemini({ GEMINI_API_KEYS: "cleA", GEMINI_API_KEY_2: "cleA", GEMINI_API_KEY: "cleB" }), ["cleA", "cleB"]);
  assert.deepEqual(clesGemini({}), []);
});

test("detailsQuota : le quota du jour est reconnu et le delai extrait", () => {
  const q = detailsQuota(JSON.stringify({ error: { details: [
    { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] },
    { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "37s" },
  ] } }));
  assert.equal(q.parJour, true);
  assert.equal(q.delai, 37);
  assert.match(q.quotaId, /PerDay/);
  assert.deepEqual(detailsQuota("{}"), { delai: 0, quotaId: "", parJour: false });
});

test("finJourParis : le prochain minuit de Paris est dans moins de 25 h", () => {
  const fin = finJourParis();
  assert.ok(fin > Date.now());
  assert.ok(fin - Date.now() <= 25 * 3600000);
  const avant = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(new Date(fin - 1000));
  assert.equal(avant, "23:59");
});

test("catalogue : les sources sont nombreuses et bien formees", () => {
  assert.ok(Array.isArray(catalogue), "le catalogue doit etre un tableau");
  assert.ok(catalogue.length >= 400, "au moins 400 sources attendues, trouve " + catalogue.length);
  for (const entree of catalogue) {
    assert.equal(entree.length, 3, "entree mal formee : " + JSON.stringify(entree));
    const [nom, url, type] = entree;
    assert.ok(String(nom).trim().length > 1, "nom vide");
    assert.match(String(url), /^https?:\/\//, "url invalide : " + url);
    assert.ok(type === "rss" || type === "api", "type inconnu : " + type);
  }
});

test("public/ : chaque script se compile", () => {
  const dossier = path.join(POCKET, "public");
  const scripts = fs.readdirSync(dossier).filter((f) => f.endsWith(".js"));
  assert.ok(scripts.length > 0, "aucun script public");
  for (const f of scripts) {
    execFileSync("node", ["--check", path.join(dossier, f)], { encoding: "utf8" });
  }
});

test("statutDemandeWeb : toute demande web part vers l'agent GitHub", () => {
  assert.equal(statutDemandeWeb(), "a_generer_web");
  assert.equal(statutDemandeWeb(true), "a_generer_web");
  assert.equal(statutDemandeWeb(false), "a_generer_web");
});

test("etatAgentCode : le dernier run et l'etape en echec sont lisibles", async () => {
  const ancien = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("/jobs")) {
      return new Response(JSON.stringify({
        jobs: [{ name: "coder", steps: [{ name: "Tests", conclusion: "failure" }] }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({
      workflow_runs: [{
        id: 42, status: "completed", conclusion: "failure", created_at: "2026-12-12T10:00:00Z",
        html_url: "https://github.test/run/42", event: "workflow_dispatch", display_title: "test",
      }],
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const r = await etatAgentCode({ GH_AGENT_TOKEN: "test" });
    assert.equal(r.ok, true);
    assert.equal(r.configure, true);
    assert.equal(r.runs[0].id, 42);
    assert.equal(r.runs[0].conclusion, "failure");
    assert.equal(r.echecs[0].etape, "Tests");
    assert.match(r.derniereEtape, /Tests/);
  } finally {
    globalThis.fetch = ancien;
  }
});

test("fusionEstPubliee : une demande fusionnee passe en ligne apres le deploiement", () => {
  const p = { cible: "web", statut: "appliquee", maj: "2026-12-13T00:36:00.000Z", resume: "PR fusionnee (commit abc1234)" };
  assert.equal(fusionEstPubliee(p, "abc1234", Date.parse("2026-12-13T00:30:00.000Z")), true);
  assert.equal(fusionEstPubliee(p, "abc1234def5678901234567890abcdef12345678", 0), true);
  assert.equal(fusionEstPubliee({ ...p, resume: "" }, "", Date.parse("2026-12-13T00:40:00.000Z")), true);
  assert.equal(fusionEstPubliee({ ...p, resume: "", maj: "2026-12-13T00:50:00.000Z" }, "", Date.parse("2026-12-13T00:40:00.000Z")), false);
  assert.equal(fusionEstPubliee({ ...p, statut: "attente_web" }, "abc1234", Date.now()), false);
  assert.equal(fusionEstPubliee({ ...p, cible: "pc" }, "abc1234", Date.now()), false);
});

test("/propositions : le serveur marque « en ligne » quand le deploiement a reussi", async () => {
  const original = globalThis.fetch;
  const etat = [{
    id: 7, demande: "test", resume: "PR fusionnee automatiquement : https://github.test/pull/7",
    statut: "appliquee", cible: "web", cree: "2026-12-13T00:35:00.000Z", maj: "2026-12-13T00:36:00.000Z",
  }];
  const db = {
    prepare(sql) {
      const s = String(sql);
      let args = [];
      const p = {
        bind(...v) { args = v; return p; },
        all: async () => {
          if (/FROM propositions WHERE cible = 'web' AND statut = 'appliquee'/.test(s)) {
            return { results: etat.filter((x) => x.cible === "web" && x.statut === "appliquee").map((x) => ({ ...x })) };
          }
          if (/FROM propositions ORDER BY id DESC/.test(s)) {
            return { results: etat.slice().sort((a, b) => b.id - a.id).map((x) => ({ ...x })) };
          }
          return { results: [] };
        },
        first: async () => null,
        run: async () => {
          if (/UPDATE propositions SET statut = 'deployee_cloudflare'/.test(s)) {
            const row = etat.find((x) => x.id === Number(args[1]));
            if (row) { row.statut = "deployee_cloudflare"; row.maj = args[0]; }
          }
          return { success: true, meta: {} };
        },
      };
      return p;
    },
    batch: async () => [],
  };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/actions/workflows/") && u.includes("/runs")) {
      return new Response(JSON.stringify({
        workflow_runs: [{
          id: 2, status: "completed", conclusion: "failure",
          created_at: "2026-12-13T00:50:00Z", head_sha: "ffffffffffffffffffffffffffffffffffffffff",
          html_url: "https://github.test/run/2", event: "push",
        }, {
          id: 1, status: "completed", conclusion: "success",
          created_at: "2026-12-13T00:40:00Z", head_sha: "abc1234def5678901234567890abcdef12345678",
          html_url: "https://github.test/run/1", event: "push",
        }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("/actions/runs/1/jobs")) {
      return new Response(JSON.stringify({
        jobs: [{ name: "deployer", steps: [{ name: "Publier sur Cloudflare", conclusion: "success" }] }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  };
  try {
    const r = await worker.fetch(new Request("https://jarvis.test/propositions", {
      headers: { "X-Token": "jeton-test" },
    }), { DB: db, APP_TOKEN: "jeton-test", GH_AGENT_TOKEN: "gh-test" }, { waitUntil: () => {} });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.propositions[0].statut, "deployee_cloudflare");
    assert.equal(etat[0].statut, "deployee_cloudflare");
  } finally {
    globalThis.fetch = original;
  }
});

test("public/atelier_page.html : le script se compile", () => {
  const html = fs.readFileSync(path.join(POCKET, "public", "atelier_page.html"), "utf8");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length > 0, "aucun script dans l'atelier");
  for (const script of scripts) {
    assert.doesNotThrow(() => new Function(script), "script de l'atelier invalide");
  }
});

test("google : le fichier google_token.json suffit pour connecter Gmail et Drive", () => {
  const token = JSON.stringify({
    client_id: "cid.apps.googleusercontent.com",
    client_secret: "secret",
    refresh_token: "refresh",
  });
  assert.deepEqual(extraireIdentifiantsGoogle("", token), {
    clientId: "cid.apps.googleusercontent.com",
    clientSecret: "secret",
    refresh: "refresh",
  });
});

test("google : client_secret.json et jeton séparés sont acceptés", () => {
  const client = JSON.stringify({ installed: { client_id: "cid2", client_secret: "secret2" } });
  const token = JSON.stringify({ refresh_token: "refresh2" });
  assert.deepEqual(extraireIdentifiantsGoogle(client, token), {
    clientId: "cid2",
    clientSecret: "secret2",
    refresh: "refresh2",
  });
});

test("google : un contenu illisible ne connecte rien", () => {
  assert.deepEqual(extraireIdentifiantsGoogle("pas du json", ""), {
    clientId: "",
    clientSecret: "",
    refresh: "",
  });
});

test("/google/enregistrer : refuse un enregistrement sans session", async () => {
  const r = await worker.fetch(new Request("https://jarvis.test/google/enregistrer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  }), {});
  assert.equal(r.status, 401);
});

test("public/google.html : le script se compile", () => {
  const html = fs.readFileSync(path.join(POCKET, "public", "google.html"), "utf8");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length > 0);
  for (const script of scripts) {
    assert.doesNotThrow(() => new Function(script), "script google.html invalide");
  }
});

test("public/index.html : les scripts se compilent", () => {
  const html = fs.readFileSync(path.join(POCKET, "public", "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length > 0, "aucun script dans l'accueil");
  for (const script of scripts) {
    assert.doesNotThrow(() => new Function(script), "script de l'accueil invalide");
  }
});

test("accueil : plus d'export de conversation en fichier", () => {
  const html = fs.readFileSync(path.join(POCKET, "public", "index.html"), "utf8");
  assert.ok(!/télécharger la conversation en fichier/i.test(html));
  assert.ok(!/exporterConversation|export-conv|outil-export/.test(html));
});

test("public/index.html : les identifiants utilises par le script existent", () => {
  const html = fs.readFileSync(path.join(POCKET, "public", "index.html"), "utf8");
  const js = fs.readFileSync(path.join(POCKET, "public", "espace.js"), "utf8");
  const utilises = new Set([...js.matchAll(/getElementById\(\s*["'`]([\w-]+)["'`]\s*\)/g)].map((m) => m[1]));
  const manquants = [...utilises].filter((id) => !new RegExp("id=[\"']" + id + "[\"']").test(html));
  assert.deepEqual(manquants, [], "identifiants absents du HTML : " + manquants.join(", "));
});

/* ---------- porte d'entree : mot de passe sur tout le site ---------- */

function fauxAssets() {
  return { fetch: async () => new Response("<html>app</html>", { status: 200, headers: { "Content-Type": "text/html" } }) };
}

test("porte : une page sans session renvoie vers /connexion", async () => {
  const env = { DB: fauxDbComplet(), ASSETS: fauxAssets() };
  const r = await worker.fetch(new Request("https://jarvis.test/", { headers: { Accept: "text/html" } }), env, {});
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("Location"), "https://jarvis.test/connexion");
  const r2 = await worker.fetch(new Request("https://jarvis.test/cockpit?x=1", { headers: { "Sec-Fetch-Mode": "navigate" } }), env, {});
  assert.equal(r2.status, 302);
  assert.equal(r2.headers.get("Location"), "https://jarvis.test/connexion?suite=" + encodeURIComponent("/cockpit?x=1"));
});

test("porte : les fichiers et API sans session repondent 401", async () => {
  const env = { DB: fauxDbComplet(), ASSETS: fauxAssets() };
  for (const chemin of ["/index.html", "/jarvis-google.zip", "/google", "/deploiement", "/brief", "/tg", "/chats"]) {
    const r = await worker.fetch(new Request("https://jarvis.test" + chemin), env, {});
    assert.equal(r.status, 401, chemin);
  }
});

test("porte : la cle machine ouvre toujours le site (agent PC, widget, GitHub)", async () => {
  const env = { DB: fauxDbComplet(), ASSETS: fauxAssets(), JARVIS_CLE: "cle-machine" };
  const r = await worker.fetch(new Request("https://jarvis.test/agent-pc.py", { headers: { "X-Token": "cle-machine" } }), env, {});
  assert.equal(r.status, 200);
  const r2 = await worker.fetch(new Request("https://jarvis.test/agent-pc.py?k=mauvaise"), env, {});
  assert.equal(r2.status, 200, "l'agent PC se telecharge aussi sans session");
});

test("v187 : l'agent PC et son lanceur se telechargent sans session, pas en POST", async () => {
  const env = { DB: fauxDbComplet(), ASSETS: fauxAssets() };
  for (const chemin of ["/agent-pc.py", "/Agent-PC.cmd"]) {
    const r = await worker.fetch(new Request("https://jarvis.test" + chemin), env, {});
    assert.equal(r.status, 200, chemin);
    const h = await worker.fetch(new Request("https://jarvis.test" + chemin, { method: "HEAD" }), env, {});
    assert.equal(h.status, 200, "HEAD " + chemin);
  }
  const post = await worker.fetch(new Request("https://jarvis.test/agent-pc.py", { method: "POST" }), env, {});
  assert.equal(post.status, 401);
});

test("porte : la connexion, les icones et le webhook Telegram restent ouverts", async () => {
  const env = { DB: fauxDbComplet(), ASSETS: fauxAssets() };
  const c = await worker.fetch(new Request("https://jarvis.test/connexion"), env, {});
  assert.equal(c.status, 200);
  const html = await c.text();
  assert.match(html, /type="password"/);
  for (const chemin of ["/icons/logo-jarvis-180.png", "/polices/inter.woff2", "/manifest.webmanifest", "/sw.js"]) {
    const r = await worker.fetch(new Request("https://jarvis.test" + chemin), env, {});
    assert.equal(r.status, 200, chemin);
  }
});

test("porte : /health sans session montre la version et des diagnostics non sensibles", async () => {
  const env = { DB: fauxDbComplet(), SERPER_API_KEY: "s", GROQ_API_KEY: "g", GEMINI_API_KEY: "m", FISH_API_KEY: "f", FISH_VOICE_ID: "v" };
  const r = await worker.fetch(new Request("https://jarvis.test/health"), env, {});
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.deepEqual(Object.keys(d).sort(), ["automatique", "flux", "live", "ok", "oreille", "serper", "version", "voix"]);
  assert.equal(d.live, true, "le mode live est annonce quand une cle Gemini existe");
  assert.equal(d.automatique, true);
  assert.equal(d.serper, true);
  assert.equal(d.voix.configuree, true);
  assert.equal(d.voix.cle, true);
  assert.equal(d.voix.voiceId, true);
  assert.equal(d.voix.modele, "s3-pro-free");
  assert.equal(d.voix.derniere, null);
  assert.equal(d.oreille.groq, true);
  assert.equal(d.oreille.gemini, true);
});

test("porte : le script de la page de connexion se compile", async () => {
  const r = await worker.fetch(new Request("https://jarvis.test/connexion"), { DB: fauxDbComplet() }, {});
  const html = await r.text();
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new Function(scripts[0]));
});

test("acces : le secret JARVIS_MOT_DE_PASSE ouvre une session, un faux est refuse", async () => {
  const env = { DB: fauxDbComplet(), JARVIS_MOT_DE_PASSE: "bon-mot-de-passe" };
  const essai = (mdp) => worker.fetch(new Request("https://jarvis.test/acces", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ motdepasse: mdp }),
  }), env, {});
  const faux = await essai("mauvais");
  assert.equal(faux.status, 403);
  assert.equal(faux.headers.get("Set-Cookie"), null);
  const bon = await essai("bon-mot-de-passe");
  assert.equal(bon.status, 200);
  assert.match(bon.headers.get("Set-Cookie") || "", /jarvis_session=[0-9a-f]+;.*HttpOnly; Secure/);
  const etat = await worker.fetch(new Request("https://jarvis.test/acces"), env, {});
  assert.equal((await etat.json()).configure, true);
});

test("acces : trop d'essais rates bloquent l'adresse", async () => {
  const p = {
    bind: () => p,
    all: async () => ({ results: [] }),
    first: async () => ({ n: 8 }),
    run: async () => ({ success: true, meta: {} }),
  };
  const env = { DB: { prepare: () => p, batch: async () => [] }, JARVIS_MOT_DE_PASSE: "bon-mot-de-passe" };
  const r = await worker.fetch(new Request("https://jarvis.test/acces", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ motdepasse: "bon-mot-de-passe" }),
  }), env, {});
  assert.equal(r.status, 429);
});

/* ---------- cle Claude ---------- */

const CLE_CLAUDE = "cle-claude-de-test-assez-longue-1234";

test("cle Claude : elle n'ouvre que POST /ask", async () => {
  const env = { DB: fauxDbComplet(), ASSETS: fauxAssets(), CLAUDE_API_KEY: CLE_CLAUDE };
  const h = { Authorization: "Bearer " + CLE_CLAUDE };
  for (const [chemin, methode] of [["/fil", "GET"], ["/actions-pc", "POST"], ["/acces?cle=1", "POST"], ["/google/enregistrer", "POST"], ["/", "GET"], ["/ask", "GET"]]) {
    const r = await worker.fetch(new Request("https://jarvis.test" + chemin, { method: methode, headers: h, body: methode === "POST" ? "{}" : undefined }), env, {});
    assert.ok(r.status === 401 || r.status === 404 || r.status === 405, chemin + " -> " + r.status);
  }
  const vide = await worker.fetch(new Request("https://jarvis.test/ask", { method: "POST", headers: h, body: "{}" }), env, {});
  assert.equal(vide.status, 400, "la porte laisse passer, /ask refuse juste le texte vide");
});

test("cle Claude : mauvaise cle, X-Token ou cle absente sont refuses", async () => {
  const demande = (headers) => new Request("https://jarvis.test/ask", { method: "POST", headers, body: '{"text":"salut"}' });
  const env = { DB: fauxDbComplet(), CLAUDE_API_KEY: CLE_CLAUDE };
  assert.equal((await worker.fetch(demande({ Authorization: "Bearer autre-cle-qui-ne-va-pas-du-tout" }), env, {})).status, 401);
  assert.equal((await worker.fetch(demande({ "X-Token": CLE_CLAUDE }), env, {})).status, 401);
  assert.equal((await worker.fetch(demande({ Authorization: "Bearer " + CLE_CLAUDE }), { DB: fauxDbComplet() }, {})).status, 401);
});

test("cle Claude : une demande d'action sur le PC n'est jamais executee", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    vus.push({ url: String(url), body: String((init && init.body) || "") });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "D'accord." }] } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const ecrits = [];
  const p = {
    sql: "",
    bind: (...a) => { ecrits.push([p.sql, a]); return p; },
    all: async () => ({ results: [] }),
    first: async () => null,
    run: async () => ({ success: true, meta: {} }),
  };
  const db = { prepare: (sql) => { p.sql = sql; return p; }, batch: async () => [] };
  try {
    const r = await worker.fetch(new Request("https://jarvis.test/ask?fmt=text", {
      method: "POST",
      headers: { Authorization: "Bearer " + CLE_CLAUDE, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "éteins le pc" }),
    }), { DB: db, GEMINI_API_KEY: "gem", CLAUDE_API_KEY: CLE_CLAUDE, APP_TOKEN: "autre" }, { waitUntil: () => {} });
    assert.equal(r.status, 200);
    assert.ok(!ecrits.some(([sql]) => /INSERT INTO espace_actions_pc/i.test(sql)), "aucune action PC ne doit etre creee");
  } finally {
    globalThis.fetch = original;
  }
});

test("v180 : gmail_ouvrir retrouve le mail et le fait ouvrir sur le PC par un lien fiable", async () => {
  const original = globalThis.fetch;
  const urls = [];
  const ops = [];
  const json = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes("/messages?") && /q=from/i.test(u)) return json({});
    if (u.includes("/messages?") && u.includes("q=banque")) return json({ messages: [{ id: "abc123" }] });
    if (u.includes("/messages?") && u.includes("maxResults=1")) return json({ messages: [{ id: "abc123" }] });
    if (u.includes("/messages/abc123")) {
      return json({ payload: { headers: [
        { name: "From", value: "Banque <alertes@banque.fr>" },
        { name: "Subject", value: "Votre releve" },
        { name: "Message-ID", value: "<xyz@banque.fr>" },
      ] } });
    }
    throw new Error("appel inattendu : " + u);
  };
  const db = {
    prepare(sql) {
      const st = {
        args: [],
        bind(...a) { st.args = a; return st; },
        all: async () => ({ results: [] }),
        first: async () => null,
        run: async () => { ops.push({ sql, args: st.args }); return { success: true, meta: { last_row_id: 1 } }; },
      };
      return st;
    },
    async batch() { return []; },
  };
  try {
    const r = await gmailOuvrir("jeton", { requete: "from:banque" }, { DB: db });
    assert.equal(r.ok, true);
    assert.match(r.texte, /Votre releve/);
    assert.match(r.lien, /^https:\/\/mail\.google\.com\/mail\/u\/0\/#search\/.*rfc822msgid/);
    assert.ok(urls.some((u) => u.includes("from%3A%22banque%22")), "essaie d'abord l'expediteur entre guillemets");
    assert.ok(urls.some((u) => u.includes("q=banque")), "essaie la recherche large quand l'expediteur exact ne donne rien");
    const insert = ops.find((o) => /INSERT INTO espace_actions_pc/.test(o.sql));
    assert.ok(insert, "l'action ouvrir_url est mise en file pour l'agent PC");
    assert.equal(insert.args[0], "ouvrir_url");
    assert.match(insert.args[1], /^https:\/\/mail\.google\.com\/mail\/u\/0\/#search\//);
  } finally {
    globalThis.fetch = original;
  }
});

test("v180 : gmail_ouvrir signale un echec de mise en file au lieu d'annoncer l'ouverture", async () => {
  const original = globalThis.fetch;
  const json = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/messages?")) return json({ messages: [{ id: "abc123" }] });
    if (u.includes("/messages/abc123")) return json({ payload: { headers: [{ name: "Message-ID", value: "<xyz@x.fr>" }] } });
    throw new Error("appel inattendu : " + u);
  };
  const db = {
    prepare() {
      return { bind() { return this; }, all: async () => ({ results: [] }), first: async () => null, run: async () => { throw new Error("base en panne"); } };
    },
    async batch() { return []; },
  };
  try {
    const r = await gmailOuvrir("jeton", { requete: "" }, { DB: db });
    assert.equal(r.ok, false);
    assert.match(r.texte, /impossible de demander l'ouverture/i);
    assert.doesNotMatch(r.texte, /J'ouvre dans Gmail/);
  } finally {
    globalThis.fetch = original;
  }
});

test("v180 : gmail_brouillon cree un brouillon sans envoyer, en MIME propre", async () => {
  const original = globalThis.fetch;
  let corps = null;
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /\/users\/me\/drafts$/);
    assert.equal(init.method, "POST");
    corps = JSON.parse(init.body);
    return new Response(JSON.stringify({ id: "d1" }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const texteCorps = "Bonjour,\nVoici mon devoir : dérivées et intégrales 🎉.";
    const r = await gmailBrouillon("jeton", { a: "prof@ecole.fr", sujet: "Devoir de maths 🎉", corps: texteCorps });
    assert.match(r, /Brouillon enregistre/);
    const brut = Buffer.from(corps.message.raw, "base64url").toString("utf8");
    assert.match(brut, /^To: prof@ecole\.fr/m);
    const coupe = brut.indexOf("\r\n\r\n");
    assert.ok(coupe > 0, "en-tetes et corps separes par une ligne vide");
    const entetes = brut.slice(0, coupe);
    const corpsMime = brut.slice(coupe + 4).replace(/\r\n/g, "");
    const sujet = /^Subject: =\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/m.exec(entetes);
    assert.ok(sujet, "objet en base64 standard RFC 2047");
    assert.equal(Buffer.from(sujet[1], "base64").toString("utf8"), "Devoir de maths 🎉");
    assert.match(corpsMime, /^[A-Za-z0-9+/]+=*$/, "corps en base64 standard (pas url-safe)");
    assert.equal(Buffer.from(corpsMime, "base64").toString("utf8"), texteCorps);

    // Retours a la ligne dans le destinataire ou l'objet : jamais de nouvel en-tete.
    await gmailBrouillon("jeton", { a: "prof@ecole.fr\r\nBcc: pirate@exemple.fr", sujet: "Test\r\nX-Injecte: oui", corps: "ok" });
    const brut2 = Buffer.from(corps.message.raw, "base64url").toString("utf8");
    assert.doesNotMatch(brut2, /^Bcc:/m);
    assert.doesNotMatch(brut2, /^X-Injecte:/m);
  } finally {
    globalThis.fetch = original;
  }
});

test("v184 : les messages de conversation simples ne declenchent pas l'article du mode Questions", () => {
  for (const t of ["Gervis, tu m'entends ?", "Pourquoi tu t'entends pas parler ?", "Bonjour", "Ça va ?", "tu es là ?", "T’es là ?", "T es la ?", "Vous m’entendez ?", "merci", "Jarvis ?", "comment tu t'appelles ?", "J'entends rien", "Pourquoi t'as pas de voix ?", "Tu me réponds ?", "Tu marches ?"]) {
    assert.equal(questionSimple(t), true, t);
  }
  for (const t of ["Explique-moi les dérivées", "Quelle est la capitale de l'Australie ?", "Fais-moi le brief du jour : agenda, tâches et priorités.", "Tu peux me parler des dérivées ?", "Pourquoi le ciel est bleu ?", "Tu marches combien de temps par jour ?", "Pourquoi tu dors si peu ?", "Tu écoutes quoi comme musique ?", "Tu parles espagnol ?"]) {
    assert.equal(questionSimple(t), false, t);
  }
});

test("v184 : Fish Audio utilise le modele gratuit actuel s3-pro-free", async () => {
  assert.equal(modeleFish({}), "s3-pro-free");
  assert.equal(modeleFish({ FISH_MODEL: "s2.1-pro-free" }), "s3-pro-free", "l'ancien modele gratuit eteint est remplace");
  assert.equal(modeleFish({ FISH_MODEL: "s3-pro" }), "s3-pro", "un modele explicite reste prioritaire");

  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    vus.push({ url: String(url), headers: (init && init.headers) || {}, body: String((init && init.body) || "") });
    return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
  };
  try {
    const base = { DB: fauxDbComplet(), APP_TOKEN: "jeton-test", FISH_API_KEY: "fish-test", FISH_VOICE_ID: "voix-test" };
    const ctx = { waitUntil: () => {} };
    const r = await worker.fetch(new Request("https://jarvis.test/tts?t=Bonjour", { headers: { "X-Token": "jeton-test" } }), base, ctx);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("Content-Type"), "audio/mpeg");
    assert.equal(vus.length, 1);
    assert.match(vus[0].url, /api\.fish\.audio\/v1\/tts/);
    assert.equal(vus[0].headers.model, "s3-pro-free");
    const corps = JSON.parse(vus[0].body);
    assert.equal(corps.text, "Bonjour");
    assert.equal(corps.reference_id, "voix-test");
    assert.equal(corps.format, "mp3");
    assert.ok(!("latency" in corps), "latency low n'est pas disponible sur s3-pro-free");

    const r2 = await worker.fetch(new Request("https://jarvis.test/tts?t=Bonjour", { headers: { "X-Token": "jeton-test" } }), { ...base, FISH_MODEL: "s3-pro" }, ctx);
    assert.equal(r2.status, 200);
    assert.equal(vus[1].headers.model, "s3-pro");
    assert.equal(JSON.parse(vus[1].body).latency, "low", "un modele paye garde latency low");
  } finally {
    globalThis.fetch = original;
  }
});

test("v189 : si le modele Fish configure echoue, la voix de Jarvis est retentee sur s3-pro-free", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    vus.push({ url: String(url), headers: (init && init.headers) || {}, body: String((init && init.body) || "") });
    if (vus.length === 1) return new Response('{"message":"insufficient credit"}', { status: 402 });
    return new Response(new Uint8Array([4, 5, 6]), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
  };
  try {
    const env = { DB: fauxDbComplet(), APP_TOKEN: "jeton-test", FISH_API_KEY: "fish-test", FISH_VOICE_ID: "voix-test", FISH_MODEL: "s3-pro" };
    const r = await worker.fetch(new Request("https://jarvis.test/tts?t=Bonjour", { headers: { "X-Token": "jeton-test" } }), env, { waitUntil: () => {} });
    assert.equal(r.status, 200);
    assert.equal(vus.length, 2);
    assert.equal(vus[0].headers.model, "s3-pro");
    assert.equal(vus[1].headers.model, "s3-pro-free");
    const corps = JSON.parse(vus[1].body);
    assert.equal(corps.reference_id, "voix-test", "la voix de Jarvis est gardee");
    assert.ok(!("latency" in corps), "pas de latency low sur le modele gratuit");
    assert.equal(corps.language, "fr");
  } finally {
    globalThis.fetch = original;
  }
});

test("v190 : la voix Fish accepte FISH_VOICE_FR quand FISH_VOICE_ID manque", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    vus.push({ headers: (init && init.headers) || {}, body: String((init && init.body) || "") });
    return new Response(new Uint8Array([7, 8]), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
  };
  try {
    const env = { DB: fauxDbComplet(), APP_TOKEN: "jeton-test", FISH_API_KEY: "fish-test", FISH_VOICE_FR: "voix-fr-test" };
    const r = await worker.fetch(new Request("https://jarvis.test/tts?t=Bonjour", { headers: { "X-Token": "jeton-test" } }), env, { waitUntil: () => {} });
    assert.equal(r.status, 200);
    assert.equal(vus.length, 1);
    assert.equal(JSON.parse(vus[0].body).reference_id, "voix-fr-test");
    const sante = await (await worker.fetch(new Request("https://jarvis.test/health"), env, {})).json();
    assert.equal(sante.voix.cle, true);
    assert.equal(sante.voix.voiceId, true);
    assert.equal(sante.voix.derniere.ok, true);
  } finally {
    globalThis.fetch = original;
  }
});

test("v189 : l'oreille passe par Groq Whisper d'abord et Gemini en secours", async () => {
  const original = globalThis.fetch;
  const vus = [];
  const audio = Buffer.from("RIFF....WAVE").toString("base64");
  let groqOk = true;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    vus.push({ url: u, body: init && init.body });
    if (u.includes("api.groq.com")) {
      if (!groqOk) return new Response("panne", { status: 503 });
      return new Response(JSON.stringify({ text: "bonjour jarvis" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "secours gemini" }] } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const env = { DB: fauxDbComplet(), APP_TOKEN: "jeton-test", GROQ_API_KEY: "groq-test", GEMINI_API_KEY: "gem-test" };
    const ctx = { waitUntil: () => {} };
    const req = () => new Request("https://jarvis.test/stt", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ audio, mime: "audio/wav" }),
    });
    const r = await worker.fetch(req(), env, ctx);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).texte, "bonjour jarvis");
    assert.equal(vus.length, 1);
    assert.match(vus[0].url, /api\.groq\.com\/openai\/v1\/audio\/transcriptions/);
    assert.equal(vus[0].body.get("model"), "whisper-large-v3-turbo");

    groqOk = false;
    const r2 = await worker.fetch(req(), env, ctx);
    assert.equal(r2.status, 200);
    assert.equal((await r2.json()).texte, "secours gemini");
    const gem = vus.find((v) => String(v.url).includes("generativelanguage"));
    assert.ok(gem, "Gemini prend le relais quand Groq echoue");
    const corps = JSON.parse(gem.body);
    assert.equal(corps.generationConfig.thinkingConfig.thinkingLevel, "low");

    const sante = await (await worker.fetch(new Request("https://jarvis.test/health"), env, ctx)).json();
    assert.equal(sante.oreille.derniere.fournisseur, "gemini");
  } finally {
    globalThis.fetch = original;
  }
});

test("v184 : en mode Questions, « tu m'entends ? » part en réponse courte, sans archive Gemini", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    vus.push({ url: String(url), body: String((init && init.body) || "") });
    const sse = 'data: {"candidates":[{"content":{"parts":[{"text":"Oui, Monsieur."}]}}]}\n\n';
    return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  try {
    const env = { DB: fauxDbComplet(), GEMINI_API_KEY: "gem", APP_TOKEN: "jeton-test" };
    const r = await worker.fetch(new Request("https://jarvis.test/ask?fmt=flux", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ text: "Gervis, tu m'entends ?", mode: "questions", archive: "ARCHIVE-INTERDITE" }),
    }), env, { waitUntil: () => {} });
    assert.equal(r.status, 200);
    const brut = await r.text();
    assert.match(brut, /Oui, Monsieur\./);
    const appel = vus.find((v) => v.url.includes("generativelanguage.googleapis.com"));
    assert.ok(appel, "Gemini doit repondre");
    assert.match(appel.url, /gemini-3\.5-flash-lite:streamGenerateContent/, "le modele leger est utilise pour une question simple");
    assert.match(appel.body, /MODE CONVERSATION ORALE/);
    assert.doesNotMatch(appel.body, /Ici, Monsieur pose une QUESTION/, "pas l'article du mode Questions");
    assert.doesNotMatch(appel.body, /ARCHIVE-INTERDITE/, "l'archive Gemini n'est pas envoyee pour un message simple");
  } finally {
    globalThis.fetch = original;
  }
});

test("v185 : la route /veille/gmail est protegee et branchee sur Gmail", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    vus.push(u);
    if (u.includes("oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ access_token: "tok" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("gmail.googleapis.com/gmail/v1/users/me/messages?")) {
      return new Response(JSON.stringify({ messages: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  };
  try {
    const env = {
      DB: fauxDbComplet(), APP_TOKEN: "jeton-test",
      GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret", GOOGLE_REFRESH_TOKEN: "refresh",
    };
    const ctx = { waitUntil: () => {} };
    const sans = await worker.fetch(new Request("https://jarvis.test/veille/gmail"), env, ctx);
    assert.equal(sans.status, 401, "sans jeton, la veille reste fermee");
    const avec = await worker.fetch(new Request("https://jarvis.test/veille/gmail?forcer=1", {
      headers: { "X-Token": "jeton-test" },
    }), env, ctx);
    assert.equal(avec.status, 200);
    const d = await avec.json();
    assert.equal(d.ok, true);
    assert.equal(d.nouveaux, 0);
    assert.ok(vus.some((u) => u.includes("gmail.googleapis.com")), "Gmail est interroge");
  } finally {
    globalThis.fetch = original;
  }
});

test("v186 : la route /cerveau est protegee et lance un cycle de pensée", async () => {
  const env = { DB: fauxDbComplet(), APP_TOKEN: "jeton-test" };
  const ctx = { waitUntil: () => {} };
  const sans = await worker.fetch(new Request("https://jarvis.test/cerveau"), env, ctx);
  assert.equal(sans.status, 401, "sans session ni cle machine, le cerveau reste ferme");
  const get = await worker.fetch(new Request("https://jarvis.test/cerveau", {
    headers: { "X-Token": "jeton-test" },
  }), env, ctx);
  assert.equal(get.status, 200);
  const etat = await get.json();
  assert.equal(etat.ok, true);
  assert.ok(Array.isArray(etat.pensees));
  assert.ok(Array.isArray(etat.boucles));
  const post = await worker.fetch(new Request("https://jarvis.test/cerveau", {
    method: "POST",
    headers: { "X-Token": "jeton-test", "Content-Type": "application/json" },
    body: JSON.stringify({ op: "penser" }),
  }), env, ctx);
  assert.equal(post.status, 200);
  const r = await post.json();
  assert.equal(r.ok, true);
  assert.equal(r.decisions, 0);
  assert.ok(Array.isArray(r.messages));
});

test("v183 : Claude est appele sur demande explicite, pas sur une mention ordinaire", () => {
  assert.equal(demandeClaude("demande à Claude de m'expliquer la photosynthèse"), "m'expliquer la photosynthèse");
  assert.equal(demandeClaude("Demande a claude : corrige mon raisonnement"), "corrige mon raisonnement");
  assert.equal(demandeClaude("utilise Claude pour comparer ces deux options"), "comparer ces deux options");
  assert.equal(demandeClaude("Claude, résume-moi ce texte"), "résume-moi ce texte");
  assert.equal(demandeClaude("qu'est-ce que Claude pense de ce choix ?"), "Que penses-tu de ce choix ?");
  assert.equal(demandeClaude("demande à Claude Code de corriger mon script"), "corriger mon script");
  assert.equal(demandeClaude("Claude Code ne donne pas de clé API"), "");
  assert.equal(demandeClaude("explique-moi la photosynthèse"), "");
  assert.equal(demandeClaude("demande à Claude"), "");
});

test("v183 : le prompt du relais Claude contient le contexte, la consigne et la question, borne", () => {
  const p = promptRelaisClaude("Explique les dérivées", "Monsieur est en terminale.", "MODE SANTÉ : urgence 15 ou 112.");
  assert.match(p, /Tu es Claude/);
  assert.match(p, /Monsieur est en terminale/);
  assert.match(p, /MODE SANTÉ/);
  assert.match(p, /Explique les dérivées/);
  assert.ok(p.length <= 12000);
  assert.ok(promptRelaisClaude("A".repeat(9000), "B".repeat(9000), "C".repeat(9000)).length <= 12000);
  assert.match(promptRelaisClaude("A".repeat(9000), "B".repeat(9000), "C".repeat(9000)), /Question de Monsieur/);
});

test("v183 : les messages d'indisponibilité du relais Claude sont clairs et vouvoient", () => {
  assert.match(messageClaudeIndisponible({ raison: "pc_absent" }), /votre PC doit être allumé/);
  assert.match(messageClaudeIndisponible({ raison: "delai" }), /trop de temps/);
  assert.match(messageClaudeIndisponible({ raison: "erreur", texte: "RuntimeError: Claude a mis trop de temps (70 s)" }), /trop de temps/);
  assert.match(messageClaudeIndisponible({ raison: "annule" }), /remplacée/);
  assert.match(messageClaudeIndisponible({ raison: "erreur", texte: "RuntimeError: action inconnue : claude_question" }), /agent PC est trop ancien/);
  assert.match(messageClaudeIndisponible({ raison: "erreur", texte: "RuntimeError: Claude Code introuvable sur ce PC" }), /pas installé ou pas connecté/);
  assert.match(messageClaudeIndisponible({ raison: "erreur", texte: "boum" }), /échoué.*boum/);
  assert.doesNotMatch(messageClaudeIndisponible({ raison: "pc_absent" }), /\bton\b|Réessaie|demande-moi/);
});

/* Petit D1 SQLite en memoire pour tester la route /ask de bout en bout. */
class D1Relais {
  constructor() {
    this.db = new DatabaseSync(":memory:");
    // espacePreparer ne cree les tables qu'une fois par processus : les autres
    // tests /ask ont deja pose le drapeau avec une fausse base, on cree ici la
    // seule table dont le relais a besoin.
    this.db.exec("CREATE TABLE IF NOT EXISTS espace_actions_pc (id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT, args TEXT DEFAULT '', statut TEXT DEFAULT 'attente', resultat TEXT DEFAULT '', cree TEXT, maj TEXT)");
  }
  prepare(sql) {
    const db = this.db;
    return {
      args: [],
      bind(...a) { this.args = a; return this; },
      async all() { return { results: db.prepare(sql).all(...this.args) }; },
      async first() { return db.prepare(sql).get(...this.args); },
      async run() {
        const r = db.prepare(sql).run(...this.args);
        return { success: true, meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
      },
    };
  }
  async batch(liste) {
    const out = [];
    for (const s of liste) out.push(await s.run());
    return out;
  }
}

test("v183 : « demande à Claude » passe par l'agent PC et revient sans Gemini", async () => {
  const original = globalThis.fetch;
  const appels = [];
  globalThis.fetch = async (url) => {
    appels.push(String(url));
    return new Response("{}", { status: 500 });
  };
  const env = { DB: new D1Relais(), GEMINI_API_KEY: "gem", APP_TOKEN: "jeton-test" };
  const ctx = { waitUntil: () => {} };
  try {
    // Premier passage de l'agent PC : battement de coeur (PC allume).
    const premier = await worker.fetch(new Request("https://jarvis.test/actions-pc", { headers: { "X-Token": "jeton-test" } }), env, ctx);
    assert.equal(premier.status, 200);
    const agent = (async () => {
      for (let i = 0; i < 80; i++) {
        const r = await worker.fetch(new Request("https://jarvis.test/actions-pc", { headers: { "X-Token": "jeton-test" } }), env, ctx);
        const d = await r.json();
        if (!d.vide) {
          assert.equal(d.action, "claude_question");
          assert.match(String(d.cible || ""), /Question de Monsieur/);
          assert.match(String(d.cible || ""), /pourquoi le ciel est bleu/i);
          await worker.fetch(new Request("https://jarvis.test/actions-pc", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
            body: JSON.stringify({ id: d.id, ok: true, resultat: "À cause de la diffusion de Rayleigh." }),
          }), env, ctx);
          return;
        }
        await new Promise((res) => setTimeout(res, 80));
      }
    })();
    const r = await worker.fetch(new Request("https://jarvis.test/ask?fmt=text", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ text: "demande à Claude pourquoi le ciel est bleu" }),
    }), env, ctx);
    await agent;
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.match(String(d.reponse || ""), /diffusion de Rayleigh/);
    assert.match(String(d.reponse || ""), /À cause de la diffusion de Rayleigh/);
    assert.equal(appels.length, 0, "ni Gemini ni Internet ne doivent etre appeles");
    assert.equal(d.outils && d.outils[0] && d.outils[0].outil, "claude");
    assert.equal(d.outils[0].args.ok, true);
  } finally {
    globalThis.fetch = original;
  }
});

test("v183 : demande à Claude sans PC joignable répond clairement et vite", async () => {
  const original = globalThis.fetch;
  const appels = [];
  globalThis.fetch = async (url) => { appels.push(String(url)); return new Response("{}", { status: 500 }); };
  try {
    const env = { DB: new D1Relais(), GEMINI_API_KEY: "gem", APP_TOKEN: "jeton-test" };
    const debut = Date.now();
    const r = await worker.fetch(new Request("https://jarvis.test/ask?fmt=text", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ text: "demande à Claude de résumer la relativité" }),
    }), env, { waitUntil: () => {} });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.match(String(d.reponse || ""), /PC doit être allumé/);
    assert.ok(Date.now() - debut < 5000, "pas d'attente de 50 s quand le PC est hors ligne");
    assert.equal(appels.length, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test("v188 : calcul, conversion, journee et rappel repondent sans modele", async () => {
  const original = globalThis.fetch;
  const appels = [];
  globalThis.fetch = async (url) => {
    // Un jeton Google peut rester en cache d'un test precedent : l'agenda est
    // alors lu, mais il reste facultatif et ne doit jamais appeler de modele.
    if (String(url).includes("googleapis.com/calendar/")) {
      return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    appels.push(String(url));
    throw new Error("aucun appel reseau attendu : " + url);
  };
  try {
    const ops = [];
    const today = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(new Date());
    const taches = [
      { titre: "Réviser les maths", jour: today, heure: "17:00", fait: 0, priorite: 1 },
      { titre: "Ranger le bureau", jour: today, heure: "", fait: 0, priorite: 0 },
      { titre: "Déjà fait", jour: today, heure: "09:00", fait: 1, priorite: 0 },
    ];
    const db = {
      prepare(sql) {
        const st = {
          args: [],
          bind(...a) { st.args = a; return st; },
          all: async () => ({ results: /FROM\s+espace_taches/i.test(sql) ? taches : [] }),
          first: async () => null,
          run: async () => { ops.push({ sql, args: st.args }); return { success: true, meta: { last_row_id: 1 } }; },
        };
        return st;
      },
      batch: async () => [],
    };
    const env = { DB: db, GEMINI_API_KEY: "gem", APP_TOKEN: "jeton-test" };
    const ctx = { waitUntil: () => {} };
    const demande = (texte) => worker.fetch(new Request("https://jarvis.test/ask?fmt=text", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ text: texte }),
    }), env, ctx);

    const rCalcul = await (await demande("combien font 17 fois 23 ?")).json();
    assert.equal(rCalcul.reponse, "Ça fait 391, Monsieur.");
    assert.equal(rCalcul.outils[0].outil, "calcul");

    const rConv = await (await demande("convertis 10 km en miles")).json();
    assert.equal(rConv.reponse, "10 km font 6,2137 miles, Monsieur.");

    const rJour = await (await demande("Qu'est-ce que j'ai à faire aujourd'hui ?")).json();
    assert.match(rJour.reponse, /Aujourd'hui, Monsieur :/);
    assert.match(rJour.reponse, /Réviser les maths à 17 h/);
    assert.match(rJour.reponse, /Ranger le bureau/);
    assert.doesNotMatch(rJour.reponse, /Déjà fait/);

    const avant = Date.now();
    const rRappel = await (await demande("rappelle-moi dans 10 minutes de sortir le pain")).json();
    assert.match(rRappel.reponse, /C'est noté, Monsieur\. Rappel à \d{1,2} h \d{2} : sortir le pain\./);
    const insert = ops.find((o) => /INSERT INTO espace_taches/.test(o.sql));
    assert.ok(insert, "le rappel cree une tache");
    assert.equal(insert.args[0], "sortir le pain");
    assert.equal(insert.args[2], new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(new Date(avant)));
    assert.match(String(insert.args[3]), /^\d{2}:\d{2}$/);
    assert.ok(new Date(insert.args[9]).getTime() >= avant + 9 * 60000, "le rappel porte l'echeance ISO");
    assert.ok(new Date(insert.args[9]).getTime() <= Date.now() + 11 * 60000);

    assert.equal(appels.length, 0, "aucun modele ni internet pour ces competences : " + appels.join(" , "));
  } finally {
    globalThis.fetch = original;
  }
});

test("v188 : traduction, correction et resume partent en un appel modele direct, sans historique ni outils", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    vus.push({ url: String(url), body: String((init && init.body) || "") });
    const sse = 'data: {"candidates":[{"content":{"parts":[{"text":"Hello, how are you?"}]}}]}\n\n';
    return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  try {
    const env = { DB: fauxDbComplet(), GEMINI_API_KEY: "gem", APP_TOKEN: "jeton-test" };
    const r = await worker.fetch(new Request("https://jarvis.test/ask?fmt=text", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ text: "Traduis en anglais : bonjour, comment ça va ?" }),
    }), env, { waitUntil: () => {} });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.reponse, "Hello, how are you?");
    assert.equal(d.outils[0].outil, "competence");
    assert.equal(d.outils[0].args.type, "traduction");
    assert.equal(vus.length, 1, "un seul appel modele, direct");
    assert.match(vus[0].url, /generativelanguage\.googleapis\.com/);
    assert.match(vus[0].body, /traducteur professionnel/);
    assert.match(vus[0].body, /bonjour, comment ça va \?/);
    assert.doesNotMatch(vus[0].body, /functionDeclarations/, "aucun outil");
    assert.doesNotMatch(vus[0].body, /CONVERSATION ORALE|MODE EXPERT/, "aucun prompt de conversation");
  } finally {
    globalThis.fetch = original;
  }
});

test("v191 : qualite de l'air, mer, carburants, meteo UV et crypto sans cle", async () => {
  const original = globalThis.fetch;
  const urls = [];
  const rep = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes("geocoding-api.open-meteo.com")) {
      const nom = new URL(u).searchParams.get("name") || "";
      if (/rennes/i.test(nom)) return rep({ results: [{ name: "Rennes", latitude: 48.11109, longitude: -1.67431 }] });
      return rep({ results: [{ name: "Lancieux", latitude: 48.57, longitude: -2.15 }] });
    }
    if (u.includes("router.project-osrm.org")) return rep({ code: "Ok", routes: [{ distance: 75567.3, duration: 3914.5 }] });
    if (/francetvinfo|20minutes|lefigaro|ouest-france|lemonde|numerama/.test(u)) {
      const titre = u.includes("numerama") ? "Titre tech" : u.includes("ouest-france") ? "Titre ouest" : u.includes("lemonde") ? "Titre monde" : u.includes("lefigaro") ? "Titre figaro" : "Titre info";
      return new Response("<rss><channel><item><title>" + titre + "</title><description>" + "x".repeat(240) + "</description></item></channel></rss>", { status: 200 });
    }
    if (u.includes("air-quality-api.open-meteo.com")) return rep({ current: { european_aqi: 20, pm2_5: 4.7, pm10: 8.3, ozone: 59, nitrogen_dioxide: 2.2, birch_pollen: 12.4, grass_pollen: 0 } });
    if (u.includes("marine-api.open-meteo.com")) return rep({ current: { wave_height: 0.9, wave_direction: 235, wave_period: 6.3, swell_wave_height: 0.54, swell_wave_period: 8.1, sea_surface_temperature: 12.2 }, daily: { time: ["2026-12-16", "2026-12-17"], wave_height_max: [1.2, 0.8], wave_direction_dominant: [225, 270] } });
    if (u.includes("data.economie.gouv.fr")) return rep({ results: [
      { ville: "Pleurtuit", cp: "35730", adresse: "2 rue des Terres Neuvas", gazole_prix: 1.829, e10_prix: 1.799, sp98_prix: 1.909, geom: { lon: -2.063, lat: 48.585 }, horaires_automate_24_24: "Oui" },
      { ville: "Dinan", cp: "22100", adresse: "52 rue de Brest", gazole_prix: 1.816, e10_prix: 1.819, sp98_prix: null, geom: { lon: -2.057, lat: 48.453 }, horaires_automate_24_24: "Non" },
    ] });
    if (u.includes("api.open-meteo.com/v1/forecast")) return rep({ current: { temperature_2m: 12, apparent_temperature: 6.8, weather_code: 3 }, daily: { time: ["2026-12-16", "2026-12-17"], weather_code: [3, 61], temperature_2m_max: [12, 11.1], temperature_2m_min: [9.7, 6.4], precipitation_probability_max: [20, 60], uv_index_max: [1, 0], sunrise: ["2026-12-16T08:58", "2026-12-17T08:59"], sunset: ["2026-12-16T17:12", "2026-12-17T17:13"] } });
    if (u.includes("api.coingecko.com")) return rep({ bitcoin: { eur: 41097, eur_24h_change: -3.7, usd: 44002, usd_24h_change: -3.9 } });
    if (u.includes("api.frankfurter.dev")) return rep({ date: "2026-12-16", rates: { USD: 1.085 } });
    return new Response("{}", { status: 404 });
  };
  try {
    const air = await qualiteAir("Lancieux");
    assert.match(air, /indice europeen 20 \(bon\)/);
    assert.match(air, /PM2,5 5 ug\/m3/);
    assert.match(air, /bouleau 12/);
    assert.doesNotMatch(air, /graminees/);

    const mer = await merLancieux(2);
    assert.match(mer, /eau a 12,2 degres/);
    assert.match(mer, /vagues 0,9 m \(periode 6,3 s, direction SO\)/);
    assert.match(mer, /houle 0,5 m \(8,1 s\)/);
    assert.match(mer, /Aujourd'hui : vagues jusqu'a 1,2 m, secteur SO/);
    assert.match(mer, /Demain : vagues jusqu'a 0,8 m, secteur O/);

    const carb = await carburants("Lancieux", "gazole");
    assert.match(carb, /Prix Gazole les moins chers autour de Lancieux/);
    const lignes = carb.split("\n");
    assert.match(lignes[1], /52 rue de Brest.*Dinan.*Gazole 1,816 EUR\/L/);
    assert.match(lignes[2], /Pleurtuit.*Gazole 1,829 EUR\/L.*E10 1,799.*SP98 1,909.*24 h\/24/);
    const requeteCarb = urls.find((u) => u.includes("data.economie.gouv.fr"));
    assert.match(decodeURIComponent(String(requeteCarb)).replace(/\+/g, " "), /within_distance\(geom, geom'POINT\(-2.15 48.57\)', 20km\)/);

    const m = await meteo("Lancieux");
    assert.match(m, /UV max : aujourd'hui 1, demain 0\./);
    assert.match(m, /Soleil : lever 08 h 58, coucher 17 h 12\./);

    const trajet = await itineraire("Lancieux", "Rennes");
    assert.equal(trajet, "Trajet en voiture de Lancieux a Rennes : 75,6 km, environ 1 h 05 (sans trafic).");

    const news = await actualites("");
    assert.match(news, /- Titre tech/);
    assert.equal(news.split("\n").filter((l) => l === "- Titre info").length, 1, "les titres en double sont retires");
    assert.ok(news.split("\n").length >= 5, "les six flux sont lus");
    const tech = await actualites("tech");
    assert.match(tech, /Titre tech/);
    assert.doesNotMatch(tech, /Titre info/);

    const btc = await change(1, "BTC", "EUR");
    assert.match(btc, /1 BTC = 41 097,00 EUR \(CoinGecko, variation 24 h : -3,7 %\)\./);
    const euroBtc = await change(100, "EUR", "BTC");
    assert.match(euroBtc, /100,00 EUR = 0,002433 BTC \(CoinGecko\)\./);
    const fiat = await change(100, "EUR", "USD");
    assert.match(fiat, /100 EUR = 108\.50 USD/);
    assert.equal(urls.filter((u) => u.includes("api.coingecko.com")).length, 2);
  } finally {
    globalThis.fetch = original;
  }
});

test("v191 : valeurs nulles des API et panne de geocodage", async () => {
  const original = globalThis.fetch;
  const rep = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { "Content-Type": "application/json" } });
  try {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("geocoding-api.open-meteo.com")) return rep({ results: [{ name: "Lancieux", latitude: 48.57, longitude: -2.15 }] });
      if (u.includes("air-quality-api.open-meteo.com")) return rep({ current: { european_aqi: null, pm2_5: null, pm10: null, ozone: null, nitrogen_dioxide: null, birch_pollen: null } });
      if (u.includes("marine-api.open-meteo.com")) return rep({ current: { sea_surface_temperature: null, wave_height: null, wave_period: null, swell_wave_height: null, swell_wave_period: null }, daily: { time: ["2026-12-16"], wave_height_max: [null], wave_direction_dominant: [null] } });
      if (u.includes("router.project-osrm.org")) return rep({ code: "Ok", routes: [{ distance: null, duration: null }] });
      return new Response("{}", { status: 404 });
    };
    const air = await qualiteAir("Lancieux");
    assert.match(air, /indice europeen \? \(inconnu\)/);
    assert.match(air, /PM2,5 \? ug\/m3/);
    assert.doesNotMatch(air, /\(bon\)|PM2,5 0/);
    const mer = await merLancieux(1);
    assert.match(mer, /temperature de l'eau inconnue/);
    assert.doesNotMatch(mer, /0,0 m|0,0 degres|jusqu'a 0,0/);
    assert.equal(await itineraire("Lancieux", "Rennes"), "itineraire illisible.");

    globalThis.fetch = async () => new Response("panne", { status: 500 });
    assert.equal(await qualiteAir("Lancieux"), "geocodage indisponible pour le moment.");
    assert.equal(await meteo("Lancieux"), "geocodage indisponible pour le moment.");
    assert.equal(await carburants("Lancieux", "gazole"), "geocodage indisponible pour le moment.");
  } finally {
    globalThis.fetch = original;
  }
});
