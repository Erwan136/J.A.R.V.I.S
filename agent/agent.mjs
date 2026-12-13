import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { boucleCodebuff } from "./codebuff.mjs";
import { interfaceReliee } from "./garde.mjs";

const ROOT = process.env.AGENT_ROOT ? path.resolve(process.env.AGENT_ROOT) : path.resolve(import.meta.dirname, "..");
const POCKET = path.join(ROOT, "pocket");
const SITE = (process.env.JARVIS_SITE || "https://jarvis-de-poche.erwanprevost9.workers.dev").replace(/\/+$/, "");
const CLE = (process.env.JARVIS_CLE || "").trim();
// Plusieurs cles Gemini : l'agent bascule de l'une a l'autre des qu'une cle
// repond 429. Liste separee par des virgules, ou cles numerotees.
function nettoyerCle(c) {
  return String(c || "").trim()
    .replace(/^Bearer\s+/i, "")
    .replace(/^["'\s]+|["'\s]+$/g, "");
}

function listeClesGemini() {
  const brut = [process.env.GEMINI_API_KEYS, process.env.GEMINI_API_KEY_AGENT,
    process.env.GEMINI_API_KEY_2, process.env.GEMINI_API_KEY]
    .filter(Boolean).join(",");
  const vues = new Set();
  const cles = brut.split(/[\s,;]+/).map(nettoyerCle)
    .filter((c) => c && !vues.has(c) && (vues.add(c), true));
  // Une cle AI Studio commence par AIza : on l'essaie avant un jeton d'un autre type.
  return cles.sort((a, b) => Number(b.startsWith("AIza")) - Number(a.startsWith("AIza")));
}
const CLES_GEMINI = listeClesGemini();
const clesMortes = new Set();
let indexCleGemini = 0;

function cleSuivante() {
  for (let pas = 1; pas <= CLES_GEMINI.length; pas++) {
    const i = (indexCleGemini + pas) % CLES_GEMINI.length;
    if (!clesMortes.has(CLES_GEMINI[i])) return i;
  }
  return -1;
}
const GEM_KEY = CLES_GEMINI[0] || "";
console.log("Gemini : " + CLES_GEMINI.length + " cle(s) disponible(s) pour l'agent");
if (!CLES_GEMINI.length) console.log("::warning::Aucune cle Gemini dans l'environnement : verifie les secrets GEMINI_API_KEY, _2, _3 ou GEMINI_API_KEYS");
const MODELE = (process.env.AGENT_MODEL || process.env.GEMINI_MODEL || "gemini-3.5-flash").trim();
// Le modele leger a son propre quota gratuit : quand le modele principal est
// epuise, on continue avec lui au lieu de perdre la proposition.
const MODELE_RAPIDE = (process.env.AGENT_MODEL_RAPIDE || process.env.GEMINI_MODEL_RAPIDE || "gemini-3.5-flash-lite").trim();
const MODELE_SECOURS = (process.env.GEMINI_MODEL_SECOURS || "gemini-3.5-flash-lite").trim();
const BUDGET_MS = Math.min(Math.max(Number(process.env.AGENT_BUDGET_MINUTES) || 10, 5), 20) * 60 * 1000;
const GROQ_KEY = (process.env.GROQ_API_KEY || "").trim();
// Fournisseur compatible OpenAI : Freebuff (https://freebuff.com/api/v1/paid),
// OpenRouter, etc. Active seulement si la cle ET le modele sont fournis.
const OPENAI_KEY = (process.env.OPENAI_API_KEY || "").trim();
const OPENAI_BASE = (process.env.OPENAI_BASE_URL || "https://freebuff.com/api/v1/paid").replace(/\/+$/, "");
const OPENAI_MODELE = (process.env.OPENAI_MODEL || "").trim();
const GROQ_MODELE = (process.env.GROQ_MODEL || "openai/gpt-oss-120b").trim();
const GEM_BASE = (process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
let fournisseur = GEM_KEY ? "gemini" : "groq";
const GH_TOKEN = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "").trim();
const REPO_SLUG = (process.env.GITHUB_REPOSITORY || "").trim();
const MAX_ETAPES = Math.min(Math.max(Number(process.env.AGENT_MAX_STEPS) || 24, 4), 60);
const ESPACEMENT_MS = Math.max(Number(process.env.GEMINI_ESPACEMENT_MS) || 2000, 1000);
const PAUSE_INITIALE_MS = Math.max(Number(process.env.GEMINI_PAUSE_INITIALE_MS) || 1000, 0);
let dernierAppel = 0;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// L'agent ne doit jamais voir les secrets dans son environnement.
delete process.env.JARVIS_CLE;
delete process.env.GEMINI_API_KEY;
delete process.env.GEMINI_API_KEY_AGENT;
delete process.env.GEMINI_API_KEY_2;
delete process.env.GEMINI_API_KEYS;
delete process.env.GROQ_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.GH_TOKEN;
delete process.env.GITHUB_TOKEN;

function exec(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: options.stdio || ["ignore", "pipe", "pipe"],
    ...options,
  });
}

function git(args, options) {
  return exec("git", args, options);
}

// Hash de main apres une fusion : permet au site de reconnaitre le
// deploiement exact qui contient la demande.
function commitMain() {
  try {
    git(["fetch", "origin", "main"]);
    return git(["rev-parse", "--short", "origin/main"]).trim();
  } catch (e) {
    return "";
  }
}

// fetch() de Node masque la vraie cause ("fetch failed") : on remonte le code
// reseau (ECONNRESET, ENOTFOUND, UND_ERR_CONNECT_TIMEOUT...) pour diagnostiquer.
function causeReseau(e) {
  const c = e && e.cause;
  return String((c && (c.code || c.message)) || (e && e.message) || e);
}

async function jarvis(chemin, options = {}) {
  if (!CLE) throw new Error("JARVIS_CLE manquant dans les secrets GitHub");
  let r;
  try {
    r = await fetch(SITE + chemin, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        "X-Token": CLE,
        "User-Agent": "Jarvis-Code-Agent/1.0",
        ...(options.headers || {}),
      },
    });
  } catch (e) {
    throw new Error("JARVIS injoignable (" + causeReseau(e) + ")");
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erreur || ("JARVIS HTTP " + r.status));
  return d;
}

async function signaler(id, etape, progres) {
  try {
    await jarvis("/progression?id=" + encodeURIComponent(id), {
      method: "POST",
      body: JSON.stringify({ etape, progres }),
    });
  } catch (e) { /* la progression ne doit jamais faire echouer le run */ }
}

async function annulee(id) {
  try {
    const d = await jarvis("/progression?id=" + encodeURIComponent(id));
    return !!(d && (d.annule === 1 || d.statut === "annulee"));
  } catch (e) {
    return false;
  }
}

async function ouvrirPage(args) {
  const u = String((args || {}).url || "").trim();
  if (!/^https?:\/\//i.test(u)) return "erreur : url http(s) attendue";
  const t0 = Date.now();
  try {
    const r = await fetch(u, {
      redirect: "follow",
      headers: { "User-Agent": "Jarvis-Code-Agent/1.0" },
      signal: AbortSignal.timeout(12000),
    });
    const html = await r.text();
    const titre = ((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || "").replace(/\s+/g, " ").trim();
    const texte = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return "HTTP " + r.status + " en " + (Date.now() - t0) + " ms\nTitre : " + titre.slice(0, 140)
      + "\nContenu : " + texte.slice(0, 1500);
  } catch (e) {
    return "erreur reseau : " + String((e && e.message) || e).slice(0, 200);
  }
}

// La cle Codebuff peut venir d'un secret GitHub, ou directement des secrets
// du site (route privee, jamais affichee). Sans cle cb_..., on garde Gemini.
async function cleCodebuff() {
  const envKey = String(process.env.CODEBUFF_API_KEY || "").trim();
  if (envKey.startsWith("cb_")) {
    console.log("Codebuff : cle GitHub disponible");
    return envKey;
  }
  if (!envKey) {
    console.log("Codebuff : CODEBUFF_API_KEY absent des secrets GitHub — repli");
  } else {
    console.log("Codebuff : CODEBUFF_API_KEY present mais invalide (prefixe "
      + envKey.slice(0, 3) + "…, longueur " + envKey.length + ") — repli");
  }
  try {
    const d = await jarvis("/agent-cle");
    const cle = String((d && d.cle) || "").trim();
    if (cle.startsWith("cb_")) {
      console.log("Codebuff : cle recuperee depuis JARVIS");
      return cle;
    }
    console.log("Codebuff : " + String((d && d.raison) || "aucune cle cb_... disponible") + " — repli Gemini");
  } catch (e) {
    console.log("Codebuff : cle indisponible (" + String((e && e.message) || e).slice(0, 160) + ") — repli Gemini");
  }
  return "";
}

async function propositions() {
  const d = await jarvis("/propositions");
  return d.propositions || [];
}

async function majProposition(id, statut, resume) {
  const corps = { statut };
  if (resume != null) corps.resume = String(resume).slice(0, 4000);
  return jarvis("/propositions?id=" + encodeURIComponent(id), {
    method: "POST",
    body: JSON.stringify(corps),
  });
}

function nomBranche(id) {
  return "jarvis/web-" + id;
}

function gh(args, options = {}) {
  return exec("gh", args, { ...options, env: { ...process.env, GH_TOKEN } });
}

function prExiste(branche) {
  try {
    const sortie = gh(["pr", "list", "--head", branche, "--state", "open", "--json", "url", "--jq", ".[0].url"]);
    return sortie.trim();
  } catch (e) {
    return "";
  }
}

function ouvrirPr(branche, proposition) {
  const existante = prExiste(branche);
  if (existante) return existante;
  const corps = [
    "Proposition JARVIS #" + proposition.id,
    "",
    proposition.demande || "",
    "",
    "Cette PR a été préparée automatiquement par l'agent de code. Elle ne doit être fusionnée qu'après validation de Monsieur dans JARVIS.",
  ].join("\n");
  try {
    return gh([
      "pr", "create",
      "--base", "main",
      "--head", branche,
      "--title", "JARVIS : " + String(proposition.demande || "modification").slice(0, 120),
      "--body", corps,
    ]).trim();
  } catch (e) {
    const sortie = String(e.stdout || "") + String(e.stderr || "");
    throw new Error("création de la PR impossible : " + sortie.slice(0, 500));
  }
}

function preparer(id) {
  const branche = nomBranche(id);
  git(["config", "user.name", "JARVIS Code Agent"]);
  git(["config", "user.email", "jarvis-code@users.noreply.github.com"]);
  git(["switch", "-C", branche]);
  return branche;
}

/* ---------- outils de l'agent (uniquement sous pocket/) ---------- */

function cheminAutorise(rel) {
  const brut = String(rel || "").trim();
  if (!brut) throw new Error("chemin vide");
  const normalise = brut.replace(/\\/g, "/").replace(/^\/+/, "");
  const dansAgent = normalise === "agent" || normalise.startsWith("agent/");
  const base = path.resolve(dansAgent ? ROOT : POCKET);
  const p = path.resolve(base, dansAgent && normalise === "agent" ? "." : normalise);
  if (p !== base && !p.startsWith(base + path.sep)) throw new Error("chemin interdit : " + brut);
  const morceaux = path.relative(base, p).split(path.sep).map((m) => m.toLowerCase());
  if (morceaux.some((m) => m === "node_modules" || m === "dist" || m === ".git")) throw new Error("dossier interdit : " + brut);
  const bas = path.basename(p).toLowerCase();
  if (bas === ".env" || bas.startsWith(".env.") || bas === "package-lock.json") throw new Error("fichier interdit : " + brut);
  return p;
}

function lireFichier(args) {
  const p = cheminAutorise(args.chemin);
  if (!fs.existsSync(p)) return "fichier introuvable : " + args.chemin;
  const txt = fs.readFileSync(p, "utf8");
  const lignes = txt.split("\n");
  const total = lignes.length;
  const trop = txt.length > 24000;
  const debut = Math.max(Math.floor(Number(args.debut) || 1), 1);
  const demande = Math.floor(Number(args.nombre) || 0);
  const nombre = Math.min(Math.max(demande || (trop ? 300 : total), 1), 800);
  if (!trop && !args.debut) return txt;
  if (debut > total) return "fichier de " + total + " lignes : la ligne de départ " + debut + " est hors limites";
  const fin = Math.min(debut + nombre - 1, total);
  return "[lignes " + debut + " à " + fin + " sur " + total + "]\n" + lignes.slice(debut - 1, fin).join("\n");
}

function listerDossier(args) {
  const p = cheminAutorise(args.chemin || ".");
  if (!fs.existsSync(p)) return "dossier introuvable : " + args.chemin;
  const noms = fs.readdirSync(p, { withFileTypes: true })
    .filter((e) => e.name !== "node_modules" && e.name !== "dist" && !e.name.startsWith(".env"))
    .map((e) => (e.isDirectory()
      ? e.name + "/"
      : e.name + " (" + fs.statSync(path.join(p, e.name)).size + " o, "
        + fs.readFileSync(path.join(p, e.name), "utf8").split("\n").length + " lignes)"))
    .sort();
  return noms.join("\n") || "(vide)";
}

function ecrireFichier(args) {
  const p = cheminAutorise(args.chemin);
  const txt = String(args.contenu == null ? "" : args.contenu);
  if (fs.existsSync(p)) {
    const actuel = fs.readFileSync(p, "utf8");
    if (actuel === txt) return "identique : " + args.chemin + " n'a pas changé";
    const avant = actuel.split("\n").length;
    const apres = txt.split("\n").length;
    if (avant > 40 && apres < avant * 0.6) {
      throw new Error("écriture refusée : " + args.chemin + " ferait " + apres + " lignes au lieu de " + avant
        + " (fichier probablement tronqué par la limite de réponse). Pour une modification ciblée, utilise remplacer_texte ; "
        + "n'utilise ecrire_fichier que si tu peux recopier le fichier entier sans le raccourcir.");
    }
  }
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, txt, "utf8");
  ecrit = true;
  dejaConstruit = false;
  const echec = verifierBuild();
  return "écrit : " + args.chemin + " (" + txt.length + " caractères)"
    + (echec ? "\n" + echec + "\nCorrige avant d'appeler terminer." : "\nbuild ok");
}

function remplacerTexte(args) {
  const p = cheminAutorise(args.chemin);
  if (!fs.existsSync(p)) throw new Error("fichier introuvable : " + args.chemin);
  const ancien = String(args.ancien == null ? "" : args.ancien);
  const nouveau = String(args.nouveau == null ? "" : args.nouveau);
  if (!ancien) throw new Error("le texte à remplacer est vide");
  if (ancien === nouveau) return "aucun changement : le texte à remplacer est identique au remplacement";
  const txt = fs.readFileSync(p, "utf8");
  const combien = txt.split(ancien).length - 1;
  if (!combien) throw new Error("texte introuvable dans " + args.chemin + " — recopie-le exactement depuis lire_fichier, sans les numéros de ligne");
  fs.writeFileSync(p, txt.split(ancien).join(nouveau), "utf8");
  ecrit = true;
  dejaConstruit = false;
  const echec = verifierBuild();
  return "remplacé " + combien + " fois dans " + args.chemin
    + (echec ? "\n" + echec + "\nCorrige avant d'appeler terminer." : "\nbuild ok");
}

function chercherDansCode(args) {
  const texte = String(args.texte || "").trim();
  if (!texte) return "texte vide";
  try {
    const sortie = exec("grep", [
      "-rn", "-F", "--max-count=3",
      "--exclude-dir=node_modules", "--exclude-dir=dist",
      "--", texte, "pocket", "agent",
    ]);
    return sortie.slice(0, 6000) || "aucun résultat";
  } catch (e) {
    return "aucun résultat";
  }
}

let ecrit = false;
const journal = [];

function apercu(v) {
  const s = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
  return s.length > 70 ? s.slice(0, 70) + "…" : s;
}

// Verification apres chaque ecriture, sans installer de dependances : node --check
// attrape les erreurs de syntaxe en quelques millisecondes. Si les dependances sont
// deja la (cache de la CI), on bundle en plus pour verifier les imports.
function verifierBuild() {
  try {
    for (const f of ["worker.js", "espace_serveur.js"]) {
      const p = path.join(POCKET, f);
      if (fs.existsSync(p)) exec("node", ["--check", p], { stdio: ["ignore", "pipe", "pipe"] });
    }
  } catch (e) {
    const detail = String(e.stderr || e.stdout || e.message || e).slice(-1500);
    // Un Node qui ne detecte pas encore les modules ESM refuse "export" : ce
    // n'est pas une faute de l'agent, on laisse passer.
    if (!/Unexpected token 'export'/.test(detail)) {
      return "le code contient une erreur de syntaxe : " + detail;
    }
  }
  if (!fs.existsSync(path.join(POCKET, "node_modules", "esbuild"))) return "";
  try {
    exec("npm", ["run", "build"], { cwd: POCKET, stdio: ["ignore", "pipe", "pipe"] });
    return "";
  } catch (e) {
    return "le build casse : " + String(e.stderr || e.stdout || e.message || e).slice(-1500);
  }
}

let dejaConstruit = false;

// Les tests du projet, s'il y en a un script : c'est la verification la plus
// utile, elle attrape ce que le build ne voit pas (logique, ids du HTML).
function verifierTests() {
  let scripts = {};
  try { scripts = JSON.parse(fs.readFileSync(path.join(POCKET, "package.json"), "utf8")).scripts || {}; } catch (e) { return ""; }
  if (!scripts.test) return "";
  try {
    exec("npm", ["test"], { cwd: POCKET, timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
    return "";
  } catch (e) {
    const sortie = String(e.stdout || "") + String(e.stderr || "");
    const echecs = sortie.split("\n").filter((l) => /^\s*(✖|not ok|FAIL)/.test(l)).slice(0, 8).join("\n");
    return "les tests echouent :\n" + (echecs || sortie.slice(-1500)) + "\nCorrige le code puis rappelle terminer.";
  }
}

function construire() {
  if (dejaConstruit) return "build déjà fait";
  const echec = verifierBuild();
  if (echec) return echec + "\nCorrige le code puis rappelle terminer.";
  const tests = verifierTests();
  if (tests) return tests;
  dejaConstruit = true;
  return "build ok";
}

function dossiersGit() {
  return fs.existsSync(path.join(ROOT, "agent")) ? ["pocket", "agent"] : ["pocket"];
}

function lireDiff() {
  try { git(["add", "-N", "--", ...dossiersGit()]); } catch (e) { /* rien à indexer */ }
  let d = "";
  try { d = git(["diff", "--", ...dossiersGit()]); } catch (e) { return "diff indisponible : " + String(e.message || e).slice(0, 300); }
  if (!d.trim()) return "aucune modification pour l'instant";
  return d.length > 6000 ? d.slice(0, 6000) + "\n… (diff tronqué)" : d;
}

function verifierCode() {
  dejaConstruit = false;
  const r = construire();
  return r === "build ok" ? "build ok : le code compile" : r;
}

function executerCommande(args) {
  const prog = String((args || {}).programme || "").trim();
  const liste = Array.isArray((args || {}).arguments) ? args.arguments.map(String) : [];
  const estBuild = prog === "npm" && liste[0] === "run" && ["build", "test", "lint"].includes(liste[1]);
  const estCheck = prog === "node" && liste[0] === "--check" && liste.length === 2;
  const estTest = prog === "node" && liste[0] === "--test";
  if (!estBuild && !estCheck && !estTest) {
    return "commande refusee. Seules sont autorisees : node --check <fichier>, node --test, et npm run build|test|lint.";
  }
  try {
    const sortie = exec(prog, liste, {
      cwd: POCKET,
      timeout: 180000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return (String(sortie || "").trim() || "(aucune sortie)").slice(0, 5000);
  } catch (e) {
    return ("echec : " + String(e.stdout || "") + String(e.stderr || e.message || e)).slice(0, 5000);
  }
}

async function executerOutil(nom, args) {
  const a = args || {};
  journal.push(nom + "(" + Object.keys(a).map((k) => k + "=" + apercu(a[k])).join(", ") + ")");
  if (journal.length > 60) journal.shift();
  if (nom === "lire_fichier") return lireFichier(args);
  if (nom === "lister_dossier") return listerDossier(args);
  if (nom === "ecrire_fichier" || nom === "remplacer_texte") {
    const r = nom === "ecrire_fichier" ? ecrireFichier(args) : remplacerTexte(args);
    if (!String(r).startsWith("erreur")) dejaConstruit = false;
    return r;
  }
  if (nom === "lire_diff") return lireDiff();
  if (nom === "executer") return executerCommande(args);
  if (nom === "ouvrir_page") return ouvrirPage(args);
  if (nom === "verifier") return verifierCode();
  if (nom === "chercher_dans_code") return chercherDansCode(args);
  if (nom === "terminer") {
    if (!ecrit) {
      return "aucune modification enregistrée : le fichier est resté identique. Modifie-le vraiment avec remplacer_texte, puis rappelle terminer.";
    }
    return construire();
  }
  return "outil inconnu : " + nom;
}

const OUTILS = [{
  functionDeclarations: [
    {
      name: "lister_dossier",
      description: "Liste les fichiers d'un dossier de pocket/ ou d'agent/. Chemin relatif (ex: '.', 'public', 'agent').",
      parameters: { type: "OBJECT", properties: { chemin: { type: "STRING", description: "chemin relatif" } }, required: ["chemin"] },
    },
    {
      name: "lire_fichier",
      description: "Lit un fichier de pocket/ ou d'agent/. Les gros fichiers sortent par morceaux : indique debut (numéro de ligne, à partir de 1) et nombre (300 par défaut, 800 max).",
      parameters: {
        type: "OBJECT",
        properties: {
          chemin: { type: "STRING", description: "chemin relatif à pocket/" },
          debut: { type: "NUMBER", description: "première ligne à lire" },
          nombre: { type: "NUMBER", description: "nombre de lignes à lire" },
        },
        required: ["chemin"],
      },
    },
    {
      name: "chercher_dans_code",
      description: "Cherche un texte exact dans pocket/ et agent/, et renvoie les lignes trouvées.",
      parameters: { type: "OBJECT", properties: { texte: { type: "STRING" } }, required: ["texte"] },
    },
    {
      name: "remplacer_texte",
      description: "Remplace un texte exact par un autre dans un fichier de pocket/ ou d'agent/. Outil à privilégier pour toute modification ciblée : beaucoup plus court et plus sûr que réécrire le fichier.",
      parameters: {
        type: "OBJECT",
        properties: {
          chemin: { type: "STRING", description: "chemin relatif à pocket/" },
          ancien: { type: "STRING", description: "texte exact à trouver, recopié depuis lire_fichier" },
          nouveau: { type: "STRING", description: "texte de remplacement" },
        },
        required: ["chemin", "ancien", "nouveau"],
      },
    },
    {
      name: "ecrire_fichier",
      description: "Écrit (ou remplace) un fichier de pocket/ ou d'agent/ avec le contenu complet. Réservé aux fichiers courts : pour une modification ciblée, utilise remplacer_texte.",
      parameters: {
        type: "OBJECT",
        properties: { chemin: { type: "STRING" }, contenu: { type: "STRING" } },
        required: ["chemin", "contenu"],
      },
    },
    {
      name: "executer",
      description: "Execute une commande de verification dans le depot : node --check <fichier>, node --test, ou npm run build|test|lint (dans pocket/). Sert a tester toi-meme avant de terminer.",
      parameters: {
        type: "OBJECT",
        properties: {
          programme: { type: "STRING", description: "node ou npm" },
          arguments: { type: "ARRAY", items: { type: "STRING" }, description: "arguments exacts, ex. [\"--check\", \"worker.js\"] ou [\"run\", \"build\"]" },
        },
        required: ["programme", "arguments"],
      },
    },
    {
      name: "ouvrir_page",
      description: "Ouvre une page web (http/https) et renvoie son code HTTP, son titre et son texte visible. Sert a verifier qu'une route ou une page fonctionne apres ta modification.",
      parameters: {
        type: "OBJECT",
        properties: { url: { type: "STRING", description: "adresse complete, ex. https://jarvis-de-poche-trhitj-preview.freebuff.site/health" } },
        required: ["url"],
      },
    },
    {
      name: "lire_diff",
      description: "Montre le diff exact de tes modifications dans pocket/. À appeler avant terminer pour relire ton travail.",
      parameters: { type: "OBJECT", properties: {} },
    },
    {
      name: "verifier",
      description: "Relance le build sans terminer : utile pour savoir tôt si le code casse, puis corriger.",
      parameters: { type: "OBJECT", properties: {} },
    },
    {
      name: "terminer",
      description: "À appeler quand la modification est finie. Lance le build et renvoie son résultat.",
      parameters: { type: "OBJECT", properties: { resume: { type: "STRING" } }, required: ["resume"] },
    },
  ],
}];

const CONSIGNE = [
  "Tu es l'agent de code de JARVIS. Tu modifies uniquement l'application web dans le dossier pocket/ du dépôt.",
  "Tu travailles pas à pas avec les outils fournis : lister_dossier, lire_fichier, chercher_dans_code, remplacer_texte, ecrire_fichier, terminer.",
  "",
  "Règles absolues :",
  "- N'écris que des fichiers sous pocket/ (worker.js, espace_serveur.js, public/*, package.json).",
  "- Ne touche jamais à .env, node_modules, dist, package-lock.json, ni aux scripts Python de la racine.",
  "- Ne mets jamais de secret, de clé ou de mot de passe dans le code.",
  "- Garde le style existant, en français, et ne casse aucune fonctionnalité.",
  "- Ne fais ni commit ni push : le script s'en charge après toi.",
  "- Les gros fichiers (index.html : 3 700 lignes, worker.js : 2 500 lignes) ne tiennent pas dans une réponse : lis-les par morceaux avec lire_fichier (debut, nombre), repère le texte exact avec chercher_dans_code, puis modifie-le avec remplacer_texte.",
  "Carte du code (va directement au bon endroit, ne visite pas tout) :",
  "- pocket/worker.js : le serveur (routes HTTP, /chat, /propositions, prompts, appels Gemini).",
  "- pocket/espace_serveur.js : les outils de l'espace (agenda, Drive, mails, école).",
  "- pocket/public/index.html : toute l'interface (CSS et JavaScript dans ce seul fichier) ; les fonctions d'affichage y sont (dessinerPropositions, rendre, toast, viderHistorique).",
  "- pocket/public/espace.js : l'onglet espace côté navigateur.",
  "- Si la demande vient d'une erreur affichée dans le chat, commence par chercher_dans_code le texte exact de cette erreur ; si elle décrit un bouton ou un libellé, cherche ce libellé à l'écran.",
  "- Si tu ajoutes ou modifies un appel réseau, vérifie avec chercher_dans_code que la route existe côté serveur avant de conclure.",
  "- Une demande d'onglet, de bouton, de barre ou d'interface doit modifier un fichier de pocket/public/ et être reliée aux données. Une fonction serveur ajoutée mais jamais appelée est un échec : le test doit la couvrir.",
  "- Lis toujours la partie à modifier avant de la toucher. Pour une modification ciblée, utilise remplacer_texte avec un extrait exact et court.",
  "- N'utilise ecrire_fichier que pour un fichier court que tu peux recopier intégralement. Ne réécris jamais en entier un fichier de plus de 300 lignes : ta réponse serait coupée et le build casserait.",
  "- Après chaque écriture, le build est lancé : s'il échoue, corrige tout de suite avec remplacer_texte avant d'appeler terminer.",
  "- Si la demande est dangereuse ou impossible, n'écris rien et explique-le dans terminer.",
  "- Tu dois modifier au moins un fichier : terminer sans aucune écriture est refusé et te renvoie une erreur.",
  "- Méthode pour une modification d'interface : 1) chercher_dans_code avec un mot visible à l'écran (ex. « HISTORIQUE ») ; 2) lire_fichier avec debut = ligne trouvée - 40 et nombre = 100 ; 3) remplacer_texte avec un extrait exact de 2 à 10 lignes copié depuis cette lecture ; 4) terminer.",
  "- Pour une petite retouche, va vite : une recherche, une lecture ciblée, une modification. Pour une fonctionnalité (onglet, page, mission), prévois plusieurs fichiers et relie l'écran aux données. Ne termine jamais avec du code mort.",
  "- Ne lance jamais deux fois la même recherche : le résultat est déjà dans la conversation, et une recherche identique te sera refusée.",
  "- Après trois recherches sans avoir écrit, arrête-toi de chercher : choisis l'extrait le plus plausible et modifie-le.",
  "- Si la demande est vague, prends l'interprétation la plus probable et fais la plus petite modification concrète : une proposition vide est pire qu'une modification imparfaite.",
  "- Avant terminer, vérifie que chaque nouvelle fonction ou route est appelée quelque part ; sinon, supprime-la ou relie-la.",
  "- Quand c'est fini, appelle terminer avec un résumé en une phrase. Le build est lancé automatiquement ; s'il échoue, corrige.",
  "- Tu couvres deux dossiers : pocket/ (le site, chemins comme public/index.html) et agent/ (ton propre code, chemins comme agent/agent.mjs). Le reste du depot t'est interdit.",
  "- Commence par un plan de trois lignes maximum (fichiers concernés, étapes), puis exécute-le sans le répéter.",
  "- Tu peux te tester toi-meme : executer avec node --check <fichier> pour la syntaxe, npm run build pour le bundle, npm test pour la suite de tests (elle verifie aussi que les identifiants du HTML utilises par le script existent). Ne termine jamais sans un build vert et les tests verts.",
  "- Après une modification délicate, appelle verifier pour savoir tôt si le build casse ; avant terminer, appelle lire_diff et relis ton diff.",
  "- Les noms d'outils sont exactement ceux de la liste (lister_dossier, lire_fichier, chercher_dans_code, remplacer_texte, ecrire_fichier, terminer) : ne les traduis jamais et n'en invente aucun autre.",
].join("\n");

async function appelGemini(contents, modele) {
  const choisi = modele || MODELE;
  const urlAvecCle = () => GEM_BASE + "/models/" + encodeURIComponent(choisi)
    + ":generateContent?key=" + encodeURIComponent(CLES_GEMINI[indexCleGemini] || GEM_KEY);
  const corps = {
    systemInstruction: { parts: [{ text: CONSIGNE }] },
    contents,
    tools: OUTILS,
    generationConfig: { temperature: 0.2, maxOutputTokens: 8192 },
  };
  const essaisMax = Math.max(4, CLES_GEMINI.length * 2);
  for (let essai = 0; essai < essaisMax; essai++) {
    const marge = dernierAppel + ESPACEMENT_MS - Date.now();
    if (marge > 0) await dormir(marge);
    dernierAppel = Date.now();
    let r;
    try {
      r = await fetch(urlAvecCle(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(corps),
      });
    } catch (e) {
      console.log("réseau Gemini : " + causeReseau(e) + " — nouvel essai");
      await dormir(1500 * (essai + 1));
      continue;
    }
    const d = await r.json().catch(() => ({}));
    if ((r.status === 401 || r.status === 403) && CLES_GEMINI.length > 1) {
      clesMortes.add(CLES_GEMINI[indexCleGemini]);
      const suivante = cleSuivante();
      if (suivante < 0) {
        throw new Error("aucune cle Gemini valide : les " + CLES_GEMINI.length
          + " cles fournies sont refusees (401/403). Verifie GEMINI_API_KEY, GEMINI_API_KEY_2, GEMINI_API_KEY_3"
          + " dans les secrets GitHub : une valeur vide, tronquee ou d'un autre type (jeton OAuth) suffit a ce refus.");
      }
      indexCleGemini = suivante;
      console.log("Gemini " + r.status + " — cle refusee, bascule sur la cle " + (indexCleGemini + 1) + "/" + CLES_GEMINI.length);
      continue;
    }
    if (r.status === 429 && CLES_GEMINI.length > 1) {
      const suivante = cleSuivante();
      indexCleGemini = suivante < 0 ? 0 : suivante;
      console.log("Gemini 429 — bascule sur la cle " + (indexCleGemini + 1) + "/" + CLES_GEMINI.length);
      continue;
    }
    if (r.status === 429) {
      // Respecter Retry-After quand Google le fournit, sinon attente croissante :
      // basculer tout de suite sur le modele de secours coutait cher en qualite.
      const indique = Number(r.headers.get("retry-after"));
      const pause = Number.isFinite(indique) && indique > 0
        ? Math.min(indique * 1000, 45000)
        : Math.min(2000 * Math.pow(2, essai), 30000);
      console.log("Gemini 429 — pause de " + Math.round(pause / 1000) + "s avant nouvel essai " + (essai + 2) + "/4");
      await dormir(pause);
      continue;
    }
    if (r.status === 503 || r.status === 500 || r.status === 504) {
      const pause = 1500 * (essai + 1);
      console.log("Gemini " + r.status + " (surcharge) — nouvel essai dans " + pause + " ms");
      await dormir(pause);
      continue;
    }
    if (!r.ok) throw new Error("Gemini " + r.status + " " + JSON.stringify(d).slice(0, 400));
    const cand = (d.candidates || [])[0] || {};
    return ((cand.content || {}).parts) || [];
  }
  throw new Error("Gemini 429 : quota gratuit dépassé même après plusieurs pauses.");
}

const OUTILS_OPENAI = OUTILS[0].functionDeclarations.map((f) => ({
  type: "function",
  function: {
    name: f.name,
    description: f.description,
    parameters: {
      type: "object",
      properties: Object.fromEntries(
        Object.entries(f.parameters.properties || {}).map(([k, v]) => [k, { type: String(v.type || "string").toLowerCase(), description: v.description || "" }]),
      ),
      required: f.parameters.required || [],
    },
  },
}));

// Traduit l'historique au format Gemini vers le format OpenAI (Groq).
function versOpenAI(contents) {
  const messages = [{ role: "system", content: CONSIGNE }];
  const ids = new Map();
  let n = 0;
  for (const m of contents) {
    const parts = m.parts || [];
    if (m.role === "user") {
      const reponses = parts.filter((p) => p.functionResponse);
      if (reponses.length) {
        for (const p of reponses) {
          const nom = p.functionResponse.name;
          const id = (ids.get(nom) || []).shift() || ("call_" + n++);
          messages.push({ role: "tool", tool_call_id: id, content: String(p.functionResponse.response.resultat) });
        }
      } else {
        messages.push({ role: "user", content: parts.filter((p) => typeof p.text === "string").map((p) => p.text).join("\n") });
      }
    } else if (m.role === "model") {
      const texte = parts.filter((p) => typeof p.text === "string").map((p) => p.text).join("\n");
      const appels = parts.filter((p) => p.functionCall);
      if (appels.length) {
        const tool_calls = appels.map((p) => {
          const id = "call_" + n++;
          const file = ids.get(p.functionCall.name) || [];
          file.push(id);
          ids.set(p.functionCall.name, file);
          return { id, type: "function", function: { name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args || {}) } };
        });
        messages.push({ role: "assistant", content: texte || null, tool_calls });
      } else {
        messages.push({ role: "assistant", content: texte });
      }
    }
  }
  return messages;
}

async function appelGroq(contents) {
  return appelOpenAI(contents, "https://api.groq.com/openai/v1", GROQ_KEY, GROQ_MODELE);
}

async function appelOpenAI(contents, base, cle, modele) {
  const url = base.replace(/\/+$/, "") + "/chat/completions";
  const corps = {
    model: modele,
    messages: versOpenAI(contents),
    tools: OUTILS_OPENAI,
    tool_choice: "auto",
    temperature: 0.2,
    max_tokens: 8192,
  };
  const problemes = [];
  for (let essai = 0; essai < 4; essai++) {
    const marge = dernierAppel + 2000 - Date.now();
    if (marge > 0) await dormir(marge);
    dernierAppel = Date.now();
    let r;
    try {
      r = await fetch(url, {
        method: "POST",
        headers: { Authorization: "Bearer " + cle, "Content-Type": "application/json" },
        body: JSON.stringify(corps),
      });
    } catch (e) {
      problemes.push("reseau " + causeReseau(e));
      console.log("réseau " + base + " : " + causeReseau(e) + " — nouvel essai");
      await dormir(1500 * (essai + 1));
      continue;
    }
    const d = await r.json().catch(() => ({}));
    if (r.status === 429) {
      problemes.push("429 quota");
      console.log("fournisseur 429 — pause avant nouvel essai");
      await dormir(15000 * (essai + 1));
      continue;
    }
    if (!r.ok) {
      const brut = JSON.stringify(d);
      // Le modèle invente parfois un nom d'outil (« leer_fichier ») : Groq
      // rejette alors TOUT l'appel en 400. On corrige et on relance au lieu
      // de perdre la proposition.
      if (r.status === 400 && /tool call validation failed|was not in request\.tools|tool_use_failed/i.test(brut)) {
        const mauvais = (/tool '([^']+)'/.exec(brut) || /"name":\s*"([^"]+)"/.exec(brut) || [])[1];
        problemes.push("400 outil inconnu" + (mauvais ? " " + mauvais : ""));
        console.log("fournisseur a refuse un outil inconnu" + (mauvais ? " (« " + mauvais + " »)" : "") + " — consigne de correction envoyee");
        contents.push({
          role: "user",
          parts: [{
            text: "Outil inconnu" + (mauvais ? " : " + mauvais : "")
              + ". Les seuls outils autorises sont exactement : lister_dossier, lire_fichier, chercher_dans_code,"
              + " remplacer_texte, ecrire_fichier, terminer. N'invente aucun autre nom, ne traduis pas les noms"
              + " et n'utilise pas d'autre langue. Reprends la tache avec ces outils.",
          }],
        });
        await dormir(500);
        continue;
      }
      problemes.push(r.status + " " + brut.slice(0, 160));
      throw new Error("fournisseur " + r.status + " " + brut.slice(0, 400));
    }
    const msg = ((d.choices || [])[0] || {}).message || {};
    const parts = [];
    if (msg.content) parts.push({ text: String(msg.content) });
    for (const tc of msg.tool_calls || []) {
      let args = {};
      try { args = JSON.parse((tc.function && tc.function.arguments) || "{}"); } catch (e) { args = {}; }
      parts.push({ functionCall: { name: tc.function.name, args } });
    }
    return parts;
  }
  throw new Error("Le fournisseur (" + modele + ") n'a pas respecte la liste d'outils apres "
    + problemes.length + " essais : " + (problemes.slice(-3).join(" ; ") || "aucune reponse exploitable"));
}

let imageEnAttente = false;

async function appelModele(contents) {
  if (OPENAI_KEY && OPENAI_MODELE && !(imageEnAttente && GEM_KEY)) {
    try {
      return await appelOpenAI(contents, OPENAI_BASE, OPENAI_KEY, OPENAI_MODELE);
    } catch (e) {
      const m = String((e && e.message) || e);
      console.log("fournisseur fort indisponible (" + m.slice(0, 120) + ") — bascule sur le fournisseur habituel");
    }
  }
  if (fournisseur === "groq") {
    try {
      return await appelGroq(contents);
    } catch (e) {
      const m = String((e && e.message) || e);
      if (!GEM_KEY) throw e;
      console.log("Groq n'a pas abouti (" + m.slice(0, 160) + ") — bascule sur Gemini");
      fournisseur = "gemini";
      try {
        return await appelGemini(contents);
      } catch (e2) {
        const m2 = String((e2 && e2.message) || e2);
        if (/429/.test(m2) && MODELE_SECOURS !== MODELE) {
          console.log("Gemini 429 — bascule sur " + MODELE_SECOURS);
          return appelGemini(contents, MODELE_SECOURS);
        }
        throw e2;
      }
    }
  }
  const secours = MODELE_SECOURS;
  try {
    return await appelGemini(contents);
  } catch (e) {
    const message = String((e && e.message) || e);
    let secoursEssaye = false;
    let dernier = e;
    // Le quota du modele principal est souvent epuise bien avant celui du
    // modele leger. On tente le leger AVANT de basculer sur Groq.
    if (/429/.test(message) && secours !== MODELE) {
      console.log("Gemini 429 — bascule sur " + secours);
      secoursEssaye = true;
      try {
        return await appelGemini(contents, secours);
      } catch (e2) {
        dernier = e2;
        console.log("Gemini " + secours + " indisponible aussi : " + String((e2 && e2.message) || e2).slice(0, 160));
      }
    }
    const m2 = String((dernier && dernier.message) || dernier || "");
    if (GROQ_KEY && /429/.test(message + " " + m2)) {
      console.log("Gemini 429 — bascule sur Groq pour la suite");
      fournisseur = "groq";
      return appelGroq(contents);
    }
    // Surcharge persistante : on termine la modification avec le modele leger
    // plutot que de perdre la proposition.
    if (!secoursEssaye && secours !== MODELE && / 5(00|03|04) /.test(m2)) {
      console.log("Gemini surcharge — bascule sur " + secours);
      return appelGemini(contents, secours);
    }
    throw dernier;
  }
}

// Le contexte grossit a chaque lecture et noie le modele : on tronque les
// vieux resultats d'outils, jamais les messages recents.
function compacter(contents, garde) {
  const recents = garde || 10;
  if (contents.length <= recents + 4) return;
  for (let i = 1; i < contents.length - recents; i++) {
    const parts = (contents[i] && contents[i].parts) || [];
    for (const p of parts) {
      const r = p && p.functionResponse;
      const t = r && r.response && r.response.resultat;
      if (typeof t !== "string" || t.length <= 700) continue;
      r.response.resultat = t.slice(0, 600) + "\n[… résultat ancien tronqué pour alléger le contexte]";
    }
  }
}

// ---------------------------------------------------------------------------
// Patch rapide : une ou deux reponses du modele leger, sans boucle d'outils.
// C'est le chemin le plus econome en quota et le plus rapide pour les petites
// modifications d'interface (retirer un bouton, changer un libelle...).
// ---------------------------------------------------------------------------

function normaliserTexte(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function motsCles(demande) {
  const stop = new Set([
    "pour", "avec", "dans", "cette", "dont", "elle", "elles", "nous", "vous", "mais", "aussi",
    "plus", "tout", "tous", "toute", "toutes", "faire", "fais", "moi", "mon", "mes", "ton", "tes",
    "son", "ses", "les", "des", "une", "que", "qui", "quoi", "sur", "sous", "pas", "est", "sont",
    "etre", "avoir", "peux", "veux", "vais", "application", "app", "changer", "chose", "trucs", "truc",
    "pleins", "plein", "ajouter", "supprimer", "modifier", "nouveau", "nouvelle", "prepare", "preparer",
    "voudrais", "aimerais", "besoin", "alors", "donc", "comme",
  ]);
  const brut = String(demande || "");
  const termes = new Set();
  const ajouter = (s) => {
    for (const m of normaliserTexte(s).match(/[a-z0-9]{3,}/g) || []) {
      if (!stop.has(m)) termes.add(m);
    }
  };
  // Un libellé entre guillemets est souvent le texte exact affiché à l'écran :
  // c'est le meilleur indice pour retrouver le bon fichier.
  for (const m of brut.matchAll(/[«"'`“”‘’]([^"'`«»“”‘’]{2,80})[»"'`“”‘’]/g)) ajouter(m[1]);
  // Identifiants techniques : #id, .classe, /route, snake_case, camelCase.
  for (const m of brut.matchAll(/(?:#[\w-]{2,}|[./][\w-]{2,}|\b[a-zA-Z_][\w]*(?:_[a-zA-Z0-9]+)+\b|\b[a-z]+[A-Z][a-zA-Z0-9]*\b)/g)) ajouter(m[0]);
  for (const m of normaliserTexte(brut).match(/[a-z0-9]{4,}/g) || []) ajouter(m);
  return [...termes].slice(0, 28);
}

function extraireJsonPatch(texte) {
  const s = String(texte || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b < a) return null;
  try {
    return JSON.parse(s.slice(a, b + 1));
  } catch (e) {
    return null;
  }
}

function contextePatch(demande) {
  const mots = motsCles(demande);
  const fichiers = [
    "pocket/public/index.html",
    "pocket/public/espace.js",
    "pocket/public/espace.css",
    "pocket/public/cockpit.html",
    "pocket/public/sante.html",
    "pocket/public/planning.js",
    "pocket/public/sw.js",
    "pocket/public/manifest.webmanifest",
    "pocket/worker.js",
    "pocket/espace_serveur.js",
    "agent/agent.mjs",
    "agent/codebuff.mjs",
  ];
  const plans = [];
  const extraits = [];
  let budget = 24000;
  for (const rel of fichiers) {
    if (extraits.length >= 12) break;
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p)) continue;
    const lignes = fs.readFileSync(p, "utf8").split("\n");
    const affiche = rel.replace(/^pocket\//, "");
    plans.push(affiche + " (" + lignes.length + " lignes)");
    const norm = lignes.map(normaliserTexte);
    const fenetres = [];
    // Quatre occurrences maximum par mot, avec une fenetre autour de chacune.
    for (const mot of mots) {
      let vus = 0;
      for (let i = 0; i < lignes.length && vus < 4; i++) {
        if (!norm[i].includes(mot)) continue;
        vus++;
        fenetres.push({
          a: Math.max(0, i - 40),
          b: Math.min(lignes.length - 1, i + 70),
          mot,
        });
      }
    }
    if (!fenetres.length) continue;
    // Fusionne les fenetres proches et note chaque zone par le nombre de mots
    // distincts qu'elle contient : la fonction qui porte le bouton (« copier »
    // + « pourquoi » + « reponse ») passe ainsi avant les zones decoratives.
    const zones = [];
    for (const f of fenetres.sort((x, y) => x.a - y.a)) {
      const derniere = zones[zones.length - 1];
      if (derniere && f.a <= derniere.b + 8) {
        derniere.b = Math.max(derniere.b, f.b);
        derniere.mots.add(f.mot);
      } else {
        zones.push({ a: f.a, b: f.b, mots: new Set([f.mot]) });
      }
    }
    zones.sort((x, y) => y.mots.size - x.mots.size || x.a - y.a);
    const retenues = [];
    for (const z of zones.slice(0, 8)) {
      const bloc = lignes.slice(z.a, z.b + 1).join("\n");
      if (bloc.length > budget) continue;
      retenues.push({ z, bloc });
      budget -= bloc.length;
    }
    retenues.sort((x, y) => x.z.a - y.z.a);
    for (const { z, bloc } of retenues) {
      if (extraits.length >= 12) break;
      extraits.push("--- " + affiche + " (lignes " + (z.a + 1) + " a " + (z.b + 1) + ") ---\n" + bloc);
    }
  }
  return { mots, plan: plans.join("\n"), texte: extraits.join("\n\n") };
}

async function appelGeminiPatch(prompt, modele) {
  if (!CLES_GEMINI.length) throw new Error("aucune cle Gemini pour le patch rapide");
  const choisi = modele || MODELE_RAPIDE;
  const essais = Math.max(2, CLES_GEMINI.length + 1);
  let dernier = "";
  for (let essai = 0; essai < essais; essai++) {
    const cle = CLES_GEMINI[indexCleGemini] || GEM_KEY;
    let r;
    try {
      r = await fetch(GEM_BASE + "/models/" + encodeURIComponent(choisi)
        + ":generateContent?key=" + encodeURIComponent(cle), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 5000, responseMimeType: "application/json" },
        }),
        signal: AbortSignal.timeout(90000),
      });
    } catch (e) {
      dernier = "reseau " + causeReseau(e);
      await dormir(800);
      continue;
    }
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 || r.status === 403) {
      clesMortes.add(cle);
      const suivante = cleSuivante();
      if (suivante >= 0) indexCleGemini = suivante;
      dernier = "cle refusee " + r.status;
      continue;
    }
    if (r.status === 429) {
      const suivante = cleSuivante();
      if (suivante >= 0) indexCleGemini = suivante;
      dernier = "429 quota";
      continue;
    }
    if (!r.ok) {
      throw new Error("Gemini rapide " + r.status + " " + JSON.stringify(d).slice(0, 400));
    }
    const cand = (d.candidates || [])[0] || {};
    const parts = (cand.content && cand.content.parts) || [];
    const texte = parts.map((p) => p.text || "").join("").trim();
    if (!texte) throw new Error("Gemini rapide : reponse vide");
    return texte;
  }
  throw new Error("Gemini rapide indisponible (" + dernier + ")");
}

async function bouclePatchRapide(proposition) {
  const demande = String(proposition.demande || "").trim();
  const consigne = [
    "Tu es le patcher de code de JARVIS. Tu prepares une modification precise du depot.",
    "Demande de Monsieur : " + demande,
    "Tu ne disposes pas d'outils : tu renvoies uniquement un JSON d'editions exactes.",
    "Le chemin est relatif a pocket/ (ex. public/index.html) ou a la racine pour agent/agent.mjs.",
    "Regles :",
    "- 1 a 4 edits maximum ; chaque `ancien` doit etre copie EXACTEMENT depuis les extraits et n'apparaitre qu'une seule fois.",
    "- Ne reecris jamais un fichier entier ; ne touche pas a .env, package-lock.json, dist/, node_modules/.",
    "- Pour supprimer un bouton, supprime le bloc qui le cree, pas tout le composant.",
    "- Si les extraits ne contiennent pas exactement le texte à changer, renvoie {\"edits\":[],\"raison\":\"...\"} : ne devine jamais un autre fichier.",
    "Format STRICT : {\"edits\":[{\"chemin\":\"public/index.html\",\"ancien\":\"...\",\"nouveau\":\"...\"}],\"resume\":\"...\"}",
  ].join("\n");
  let erreur = "";
  for (let essai = 0; essai < 2; essai++) {
    const ctx = contextePatch(demande);
    if (!ctx.texte) throw new Error("aucun extrait de code trouve pour cette demande");
    const prompt = consigne + "\n\nFichiers :\n" + ctx.plan + "\n\nExtraits exacts :\n" + ctx.texte
      + (erreur ? "\n\nLa tentative precedente a ete refusee par le build :\n" + String(erreur).slice(0, 1800)
        + "\nCorrige les edits en te basant sur l'etat actuel des extraits." : "");
    const brut = await appelGeminiPatch(prompt, MODELE_RAPIDE);
    const j = extraireJsonPatch(brut);
    if (!j) throw new Error("le patch rapide n'a pas renvoye de JSON valide");
    const edits = Array.isArray(j.edits) ? j.edits : [];
    if (!edits.length) {
      throw new Error("patch rapide impossible : " + String(j.raison || "aucune edition proposee").slice(0, 300));
    }
    for (const e of edits.slice(0, 4)) {
      const chemin = String(e.chemin || e.path || "").replace(/^pocket\//, "");
      const ancien = String(e.ancien || e.old || "");
      const nouveau = String(e.nouveau || e.new || "");
      if (!chemin || !ancien) throw new Error("edition incomplete");
      if (ancien.length > 6000 || nouveau.length > 8000) throw new Error("edition trop volumineuse");
      const p = cheminAutorise(chemin);
      const txt = fs.readFileSync(p, "utf8");
      const combien = txt.split(ancien).length - 1;
      if (combien !== 1) {
        throw new Error("l'extrait a remplacer n'apparait pas exactement une fois dans " + chemin);
      }
      const r = remplacerTexte({ chemin, ancien, nouveau });
      if (/^(erreur|refus)/i.test(String(r))) throw new Error(String(r).slice(0, 500));
    }
    if (!ecrit) throw new Error("le patch rapide n'a rien modifie");
    const etat = construire();
    if (etat === "build ok" || etat === "build deja fait" || etat === "build déjà fait") {
      return { resume: String(j.resume || "modification appliquee").slice(0, 500) };
    }
    erreur = etat;
    console.log("patch rapide : build en echec, seconde tentative");
  }
  throw new Error("patch rapide : build en echec — " + String(erreur).slice(0, 800));
}

async function boucleGemini(proposition) {
  const debut = Date.now();
  if (PAUSE_INITIALE_MS) await dormir(PAUSE_INITIALE_MS);
  const listing = listerDossier({ chemin: "." });
  const listingAgent = listerDossier({ chemin: "agent" });
  const capture = /^data:([^;,]+);base64,(.+)$/s.exec(String(proposition.image || ""));
  const partsInitiales = [{
    text: "Demande de Monsieur : " + String(proposition.demande || "").trim()
      + "\n\nContenu de pocket/ :\n" + listing
      + (capture && fournisseur === "gemini" ? "\n\nUne capture d'ecran est jointe : lis-la pour voir le probleme exact." : "")
      + "\n\nApplique la modification avec les outils, puis appelle terminer.",
  }];
  imageEnAttente = Boolean(capture && GEM_KEY);
  if (capture && fournisseur === "gemini") {
    partsInitiales.push({ inline_data: { mime_type: capture[1], data: capture[2] } });
  }
  let contents = [{ role: "user", parts: partsInitiales }];
  let termine = false;
  let resume = "";
  let nbRecherches = 0;
  let aEcrit = false;
  let diffVu = false;
  let revueFaite = false;
  let planFait = false;
  const dejaCherche = new Set();
  for (let etape = 0; etape < MAX_ETAPES; etape++) {
    compacter(contents);
    if (etape > 0 && etape % 2 === 0 && await annulee(proposition.id)) {
      await majProposition(proposition.id, "annulee", "préparation annulée à ta demande");
      console.log("::notice::annulee par Monsieur avant l'etape " + (etape + 1));
      process.exit(0);
    }
    // Une annotation par etape : on voit avancer le run sans ouvrir les logs.
    console.log("::notice::etape " + (etape + 1) + " - " + Math.round((Date.now() - debut) / 1000)
      + "s - " + (journal.slice(-3).join(" → ") || "demarrage"));
    if (Date.now() - debut > BUDGET_MS) {
      // Si le modele a deja ecrit, on ne jette pas son travail : on s'arrete
      // proprement, le build/tests sont verifies juste apres la boucle.
      if (aEcrit) {
        resume = "Budget de " + Math.round(BUDGET_MS / 60000) + " minutes atteint : la modification deja ecrite est conservee et verifiee.";
        console.log("::warning::budget atteint avec une modification ecrite — on garde le travail");
        break;
      }
      throw new Error("budget de " + Math.round(BUDGET_MS / 60000)
        + " minutes depasse sans fichier modifie : quota IA epuise ou modele trop lent");
    }
    const parts = await appelModele(contents);
    const appels = parts.filter((p) => p.functionCall && p.functionCall.name);
    const texte = parts.filter((p) => typeof p.text === "string").map((p) => p.text).join("").trim();
    if (!appels.length) {
      if (termine) { resume = resume || texte; break; }
      if (!planFait && etape === 0 && texte) {
        planFait = true;
        contents.push({ role: "model", parts: [{ text: texte }] });
        contents.push({ role: "user", parts: [{ text: "Plan accepté. Exécute-le maintenant avec les outils, sans le répéter." }] });
        continue;
      }
      if (texte && aEcrit && dejaConstruit) {
        // Le modele repond en texte apres avoir ecrit et valide le build :
        // c'est sa conclusion, on l'accepte au lieu de le relancer en boucle.
        resume = texte;
        termine = true;
        break;
      }
      if (texte) {
        contents.push({ role: "model", parts: [{ text: texte }] });
        contents.push({ role: "user", parts: [{ text: "N'explique pas : utilise les outils, puis appelle terminer." }] });
        continue;
      }
      throw new Error("le modèle n'a renvoyé ni texte ni appel d'outil");
    }
    contents.push({ role: "model", parts: appels });
    const reponses = [];
    for (const p of appels) {
      const f = p.functionCall;
      const args = f.args || {};
      let resultat = "";
      const cle = f.name === "chercher_dans_code" ? "rech:" + String(args.texte || "") : "";
      if (cle && dejaCherche.has(cle)) {
        // Anti-boucle : le modèle relançait la même recherche jusqu'à épuiser
        // ses étapes, puis la proposition finissait « aucune modification ».
        resultat = "Recherche identique déjà faite pour « " + args.texte
          + " » : le résultat est plus haut dans la conversation. Ne recommence pas, écris la modification ou termine.";
      } else {
        try {
          resultat = await executerOutil(f.name, args);
        } catch (e) {
          resultat = "erreur : " + String(e.message || e).slice(0, 500);
        }
        if (cle && !String(resultat).startsWith("erreur")) { dejaCherche.add(cle); nbRecherches++; }
        if ((f.name === "remplacer_texte" || f.name === "ecrire_fichier")
          && !String(resultat).startsWith("erreur")) aEcrit = true;
      }
      if (f.name === "lire_diff" && !String(resultat).startsWith("aucune") && !String(resultat).startsWith("diff indisponible")) {
        diffVu = true;
      }
      if (f.name === "terminer") {
        resume = String(args.resume || "").slice(0, 500);
        const buildOk = resultat === "build ok" || resultat === "build déjà fait";
        if (buildOk && !diffVu && !revueFaite) {
          revueFaite = true;
          resultat = "build ok, mais tu n'as pas relu ta modification. Appelle lire_diff, vérifie qu'elle correspond exactement"
            + " à la demande et que rien d'autre n'a changé, puis rappelle terminer.";
        } else if (buildOk) {
          termine = true;
        }
      }
      reponses.push({ functionResponse: { name: f.name, response: { resultat: String(resultat).slice(0, 6000) } } });
    }
    contents.push({ role: "user", parts: reponses });
    if (!aEcrit && nbRecherches >= 3) {
      contents.push({
        role: "user",
        parts: [{
          text: "Assez de recherches : tu dois maintenant écrire. Prends l'extrait exact le plus plausible et appelle remplacer_texte"
            + " (ou ecrire_fichier pour un fichier court), puis terminer. Si après une lecture tu ne trouves vraiment rien,"
            + " explique-le dans terminer plutôt que de chercher encore.",
        }],
      });
    }
    if (termine) { await signaler(proposition.id, "prêt à valider", 95); break; }
  }
  if (!termine) {
    const etat = construire();
    if (etat !== "build ok" && etat !== "build déjà fait") throw new Error("modification incomplète — " + etat.slice(0, 800));
  }
  return resume || "modification appliquée";
}

function reinitialiser() {
  try {
    git(["reset", "--hard"]);
    git(["clean", "-fd", "--", ...dossiersGit()]);
  } catch (e) { /* rien */ }
  ecrit = false;
  dejaConstruit = false;
}

async function generer(proposition, cleCB) {
  const debut = Date.now();
  await signaler(proposition.id, "analyse du dépôt", 10);
  const branche = preparer(proposition.id);
  await signaler(proposition.id, "génération du patch", 30);
  let resume = "";
  let pret = false;

  // 1. Patch rapide : une reponse du modele leger suffit souvent pour une
  // modification d'interface. Il consomme beaucoup moins de quota que la
  // boucle d'outils complete.
  try {
    await signaler(proposition.id, "préparation rapide", 40);
    const rapide = await bouclePatchRapide(proposition);
    resume = "Patch rapide.\n\n" + rapide.resume;
    pret = true;
  } catch (e) {
    console.error("Patch rapide indisponible : " + String((e && e.message) || e).slice(0, 600));
    reinitialiser();
  }

  // 2. Codebuff, seulement s'il est configure et que le patch rapide a echoue.
  if (!pret && cleCB) {
    try {
      await signaler(proposition.id, "Codebuff travaille", 45);
      const texte = await boucleCodebuff({
        proposition,
        root: ROOT,
        signaler,
        apiKey: cleCB,
      });
      await signaler(proposition.id, "vérification (build, tests)", 75);
      const etat = construire();
      if (etat !== "build ok" && etat !== "build déjà fait") {
        throw new Error("vérification après Codebuff : " + etat.slice(0, 800));
      }
      resume = "Préparé par Codebuff.\n\n" + texte;
      pret = true;
    } catch (e) {
      console.error("Codebuff a echoue : " + String((e && e.stack) || e).slice(0, 2000));
      reinitialiser();
    }
  }

  // 3. Dernier recours : la boucle d'outils Gemini/Groq.
  if (!pret) {
    try {
      await signaler(proposition.id, "agent de secours", 55);
      resume = "Préparé par l'agent de secours.\n\n" + await boucleGemini(proposition);
      pret = true;
    } catch (e) {
      const msg = String((e && e.message) || e);
      const etatCodebuff = cleCB
        ? "Codebuff est configure mais n'a pas abouti"
        : "Codebuff n'est pas configure (CODEBUFF_API_KEY absente ou invalide)";
      throw new Error("Aucun fournisseur n'a pu preparer la modification. " + etatCodebuff
        + ". Le patch rapide puis Gemini/Groq ont echoue. Detail : " + msg.slice(0, 500)
        + ". Verifie le secret CODEBUFF_API_KEY (cle cb_...) ou reessaie plus tard.");
    }
  }
  await signaler(proposition.id, "vérification (build, diff)", 75);
  const secondes = Math.round((Date.now() - debut) / 1000);
  // Une annotation publique avec le chrono : on peut mesurer un vrai run sans
  // ouvrir les logs (qui demandent une connexion GitHub).
  console.log("::notice::agent " + secondes + "s, " + journal.length + " outils : " + journal.slice(-8).join(" → "));

  // "add -N" fait apparaître aussi les nouveaux fichiers dans le diff.
  git(["add", "-N", "--", ...dossiersGit()]);
  const diff = git(["diff", "--", ...dossiersGit()]);
  if (!diff.trim()) {
    git(["reset", "--hard"]);
    git(["clean", "-fd", "--", "pocket"]);
    // On remonte l'echec au workflow : une proposition qui n'a rien produit ne doit
    // pas passer pour un run reussi, sinon personne ne voit pourquoi.
    throw new Error("l'agent a cherché sans écrire, donc rien à proposer — reformule en citant le texte exact à changer."
      + " Outils utilisés : " + (journal.slice(-18).join(" → ") || "aucun"));
  }

  const fichiers = git(["diff", "--name-only", ...dossiersGit()])
    .split("\n").map((f) => f.trim()).filter(Boolean);
  const garde = interfaceReliee(proposition.demande, fichiers);
  if (!garde.ok) {
    git(["reset", "--hard"]);
    git(["clean", "-fd", "--", "pocket"]);
    throw new Error(garde.erreur);
  }

  git(["add", ...dossiersGit()]);
  git(["commit", "-m", "JARVIS : " + String(proposition.demande || "").slice(0, 100)]);
  if (GH_TOKEN && REPO_SLUG) {
    const basic = Buffer.from("x-access-token:" + GH_TOKEN).toString("base64");
    git(["push", "--force", "origin", branche], {
      env: {
        ...process.env,
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "http.extraheader",
        GIT_CONFIG_VALUE_0: "AUTHORIZATION: basic " + basic,
      },
    });
  } else {
    git(["push", "--force", "origin", branche]);
  }

  const url = ouvrirPr(branche, proposition);
  // Fusion automatique : Monsieur ne veut plus cliquer « Valider ».
  // Les tests viennent de passer dans ce run ; le push sur main declenche
  // immediatement le workflow Cloudflare. Si la fusion echoue (protection de
  // branche, conflit), la PR reste ouverte et l'atelier propose la validation.
  try {
    gh(["pr", "merge", branche, "--squash", "--delete-branch"]);
    // Le hash du commit permet au site de reconnaitre le deploiement exact
    // qui contient cette demande, puis de la marquer « en ligne » seul.
    const commit = commitMain();
    await majProposition(
      proposition.id,
      "appliquee",
      "PR fusionnee automatiquement : " + url + (commit ? " (commit " + commit + ")" : "") + "\n\n"
        + "Tests et build passes. Cloudflare publie le push automatiquement, sans copie ni validation.\n\n"
        + diff,
    );
  } catch (e) {
    const corps = [
      "La PR est prete, mais la fusion automatique a echoue : " + String(e.stderr || e.message || e).slice(0, 300),
      "PR : " + url,
      "",
      resume,
      "",
      diff,
    ].join("\n").slice(0, 4000);
    await majProposition(proposition.id, "attente_web", corps);
  }
  return true;
}

async function appliquer(proposition) {
  const branche = nomBranche(proposition.id);
  const url = prExiste(branche);
  if (!url) {
    await majProposition(proposition.id, "refusee", "PR introuvable pour cette proposition.");
    return false;
  }
  try {
    gh(["pr", "merge", branche, "--squash", "--delete-branch"]);
    const commit = commitMain();
    await majProposition(
      proposition.id,
      "appliquee",
      "PR fusionnée" + (commit ? " (commit " + commit + ")" : "")
        + " sur GitHub. Cloudflare publie le push automatiquement ; "
        + "la version en ligne change dans la minute.",
    );
    return true;
  } catch (e) {
    await majProposition(proposition.id, "refusee", "Fusion impossible : " + String(e.stderr || e.message || e).slice(0, 300));
    return false;
  }
}

async function refuser(proposition) {
  const branche = nomBranche(proposition.id);
  try {
    gh(["pr", "close", branche, "--delete-branch"]);
  } catch (e) { /* déjà fermée */ }
}

// Un nouveau declenchement annule le run en cours (concurrency). Sans ce
// garde-fou, l'annulation ressemble a un echec : le fetch coupe remonte
// "fetch failed" et la proposition etait marquee refusee. On la remet en file.
let propositionEnCours = null;
let interrompu = false;

function surArret() {
  if (interrompu) return;
  interrompu = true;
  const p = propositionEnCours;
  if (!p) process.exit(0);
  console.log("::warning::run interrompu — la proposition " + p.id + " repart en file");
  majProposition(
    p.id,
    "a_generer_web",
    "Interrompu par un nouveau déclenchement : la préparation reprend automatiquement au run suivant.",
  ).catch(() => {}).finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000);
}

process.on("SIGTERM", surArret);
process.on("SIGINT", surArret);

async function principal() {
  const liste = await propositions();

  for (const p of liste.filter((x) => x.cible === "web" && x.statut === "validee_web")) {
    await appliquer(p);
  }
  for (const p of liste.filter((x) => x.cible === "web" && x.statut === "refusee")) {
    await refuser(p);
  }
  const aGenerer = liste.filter((x) => x.cible === "web" && x.statut === "a_generer_web");
  if (!aGenerer.length) {
    console.log("Aucune proposition web à préparer.");
    return;
  }
  const premiere = aGenerer.sort((a, b) => Number(a.id) - Number(b.id))[0];
  try {
    const detail = await jarvis("/propositions?id=" + encodeURIComponent(premiere.id));
    if (detail && detail.proposition && detail.proposition.image) premiere.image = detail.proposition.image;
  } catch (e) { /* capture facultative */ }
  console.log("Préparation de la proposition", premiere.id, ":", premiere.demande);
  const cleCB = await cleCodebuff();
  // Le SDK ne doit jamais retrouver cette cle dans l'environnement de ses outils.
  delete process.env.CODEBUFF_API_KEY;
  if (!GEM_KEY && !GROQ_KEY && !cleCB) {
    await majProposition(premiere.id, "refusee", "Aucune clé IA : ajoute CODEBUFF_API_KEY (cb_...) dans GitHub → Settings → Secrets and variables → Actions, ou GEMINI_API_KEY.");
    throw new Error("CODEBUFF_API_KEY, GEMINI_API_KEY et GROQ_API_KEY manquants");
  }
  propositionEnCours = premiere;
  try {
    await generer(premiere, cleCB);
    propositionEnCours = null;
  } catch (e) {
    console.error(e && e.stack || e);
    try {
      git(["reset", "--hard"]);
      git(["clean", "-fd", "--", "pocket"]);
    } catch (e2) { /* rien */ }
    // Une annulation n'est pas un refus : la proposition repart en file.
    if (interrompu) {
      process.exitCode = 1;
    } else {
      await majProposition(premiere.id, "refusee", "Erreur de l'agent : " + String(e.message || e).slice(0, 500));
      process.exitCode = 1;
    }
  }
}

export { executerOutil, cheminAutorise, boucleGemini, versOpenAI, appelGroq, compacter,
  motsCles, contextePatch, extraireJsonPatch, bouclePatchRapide };

if (!process.env.AGENT_NO_MAIN) {
  principal().catch((e) => {
    console.error(e && e.stack || e);
    process.exitCode = 1;
  });
}
