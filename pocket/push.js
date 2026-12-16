// push.js — notifications Web Push envoyees par le Worker, sans service tiers.
// Cle VAPID (ECDSA P-256) generee une fois et gardee en base, chiffrement du
// message selon RFC 8291 (ECDH P-256 + HKDF + AES-128-GCM) avec WebCrypto.
// Le navigateur affiche la notification via le service worker, meme quand
// l'application JARVIS est fermee.

const schemasFaits = new WeakSet();

export function utf8(texte) {
  return new TextEncoder().encode(String(texte == null ? "" : texte));
}

export function base64UrlEncode(octets) {
  const u = octets instanceof Uint8Array ? octets : new Uint8Array(octets || []);
  let s = "";
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlDecode(texte) {
  const propre = String(texte || "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(propre)) throw new Error("base64url invalide");
  const pad = propre + "=".repeat((4 - (propre.length % 4)) % 4);
  const brut = atob(pad);
  const out = new Uint8Array(brut.length);
  for (let i = 0; i < brut.length; i++) out[i] = brut.charCodeAt(i);
  return out;
}

function concatener(...morceaux) {
  const total = morceaux.reduce((n, m) => n + m.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const m of morceaux) { out.set(m, pos); pos += m.length; }
  return out;
}

async function schemaPush(env) {
  if (!env || !env.DB) throw new Error("base absente");
  if (schemasFaits.has(env.DB)) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS push_cles (id INTEGER PRIMARY KEY, privee TEXT, publique TEXT, cree TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS push_abonnements (endpoint TEXT PRIMARY KEY, p256dh TEXT, auth TEXT, libelle TEXT, cree TEXT, maj TEXT)"),
  ]);
  schemasFaits.add(env.DB);
}

// Genere une paire VAPID (ECDSA P-256). La cle publique est le point brut
// (0x04 || X || Y) attendu par PushManager.subscribe.
export async function genererClesVapid() {
  const paire = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privee = await crypto.subtle.exportKey("jwk", paire.privateKey);
  const publique = await crypto.subtle.exportKey("jwk", paire.publicKey);
  const brut = new Uint8Array(65);
  brut[0] = 4;
  brut.set(base64UrlDecode(publique.x), 1);
  brut.set(base64UrlDecode(publique.y), 33);
  return {
    privee: JSON.stringify({ kty: "EC", crv: "P-256", x: privee.x, y: privee.y, d: privee.d }),
    publique: base64UrlEncode(brut),
  };
}

export async function clesVapid(env) {
  await schemaPush(env);
  const r = await env.DB.prepare("SELECT privee, publique FROM push_cles WHERE id = 1").first();
  if (r && r.privee && r.publique) return { privee: r.privee, publique: r.publique };
  const c = await genererClesVapid();
  await env.DB.prepare(
    "INSERT INTO push_cles (id, privee, publique, cree) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
  ).bind(c.privee, c.publique, new Date().toISOString()).run();
  const relu = await env.DB.prepare("SELECT privee, publique FROM push_cles WHERE id = 1").first();
  return relu && relu.privee ? { privee: relu.privee, publique: relu.publique } : c;
}

export async function signerVapid(clePriveeJwk, clePubliqueB64, aud, options = {}) {
  const maintenant = Math.floor(Date.now() / 1000);
  const entete = base64UrlEncode(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const charge = base64UrlEncode(utf8(JSON.stringify({
    aud: String(aud),
    exp: maintenant + (Number(options.dureeS) || 12 * 3600),
    sub: String(options.sujet || "https://jarvis-de-poche.erwanprevost9.workers.dev"),
  })));
  const jwk = typeof clePriveeJwk === "string" ? JSON.parse(clePriveeJwk) : clePriveeJwk;
  const cle = await crypto.subtle.importKey(
    "jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d },
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, cle, utf8(entete + "." + charge),
  ));
  if (signature.length !== 64) throw new Error("signature ES256 inattendue");
  return entete + "." + charge + "." + base64UrlEncode(signature);
}

async function hkdf(ikm, sel, info, longueurOctets) {
  const base = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: sel, info }, base, longueurOctets * 8,
  );
  return new Uint8Array(bits);
}

// Chiffre une charge utile pour un abonnement (p256dh + auth en base64url).
// Renvoie le corps HTTP complet : sel(16) || rs(4) || idlen(1) || cle(65) || chiffre.
export async function chiffrerPush(charge, p256dhB64, authB64, options = {}) {
  const clair = charge instanceof Uint8Array ? charge : utf8(charge);
  if (clair.length > 3800) throw new Error("message push trop long");
  const uaPublic = p256dhB64 instanceof Uint8Array ? p256dhB64 : base64UrlDecode(p256dhB64);
  const authSecret = authB64 instanceof Uint8Array ? authB64 : base64UrlDecode(authB64);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error("cle p256dh invalide");
  if (authSecret.length !== 16) throw new Error("secret auth invalide");

  const eph = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  if (asPublic.length !== 65) throw new Error("cle ephemere invalide");
  const uaCle = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaCle }, eph.privateKey, 256));

  // RFC 8291 : IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info\0" || ua_public || as_public, 32)
  const info = concatener(utf8("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(ecdhSecret, authSecret, info, 32);
  const sel = options.sel instanceof Uint8Array ? options.sel : crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(ikm, sel, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(ikm, sel, utf8("Content-Encoding: nonce\0"), 12);

  const cle = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const enClair = concatener(clair, new Uint8Array([2]));
  const chiffre = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, tagLength: 128 }, cle, enClair,
  ));

  const entete = new Uint8Array(21);
  entete.set(sel, 0);
  const rs = 4096;
  entete[16] = (rs >>> 24) & 255;
  entete[17] = (rs >>> 16) & 255;
  entete[18] = (rs >>> 8) & 255;
  entete[19] = rs & 255;
  entete[20] = asPublic.length;
  return concatener(entete, asPublic, chiffre);
}

export async function abonnementsLire(env) {
  await schemaPush(env);
  const r = await env.DB.prepare("SELECT endpoint, p256dh, auth, libelle, cree FROM push_abonnements ORDER BY cree ASC").all();
  return r.results || [];
}

export async function abonnementsCompter(env) {
  await schemaPush(env);
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM push_abonnements").first();
  return Number(r && r.n) || 0;
}

export async function abonnementAjouter(env, abonnement, libelle) {
  await schemaPush(env);
  const endpoint = String((abonnement && abonnement.endpoint) || "").trim();
  const p256dh = String((abonnement && abonnement.keys && abonnement.keys.p256dh) || "").trim();
  const auth = String((abonnement && abonnement.keys && abonnement.keys.auth) || "").trim();
  if (!/^https:\/\/[^\s]{8,900}$/.test(endpoint)) throw new Error("adresse d'abonnement invalide");
  if (base64UrlDecode(p256dh).length !== 65) throw new Error("cle d'abonnement invalide");
  if (base64UrlDecode(auth).length !== 16) throw new Error("secret d'abonnement invalide");
  const deja = await env.DB.prepare("SELECT endpoint FROM push_abonnements WHERE endpoint = ?").bind(endpoint).first();
  if (!deja && await abonnementsCompter(env) >= 12) throw new Error("trop d'appareils abonnes (12 maximum)");
  const now = new Date().toISOString();
  const nom = String(libelle || "").replace(/\s+/g, " ").trim().slice(0, 80);
  await env.DB.prepare(
    "INSERT INTO push_abonnements (endpoint, p256dh, auth, libelle, cree, maj) VALUES (?, ?, ?, ?, ?, ?) "
    + "ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, libelle = excluded.libelle, maj = excluded.maj",
  ).bind(endpoint, p256dh, auth, nom, now, now).run();
  return await abonnementsCompter(env);
}

export async function abonnementSupprimer(env, endpoint) {
  await schemaPush(env);
  const e = String(endpoint || "").trim();
  if (e) await env.DB.prepare("DELETE FROM push_abonnements WHERE endpoint = ?").bind(e).run();
  return await abonnementsCompter(env);
}

// Envoie une notification a tous les appareils abonnes. Ne leve jamais :
// renvoie { ok, envoyes, supprimes, erreurs, detail[] }.
export async function envoyerPush(env, message, options = {}) {
  const resultat = { ok: false, envoyes: 0, supprimes: 0, erreurs: 0, detail: [] };
  if (!env || !env.DB) { resultat.erreur = "pas de base"; return resultat; }
  let abonnes = [];
  try {
    await schemaPush(env);
    abonnes = await abonnementsLire(env);
  } catch (e) {
    resultat.erreur = String((e && e.message) || e).slice(0, 100);
    return resultat;
  }
  if (!abonnes.length) { resultat.ok = true; return resultat; }
  let cles;
  try {
    cles = await clesVapid(env);
  } catch (e) {
    resultat.erreur = "cles push indisponibles";
    return resultat;
  }
  const charge = {
    titre: String((message && message.titre) || "JARVIS").slice(0, 80),
    texte: String((message && message.texte) || "").slice(0, 1200),
    url: String((message && message.url) || "/").slice(0, 300),
    tag: String((message && message.tag) || "").slice(0, 60),
  };
  const contenu = utf8(JSON.stringify(charge));
  // Envoi en parallele : 12 appareils au plus, chaque appel borne a 8 s,
  // donc le cron n'est jamais bloque plus de 8 s par les push.
  await Promise.all(abonnes.map(async (a) => {
    try {
      const corps = await chiffrerPush(contenu, a.p256dh, a.auth);
      let aud = "";
      try { aud = new URL(a.endpoint).origin; } catch (e) { throw new Error("adresse invalide"); }
      const jwt = await signerVapid(cles.privee, cles.publique, aud);
      const r = await fetch(a.endpoint, {
        method: "POST",
        headers: {
          Authorization: "vapid t=" + jwt + ", k=" + cles.publique,
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: String(Number(options.ttl) || 86400),
          Urgency: String(options.urgence || "normal"),
        },
        body: corps,
        signal: AbortSignal.timeout(8000),
      });
      if (r.ok) {
        resultat.envoyes += 1;
      } else if (r.status === 404 || r.status === 410) {
        await abonnementSupprimer(env, a.endpoint);
        resultat.supprimes += 1;
      } else {
        resultat.erreurs += 1;
        if (resultat.detail.length < 6) resultat.detail.push("HTTP " + r.status);
      }
    } catch (e) {
      resultat.erreurs += 1;
      if (resultat.detail.length < 6) resultat.detail.push(String((e && e.message) || e).slice(0, 80));
    }
  }));
  resultat.ok = resultat.envoyes > 0 || resultat.erreurs === 0;
  return resultat;
}
