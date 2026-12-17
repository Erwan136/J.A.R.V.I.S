/* JARVIS — presence multi-canaux et continuite.
   Chaque appareil (telephone, PC, Telegram, push) signale qu'il est la.
   JARVIS choisit alors le meilleur canal pour joindre Monsieur : la voix
   quand il a ses ecouteurs, le PC quand il est allume, l'application si elle
   est ouverte, sinon Telegram ou une notification push. Le fil partage et la
   mission en cours permettent de reprendre la conversation sur un autre
   appareil (« continue sur mon PC »). */

const TTL_PRESENCE_MS = 120000;
const CANAUX = ["voix", "pc", "app", "push", "telegram"];

const schemasFaits = new WeakSet();

async function dbRun(env, sql, ...args) {
  const st = env.DB.prepare(sql);
  return args.length ? await st.bind(...args).run() : await st.run();
}

async function dbAll(env, sql, ...args) {
  try {
    const st = env.DB.prepare(sql);
    const r = args.length ? await st.bind(...args).all() : await st.all();
    return (r && r.results) || [];
  } catch (e) {
    return [];
  }
}

async function dbFirst(env, sql, ...args) {
  try {
    const st = env.DB.prepare(sql);
    return args.length ? await st.bind(...args).first() : await st.first();
  } catch (e) {
    return null;
  }
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function texte(v, max) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max || 500);
}

function drapeau(v) {
  if (typeof v === "string") return /^(1|true|oui|on|yes)$/i.test(v.trim()) ? 1 : 0;
  return v ? 1 : 0;
}

function detailsObjet(brut) {
  if (brut && typeof brut === "object") return brut;
  const s = String(brut || "").trim();
  if (!s) return {};
  try {
    const o = JSON.parse(s);
    return o && typeof o === "object" ? o : { note: s };
  } catch (e) {
    return { note: s };
  }
}

export async function schemaPresence(env) {
  if (!env || !env.DB) throw new Error("base absente");
  if (schemasFaits.has(env.DB)) return;
  await dbRun(env,
    "CREATE TABLE IF NOT EXISTS presence (canal TEXT PRIMARY KEY, actif INTEGER DEFAULT 1, ecouteurs INTEGER DEFAULT 0, pc_allume INTEGER DEFAULT 0, app_ouverte INTEGER DEFAULT 0, details TEXT DEFAULT '', maj TEXT)");
  schemasFaits.add(env.DB);
}

function normaliserPresence(r) {
  if (!r) return null;
  return {
    canal: String(r.canal || ""),
    actif: !!Number(r.actif),
    ecouteurs: !!Number(r.ecouteurs),
    pc_allume: !!Number(r.pc_allume),
    app_ouverte: !!Number(r.app_ouverte),
    details: detailsObjet(r.details),
    maj: String(r.maj || ""),
  };
}

export async function enregistrerPresence(env, o = {}) {
  await schemaPresence(env);
  const canal = texte(o.canal, 40).toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (!canal) return { ok: false, erreur: "canal manquant" };
  const maintenant = new Date().toISOString();
  const details = typeof o.details === "string" ? o.details.slice(0, 1000) : JSON.stringify(o.details || {}).slice(0, 1000);
  await dbRun(env,
    "INSERT INTO presence (canal, actif, ecouteurs, pc_allume, app_ouverte, details, maj) VALUES (?, ?, ?, ?, ?, ?, ?) "
    + "ON CONFLICT(canal) DO UPDATE SET actif = excluded.actif, ecouteurs = excluded.ecouteurs, pc_allume = excluded.pc_allume, app_ouverte = excluded.app_ouverte, details = excluded.details, maj = excluded.maj",
    canal, drapeau(o.actif == null ? 1 : o.actif), drapeau(o.ecouteurs), drapeau(o.pc_allume), drapeau(o.app_ouverte), details, maintenant);
  return { ok: true, canal, maj: maintenant };
}

export async function lirePresence(env) {
  await schemaPresence(env);
  const rows = await dbAll(env, "SELECT * FROM presence ORDER BY canal");
  return rows.map(normaliserPresence).filter(Boolean);
}

export function presenceActive(row, maintenant = Date.now(), ttlMs = TTL_PRESENCE_MS) {
  if (!row || !row.actif) return false;
  const t = Date.parse(String(row.maj || ""));
  if (!Number.isFinite(t)) return false;
  const age = maintenant - t;
  return age <= ttlMs && age >= -60000;
}

export function lienProfond(canal, vue = "", params = {}) {
  const morceaux = [];
  const ajouter = (cle, val) => {
    if (val == null || val === "") return;
    morceaux.push(encodeURIComponent(cle) + "=" + encodeURIComponent(String(val)));
  };
  ajouter("canal", canal || "app");
  ajouter("vue", vue);
  for (const cle of Object.keys(params || {})) {
    if (cle === "canal" || cle === "vue") continue;
    ajouter(cle, params[cle]);
  }
  return "/?" + morceaux.join("&");
}

export function choisirCanal(presences, o = {}) {
  const liste = Array.isArray(presences) ? presences : (presences && typeof presences === "object" ? Object.values(presences) : []);
  const maintenant = Number.isFinite(Number(o.maintenant)) ? Number(o.maintenant) : Date.now();
  const actives = liste.filter((p) => presenceActive(p, maintenant));
  const urgence = Number(o.urgence) || 0;
  const resultat = (canal, raison, secours) => ({
    canal,
    raison,
    secours,
    lien: lienProfond(canal),
  });
  if (actives.some((p) => p.ecouteurs)) return resultat("voix", "écouteurs actifs", ["app", "push"]);
  if (urgence >= 80) return resultat("push", "urgence élevée", ["telegram"]);
  if (actives.some((p) => p.pc_allume)) return resultat("pc", "PC allumé", ["push"]);
  if (actives.some((p) => p.app_ouverte)) return resultat("app", "application ouverte", ["push"]);
  return resultat("telegram", "aucun appareil actif", ["push"]);
}

export async function reprendreContexte(env, o = {}) {
  const canal = texte(o.canal, 40) || "telephone";
  const lignes = await dbAll(env,
    "SELECT role, texte, cree FROM fil WHERE canal NOT LIKE 'chat:%' AND canal NOT LIKE 'revisions%' ORDER BY id DESC LIMIT ?", 12);
  const dernieres = lignes.slice().reverse().map((m) => ({
    role: String(m.role || ""),
    texte: String(m.texte || ""),
    cree: String(m.cree || ""),
  }));
  const mission = await dbFirst(env,
    "SELECT id, but, statut, maj FROM missions WHERE statut <> 'fini' AND (erreur IS NULL OR erreur = '') ORDER BY maj DESC LIMIT 1");
  const missionActive = mission
    ? { id: String(mission.id || ""), but: String(mission.but || ""), statut: String(mission.statut || "") }
    : null;
  let resume = "Aucun échange récent.";
  if (dernieres.length) {
    // La derniere demande de Monsieur est plus utile a reprendre que la
    // derniere reponse de JARVIS.
    const dernier = dernieres.slice().reverse().find((m) => m.role === "user") || dernieres[dernieres.length - 1];
    const extrait = texte(dernier.texte, 160);
    resume = "Dernier échange : « " + extrait + (String(dernier.texte || "").length > 160 ? "…" : "") + " ».";
  }
  if (missionActive) {
    resume += (resume === "Aucun échange récent." ? "" : " ") + "Mission en cours : " + texte(missionActive.but, 120) + ".";
  }
  return { ok: true, canal, dernieres, missionActive, resume };
}

export async function gererRoutesPresence(request, env, url) {
  const chemin = url.pathname;
  if (!["/presence", "/presence/choisir", "/presence/reprendre", "/liens/profonds"].includes(chemin)) return null;
  try {
    if (chemin === "/presence") {
      if (request.method === "GET") {
        return json({ ok: true, presences: await lirePresence(env), maintenant: new Date().toISOString() });
      }
      if (request.method === "POST") {
        const b = await request.json().catch(() => ({}));
        const r = await enregistrerPresence(env, b);
        return json(r, r.ok ? 200 : 400);
      }
      return json({ erreur: "méthode inconnue" }, 405);
    }
    if (chemin === "/presence/choisir") {
      if (request.method !== "POST") return json({ erreur: "méthode inconnue" }, 405);
      const b = await request.json().catch(() => ({}));
      const presences = await lirePresence(env);
      const choix = choisirCanal(presences, { urgence: b.urgence, message: b.message, maintenant: b.maintenant });
      return json({ ok: true, ...choix });
    }
    if (chemin === "/presence/reprendre") {
      if (request.method !== "POST") return json({ erreur: "méthode inconnue" }, 405);
      const b = await request.json().catch(() => ({}));
      return json(await reprendreContexte(env, { canal: b.canal }));
    }
    if (chemin === "/liens/profonds") {
      if (request.method !== "GET") return json({ erreur: "méthode inconnue" }, 405);
      const vue = url.searchParams.get("vue") || "";
      const liens = {};
      for (const c of CANAUX) liens[c] = lienProfond(c, vue);
      return json({ ok: true, liens });
    }
    return null;
  } catch (e) {
    return json({ erreur: String((e && e.message) || e) }, 502);
  }
}
