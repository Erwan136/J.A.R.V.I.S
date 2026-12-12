import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { ressemblance, mecontentement, modelePrincipal, clesGemini, detailsQuota, finJourParis, consigneMode } from "../worker.js";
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
