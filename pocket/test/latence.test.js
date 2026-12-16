import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import worker, { recherchePrevue } from "../worker.js";

function fauxDb() {
  const p = {
    bind: () => p,
    all: async () => ({ results: [] }),
    first: async () => null,
    run: async () => ({ success: true, meta: {} }),
  };
  return { prepare: () => p, batch: async () => [] };
}

const SSE = 'data: {"candidates":[{"content":{"parts":[{"text":"Réponse de test."}]}}]}\n\n';

function lignesFlux(brut) {
  return String(brut || "").split("\n").filter((l) => l.trim()).map((l) => {
    try { return JSON.parse(l); } catch (e) { return null; }
  }).filter(Boolean);
}

async function appelFlux(texte, mode, fetchMock) {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const body = String((init && init.body) || "");
    vus.push({ url: u, body });
    return fetchMock(u, body, init);
  };
  try {
    const env = { DB: fauxDb(), GEMINI_API_KEY: "gem", SERPER_API_KEY: "serper-test", APP_TOKEN: "jeton-test" };
    const r = await worker.fetch(new Request("https://jarvis.test/ask?fmt=flux", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ text: texte, mode }),
    }), env, { waitUntil: () => {} });
    assert.equal(r.status, 200);
    const brut = await r.text();
    return { lignes: lignesFlux(brut), vus, gemini: vus.filter((v) => v.url.includes("generativelanguage.googleapis.com")) };
  } finally {
    globalThis.fetch = original;
  }
}

test("recherchePrevue : detecte les recherches longues, seulement quand il faut", () => {
  assert.equal(recherchePrevue("Combien coûte une Sky Style SLS neuve ?", [], {}), true);
  assert.equal(recherchePrevue("regarde sur internet la Sky Style SLS", [], { riche: false }), true);
  assert.equal(recherchePrevue("C'est quoi le Skystyle SLS 2077 ?", [], { riche: true }), true);
  assert.equal(recherchePrevue("C'est quoi le Skystyle SLS 2077 ?", [], { riche: false }), false);
  assert.equal(recherchePrevue("C'est quoi le Skystyle SLS 2077 ?", [], { riche: true, revisions: true }), false);
  assert.equal(recherchePrevue("Pourquoi le ciel est bleu ?", [], { riche: true }), false);
  assert.equal(recherchePrevue("Explique-moi la note de synthèse", [], { riche: false }), false);
});

test("v194 : en conversation, le modele leger repond avec un prompt allege et rapide", async () => {
  const { lignes, gemini } = await appelFlux(
    "Explique-moi le rôle d'une note de synthèse",
    "fluide",
    (u) => (u.includes("generativelanguage")
      ? new Response(SSE, { status: 200, headers: { "Content-Type": "text/event-stream" } })
      : new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })),
  );
  assert.equal(gemini.length, 1);
  assert.match(gemini[0].url, /gemini-3\.5-flash-lite:streamGenerateContent/, "conversation = modele leger");
  const corps = JSON.parse(gemini[0].body);
  assert.equal(corps.generationConfig.maxOutputTokens, 400, "reponse orale courte");
  const systeme = corps.systemInstruction.parts.map((p) => p.text).join(" ");
  assert.match(systeme, /MODE CONVERSATION ORALE/);
  assert.match(systeme, /MODE CONVERSATION ORALE, PRIORITAIRE SUR LES PREFERENCES/);
  assert.doesNotMatch(systeme, /MODE EXPERT/, "une question « explique » reste orale en mode conversation");
  const decls = corps.tools[0].functionDeclarations;
  const noms = decls.map((d) => d.name);
  assert.ok(decls.length <= 36, "liste d'outils allegee en conversation (" + decls.length + ")");
  for (const nom of ["itineraire", "cinema_richardais", "carburants", "change", "gmail_chercher", "lister_taches", "creer_tache", "espace_tache", "action_pc"]) {
    assert.ok(noms.includes(nom), "outil du quotidien present en conversation : " + nom);
  }
  assert.ok(corps.contents[corps.contents.length - 1].parts[0].text.length < 9000, "prompt de conversation court");
  assert.ok(lignes.some((l) => l.fin && l.reponse === "Réponse de test."));
});

test("v194 : en mode Questions, le modele principal developpe autant que Gemini", async () => {
  const { gemini } = await appelFlux(
    "Pourquoi le ciel est bleu ?",
    "questions",
    (u) => (u.includes("generativelanguage")
      ? new Response(SSE, { status: 200, headers: { "Content-Type": "text/event-stream" } })
      : new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })),
  );
  assert.equal(gemini.length, 1);
  assert.match(gemini[0].url, /gemini-3\.5-flash:streamGenerateContent/, "questions = modele principal");
  const corps = JSON.parse(gemini[0].body);
  assert.equal(corps.generationConfig.maxOutputTokens, 6500, "developpement complet autorise");
  const systeme = corps.systemInstruction.parts.map((p) => p.text).join(" ");
  assert.match(systeme, /aussi complète et développée que Gemini/);
  assert.match(systeme, /MODE QUESTIONS, PRIORITAIRE SUR LES PREFERENCES/);
  assert.match(systeme, /MODE EXPERT/);
  assert.doesNotMatch(systeme, /200 à 450 mots/);
  assert.ok(corps.tools[0].functionDeclarations.length >= 40, "tous les outils en Questions");
});

test("v194 : avant une recherche, JARVIS dit tout de suite « Je cherche, un instant » puis repond", async () => {
  const { lignes, gemini } = await appelFlux(
    "C'est quoi le Skystyle SLS 2077 ?",
    "questions",
    (u) => {
      if (u.includes("google.serper.dev/shopping")) {
        return new Response(JSON.stringify({ shopping: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("google.serper.dev/search")) {
        return new Response(JSON.stringify({
          organic: [{
            title: "Duotone Sky Style SLS 2077",
            link: "https://duotone.test/sls-2077",
            snippet: "Planche de wing foil freestyle pour le saut et les rotations.",
          }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("generativelanguage")) {
        return new Response(
          'data: {"candidates":[{"content":{"parts":[{"text":"Le Skystyle SLS 2077 est une planche de wing foil."}]}}]}\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    },
  );
  const iAck = lignes.findIndex((l) => typeof l.ack === "string");
  const iTexte = lignes.findIndex((l) => typeof l.t === "string" && l.t.length > 0);
  assert.ok(iAck >= 0, "un accuse de reception est envoye");
  assert.equal(lignes[iAck].ack, "Je cherche, un instant.");
  assert.ok(iTexte > iAck, "l'accuse de reception precede la reponse");
  assert.ok(gemini.length >= 1, "la recherche se termine par une vraie reponse");
  const fin = lignes.find((l) => l.fin);
  assert.equal(fin.reponse, "Le Skystyle SLS 2077 est une planche de wing foil.");
  assert.doesNotMatch(fin.reponse, /Je cherche/, "l'accuse de reception ne pollue pas la reponse enregistree");
});

test("v194 : si le modele tarde, « Un instant, je regarde » part avant la reponse", async () => {
  const { lignes } = await appelFlux(
    "Donne-moi une idée de film pour ce soir",
    "fluide",
    async (u) => {
      if (u.includes("generativelanguage")) {
        await new Promise((ok) => setTimeout(ok, 1150));
        return new Response(SSE, { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    },
  );
  const iAck = lignes.findIndex((l) => typeof l.ack === "string");
  const iTexte = lignes.findIndex((l) => typeof l.t === "string" && l.t.length > 0);
  assert.ok(iAck >= 0, "un signe de vie parle part si le modele tarde");
  assert.equal(lignes[iAck].ack, "Un instant, je regarde.");
  assert.ok(iTexte > iAck);
});

test("v194 : une question de sante en conversation reste rapide (tac au tac, sans mode expert)", async () => {
  const { gemini } = await appelFlux(
    "J'ai de la fièvre depuis hier, que faire ?",
    "fluide",
    (u) => (u.includes("generativelanguage")
      ? new Response(SSE, { status: 200, headers: { "Content-Type": "text/event-stream" } })
      : new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })),
  );
  assert.equal(gemini.length, 1);
  assert.match(gemini[0].url, /gemini-3\.5-flash-lite:streamGenerateContent/, "sante en conversation = modele leger");
  const corps = JSON.parse(gemini[0].body);
  assert.equal(corps.generationConfig.maxOutputTokens, 400);
  const systeme = corps.systemInstruction.parts.map((p) => p.text).join(" ");
  assert.doesNotMatch(systeme, /MODE SANTÉ/);
});

test("v194 : un premier token lent ne gele pas Flash trente minutes", () => {
  const worker = fs.readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  assert.match(worker, /e\.delaiDepasse = true;/);
  assert.match(worker, /if \(e && e\.delaiDepasse\) \{/);
  assert.match(worker, /flashPause\.raison = "flash muet";/, "un flux vraiment muet reste mis en pause");
});

test("v194 : la voix ne se coupe plus toute seule (echo reconnu, barge-in prudent)", () => {
  const page = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const srcEcho = (page.match(/function echoDeLaVoix\(dit\) \{[\s\S]*?\n\}/) || [])[0];
  assert.ok(srcEcho, "echoDeLaVoix est presente dans la page");
  const sansAccents = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const echo = (dit, phrase) => new Function("phraseEnCours", "sansAccents", "dit", srcEcho + "; return echoDeLaVoix(dit);")(phrase, sansAccents, dit);
  assert.equal(echo("oui monsieur je suis la", "Oui, Monsieur, je suis là."), true, "l'echo court de la voix est reconnu");
  assert.equal(echo("je cherche un instant", "Je cherche, un instant."), true, "l'accuse de reception entendu est reconnu");
  assert.equal(echo("jarvis ouvre spotify", "Oui, Monsieur, je suis là."), false, "une vraie demande de Monsieur coupe toujours la voix");
  assert.equal(echo("bonjour jarvis", ""), false, "sans voix en cours, aucune reconnaissance d'echo");
  assert.match(page, /paroles = \(paroles \+ " " \+ cle\)\.slice\(-700\);/);
  assert.match(page, /phraseEnCours = paroles;/);
  assert.match(page, /if \(mien === lectureId\) phraseEnCours = "";/);
  assert.match(page, /mots\.length >= 3 && !echoDeLaVoix\(t\)/, "deux mots entendus ne coupent plus la voix");
  assert.match(page, /for \(let essai = 0; essai < 2; essai \+= 1\)/, "deux essais TTS avant de perdre la voix");
  assert.match(page, /if \(typeof o\.ack === "string" && o\.ack\)/);
  assert.match(page, /voix\.pousser\(ackDit \+ " "\)/);
});
