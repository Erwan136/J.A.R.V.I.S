import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const ici = new URL(".", import.meta.url);
const lire = (nom) => fs.readFileSync(new URL(nom, ici), "utf8");
const manifest = JSON.parse(lire("../public/manifest.webmanifest"));

test("le manifeste garde la fenêtre et demande la bande de titre dessinée par la page", () => {
  assert.equal(manifest.display, "standalone", "standalone garde la barre des tâches de Windows");
  assert.deepEqual(manifest.display_override, ["window-controls-overlay", "standalone"],
    "WCO d'abord, jamais fullscreen : le plein écran retire la barre des tâches");
  assert.notEqual(manifest.theme_color, "#04070d",
    "changer theme_color force Edge à relire le manifeste de l'application déjà installée");
});

test("la page ne force pas le plein écran et dessine la bande de fenêtre", () => {
  const page = lire("../public/index.html");
  assert.doesNotMatch(page, /plein-ecran-bouton/, "le bouton plein écran cachait la barre des tâches");
  assert.doesNotMatch(page, /requestFullscreen/, "le plein écran cachait la barre des tâches");
  assert.match(page, /id="barre-fenetre"/, "la bande sombre remplace la barre blanche de la fenêtre");
  assert.match(page, /@media \(display-mode: window-controls-overlay\)/, "la bande s'affiche seulement en fenêtre installée");
});

test("la coquille claire (barre latérale, projets, connecteurs) est branchée", () => {
  const page = lire("../public/index.html");
  const css = lire("../public/coquille.css");
  const js = lire("../public/coquille.js");
  assert.match(page, /coquille\.css\?v=\d+/);
  assert.match(page, /coquille\.js\?v=\d+/);
  assert.match(page, /id="lateral"/, "la barre latérale existe");
  assert.match(page, /id="vue-projet"/);
  assert.match(page, /id="vue-connecteurs"/);
  assert.match(css, /--fond: #faf9f5/, "le fond est blanc cassé, pas sombre");
  assert.match(css, /#lateral/);
  assert.match(js, /\/chats/);
  assert.match(js, /\/projets/);
  assert.match(js, /\/connecteurs/);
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
