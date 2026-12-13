import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const manifest = JSON.parse(fs.readFileSync(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"));

test("le manifeste installe JARVIS sans barre de navigateur", () => {
  assert.equal(manifest.display, "standalone", "standalone garde les boutons de fenêtre");
  assert.ok(Array.isArray(manifest.display_override), "display_override est requis pour masquer la barre de titre");
  assert.equal(manifest.display_override[0], "window-controls-overlay");
});
