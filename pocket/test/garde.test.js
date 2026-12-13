import test from "node:test";
import assert from "node:assert/strict";
import { interfaceReliee } from "../../agent/garde.mjs";

/* Le bug « missions » : la demande parlait d'un onglet, l'agent n'a changé
   qu'un fichier serveur, et l'atelier a annoncé la fonctionnalité en ligne. */

test("une demande d'onglet sans fichier d'interface est refusée", () => {
  const r = interfaceReliee("ajoute un onglet missions dans mon espace personnel", ["pocket/espace_serveur.js"]);
  assert.equal(r.ok, false);
  assert.match(r.erreur, /pocket\/public/);
});

test("une demande d'onglet avec l'écran modifié passe", () => {
  const r = interfaceReliee("ajoute un onglet missions dans mon espace personnel",
    ["pocket/espace_serveur.js", "pocket/public/espace.js"]);
  assert.equal(r.ok, true);
});

test("une demande sans interface n'exige pas pocket/public", () => {
  const r = interfaceReliee("corrige le calcul du prix", ["pocket/espace_serveur.js"]);
  assert.equal(r.ok, true);
});
