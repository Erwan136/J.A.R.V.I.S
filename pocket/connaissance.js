/* JARVIS — connaissance personnelle et documents (P1.6).
   Indexe les documents de Monsieur (cours, notes, projets, archive Gemini)
   dans D1 : recherche par mots-clés (FTS5) et, si un modèle d'embedding est
   fourni, par vecteurs. Les réponses peuvent citer la source. Un petit graphe
   de connaissances relie personnes, lieux, matières et projets. */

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

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function sansAccents(s) {
  return String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function echapperRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* Mots vides : jamais utiles pour chercher. */
const MOTS_VIDES = new Set([
  "alors", "aucun", "aucune", "autre", "autres", "avant", "avec", "avoir", "aussi",
  "beaucoup", "bien", "cela", "ceci", "celui", "celle", "ceux", "celles", "chaque",
  "chez", "comme", "comment", "dans", "depuis", "des", "dont", "donc", "elle", "elles",
  "entre", "encore", "est", "etaient", "etait", "etre", "fait", "faire", "falloir",
  "leur", "leurs", "lors", "mais", "meme", "memes", "moins", "monde", "notre", "nous",
  "parce", "pendant", "plus", "plusieurs", "pour", "pourquoi", "quand", "quelque",
  "quelques", "quoi", "sans", "selon", "sera", "seront", "sous", "sont", "sur", "tout",
  "tous", "toute", "toutes", "tres", "vers", "votre", "vous", "chez", "dune", "dun",
  "cette", "cet", "ces", "ton", "tes", "son", "ses", "mes", "mais", "elle", "ils",
  "avez", "aussi", "alors", "apres", "avant", "aujourd", "hui", "hier", "demain",
  "monsieur", "madame", "jarvis", "peux", "veux", "fais", "dis", "moi", "toi", "lui",
]);

const LIEUX_CONNUS = [
  "Lancieux", "Saint-Briac", "Saint-Briac-sur-Mer", "Dinard", "Saint-Malo",
  "Saint-Cast-le-Guildo", "Ploubalay", "Beaussais-sur-Mer", "La Richardais",
  "Rance", "Bretagne", "Ille-et-Vilaine", "Côtes-d'Armor",
];

const MATIERES_CONNUES = [
  "Mathématiques", "Français", "Histoire", "Géographie", "Anglais", "Espagnol",
  "Physique", "Chimie", "SVT", "Sciences de la vie et de la Terre", "Philosophie",
  "NSI", "Technologie", "EPS", "Musique", "Arts plastiques", "SES",
];

const MOTS_CAPITAUX_VIDES = new Set([
  "je", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "le", "la", "les",
  "un", "une", "des", "du", "de", "au", "aux", "mon", "ma", "mes", "ton", "ta", "tes",
  "son", "sa", "ses", "ce", "cet", "cette", "ces", "bonjour", "salut", "merci", "oui",
  "non", "papa", "maman", "hier", "aujourd", "demain", "quand", "comment", "pourquoi",
  "jarvis", "monsieur", "madame", "mais", "donc", "car", "puis", "alors", "bien",
]);

export async function schemaConnaissance(env) {
  if (!env || !env.DB) return;
  if (schemasFaits.has(env.DB)) return;
  await dbRun(env, "CREATE TABLE IF NOT EXISTS connaissances (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT DEFAULT '', titre TEXT DEFAULT '', extrait TEXT DEFAULT '', texte TEXT DEFAULT '', embedding TEXT DEFAULT '', date TEXT DEFAULT '', cree TEXT DEFAULT '')");
  try {
    await dbRun(env, "CREATE VIRTUAL TABLE IF NOT EXISTS connaissances_fts USING fts5(id UNINDEXED, titre, source, texte, tokenize='unicode61 remove_diacritics 2')");
  } catch (e) {
    /* FTS5 indisponible : la recherche retombe sur LIKE. */
  }
  await dbRun(env, "CREATE TABLE IF NOT EXISTS graphe_entites (id INTEGER PRIMARY KEY AUTOINCREMENT, nom TEXT UNIQUE, type TEXT DEFAULT 'inconnu', mentions INTEGER DEFAULT 1)");
  await dbRun(env, "CREATE TABLE IF NOT EXISTS graphe_liens (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT, cible TEXT, relation TEXT DEFAULT 'cooccurrence', poids INTEGER DEFAULT 1, UNIQUE(source, cible, relation))");
  schemasFaits.add(env.DB);
}

/* Découpe un texte en morceaux d'au plus `max` caractères, de préférence
   entre deux phrases. */
export function decouperEnChunks(texte, max) {
  const limite = Math.max(120, Number(max) || 900);
  const propre = String(texte == null ? "" : texte).replace(/\r/g, "").replace(/[ \t]+/g, " ").trim();
  if (!propre) return [];
  const phrases = propre.split(/(?<=[.!?…])\s+|\n+/).map((p) => p.trim()).filter(Boolean);
  const morceaux = [];
  let courant = "";
  const pousser = () => {
    if (courant.trim()) morceaux.push(courant.trim());
    courant = "";
  };
  for (const phrase of phrases) {
    if (phrase.length > limite) {
      pousser();
      let reste = phrase;
      while (reste.length > limite) {
        let coupe = reste.lastIndexOf(" ", limite);
        if (coupe < limite * 0.4) coupe = limite;
        morceaux.push(reste.slice(0, coupe).trim());
        reste = reste.slice(coupe).trim();
      }
      if (reste) courant = reste;
    } else if (!courant) {
      courant = phrase;
    } else if (courant.length + 1 + phrase.length <= limite) {
      courant += " " + phrase;
    } else {
      pousser();
      courant = phrase;
    }
  }
  pousser();
  return morceaux.filter(Boolean);
}

/* Mots utiles (4 lettres et plus, sans accents), sans doublon. */
export function extraireMotsCles(texte) {
  const mots = sansAccents(String(texte == null ? "" : texte).toLowerCase()).match(/[a-z0-9]{4,}/g) || [];
  const vus = new Set();
  const res = [];
  for (const mot of mots) {
    if (MOTS_VIDES.has(mot) || /^\d+$/.test(mot) || vus.has(mot)) continue;
    vus.add(mot);
    res.push(mot);
  }
  return res;
}

function contientNom(sn, nom) {
  const n = sansAccents(nom).toLowerCase();
  if (!n) return false;
  return new RegExp("(^|[^a-z0-9])" + echapperRegex(n) + "($|[^a-z0-9])").test(sn);
}

/* Repérage simple et prudent des entités : lieux connus, matières, et suites
   de mots capitalisés (personnes ou projets) à l'intérieur d'une phrase. */
export function entitesDe(texte) {
  const map = new Map();
  const ajouter = (nom, type) => {
    const propre = String(nom || "").replace(/\s+/g, " ").trim();
    const cle = sansAccents(propre).toLowerCase();
    if (!cle || map.has(cle)) return;
    map.set(cle, { nom: propre, type });
  };
  const phrases = String(texte == null ? "" : texte)
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?…])\s+/)
    .filter(Boolean);
  for (const phrase of phrases) {
    const sn = sansAccents(phrase).toLowerCase();
    for (const lieu of LIEUX_CONNUS) {
      if (contientNom(sn, lieu)) ajouter(lieu, "lieu");
    }
    for (const matiere of MATIERES_CONNUES) {
      if (contientNom(sn, matiere)) ajouter(matiere, "matiere");
    }
    const re = /[A-ZÀ-ÖØ-Þ][A-Za-zÀ-ÖØ-öø-ÿ'’-]+/g;
    const trouves = [];
    let m;
    while ((m = re.exec(phrase))) trouves.push({ mot: m[0], debut: m.index, fin: m.index + m[0].length });
    const debutPhrase = phrase.search(/\S/);
    let i = 0;
    while (i < trouves.length) {
      let j = i;
      while (j + 1 < trouves.length) {
        const entre = phrase.slice(trouves[j].fin, trouves[j + 1].debut);
        if (!/^[\s'’-]{1,2}$/.test(entre)) break;
        j += 1;
      }
      const nom = phrase.slice(trouves[i].debut, trouves[j].fin).replace(/\s+/g, " ").trim();
      const snNom = sansAccents(nom).toLowerCase();
      const motsNom = snNom.split(/\s+/);
      const vide = motsNom.length === 1 && MOTS_CAPITAUX_VIDES.has(motsNom[0]);
      const dejaConnu = LIEUX_CONNUS.some((l) => sansAccents(l).toLowerCase() === snNom)
        || MATIERES_CONNUES.some((x) => sansAccents(x).toLowerCase() === snNom);
      const enTete = trouves[i].debut === debutPhrase;
      if (!vide && !dejaConnu && !(enTete && j === i)) {
        const avant = phrase.slice(Math.max(0, trouves[i].debut - 24), trouves[i].debut);
        let type = "personne";
        if (/\bprojet\s*:?\s*$/i.test(avant)) type = "projet";
        else if (/\b(?:à|a|de|vers|depuis|chez|sur)\s*$/i.test(avant)) type = "lieu";
        else if (motsNom.length >= 3) type = "projet";
        ajouter(nom, type);
      }
      i = j + 1;
    }
  }
  return [...map.values()].slice(0, 30);
}

export function cosinus(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return 0;
  let produit = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = Number(a[i]) || 0;
    const y = Number(b[i]) || 0;
    produit += x * y;
    na += x * x;
    nb += y * y;
  }
  if (!na || !nb) return 0;
  return produit / (Math.sqrt(na) * Math.sqrt(nb));
}

export function motDansTexte(mot, texte) {
  const m = sansAccents(String(mot == null ? "" : mot)).toLowerCase().trim();
  if (!m) return false;
  const t = sansAccents(String(texte == null ? "" : texte)).toLowerCase();
  return new RegExp("(^|[^a-z0-9])" + echapperRegex(m)).test(t);
}

/* Indexe un document : découpe, stocke, met à jour FTS et le graphe. */
export async function indexerDocument(env, doc, deps) {
  const o = doc || {};
  const d = deps || {};
  if (!env || !env.DB) return { ok: false, erreur: "base absente" };
  await schemaConnaissance(env);
  const texte = String(o.texte == null ? "" : o.texte).trim().slice(0, 200000);
  if (!texte) return { ok: false, erreur: "texte vide" };
  const source = String(o.source || "document").slice(0, 120);
  const titre = String(o.titre || "").slice(0, 200) || source;
  const morceaux = decouperEnChunks(texte);
  const cree = new Date().toISOString();
  const date = String(o.date || cree.slice(0, 10));
  const entitesTotal = new Set();
  let chunks = 0;
  for (const morceau of morceaux) {
    const extrait = morceau.replace(/\s+/g, " ").slice(0, 200);
    let vecteur = "";
    if (typeof d.embedding === "function") {
      try {
        const v = await d.embedding(morceau.slice(0, 4000));
        if (Array.isArray(v) && v.length) vecteur = JSON.stringify(v.map(Number));
      } catch (e) { /* embedding facultatif */ }
    }
    let id = 0;
    try {
      const r = await dbRun(env, "INSERT INTO connaissances (source, titre, extrait, texte, embedding, date, cree) VALUES (?, ?, ?, ?, ?, ?, ?)", source, titre, extrait, morceau, vecteur, date, cree);
      id = Number((r && r.meta && r.meta.last_row_id) || 0);
    } catch (e) {
      continue;
    }
    chunks += 1;
    if (id) {
      try {
        await dbRun(env, "INSERT INTO connaissances_fts (id, titre, source, texte) VALUES (?, ?, ?, ?)", id, titre, source, morceau);
      } catch (e) { /* FTS indisponible */ }
    }
    const entites = entitesDe(morceau);
    for (const e of entites) {
      entitesTotal.add(e.nom);
      try {
        await dbRun(env, "INSERT INTO graphe_entites (nom, type, mentions) VALUES (?, ?, 1) ON CONFLICT(nom) DO UPDATE SET mentions = mentions + 1, type = excluded.type", e.nom, e.type);
      } catch (err) { /* graphe facultatif */ }
    }
    const noms = [...new Set(entites.map((e) => e.nom))].sort();
    const limite = Math.min(noms.length, 10);
    for (let i = 0; i < limite; i += 1) {
      for (let j = i + 1; j < limite; j += 1) {
        try {
          await dbRun(env, "INSERT INTO graphe_liens (source, cible, relation, poids) VALUES (?, ?, 'cooccurrence', 1) ON CONFLICT(source, cible, relation) DO UPDATE SET poids = poids + 1", noms[i], noms[j]);
        } catch (err) { /* lien facultatif */ }
      }
    }
  }
  return { ok: true, chunks, entites: entitesTotal.size, titre, source };
}

/* Recherche hybride : mots-clés (FTS5 puis LIKE) + vecteurs si disponibles. */
export async function rechercher(env, question, deps) {
  const d = deps || {};
  if (!env || !env.DB) return [];
  await schemaConnaissance(env);
  const q = String(question == null ? "" : question).trim();
  if (!q) return [];
  const mots = extraireMotsCles(q).slice(0, 8);
  const motsBruts = [];
  for (const m of (q.toLowerCase().match(/[a-zà-ÿ0-9]{4,}/g) || [])) {
    if (MOTS_VIDES.has(sansAccents(m)) || motsBruts.includes(m)) continue;
    motsBruts.push(m);
  }
  const docs = new Map();
  const charger = async (id) => {
    if (docs.has(id)) return docs.get(id);
    const doc = await dbFirst(env, "SELECT id, source, titre, extrait, texte, embedding FROM connaissances WHERE id = ?", id);
    if (doc) docs.set(Number(doc.id), doc);
    return doc;
  };
  let idsMots = [];
  if (mots.length) {
    try {
      const requete = mots.map((m) => '"' + m.replace(/"/g, "") + '"').join(" OR ");
      const lignes = await dbAll(env, "SELECT id FROM connaissances_fts WHERE connaissances_fts MATCH ? LIMIT 30", requete);
      idsMots = lignes.map((l) => Number(l.id)).filter(Boolean);
    } catch (e) {
      idsMots = [];
    }
    if (!idsMots.length) {
      const liste = motsBruts.length ? motsBruts : mots;
      if (liste.length) {
        const clauses = liste.map(() => "(texte LIKE ? OR titre LIKE ? OR source LIKE ?)").join(" OR ");
        const params = [];
        for (const m of liste) {
          const p = "%" + m + "%";
          params.push(p, p, p);
        }
        try {
          const lignes = await dbAll(env, "SELECT id FROM connaissances WHERE " + clauses + " ORDER BY id DESC LIMIT 40", ...params);
          idsMots = lignes.map((l) => Number(l.id)).filter(Boolean);
        } catch (e) {
          idsMots = [];
        }
      }
    }
  }
  const scoreMots = new Map();
  for (const id of idsMots) {
    const doc = await charger(id);
    if (!doc) continue;
    const texteNorm = sansAccents((doc.titre || "") + " " + (doc.texte || "")).toLowerCase();
    let presents = 0;
    for (const m of mots) if (motDansTexte(m, texteNorm)) presents += 1;
    const base = mots.length ? presents / mots.length : 0;
    const bonusTitre = mots.some((m) => motDansTexte(m, sansAccents(doc.titre || "").toLowerCase())) ? 0.1 : 0;
    scoreMots.set(Number(id), Math.min(1, base + bonusTitre));
  }
  const scoreVec = new Map();
  if (typeof d.embedding === "function") {
    let vq = null;
    try {
      vq = await d.embedding(q.slice(0, 4000));
    } catch (e) {
      vq = null;
    }
    if (Array.isArray(vq) && vq.length) {
      const lignes = await dbAll(env, "SELECT id, embedding FROM connaissances WHERE embedding IS NOT NULL AND embedding != '' ORDER BY id DESC LIMIT 200");
      for (const l of lignes) {
        let v = null;
        try {
          v = JSON.parse(l.embedding);
        } catch (e) {
          continue;
        }
        if (!Array.isArray(v) || !v.length) continue;
        const c = cosinus(vq, v);
        if (c > 0) {
          scoreVec.set(Number(l.id), Math.max(0, Math.min(1, c)));
          await charger(Number(l.id));
        }
      }
    }
  }
  const tous = new Set([...scoreMots.keys(), ...scoreVec.keys()]);
  const resultats = [];
  for (const id of tous) {
    const doc = docs.get(id);
    if (!doc) continue;
    const sm = scoreMots.get(id) || 0;
    const sv = scoreVec.get(id) || 0;
    const aMots = scoreMots.has(id) && sm > 0;
    const aVec = scoreVec.has(id) && sv > 0;
    let score = 0;
    let origine = "mots";
    if (aMots && aVec) {
      score = 0.6 * sm + 0.4 * sv;
      origine = "hybride";
    } else if (aMots) {
      score = sm;
      origine = "mots";
    } else if (aVec) {
      score = sv;
      origine = "vecteurs";
    } else {
      continue;
    }
    resultats.push({
      id: Number(doc.id),
      source: String(doc.source || ""),
      titre: String(doc.titre || ""),
      extrait: String(doc.extrait || String(doc.texte || "").slice(0, 200)),
      score: Math.round(score * 1000) / 1000,
      origine,
    });
  }
  resultats.sort((a, b) => b.score - a.score || b.id - a.id);
  return resultats.slice(0, 6);
}

export function formaterSources(resultats) {
  const liste = Array.isArray(resultats) ? resultats.slice(0, 4) : [];
  if (!liste.length) return "";
  return "Sources : " + liste.map((r, i) => {
    const titre = String((r && r.titre) || "Document").trim();
    const source = String((r && r.source) || "").trim();
    return (i + 1) + ". " + titre + (source ? " (" + source + ")" : "");
  }).join(" ; ");
}

/* Édition d'un Google Docs / Sheets par le PC de Monsieur. Sans PC connecté,
   on le dit clairement plutôt que de prétendre avoir modifié le document. */
export async function editerGoogle(env, demande, deps) {
  const o = demande || {};
  const d = deps || {};
  const type = String(o.type || "").toLowerCase();
  if (type !== "doc" && type !== "sheet" && type !== "docs" && type !== "sheets") {
    return { ok: false, erreur: "type attendu : doc ou sheet" };
  }
  const id = String(o.id || "").trim();
  if (!id) return { ok: false, erreur: "identifiant du document manquant" };
  const action = {
    action: "google_editer",
    type: type === "docs" ? "doc" : (type === "sheets" ? "sheet" : type),
    id,
    operation: String(o.operation || "remplacer").slice(0, 40),
    contenu: String(o.contenu == null ? "" : o.contenu).slice(0, 100000),
  };
  if (typeof d.envoyerActionPC === "function") {
    try {
      const r = await d.envoyerActionPC(action);
      return r && typeof r === "object" ? r : { ok: true, envoye: true };
    } catch (e) {
      return { ok: false, erreur: "PC injoignable : " + String((e && e.message) || e) };
    }
  }
  return { ok: false, erreur: "PC hors ligne : édite le document depuis le PC" };
}

/* Routes HTTP (la porte d'entrée et le mot de passe sont gérés par worker.js). */
export async function gererRoutesConnaissance(request, env, url) {
  const chemin = url.pathname;
  const method = request.method;
  const connu = chemin === "/connaissance" || chemin === "/connaissance/ajouter"
    || chemin === "/connaissance/rechercher" || chemin === "/connaissance/supprimer"
    || chemin === "/graphe" || chemin === "/connaissance/google";
  if (!connu) return null;
  if (!env || !env.DB) return json({ erreur: "base absente" }, 500);
  try {
    await schemaConnaissance(env);
  } catch (e) { /* la suite essaiera quand même */ }

  if (chemin === "/connaissance" && method === "GET") {
    const documents = await dbAll(env, "SELECT id, source, titre, extrait, date, cree FROM connaissances ORDER BY id DESC LIMIT 100");
    return json({ ok: true, documents });
  }
  if (chemin === "/connaissance" && method === "DELETE") {
    const id = Number(url.searchParams.get("id") || 0);
    if (!id) return json({ ok: false, erreur: "identifiant manquant" }, 400);
    try {
      await dbRun(env, "DELETE FROM connaissances WHERE id = ?", id);
      await dbRun(env, "DELETE FROM connaissances_fts WHERE id = ?", id);
    } catch (e) {
      return json({ ok: false, erreur: String((e && e.message) || e) }, 502);
    }
    return json({ ok: true, supprime: id });
  }
  if (chemin === "/connaissance/ajouter" && method === "POST") {
    const b = await request.json().catch(() => ({}));
    const texte = String(b.texte == null ? "" : b.texte).trim();
    if (!texte) return json({ ok: false, erreur: "texte vide" }, 400);
    if (texte.length > 200000) return json({ ok: false, erreur: "document trop long (200 000 caractères max)" }, 400);
    const r = await indexerDocument(env, { source: b.source, titre: b.titre, texte, date: b.date });
    return json(r, r.ok ? 200 : 502);
  }
  if (chemin === "/connaissance/rechercher" && (method === "GET" || method === "POST")) {
    let question = url.searchParams.get("q") || "";
    if (!question && method === "POST") {
      const b = await request.json().catch(() => ({}));
      question = String(b.question || b.q || b.texte || "");
    }
    if (!String(question).trim()) return json({ ok: false, erreur: "question vide" }, 400);
    const resultats = await rechercher(env, question);
    return json({ ok: true, resultats, sources: formaterSources(resultats) });
  }
  if (chemin === "/connaissance/supprimer" && method === "POST") {
    const b = await request.json().catch(() => ({}));
    const id = Number(b.id || 0);
    if (!id) return json({ ok: false, erreur: "identifiant manquant" }, 400);
    try {
      await dbRun(env, "DELETE FROM connaissances WHERE id = ?", id);
      await dbRun(env, "DELETE FROM connaissances_fts WHERE id = ?", id);
    } catch (e) {
      return json({ ok: false, erreur: String((e && e.message) || e) }, 502);
    }
    return json({ ok: true, supprime: id });
  }
  if (chemin === "/graphe" && method === "GET") {
    const entites = await dbAll(env, "SELECT id, nom, type, mentions FROM graphe_entites ORDER BY mentions DESC, nom ASC LIMIT 80");
    const liens = await dbAll(env, "SELECT id, source, cible, relation, poids FROM graphe_liens ORDER BY poids DESC LIMIT 120");
    return json({ ok: true, entites, liens });
  }
  if (chemin === "/connaissance/google" && method === "POST") {
    const b = await request.json().catch(() => ({}));
    const r = await editerGoogle(env, b);
    return json(r, r.ok ? 200 : 503);
  }
  if (chemin === "/connaissance" && method !== "GET") return json({ erreur: "méthode inconnue" }, 405);
  if (chemin === "/connaissance/ajouter" && method !== "POST") return json({ erreur: "méthode inconnue" }, 405);
  if (chemin === "/connaissance/rechercher" && method !== "GET" && method !== "POST") return json({ erreur: "méthode inconnue" }, 405);
  if (chemin === "/connaissance/supprimer" && method !== "POST") return json({ erreur: "méthode inconnue" }, 405);
  if (chemin === "/graphe" && method !== "GET") return json({ erreur: "méthode inconnue" }, 405);
  if (chemin === "/connaissance/google" && method !== "POST") return json({ erreur: "méthode inconnue" }, 405);
  return null;
}
