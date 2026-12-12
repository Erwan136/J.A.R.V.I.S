import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { ressemblance, mecontentement, modelePrincipal, clesGemini, detailsQuota, finJourParis, consigneMode, cleMemoire, categorieMemoire, doitMemoriserAuto, extraitMemoireLocale, memoireDirecte, correspondMemoire, memoireTroisieme, memoireSansConflit, relationMemoire, relationQuestionMemoire, estDouteTache } from "../worker.js";
import { CATALOGUE as catalogue } from "../catalogue.js";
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
  assert.match(conversation, /soixante mots/);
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

test("public/index.html : les identifiants utilises par le script existent", () => {
  const html = fs.readFileSync(path.join(POCKET, "public", "index.html"), "utf8");
  const js = fs.readFileSync(path.join(POCKET, "public", "espace.js"), "utf8");
  const utilises = new Set([...js.matchAll(/getElementById\(\s*["'`]([\w-]+)["'`]\s*\)/g)].map((m) => m[1]));
  const manquants = [...utilises].filter((id) => !new RegExp("id=[\"']" + id + "[\"']").test(html));
  assert.deepEqual(manquants, [], "identifiants absents du HTML : " + manquants.join(", "));
});
