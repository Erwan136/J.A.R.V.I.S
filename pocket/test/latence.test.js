import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import worker, { recherchePrevue, ackPrevu, ACK_RECHERCHE, ACK_TRAVAIL, ACK_COURT } from "../worker.js";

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

test("v203 : une demande complexe en conversation renforce la reflexion et le prompt", async () => {
  const { lignes, gemini } = await appelFlux(
    "Explique le théorème de Pythagore en détail",
    "fluide",
    (u) => (u.includes("generativelanguage")
      ? new Response(SSE, { status: 200, headers: { "Content-Type": "text/event-stream" } })
      : new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })),
  );
  assert.equal(gemini.length, 1);
  assert.match(gemini[0].url, /gemini-3\.5-flash:streamGenerateContent/, "demande complexe sans Claude : Gemini Flash");
  const corps = JSON.parse(gemini[0].body);
  assert.equal(corps.generationConfig.thinkingConfig.thinkingLevel, "high");
  assert.equal(corps.generationConfig.maxOutputTokens, 6500);
  const systeme = corps.systemInstruction.parts.map((p) => p.text).join(" ");
  assert.match(systeme, /MODE QUESTIONS/, "prompt developpe pour une demande complexe");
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

test("v196 : avant une recherche, JARVIS dit tout de suite « Je suis en train de rechercher ça sur le net, Monsieur » puis repond", async () => {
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
  assert.equal(lignes[iAck].ack, "Je suis en train de rechercher ça sur le net, Monsieur.");
  assert.ok(iTexte > iAck, "l'accuse de reception precede la reponse");
  assert.ok(gemini.length >= 1, "la recherche se termine par une vraie reponse");
  const fin = lignes.find((l) => l.fin);
  assert.equal(fin.reponse, "Le Skystyle SLS 2077 est une planche de wing foil.");
  assert.doesNotMatch(fin.reponse, /rechercher ça sur le net/, "l'accuse de reception ne pollue pas la reponse enregistree");
});

test("v196 : si le modele tarde, « Un instant, Monsieur » part avant la reponse", async () => {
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
  assert.equal(lignes[iAck].ack, "Un instant, Monsieur.");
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
  assert.equal(echo("je suis en train de rechercher ca sur le net monsieur", "Je suis en train de rechercher ça sur le net, Monsieur."), true, "l'accuse de reception entendu est reconnu");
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

test("v196 : ackPrevu choisit la bonne introduction sans ralentir les demandes courtes", () => {
  assert.equal(ackPrevu("Comment ça va ?", [], {}), "");
  assert.equal(ackPrevu("Donne-moi une idée de film pour ce soir", [], {}), "");
  assert.equal(ackPrevu("Explique-moi le rôle d'une note de synthèse", [], {}), "");
  assert.equal(ackPrevu("Quel est le code postal de Lancieux ?", [], {}), "", "le mot « code » n'est pas un verbe");
  assert.equal(ackPrevu("Quel est le code postal de Lancieux ?", [], { riche: true }), "Je suis en train de rechercher ça sur le net, Monsieur.", "en Questions, un nom propre déclenche la recherche web");
  assert.equal(ackPrevu("Pourquoi le ciel est bleu ?", [], { riche: true }), "");
  assert.equal(ackPrevu("Pourquoi le ciel est bleu ?", [], { riche: false }), "");
  assert.equal(ackPrevu("Prépare-moi une analyse détaillée du rapport de la banque et compare les deux scénarios", [], {}), "Je m'en occupe, Monsieur.");
  assert.equal(ackPrevu("Explique-moi en détail la photosynthèse", [], {}), "Je m'en occupe, Monsieur.");
  assert.equal(ackPrevu("Peux-tu me préparer un plan de révision pour le bac de maths et organiser mon week-end ?", [], {}), "Je m'en occupe, Monsieur.");
  assert.equal(ackPrevu("Peux-tu expliquer en détail les causes d'une guerre mondiale et rédiger une fiche de révision complète pour demain ?", [], { riche: true }), "Je m'en occupe, Monsieur.");
  assert.equal(ackPrevu("C'est quoi le Skystyle SLS 2077 ?", [], { riche: true }), "Je suis en train de rechercher ça sur le net, Monsieur.");
});

test("v196 : les phrases d'attente sont identiques dans worker.js et index.html", () => {
  const workerSrc = fs.readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  const page = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  for (const phrase of [ACK_RECHERCHE, ACK_TRAVAIL, ACK_COURT]) {
    assert.ok(workerSrc.includes(phrase), "worker.js contient : " + phrase);
    assert.ok(page.includes(phrase), "index.html precharge : " + phrase);
  }
});

test("v196 : une demande longue annonce « Je m'en occupe » dès la première ligne du flux", async () => {
  const { lignes } = await appelFlux(
    "Prépare-moi une analyse détaillée du dernier rapport et compare les deux scénarios possibles",
    "fluide",
    (u) => (u.includes("generativelanguage")
      ? new Response(SSE, { status: 200, headers: { "Content-Type": "text/event-stream" } })
      : new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })),
  );
  const iAck = lignes.findIndex((l) => typeof l.ack === "string");
  const iTexte = lignes.findIndex((l) => typeof l.t === "string" && l.t.length > 0);
  assert.ok(iAck >= 0, "accuse de reception envoye");
  assert.equal(lignes[iAck].ack, "Je m'en occupe, Monsieur.");
  assert.ok(iTexte > iAck);
});

test("v196 : « Comment ça va ? » répond sans modèle et sans attendre la base", async () => {
  const original = globalThis.fetch;
  let appelsReseau = 0;
  globalThis.fetch = async () => { appelsReseau += 1; throw new Error("aucun appel reseau attendu"); };
  // Une base qui ne repond jamais : seule une reponse qui n'attend pas D1
  // peut sortir de ce test. L'historique et le budget partent en arriere-plan.
  const bloque = () => new Promise(() => {});
  const dbBloquee = {
    prepare: () => { const p = { bind: () => p, all: bloque, first: bloque, run: bloque }; return p; },
    batch: bloque,
  };
  try {
    let minuteur = null;
    const r = await Promise.race([
      worker.fetch(new Request("https://jarvis.test/ask?fmt=flux", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
        body: JSON.stringify({ text: "Comment ça va ?", mode: "fluide" }),
      }), { DB: dbBloquee, GEMINI_API_KEY: "gem", APP_TOKEN: "jeton-test" }, { waitUntil: () => {} }),
      new Promise((_, rejeter) => { minuteur = setTimeout(() => rejeter(new Error("réponse locale bloquée par la base")), 800); }),
    ]);
    clearTimeout(minuteur);
    assert.equal(r.status, 200);
    const lignes = lignesFlux(await r.text());
    const t = lignes.find((l) => typeof l.t === "string");
    assert.ok(t, "une réponse locale est envoyée");
    assert.match(t.t, /Tout va bien|Je vais bien|Tout est en ordre/);
    assert.ok(!lignes.some((l) => l.ack), "aucune phrase d'attente pour une réponse locale");
    assert.equal(appelsReseau, 0, "aucun appel au modele");
  } finally {
    globalThis.fetch = original;
  }
});

test("v196 : /stt transcrit l'audio brut webm et ne demande un WAV qu'en repli", async () => {
  const original = globalThis.fetch;
  const vus = [];
  let groqOk = true;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    vus.push({ url: u, body: init && init.body });
    if (u.includes("api.groq.com")) {
      if (!groqOk) return new Response("panne", { status: 503 });
      return new Response(JSON.stringify({ text: "bonjour jarvis" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 500, headers: { "Content-Type": "application/json" } });
  };
  try {
    const env = { DB: fauxDb(), APP_TOKEN: "jeton-test", GROQ_API_KEY: "groq-test" };
    const req = (mime) => new Request("https://jarvis.test/stt", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ audio: Buffer.from("audio-opus").toString("base64"), mime }),
    });
    const r = await worker.fetch(req("audio/webm;codecs=opus"), env, { waitUntil: () => {} });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.texte, "bonjour jarvis");
    assert.equal(d.fournisseur, "groq");
    assert.ok(typeof d.ms === "number", "la duree de transcription est renvoyee");
    const envoi = vus[0].body;
    assert.equal(envoi.get("model"), "whisper-large-v3-turbo");
    assert.equal(envoi.get("language"), "fr");
    assert.equal(envoi.get("file").name, "audio.webm", "le webm brut part directement chez Groq");
    assert.ok(!envoi.get("prompt"), "aucune amorce de vocabulaire par defaut");

    groqOk = false;
    const r2 = await worker.fetch(req("audio/webm"), env, { waitUntil: () => {} });
    assert.equal(r2.status, 502);
    const d2 = await r2.json();
    assert.equal(d2.besoin_wav, true, "echec sur un format non WAV : la page convertit en repli");
    const r3 = await worker.fetch(req("audio/wav"), env, { waitUntil: () => {} });
    assert.equal((await r3.json()).besoin_wav, false, "un WAV n'est jamais redemande en WAV");
  } finally {
    globalThis.fetch = original;
  }
});

test("v196 : la page envoie l'audio brut, coupe plus tôt et préchauffe les phrases d'attente", () => {
  const page = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(page, /const SILENCE_MS = 380;/);
  assert.match(page, /const MIN_MS = 300;/);
  assert.match(page, /let envoi = blob;/);
  assert.match(page, /d\.besoin_wav && !\/wav\/i\.test\(String\(envoi\.type \|\| ""\)\)/);
  assert.match(page, /const PHRASES_ACK = \[/);
  assert.match(page, /"Je suis en train de rechercher ça sur le net, Monsieur\."/);
  assert.match(page, /async function prechaufferVoix\(\)/);
  assert.match(page, /oreilleMs = performance\.now\(\) - tStt;/);
  assert.match(page, /async function reponseFlux\(texte, image, t0, dejaOuvert, oreilleMs\)/);
  assert.match(page, /await chargerTts\(phrase, true\)/);
  assert.doesNotMatch(page, /derniereTranscriptionMs/);
});

test("v196 : une recherche envoie l'introduction immédiatement même si la base D1 est lente", async () => {
  const original = globalThis.fetch;
  const vus = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    vus.push(u);
    if (u.includes("google.serper.dev/shopping")) {
      return new Response(JSON.stringify({ shopping: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("google.serper.dev/search")) {
      return new Response(JSON.stringify({
        organic: [{ title: "Duotone Sky Style SLS 2077", link: "https://duotone.test/sls-2077", snippet: "Planche de wing foil freestyle pour le saut et les rotations." }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("generativelanguage")) {
      return new Response(
        'data: {"candidates":[{"content":{"parts":[{"text":"Le Skystyle SLS 2077 est une planche de wing foil."}]}}]}\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    }
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const dbLente = {
    prepare: () => {
      const p = {
        bind: () => p,
        all: async () => { await attendre(400); return { results: [] }; },
        first: async () => { await attendre(400); return null; },
        run: async () => ({ success: true, meta: {} }),
      };
      return p;
    },
    batch: async () => [],
  };
  try {
    const t0 = Date.now();
    const r = await worker.fetch(new Request("https://jarvis.test/ask?fmt=flux", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": "jeton-test" },
      body: JSON.stringify({ text: "C'est quoi le Skystyle SLS 2099 ?", mode: "questions" }),
    }), { DB: dbLente, GEMINI_API_KEY: "gem", SERPER_API_KEY: "serper-test", APP_TOKEN: "jeton-test" }, { waitUntil: () => {} });
    assert.equal(r.status, 200);
    const lecteur = r.body.getReader();
    const dec = new TextDecoder();
    let tampon = "";
    let tAck = null;
    let ack = "";
    for (;;) {
      const { done, value } = await lecteur.read();
      if (done) break;
      tampon += dec.decode(value, { stream: true });
      const lignes = tampon.split("\n");
      tampon = lignes.pop() || "";
      for (const l of lignes) {
        if (!l.trim()) continue;
        let o = null;
        try { o = JSON.parse(l); } catch (e) { continue; }
        if (typeof o.ack === "string" && tAck === null) { ack = o.ack; tAck = Date.now() - t0; }
      }
    }
    assert.ok(tAck !== null, "un accuse de reception est envoye");
    assert.equal(ack, "Je suis en train de rechercher ça sur le net, Monsieur.");
    assert.ok(tAck < 300, "l'introduction part avant la base lente (" + tAck + " ms)");
    assert.ok(vus.some((u) => u.includes("google.serper.dev")), "la recherche a bien lieu");
  } finally {
    globalThis.fetch = original;
  }
});
