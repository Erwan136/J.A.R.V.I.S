import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import worker, { veilleQuotidienneCron } from "../worker.js";
import * as dim from "../dimensions.js";
import {
  base64UrlEncode, base64UrlDecode, utf8, genererClesVapid, signerVapid,
  chiffrerPush, clesVapid, abonnementAjouter, abonnementsLire, abonnementSupprimer,
  abonnementsCompter, envoyerPush,
} from "../push.js";

class D1Push {
  constructor() {
    this.db = new DatabaseSync(":memory:");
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

// Abonnement factice : paire ECDH du navigateur + secret auth de 16 octets.
async function fauxAbonnement(endpoint = "https://fcm.googleapis.com/fcm/send/abc123") {
  const paire = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const publique = new Uint8Array(await crypto.subtle.exportKey("raw", paire.publicKey));
  const privee = await crypto.subtle.exportKey("jwk", paire.privateKey);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    endpoint,
    keys: { p256dh: base64UrlEncode(publique), auth: base64UrlEncode(auth) },
    // Pour le test : de quoi dechiffrer cote navigateur.
    _ua: publique, _auth: auth, _privee: privee,
  };
}

async function hkdf(ikm, sel, info, longueur) {
  const base = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: sel, info }, base, longueur * 8,
  ));
}

// Dechiffrement cote navigateur (RFC 8291) : sert a verifier le chiffrement.
async function dechiffrerPush(corps, abonnement) {
  const sel = corps.slice(0, 16);
  const idlen = corps[20];
  const asPublic = corps.slice(21, 21 + idlen);
  const chiffre = corps.slice(21 + idlen);
  const clePrivee = await crypto.subtle.importKey(
    "jwk", abonnement._privee, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"],
  );
  const clePub = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: clePub }, clePrivee, 256));
  const prefixe = utf8("WebPush: info\0");
  const info = new Uint8Array(prefixe.length + abonnement._ua.length + asPublic.length);
  info.set(prefixe, 0);
  info.set(abonnement._ua, prefixe.length);
  info.set(asPublic, prefixe.length + abonnement._ua.length);
  const ikm = await hkdf(ecdh, abonnement._auth, info, 32);
  const cek = await hkdf(ikm, sel, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(ikm, sel, utf8("Content-Encoding: nonce\0"), 12);
  const cle = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const clair = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, cle, chiffre));
  assert.equal(clair[clair.length - 1], 2, "dernier enregistrement marque par 0x02");
  return new TextDecoder().decode(clair.slice(0, -1));
}

test("push : base64url sans padding fait l'aller-retour", () => {
  const octets = crypto.getRandomValues(new Uint8Array(65));
  const txt = base64UrlEncode(octets);
  assert.doesNotMatch(txt, /[+/=]/);
  assert.deepEqual([...base64UrlDecode(txt)], [...octets]);
  assert.throws(() => base64UrlDecode("@@@"));
});

test("push : VAPID genere une cle publique brute et signe un JWT ES256 verifiable", async () => {
  const cles = await genererClesVapid();
  const brut = base64UrlDecode(cles.publique);
  assert.equal(brut.length, 65);
  assert.equal(brut[0], 4);
  const jwt = await signerVapid(cles.privee, cles.publique, "https://fcm.googleapis.com");
  const morceaux = jwt.split(".");
  assert.equal(morceaux.length, 3);
  const entete = JSON.parse(new TextDecoder().decode(base64UrlDecode(morceaux[0])));
  assert.equal(entete.alg, "ES256");
  const charge = JSON.parse(new TextDecoder().decode(base64UrlDecode(morceaux[1])));
  assert.equal(charge.aud, "https://fcm.googleapis.com");
  assert.ok(charge.exp > Math.floor(Date.now() / 1000) + 3600);
  assert.match(charge.sub, /^https:\/\//);
  const clePub = await crypto.subtle.importKey("raw", brut, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const valide = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" }, clePub, base64UrlDecode(morceaux[2]), utf8(morceaux[0] + "." + morceaux[1]),
  );
  assert.equal(valide, true, "la signature du JWT est valide");
});

test("push : le message chiffre se dechiffre cote navigateur (RFC 8291)", async () => {
  const abo = await fauxAbonnement();
  const message = { titre: "JARVIS", texte: "Brief du matin : 2 tâches, 1 contrôle d'histoire.", url: "/", tag: "brief" };
  const corps = await chiffrerPush(utf8(JSON.stringify(message)), abo.keys.p256dh, abo.keys.auth);
  assert.ok(corps.length > 86);
  const relu = JSON.parse(await dechiffrerPush(corps, abo));
  assert.deepEqual(relu, message);
});

test("push : envoi HTTP avec en-tete VAPID, abonnes stockes et desabonnement sur 410", async () => {
  const original = globalThis.fetch;
  const env = { DB: new D1Push() };
  const abo = await fauxAbonnement();
  const vus = [];
  let statut = 201;
  globalThis.fetch = async (url, init) => {
    vus.push({ url: String(url), init });
    return new Response("", { status: statut });
  };
  try {
    assert.equal(await abonnementsCompter(env), 0);
    assert.equal(await abonnementAjouter(env, { endpoint: abo.endpoint, keys: abo.keys }, "PC"), 1);
    assert.equal(await abonnementAjouter(env, { endpoint: abo.endpoint, keys: abo.keys }, "PC"), 1, "meme appareil = pas de doublon");
    const cles = await clesVapid(env);
    assert.equal((await clesVapid(env)).publique, cles.publique, "les cles VAPID sont gardees en base");

    const r = await envoyerPush(env, { titre: "JARVIS — rappel", texte: "Réviser l'histoire", url: "/?vue=espace", tag: "rappel" });
    assert.equal(r.ok, true);
    assert.equal(r.envoyes, 1);
    assert.equal(vus.length, 1);
    assert.equal(vus[0].url, abo.endpoint);
    const h = vus[0].init.headers;
    assert.match(h.Authorization, /^vapid t=[A-Za-z0-9._-]+, k=/);
    assert.ok(h.Authorization.endsWith(", k=" + cles.publique));
    assert.equal(h["Content-Encoding"], "aes128gcm");
    assert.equal(h["Content-Type"], "application/octet-stream");
    assert.equal(h.TTL, "86400");
    const charge = JSON.parse(await dechiffrerPush(new Uint8Array(vus[0].init.body), abo));
    assert.equal(charge.titre, "JARVIS — rappel");
    assert.equal(charge.texte, "Réviser l'histoire");
    assert.equal(charge.url, "/?vue=espace");
    assert.equal(charge.tag, "rappel");

    // Un abonnement expire (410) : il est supprime et l'envoi ne casse pas.
    statut = 410;
    const r2 = await envoyerPush(env, { titre: "JARVIS", texte: "Test" });
    assert.equal(r2.supprimes, 1);
    assert.equal(await abonnementsCompter(env), 0);
    assert.deepEqual(await abonnementsLire(env), []);

    // Plus aucun abonne : on ne fait aucun appel reseau.
    statut = 201;
    const r3 = await envoyerPush(env, { titre: "JARVIS", texte: "Test" });
    assert.equal(r3.envoyes, 0);
    assert.equal(vus.length, 2);
  } finally {
    globalThis.fetch = original;
  }
});

test("push : abonnement invalide refuse proprement", async () => {
  const env = { DB: new D1Push() };
  await assert.rejects(() => abonnementAjouter(env, { endpoint: "http://exemple.fr/x", keys: { p256dh: "abc", auth: "def" } }), /adresse/);
  const abo = await fauxAbonnement();
  await assert.rejects(() => abonnementAjouter(env, { endpoint: abo.endpoint, keys: { p256dh: "abc", auth: abo.keys.auth } }), /cle/);
  await assert.rejects(() => abonnementAjouter(env, { endpoint: abo.endpoint, keys: { p256dh: abo.keys.p256dh, auth: "abc" } }), /secret/);
  const n = await abonnementSupprimer(env, abo.endpoint);
  assert.equal(n, 0);
});

test("push : sans base ou sans abonne, l'envoi est silencieux", async () => {
  const r = await envoyerPush(null, { titre: "JARVIS", texte: "x" });
  assert.equal(r.envoyes, 0);
  const r2 = await envoyerPush({ DB: new D1Push() }, { titre: "JARVIS", texte: "x" });
  assert.equal(r2.ok, true);
  assert.equal(r2.envoyes, 0);
});

test("push : les routes sont protegees et l'essai envoie une vraie notification", async () => {
  const original = globalThis.fetch;
  const env = { DB: new D1Push(), APP_TOKEN: "jeton-test" };
  const ctx = { waitUntil: () => {} };
  const abo = await fauxAbonnement();
  const envois = [];
  globalThis.fetch = async (url, init) => {
    envois.push({ url: String(url), init });
    return new Response("", { status: 201 });
  };
  const jeton = { "Content-Type": "application/json", "X-Token": "jeton-test" };
  try {
    const sans = await worker.fetch(new Request("https://jarvis.test/push/etat"), env, ctx);
    assert.equal(sans.status, 401);

    const cle = await worker.fetch(new Request("https://jarvis.test/push/cle", { headers: { "X-Token": "jeton-test" } }), env, ctx);
    assert.equal(cle.status, 200);
    const dcle = await cle.json();
    assert.equal(dcle.ok, true);
    assert.equal(base64UrlDecode(dcle.cle).length, 65);

    const ab = await worker.fetch(new Request("https://jarvis.test/push/abonner", {
      method: "POST", headers: jeton,
      body: JSON.stringify({ endpoint: abo.endpoint, keys: abo.keys, libelle: "Telephone" }),
    }), env, ctx);
    assert.equal(ab.status, 200);
    assert.equal((await ab.json()).abonnes, 1);

    const etat = await worker.fetch(new Request("https://jarvis.test/push/etat", { headers: { "X-Token": "jeton-test" } }), env, ctx);
    assert.equal((await etat.json()).abonnes, 1);

    const essai = await worker.fetch(new Request("https://jarvis.test/push/essai", { method: "POST", headers: jeton, body: "{}" }), env, ctx);
    assert.equal(essai.status, 200);
    const desseai = await essai.json();
    assert.equal(desseai.ok, true);
    assert.equal(desseai.envoyes, 1);
    assert.equal(envois.length, 1);
    const charge = JSON.parse(await dechiffrerPush(new Uint8Array(envois[0].init.body), abo));
    assert.match(charge.texte, /alertes push fonctionnent/);

    const desab = await worker.fetch(new Request("https://jarvis.test/push/desabonner", {
      method: "POST", headers: jeton, body: JSON.stringify({ endpoint: abo.endpoint }),
    }), env, ctx);
    assert.equal((await desab.json()).abonnes, 0);
  } finally {
    globalThis.fetch = original;
  }
});

function instantParis(h) {
  const today = dim.jourParis();
  for (let d = 0; d <= 2; d += 1) {
    const essai = new Date(today + "T" + String(h).padStart(2, "0") + ":30:00.000Z");
    essai.setUTCHours(essai.getUTCHours() - d);
    if (dim.jourParis(essai) === today && dim.heureParis(essai) === h) return essai.toISOString();
  }
  throw new Error("heure de Paris introuvable");
}

function pushEssai(env) {
  return async (e, texte, opts) => {
    const r = await envoyerPush(e || env, {
      titre: (opts && opts.titre) || "JARVIS",
      texte: String(texte || "").replace(/^JARVIS\s*[—–-]\s*/i, ""),
      url: "/",
      tag: (opts && opts.tag) || "",
    });
    if (r.envoyes > 0) return "message push envoye (" + r.envoyes + ")";
    if (r.erreurs > 0 || r.ok === false) return "echec push";
    return "aucun abonne push";
  };
}

test("push : le cron quotidien envoie le brief a 7 h une seule fois, et le bilan du soir malgre le plafond", async () => {
  const original = globalThis.fetch;
  const envois = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("open-meteo")) return new Response("{}", { status: 200 });
    envois.push({ url: u, init });
    return new Response("", { status: 201 });
  };
  try {
    const env = { DB: new D1Push(), VILLE: "Lancieux" };
    const abo = await fauxAbonnement("https://fcm.googleapis.com/fcm/send/cron1");
    await abonnementAjouter(env, { endpoint: abo.endpoint, keys: abo.keys }, "PC");
    const matin = instantParis(7);
    const r1 = await veilleQuotidienneCron(env, pushEssai(env), { maintenant: matin });
    assert.equal(r1.type, "matin");
    assert.equal(r1.envoye, true);
    assert.equal(envois.length, 1);
    const c1 = JSON.parse(await dechiffrerPush(new Uint8Array(envois[0].init.body), abo));
    assert.equal(c1.titre, "JARVIS — brief du matin");
    assert.match(c1.texte, /Bonjour Monsieur/);
    const reg = await env.DB.prepare("SELECT valeur FROM reglages WHERE cle = ?").bind("quotidien_matin").first();
    assert.equal(reg.valeur, dim.jourParis());
    const r2 = await veilleQuotidienneCron(env, pushEssai(env), { maintenant: matin });
    assert.equal(r2.saute, "deja");
    assert.equal(envois.length, 1);

    // Soir : 3 notifications deja emises aujourd'hui ; le bilan du soir part quand meme.
    const env2 = { DB: new D1Push(), VILLE: "Lancieux" };
    const abo2 = await fauxAbonnement("https://fcm.googleapis.com/fcm/send/cron2");
    await abonnementAjouter(env2, { endpoint: abo2.endpoint, keys: abo2.keys }, "PC");
    await dim.schemaDim(env2);
    const today = dim.jourParis();
    for (let i = 0; i < 3; i += 1) {
      await env2.DB.prepare("INSERT INTO dim_journal (quand, jour, type, texte, notifie) VALUES (?, ?, ?, ?, 1)")
        .bind(new Date().toISOString(), today, "point", "point " + i).run();
    }
    const r3 = await veilleQuotidienneCron(env2, pushEssai(env2), { maintenant: instantParis(19) });
    assert.equal(r3.type, "soir");
    assert.equal(r3.envoye, true, "bilan du soir non bloque par le plafond de 3 notifications");
    assert.equal(envois.length, 2);
    const c2 = JSON.parse(await dechiffrerPush(new Uint8Array(envois[1].init.body), abo2));
    assert.equal(c2.titre, "JARVIS — bilan du soir");
  } finally {
    globalThis.fetch = original;
  }
});

test("push : le brief du matin part en push meme sans Telegram", async () => {
  const env = { DB: new D1Push() };
  const recus = [];
  const r = await dim.veilleRun(env, {
    maintenant: "2026-12-16T07:30:00.000Z",
    espace: { taches: [{ titre: "Réviser l'histoire", jour: "2026-12-16", fait: 0 }] },
    agenda: { evenements: [] },
    ecole: { texte: "" },
    envoi: true,
    forcer: true,
    envoyerPush: async (e, texte, opts) => {
      recus.push({ texte, opts });
      return "message push envoye (1)";
    },
  });
  assert.equal(r.type, "matin", "7 h 30 a Paris = brief du matin");
  assert.equal(r.envoye, true);
  assert.equal(recus.length, 1);
  assert.match(recus[0].texte, /^JARVIS — Bonjour Monsieur/);
  assert.match(recus[0].texte, /Réviser l'histoire/);
  assert.equal(recus[0].opts.titre, "JARVIS — brief du matin");
  assert.equal(recus[0].opts.tag, "brief-matin");
});
