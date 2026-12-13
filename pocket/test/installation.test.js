import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const ici = new URL(".", import.meta.url);
const lire = (nom) => fs.readFileSync(new URL(nom, ici), "utf8");
const manifest = JSON.parse(lire("../public/manifest.webmanifest"));

test("la fenêtre installée reste une fenêtre normale, sans WCO ni plein écran", () => {
  assert.equal(manifest.display, "standalone", "standalone garde la barre des tâches");
  assert.deepEqual(manifest.display_override, ["standalone"],
    "sans WCO, Edge ne dessine plus sa barre de titre au-dessus de la page");
  assert.equal(manifest.scope, "/", "tout le site est dans le périmètre de l'app");
  assert.equal(manifest.start_url, "/", "l'app démarre sur la racine, dans le périmètre");
  assert.equal(manifest.id, "/", "l'identité de l'app ne change pas");
  assert.match(manifest.theme_color, /^#0/, "la barre de titre native reste sombre");
});

test("la page ne dessine pas de bande de fenêtre ni de plein écran", () => {
  const page = lire("../public/index.html");
  assert.doesNotMatch(page, /barre-fenetre/, "plus de bande de titre dans la page");
  assert.doesNotMatch(page, /requestFullscreen/, "pas de plein écran qui cache la barre des tâches");
  assert.doesNotMatch(page, /id="lat-quitter"/, "pas de bouton Quitter inutile en fenêtre normale");
});

test("la coquille claire (barre latérale, projets, connecteurs) est branchée", () => {
  const page = lire("../public/index.html");
  const css = lire("../public/coquille.css");
  const js = lire("../public/coquille.js");
  const bureau = lire("../public/bureau.js");
  assert.match(page, /coquille\.css\?v=\d+/);
  assert.match(page, /coquille\.js\?v=\d+/);
  assert.match(page, /id="lateral"/, "la barre latérale existe");
  assert.match(page, /id="vue-projet"/);
  assert.match(page, /id="vue-connecteurs"/);
  assert.match(css, /--fond: #faf9f5/, "le fond est blanc cassé, pas sombre");
  assert.match(css, /#lateral/);
  assert.match(js, /\/chats/);
  assert.match(js, /\/projets/);
  assert.match(bureau, /\/connecteurs/, "la page des connecteurs est branchée");
  assert.match(js, /window\.bureauVue/, "la coquille délègue les pages au bureau");
  assert.match(page, /id="vue-reglages"/, "les réglages sont une page interne");
  assert.match(page, /id="vue-espace"/, "Mon espace est une page interne");
  assert.match(page, /id="vue-agents"/, "les agents sont une page interne");
  assert.match(page, /id="vue-atelier"/, "l'atelier est une page interne");
  assert.match(page, /bureau\.css\?v=\d+/);
  assert.match(page, /bureau\.js\?v=\d+/);
  assert.match(bureau, /id="g-fichier"/, "on choisit google_token.json au lieu de le copier");
  assert.match(bureau, /jarvis-google\.zip/, "le dossier Google est telechargeable");
  assert.match(bureau, /connecter_google\.cmd/, "le lanceur Windows est explique");
  assert.ok(fs.existsSync(new URL("../public/connecter_google.py", ici)), "le script est servi par l'application");
  assert.ok(fs.existsSync(new URL("../public/jarvis-google.zip", ici)), "le dossier Google est telechargeable");
  assert.ok(fs.existsSync(new URL("../public/connecter_google.cmd", ici)), "le lanceur Windows existe");
  assert.deepEqual(fs.readFileSync(new URL("../public/connecter_google.py", ici)), fs.readFileSync(new URL("../../connecter_google.py", ici)), "le script servi est identique a la source");
  assert.doesNotMatch(bureau, /C:\/Users\/Antoine/, "aucun chemin d'une autre machine dans le guide");
  assert.match(page, /id="lat-agents"/, "le + des missions ouvre la page des agents");
  assert.match(page, /<button class="lat-lien" id="lat-atelier"/, "Atelier ouvre une vue interne");
  assert.match(page, /<button class="lat-lien" id="lat-reglages"/, "Réglages ouvre une vue interne");
  assert.match(page, /<button class="lat-lien" id="lat-espace"/, "Mon espace ouvre une vue interne");
  assert.match(page, /id="lat-missions-liste"/, "les missions ont leur liste dans le menu");
  assert.match(page, /id="vue-rapport"/, "un compte rendu a sa page interne");
  assert.match(js, /data-rapport=/, "chaque mission ouvre son compte rendu");
  const ordre = ["id=\"lat-chats-liste\"", "id=\"lat-projets-liste\"", "id=\"lat-missions-liste\"", "id=\"lat-espace\"", "id=\"lat-atelier\"", "id=\"lat-reglages\""]
    .map((cle) => page.indexOf(cle));
  assert.ok(ordre.every((n) => n >= 0), "les six entrées du menu existent");
  assert.deepEqual(ordre.slice().sort((a, b) => a - b), ordre,
    "ordre du menu : conversations, projets, missions, espace, atelier, réglages");
  assert.doesNotMatch(page, /id="lat-connecteurs"/, "plus de doublon Connecteurs dans le menu");
  assert.doesNotMatch(page, /id="lat-projets"/, "plus d'entrée Projets en double");
  assert.doesNotMatch(bureau, /href="\/espace"/, "plus de lien vers une adresse qui renvoie 404");
  assert.match(bureau, /const htmlAgenda/, "l'agenda est dans Mon espace");
  assert.match(bureau, /const htmlNotes/, "les notes sont dans Mon espace");
  assert.match(bureau, /const htmlFichiers/, "les fichiers sont dans Mon espace");
  assert.match(bureau, /const htmlObjectifs/, "les objectifs sont dans Mon espace");
  assert.match(js, /location\.hash === "#espace"/, "une ancienne adresse ouvre la vue Mon espace");
  assert.match(bureau, /data-vue-page/, "les réglages renvoient vers la page des applications connectées");
  assert.doesNotMatch(bureau, /outil-qcm|QCM/, "plus de lanceur de QCM dans les réglages");
  assert.doesNotMatch(bureau, /\["Google", "Gmail, Agenda et Drive"/, "Google n'est plus une ligne séparée");
  assert.doesNotMatch(bureau, /\["Sites et flux"/, "Sites et flux n'est plus une ligne séparée");
  assert.equal((bureau.match(/Applications connectées/g) || []).length, 1, "un seul point d'entrée pour les applications");
  assert.match(bureau, /function progressionMission/, "l'avancement de la mission se calcule dans la page");
  assert.match(bureau, /id="agent-reprendre"/, "on peut reprendre le suivi d'une mission");
  assert.match(bureau, /id="atelier-relancer"/, "on peut relancer un agent bloqué");
  assert.match(lire("../worker.js"), /\.filter\(\(m\) => m\.statut !== "fini" && !m\.erreur\)\.pop\(\)/, "le cron avance la plus ancienne mission active");
  assert.match(lire("../worker.js"), /url\.pathname === "\/espace" \|\| url\.pathname === "\/espace\/"/, "/espace renvoie vers l'application");
});

test("la page et le service worker servent la même version", () => {
  const page = lire("../public/index.html");
  const sw = lire("../public/sw.js");
  const worker = lire("../worker.js");
  const version = (/const VERSION = "v(\d+)"/.exec(worker) || [])[1];
  assert.ok(version, "la version du worker doit être lisible");
  const attendu = "?v=" + version;

  const dansPage = [...page.matchAll(/\?v=\d+(?:\.\d+)?/g)].map((m) => m[0]).filter((v) => v !== "?v=1.0");
  assert.ok(dansPage.length >= 3, "la page doit versionner espace.js, espace.css et l'atelier");
  for (const v of dansPage) assert.equal(v, attendu, "index.html référence " + v + ", attendu " + attendu);

  const dansSw = [...sw.matchAll(/\?v=\d+/g)].map((m) => m[0]);
  assert.ok(dansSw.length >= 3, "le service worker doit précacher les assets versionnés");
  for (const v of dansSw) assert.equal(v, attendu, "sw.js précache " + v + ", attendu " + attendu);

  assert.doesNotMatch(sw, /manifest\.webmanifest/, "le manifeste ne doit pas être figé dans le cache du service worker");
});
