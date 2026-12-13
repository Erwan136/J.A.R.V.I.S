import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const ici = new URL(".", import.meta.url);
const lire = (nom) => fs.readFileSync(new URL(nom, ici), "utf8");
const manifest = JSON.parse(lire("../public/manifest.webmanifest"));

test("l'application installée s'ouvre en plein écran, sans barre blanche d'Edge", () => {
  assert.equal(manifest.display, "fullscreen", "le plein écran natif retire la barre d'Edge");
  assert.deepEqual(manifest.display_override, ["fullscreen"],
    "aucun repli vers standalone : Edge y ajoute sa barre blanche");
  assert.ok(manifest.theme_color, "le thème de la fenêtre reste défini");
});

test("la page ne dessine pas de bande de fenêtre et propose de quitter", () => {
  const page = lire("../public/index.html");
  const js = lire("../public/coquille.js");
  assert.doesNotMatch(page, /barre-fenetre/, "plus de bande de titre dans la page");
  assert.doesNotMatch(page, /requestFullscreen/, "le plein écran vient du manifeste, pas d'un bouton");
  assert.match(page, /id="lat-quitter"/, "le bouton Quitter referme la fenêtre plein écran");
  assert.match(js, /window\.close\(\)/, "Quitter ferme vraiment l'application");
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
