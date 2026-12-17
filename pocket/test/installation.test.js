import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ici = new URL(".", import.meta.url);
const lire = (nom) => fs.readFileSync(new URL(nom, ici), "utf8");
const manifest = JSON.parse(lire("../public/manifest.webmanifest"));

test("la fenêtre installée reste une fenêtre normale, sans WCO ni plein écran", () => {
  assert.equal(manifest.display, "standalone", "standalone garde la barre des tâches");
  assert.deepEqual(manifest.display_override, ["standalone"],
    "sans WCO, Edge ne dessine plus sa barre de titre au-dessus de la page");
  assert.equal(manifest.scope, "/", "tout le site est dans le périmètre de l'app");
  assert.equal(manifest.start_url, "/", "l'app démarre sur la racine, dans le périmètre");
  assert.equal(manifest.id, "/", "l'identité de l'app ne change pas");
  assert.match(manifest.theme_color, /^#0/, "la barre de titre native reste sombre");
});

test("la page ne dessine pas de bande de fenêtre ni de plein écran", () => {
  const page = lire("../public/index.html");
  assert.doesNotMatch(page, /barre-fenetre/, "plus de bande de titre dans la page");
  assert.doesNotMatch(page, /requestFullscreen/, "pas de plein écran qui cache la barre des tâches");
  assert.doesNotMatch(page, /id="lat-quitter"/, "pas de bouton Quitter inutile en fenêtre normale");
});

test("la coquille claire (barre latérale, projets, connecteurs) est branchée", () => {
  const page = lire("../public/index.html");
  const css = lire("../public/coquille.css");
  const js = lire("../public/coquille.js");
  const bureau = lire("../public/bureau.js");
  assert.match(page, /coquille\.css\?v=\d+/);
  assert.match(page, /coquille\.js\?v=\d+/);
  assert.match(page, /id="lateral"/, "la barre latérale existe");
  assert.match(page, /id="vue-projet"/);
  assert.match(page, /id="vue-connecteurs"/);
  assert.match(css, /--fond: #faf9f5/, "le fond est blanc cassé, pas sombre");
  assert.match(css, /#lateral/);
  assert.match(js, /\/chats/);
  assert.match(js, /\/projets/);
  assert.match(bureau, /\/connecteurs/, "la page des connecteurs est branchée");
  assert.match(js, /window\.bureauVue/, "la coquille délègue les pages au bureau");
  assert.match(page, /id="vue-reglages"/, "les réglages sont une page interne");
  assert.match(page, /id="vue-espace"/, "Mon espace est une page interne");
  assert.match(page, /id="vue-agents"/, "les agents sont une page interne");
  assert.match(page, /id="vue-atelier"/, "l'atelier est une page interne");
  assert.match(page, /bureau\.css\?v=\d+/);
  assert.match(page, /bureau\.js\?v=\d+/);
  assert.match(bureau, /id="g-fichier"/, "on choisit google_token.json au lieu de le copier");
  assert.match(bureau, /jarvis-google\.zip/, "le dossier Google est telechargeable");
  assert.match(bureau, /connecter_google\.cmd/, "le lanceur Windows est explique");
  assert.ok(fs.existsSync(new URL("../public/connecter_google.py", ici)), "le script est servi par l'application");
  assert.ok(fs.existsSync(new URL("../public/jarvis-google.zip", ici)), "le dossier Google est telechargeable");
  assert.ok(fs.existsSync(new URL("../public/connecter_google.cmd", ici)), "le lanceur Windows existe");
  // La source racine n'est pas suivie par git : sur une copie propre (CI), on
  // vérifie seulement que le script servi est bien celui de l'application.
  const sourceGoogle = new URL("../../connecter_google.py", ici);
  if (fs.existsSync(sourceGoogle)) {
    assert.deepEqual(fs.readFileSync(new URL("../public/connecter_google.py", ici)), fs.readFileSync(sourceGoogle), "le script servi est identique a la source");
  }
  assert.match(lire("../public/connecter_google.py"), /google_token\.json/, "le script Google servi est complet");
  assert.doesNotMatch(bureau, /C:\/Users\/Antoine/, "aucun chemin d'une autre machine dans le guide");
  assert.match(page, /id="lat-agents"/, "le + des missions ouvre la page des agents");
  assert.match(page, /<button class="lat-lien" id="lat-atelier"/, "Atelier ouvre une vue interne");
  assert.match(page, /<button class="lat-lien" id="lat-reglages"/, "Réglages ouvre une vue interne");
  assert.match(page, /<button class="lat-lien" id="lat-espace"/, "Mon espace ouvre une vue interne");
  assert.match(page, /id="lat-missions-liste"/, "les missions ont leur liste dans le menu");
  assert.match(page, /id="vue-rapport"/, "un compte rendu a sa page interne");
  assert.match(js, /data-rapport=/, "chaque mission ouvre son compte rendu");
  const ordre = ["id=\"lat-chats-liste\"", "id=\"lat-projets-liste\"", "id=\"lat-missions-liste\"", "id=\"lat-espace\"", "id=\"lat-atelier\"", "id=\"lat-reglages\""]
    .map((cle) => page.indexOf(cle));
  assert.ok(ordre.every((n) => n >= 0), "les six entrées du menu existent");
  assert.deepEqual(ordre.slice().sort((a, b) => a - b), ordre,
    "ordre du menu : conversations, projets, missions, espace, atelier, réglages");
  assert.doesNotMatch(page, /id="lat-connecteurs"/, "plus de doublon Connecteurs dans le menu");
  assert.doesNotMatch(page, /id="lat-projets"/, "plus d'entrée Projets en double");
  assert.doesNotMatch(bureau, /href="\/espace"/, "plus de lien vers une adresse qui renvoie 404");
  assert.match(bureau, /const htmlAgenda/, "l'agenda est dans Mon espace");
  assert.match(bureau, /const htmlNotes/, "les notes sont dans Mon espace");
  assert.match(bureau, /const htmlFichiers/, "les fichiers sont dans Mon espace");
  assert.match(bureau, /const htmlObjectifs/, "les objectifs sont dans Mon espace");
  assert.match(js, /location\.hash === "#espace"/, "une ancienne adresse ouvre la vue Mon espace");
  assert.match(bureau, /data-vue-page/, "les réglages renvoient vers la page des applications connectées");
  assert.doesNotMatch(bureau, /outil-qcm|QCM/, "plus de lanceur de QCM dans les réglages");
  assert.doesNotMatch(bureau, /\["Google", "Gmail, Agenda et Drive"/, "Google n'est plus une ligne séparée");
  assert.doesNotMatch(bureau, /\["Sites et flux"/, "Sites et flux n'est plus une ligne séparée");
  assert.equal((bureau.match(/Applications connectées/g) || []).length, 1, "un seul point d'entrée pour les applications");
  assert.match(bureau, /function progressionMission/, "l'avancement de la mission se calcule dans la page");
  assert.match(bureau, /id="agent-reprendre"/, "on peut reprendre le suivi d'une mission");
  assert.match(bureau, /id="atelier-relancer"/, "on peut relancer un agent bloqué");
  assert.match(lire("../worker.js"), /\.filter\(\(m\) => m\.statut !== "fini" && !m\.erreur\)\.pop\(\)/, "le cron avance la plus ancienne mission active");
  assert.match(lire("../worker.js"), /url\.pathname === "\/espace" \|\| url\.pathname === "\/espace\/"/, "/espace renvoie vers l'application");
});

test("v177 : correctifs de fiabilité verrouillés", () => {
  const page = lire("../public/index.html");
  const coquille = lire("../public/coquille.js");
  const bureau = lire("../public/bureau.js");
  const css = lire("../public/bureau.css");
  const worker = lire("../worker.js");

  // La carte blanche du bureau ne déborde plus dans le chat.
  assert.doesNotMatch(css, /(^|\n)\.carte\s*\{/, "la règle .carte du bureau reste limitée aux pages du bureau");
  assert.match(css, /:where\(#vue-reglages, #vue-espace, #vue-agents, #vue-atelier, #vue-rapport\) \.carte \{/);

  // Les étapes longues d'une mission ne sont pas coupées par le délai de 30 s.
  assert.match(page, /\\\/agents\\\/run\|\\\/agents\\\/tick/, "les appels aux agents échappent au délai court");

  // Le flux ne reconstruit plus tout le fil à chaque morceau reçu.
  assert.match(page, /function majBulle\(/);
  assert.match(page, /bloc\.dataset\.index/);

  // Le compte rendu d'une mission en cours se met à jour tout seul.
  assert.match(bureau, /function suivreRapport\(/);
  assert.match(bureau, /id="rapport-supprimer"/, "une mission terminée peut être supprimée");
  assert.match(bureau, /coquilleMissionMaj/, "le suivi met à jour le menu");
  assert.match(coquille, /window\.coquilleMissionMaj/);
  assert.match(coquille, /window\.coquilleRetour/, "Retour ramène à la vue d'où l'on vient");
  assert.match(coquille, /if \(secours\)/, "le repli de conversation n'efface plus l'historique chargé");

  // Le contexte partagé de la conversation principale ne lit jamais les chats isolés.
  assert.match(worker, /async function filLirePartage\(/);
  assert.match(worker, /canal NOT LIKE 'chat:%' AND canal NOT LIKE 'revisions%'/, "le fil partagé exclut les chats isolés en SQL");
  assert.match(worker, /isole \? Promise\.resolve\(\[\]\) : filLirePartage\(env, 120\)/);

  // Le ménage du fil reste par conversation et garde 6 000 caractères.
  assert.match(worker, /DELETE FROM fil WHERE canal = \? AND id NOT IN/);
  assert.doesNotMatch(worker, /DELETE FROM fil WHERE id NOT IN \(SELECT id FROM fil ORDER BY id DESC LIMIT 400\)/, "plus de ménage global qui effaçait les autres conversations");
  assert.match(worker, /t\.slice\(0, 6000\)/);
  assert.match(worker, /filLire\(env, 120, "telephone"\)/, "/last ne renvoie plus les chats isolés");
});

test("v178 : comptes rendus lisibles et suivi sans écrasement", () => {
  const bureau = lire("../public/bureau.js");
  const css = lire("../public/bureau.css");
  const coquilleCss = lire("../public/coquille.css");

  // Les réponses des missions sont rendues en markdown (listes, gras, titres).
  assert.match(bureau, /function mdTexte\(/);
  assert.match(bureau, /rapport-reponse md/, "la réponse finale du compte rendu est rendue en markdown");
  assert.match(bureau, /reponse-agent/, "la réponse d'une mission finie est lisible");
  assert.match(css, /\.rapport-etape \.md \{/);
  assert.match(css, /\.reponse-agent \{/);

  // Consulter une mission terminée arrête le suivi qui écrasait l'affichage.
  assert.match(bureau, /stopAgent\(\);\s*\n\s*rendreAgent\(d\.mission\);/, "une mission consultée n'est plus écrasée par le suivi d'une autre");
  assert.match(bureau, /classList\.toggle\("actif", moi\)/, "la mission affichée est marquée dans l'historique");
  assert.match(css, /\.hist-ligne\.actif \{/);

  // Le voile des modales ne floute plus l'arrière-plan (artéfact de duplication).
  assert.doesNotMatch(coquilleCss, /\.voile \{[^}]*backdrop-filter: blur/);
  assert.match(coquilleCss, /\.voile \{[^}]*backdrop-filter: none/, "le voile neutralise le flou hérité de la page");
});

test("v179 : un seul suivi de mission à la fois et pas de redessin inutile", () => {
  const bureau = lire("../public/bureau.js");

  // Un clic sur « Reprendre le suivi » pendant une requête en vol ne crée plus
  // une deuxième chaîne de requêtes : chaque chaîne porte un jeton de génération.
  assert.match(bureau, /let agentGen = 0;/);
  assert.match(bureau, /let rapportGen = 0;/);
  assert.match(bureau, /const gen = agentGen;/);
  assert.match(bureau, /const gen = rapportGen;/);
  assert.match(bureau, /if \(gen === agentGen\) agentTimer = setTimeout\(tour, delai\);/);
  assert.match(bureau, /if \(gen === rapportGen\) rapportTimer = setTimeout\(tour, delai\);/);
  assert.doesNotMatch(bureau, /if \(agentTimer\) agentTimer = setTimeout/, "l'ancienne chaîne ne replanifie plus");
  assert.doesNotMatch(bureau, /if \(rapportTimer\) rapportTimer = setTimeout/, "l'ancien compte rendu ne replanifie plus");

  // Le compte rendu en direct ne se redessine que quand la mission change.
  assert.match(bureau, /function cleMission\(/);
  assert.match(bureau, /cleMission\(d\.mission\) !== rapportCle/);
});

test("v189 : oreille rapide (Groq d'abord) et secours vocal masculin", () => {
  const page = lire("../public/index.html");
  const sw = lire("../public/sw.js");
  const worker = lire("../worker.js");
  assert.match(worker, /const VERSION = "v202"/);
  assert.match(worker, /if \(env\.GROQ_API_KEY\) \{\n    try \{\n      const texte = await transcrireGroq/, "Groq Whisper passe avant Gemini");
  assert.match(worker, /signal: AbortSignal\.timeout\(10000\)/, "l'appel Groq est borne");
  assert.match(worker, /thinkingConfig: \{ thinkingLevel: "low" \}/, "Gemini transcrit sans reflexion longue");
  assert.match(worker, /derniereVoix/);
  assert.match(worker, /export function voixFish\(env\)/);
  assert.match(worker, /env\.FISH_VOICE_ID \|\| env\.FISH_VOICE_FR/, "la voix francaise FISH_VOICE_FR est acceptee");
  assert.match(worker, /const essais = modele === "s3-pro-free" \? \["s3-pro-free"\] : \[modele, "s3-pro-free"\];/, "la voix retente le modele gratuit si le modele configure echoue");
  assert.match(worker, /language: "fr"/);
  assert.match(page, /const VOIX_HOMMES =/);
  assert.match(page, /u\.pitch = estVoixHomme\(v\) \? 1 : 0\.8;/, "le secours vocal prend une voix masculine ou plus grave");
  assert.match(page, /let ttsPauseMs = 60000;/, "une panne reseau ne fait pas retenter Fish toutes les 15 s");
  assert.match(page, /const TTS_PAUSE_HTTP_MS = 15000;/, "une erreur HTTP rapide est retentee plus vite");
  assert.match(page, /const TTS_FILE_MAX = 2;/, "les syntheses Fish sont limitees en parallele");
  assert.match(page, /ttsFile\.splice\(0\)/, "couper la voix libere les syntheses en attente");
  assert.match(page, /if \(reste\.length > 90\)/, "les phrases sont coupees plus court pour parler plus vite");
  assert.match(page, /if \(cle\.length > 95\)/, "une phrase longue poussee d'un bloc est aussi coupee");
  assert.match(page, /if \(!ctxDecodage\) ctxDecodage = new Ctx\(\);/, "le contexte audio de transcription est reutilise");
  assert.match(sw, /jarvis-coquille-v87/);
  assert.doesNotMatch(page, /v=188/);
});

test("v191 : air, mer, carburants, crypto, météo enrichie et compétences locales", () => {
  const worker = lire("../worker.js");
  const competences = lire("../competences.js");
  const espace = lire("../espace_serveur.js");
  assert.match(worker, /export async function qualiteAir\(/);
  assert.match(worker, /export async function merLancieux\(/);
  assert.match(worker, /export async function carburants\(/);
  assert.match(worker, /air-quality-api\.open-meteo\.com/);
  assert.match(worker, /marine-api\.open-meteo\.com/);
  assert.match(worker, /data\.economie\.gouv\.fr/);
  assert.match(worker, /api\.coingecko\.com/);
  for (const nom of ["qualite_air", "mer_lancieux", "carburants", "itineraire"]) {
    assert.match(worker, new RegExp('name: "' + nom + '"'));
    assert.match(worker, new RegExp('nom === "' + nom + '"'));
  }
  assert.match(worker, /"qualite_air", "mer_lancieux", "carburants", "itineraire"/);
  assert.match(worker, /export async function itineraire\(/);
  assert.match(worker, /router\.project-osrm\.org/);
  assert.match(worker, /export async function actualites\(/);
  assert.match(worker, /ouest-france\.fr\/rss\/une/);
  assert.match(worker, /Promise\.all\(urls\.map\(\(u\) => fluxLire/);
  assert.match(worker, /uv_index_max,sunrise,sunset/);
  assert.match(worker, /compétences intégrées.*jours fériés/);
  assert.match(worker, /competences\.resoudreFeries\(/);
  assert.match(worker, /competences\.resoudreDate\(/);
  assert.match(worker, /competences\.resoudreHasard\(/);
  assert.match(competences, /export function joursFeries\(/);
  assert.match(competences, /export function resoudreHasard\(/);
  assert.match(espace, /on est le combien/);
});

test("v192 : marées et fenêtre de session à Lancieux, sans clé", () => {
  const worker = lire("../worker.js");
  const page = lire("../public/index.html");
  const sw = lire("../public/sw.js");
  const serveur = lire("../espace_serveur.js");
  const marees = lire("../marees.js");
  const session = lire("../session.js");
  assert.match(worker, /const VERSION = "v202"/);
  assert.match(worker, /import \{ marees, mareesDonnees, demandeMarees, resumeMareesJour \} from "\.\/marees\.js"/);
  assert.match(worker, /import \{ fenetreSession \} from "\.\/session\.js"/);
  for (const nom of ["marees", "fenetre_session"]) {
    assert.match(worker, new RegExp('name: "' + nom + '"'));
    assert.match(worker, new RegExp('nom === "' + nom + '"'));
  }
  assert.match(worker, /"marees", "fenetre_session"/);
  assert.match(worker, /competenceLocale[\s\S]*?demandeMarees\(texte\)/);
  assert.match(worker, /resumeMareesJour\(mareesJour\)/);
  assert.match(worker, /Outils marees et fenetre_session|outils marees et fenetre_session/);
  assert.match(marees, /coefmaree\.fr\/api\/v1/);
  assert.match(marees, /api\.openwaters\.io\/tides/);
  assert.match(marees, /export function demandeMarees\(/);
  assert.match(session, /api\.open-meteo\.com\/v1\/forecast/);
  assert.match(session, /marine-api\.open-meteo\.com\/v1\/marine/);
  assert.match(session, /export async function fenetreSession\(/);
  assert.match(session, /export function analyserSession\(/);
  assert.match(serveur, /les marées/);
  assert.match(serveur, /créneaux de session à Lancieux/);
  assert.match(page, /data-demande="Quelles sont les marées à Lancieux aujourd'hui \?"/);
  assert.match(page, /data-demande="Quand est la meilleure fenêtre pour naviguer à Lancieux ces trois prochains jours \?"/);
  assert.match(page, /\?v=202/);
  assert.match(sw, /\?v=202/);
  assert.doesNotMatch(page, /\?v=191/);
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

test("v180 : l'agent PC v2, la confirmation et les actions etendues sont branches", () => {
  const page = lire("../public/index.html");
  const sw = lire("../public/sw.js");
  const agent = lire("../public/agent-pc.py");
  const racine = lire("../../agent_pc.py");
  const serveur = lire("../espace_serveur.js");
  const worker = lire("../worker.js");
  assert.equal(agent, racine, "le script servi est identique a la source");
  assert.match(agent, /AGENT_PC_VERSION = "5"/);
  assert.match(agent, /def verifier_maj\(/);
  assert.match(agent, /PAUSE_REPOS = 2\.5/, "l'agent interroge JARVIS toutes les 2,5 s");
  for (const action of ["media_lecture", "media_suivant", "volume_plus", "taper_texte", "copier_texte", "raccourci", "fermer_app", "redemarrer"]) {
    assert.ok(agent.includes(action), "agent : " + action);
    assert.ok(serveur.includes('"' + action + '"'), "serveur : " + action);
  }
  assert.match(serveur, /Pilote > Sur ton PC/);
  assert.match(page, /data-pc="media_lecture"/);
  assert.match(page, /ok\.textContent = "Confirmer"/);
  assert.match(page, /piloteActionPc\("confirmer"/);
  assert.match(page, /Télécharger agent_pc\.py \(v5\)/);
  assert.match(worker, /name: "gmail_ouvrir"/);
  assert.match(worker, /name: "gmail_brouillon"/);
  assert.match(sw, /jarvis-coquille-v87/);
  assert.doesNotMatch(page, /v=179/);
});

test("v181 : JARVIS pilote le navigateur (agent PC v3, outils, interface)", () => {
  const page = lire("../public/index.html");
  const sw = lire("../public/sw.js");
  const serveur = lire("../espace_serveur.js");
  const worker = lire("../worker.js");
  const agent = lire("../../agent_pc.py");
  for (const action of ["nav_ouvrir", "nav_lire", "nav_cliquer", "nav_taper", "nav_touche", "nav_defiler", "nav_onglet", "nav_retour", "nav_rafraichir", "nav_capture"]) {
    assert.ok(agent.includes('"' + action + '"'), "agent : " + action);
    assert.ok(serveur.includes('"' + action + '"'), "serveur : " + action);
  }
  assert.match(serveur, /enum: \[[^\]]*"nav_ouvrir"[^\]]*"nav_capture"\]/, "les actions navigateur sont proposees au modele");
  assert.match(serveur, /export async function pcAttendre\(/, "la lecture de page attend le resultat du PC");
  assert.match(agent, /--remote-debugging-port=/, "Chrome est lance avec le port de debogage");
  assert.match(agent, /--user-data-dir=/, "profil separe pour le navigateur JARVIS");
  assert.match(agent, /class CDP/, "client DevTools Protocol sans dependance");
  assert.match(agent, /TOUCHES_NAV/, "touches du navigateur en liste blanche");
  assert.match(agent, /Page\.setLifecycleEventsEnabled/, "attente du vrai chargement du nouveau document");
  assert.match(agent, /Page\.lifecycleEvent/, "attente du vrai chargement du nouveau document");
  assert.doesNotMatch(agent, /--remote-allow-origins/, "pas de porte ouverte aux origines distantes");
  assert.match(worker, /nav_lire/, "le modele sait lire la page");
  assert.match(worker, /nav_ouvrir/, "le modele sait ouvrir une page");
  assert.match(page, /<h3>Navigateur<\/h3>/);
  assert.match(page, /data-pc="nav_lire"/);
  assert.match(page, /data-pc="nav_ouvrir"/);
  assert.match(page, /data-pc="nav_onglet" data-cible="nouveau"/);
  assert.match(page, /id="pilote-nav-form"/);
  assert.match(page, /id="pilote-clique-form"/);
  assert.match(sw, /jarvis-coquille-v87/);
});

test("v182 : routines automatiques, rappels au cron et lecture du presse-papiers", () => {
  const page = lire("../public/index.html");
  const sw = lire("../public/sw.js");
  const serveur = lire("../espace_serveur.js");
  const worker = lire("../worker.js");
  const espace = lire("../public/espace.js");
  const css = lire("../public/espace.css");
  const agent = lire("../public/agent-pc.py");
  const racine = lire("../../agent_pc.py");
  assert.equal(agent, racine, "le script servi est identique a la source");
  assert.match(agent, /AGENT_PC_VERSION = "5"/);
  assert.match(agent, /if action == "lire_presse_papier":/);
  assert.match(serveur, /name: "espace_routine"/);
  assert.match(serveur, /export async function routinesExecuter\(/);
  assert.match(serveur, /CREATE TABLE IF NOT EXISTS espace_routines/);
  assert.match(serveur, /"lire_presse_papier"/);
  assert.match(worker, /routinesExecuter\(\{ env \}\)/);
  assert.match(worker, /action: "rappels"/);
  assert.match(worker, /const VERSION = "v202"/);
  assert.match(espace, /function vueRoutines\(/);
  assert.match(espace, /data-vue="routines"/);
  assert.match(espace, /data-action="routine-preset"/);
  assert.match(espace, /data-action="routine-nouvelle"/);
  assert.match(espace, /PRESETS_ROUTINES/);
  assert.match(css, /\.esp-routine /);
  assert.match(page, /Télécharger agent_pc\.py \(v5\)/);
  assert.match(sw, /jarvis-coquille-v87/);
  assert.doesNotMatch(page, /v=181/);
});

test("v183 : relais Claude Code local (agent PC v5, worker, outils, interface)", () => {
  const page = lire("../public/index.html");
  const sw = lire("../public/sw.js");
  const serveur = lire("../espace_serveur.js");
  const worker = lire("../worker.js");
  const agent = lire("../public/agent-pc.py");
  const racine = lire("../../agent_pc.py");
  assert.equal(agent, racine, "le script servi est identique a la source");
  assert.match(agent, /AGENT_PC_VERSION = "5"/);
  assert.match(agent, /def trouver_claude\(\):/);
  assert.match(agent, /def claude_question\(question\):/);
  assert.match(agent, /if action == "claude_question":/);
  assert.match(agent, /--permission-mode/, "Claude est lance sans demande de permission");
  assert.match(serveur, /claude_question: \{ danger: false \}/);
  assert.match(serveur, /"lire_presse_papier", "claude_question"/, "l'action est proposee au modele");
  assert.match(serveur, /export async function relaisClaude\(/);
  assert.match(serveur, /export const ATTENTE_CLAUDE_MS = 75000/);
  assert.match(serveur, /statut NOT IN \('annulee', 'faite', 'erreur'\)/, "un resultat tardif n'ecrase pas un echec");
  assert.match(serveur, /export async function pcNoterVu\(/);
  assert.match(serveur, /export async function pcEnLigne\(/);
  assert.match(worker, /const VERSION = "v202"/);
  assert.match(worker, /export function demandeClaude\(/);
  assert.match(worker, /export function promptRelaisClaude\(/);
  assert.match(worker, /async function demanderClaude\(/);
  assert.match(worker, /pcNoterVu\(\{ env \}\)/, "le passage de l'agent PC note sa presence");
  assert.match(worker, /etatChat\.etape = "claude"/);
  assert.match(worker, /dernierModeleUtilise = "claude-code:pc"/);
  assert.match(page, /Nouvelle version 5 :/);
  assert.match(page, /demande à Claude/);
  assert.match(page, /claude_question: "Question à Claude/);
  assert.match(page, /Télécharger agent_pc\.py \(v5\)/);
  assert.match(sw, /jarvis-coquille-v87/);
  assert.doesNotMatch(page, /v=182/);
});

test("v184 : voix rétablie (Fish s3-pro-free + secours navigateur) et messages simples rapides", () => {
  const page = lire("../public/index.html");
  const sw = lire("../public/sw.js");
  const worker = lire("../worker.js");
  assert.match(worker, /const VERSION = "v202"/);
  assert.match(worker, /export function modeleFish\(env\)/);
  assert.match(worker, /return "s3-pro-free"/);
  assert.match(worker, /const modele = modeleFish\(env\);/, "le modele gratuit actuel part dans l'en-tete Fish");
  assert.match(worker, /if \(modele !== "s3-pro-free" && m !== "s3-pro-free"\) corpsFish\.latency = "low";/, "latency low n'est pas envoye sur s3-pro-free");
  assert.doesNotMatch(worker, /env\.FISH_MODEL \|\| "s2\.1-pro-free"/, "l'ancien modele gratuit eteint n'est plus le defaut");
  assert.match(worker, /export function questionSimple\(/);
  assert.match(worker, /const simple = \(!revisions && !image\) \? questionSimple\(texte\) : false;/);
  assert.match(worker, /if \(simple\) \{ riche = false; archive = ""; \}/);
  assert.match(worker, /CONTEXTE_MAX_MS = 3000/);
  assert.match(page, /function parlerNavigateur\(/);
  assert.match(page, /window\.speechSynthesis\.speak\(u\)/);
  assert.match(page, /else await parlerNavigateur\(cle\)/, "une phrase sans audio serveur est lue par le navigateur");
  assert.match(page, /window\.speechSynthesis\.cancel\(\)/, "couper la voix coupe aussi la synthese navigateur");
  assert.match(page, /clearTimeout\(minuteur\)/, "le minuteur de la voix navigateur est libere");
  assert.match(page, /const t = brut\.replace\(\/\^\(\?:\(\?:eh\|he\|dis\)/, "memes motifs cote page que questionSimple") ;
  assert.match(page, /if \(enQuestion\(\) && !messageSansArchive\(texte\)\) corps\.archive = await archiveBridee/, "les messages simples et la conversation n'attendent pas l'archive Gemini");
  assert.match(page, /new Promise\(\(res\) => setTimeout\(\(\) => res\(""\), 300\)\)/, "l'archive ne bloque plus 3 s");
  assert.match(sw, /jarvis-coquille-v87/);
  assert.doesNotMatch(page, /v=183/);
});

test("v186 : veille proactive des mails, alertes dans la conversation et notifications", () => {
  const page = lire("../public/index.html");
  const sw = lire("../public/sw.js");
  const worker = lire("../worker.js");
  const espace = lire("../public/espace.js");
  const coquille = lire("../public/coquille.js");
  const veille = lire("../veille.js");
  assert.match(worker, /const VERSION = "v202"/);
  assert.match(worker, /import \{ veilleGmail \} from "\.\/veille\.js"/);
  assert.match(worker, /url\.pathname === "\/veille\/gmail"/);
  assert.match(worker, /veilleGmail\(env, \{\s*jetonGoogle, gmailLire, filEcrire, envoyerTelegram(?:, envoyerPush: push)?,\s*rediger: redigerAlertesVeille, ouvrirBoucle: cerveau\.boucleOuvrir,?\s*\}\)/, "le cron surveille les mails");
  assert.match(worker, /async function redigerAlertesVeille\(/);
  assert.match(worker, /messages de veille arrivent dans la conversation/);
  assert.match(veille, /export async function veilleGmail\(/);
  assert.match(veille, /export function classerMail\(/);
  assert.match(veille, /export function regrouperAlertes\(/);
  assert.match(veille, /C'était vous \?/);
  assert.match(veille, /ajoute à votre agenda/);
  assert.match(veille, /rédige une réponse/);
  assert.match(veille, /vérifie le lien/);
  assert.match(worker, /verification : le compte est suspendu/);
  assert.match(espace, /async function verifierAlertes\(/);
  assert.match(espace, /jarvis_alertes_vues/);
  assert.match(espace, /afficherNotification\("JARVIS"/);
  assert.match(espace, /banniereAlerte\(/);
  assert.match(espace, /window\.coquilleOuvrirChat/);
  assert.match(coquille, /window\.coquilleOuvrirChat =/);
  assert.match(sw, /notificationclick/);
  assert.match(sw, /jarvis-coquille-v87/);
  assert.match(page, /v202/);
  assert.doesNotMatch(page, /v=186/);
});

test("v186 : le cerveau perçoit, décide, agit, réfléchit et suit ses boucles", () => {
  const worker = lire("../worker.js");
  const cerveau = lire("../cerveau.js");
  const veille = lire("../veille.js");
  const cockpit = lire("../public/cockpit.html");
  const sw = lire("../public/sw.js");
  assert.match(worker, /import \* as cerveau from "\.\/cerveau\.js"/);
  assert.match(worker, /cerveau\.boucleCerveau\(env/);
  assert.match(worker, /cerveau\.observerReponse\(env, texte\)/);
  assert.match(worker, /cerveau\.contexte\(env\)/);
  assert.match(worker, /url\.pathname === "\/cerveau"/);
  assert.match(worker, /ouvrirBoucle: cerveau\.boucleOuvrir/);
  assert.match(cerveau, /export async function boucleCerveau\(/);
  assert.match(cerveau, /export function analyserSituation\(/);
  assert.match(cerveau, /export async function observerReponse\(/);
  assert.match(cerveau, /export async function contexte\(/);
  assert.match(cerveau, /cerveau_boucles/);
  assert.match(cerveau, /apprentissagesLire/);
  assert.match(veille, /ouvrirBoucle/);
  assert.match(cockpit, /data-vue="cerveau"/);
  assert.match(cockpit, /id="ck-vue-cerveau"/);
  assert.match(cockpit, /ck-cerveau-penser/);
  assert.match(cockpit, /id="ck-boucles"/);
  assert.match(cockpit, /id="ck-pensees"/);
  assert.match(sw, /cerveau/);
});

test("v187 : l'agent PC se télécharge et se lance sans passage manuel par Downloads", () => {
  const worker = lire("../worker.js");
  const page = lire("../public/index.html");
  const sw = lire("../public/sw.js");
  const cmd = lire("../public/Agent-PC.cmd");
  const rootCmd = lire("../../Agent-PC.cmd");
  assert.match(worker, /const VERSION = "v202"/);
  assert.match(worker, /TELECHARGEMENTS_PUBLICS/);
  assert.match(worker, /"\/agent-pc\.py"/);
  assert.match(worker, /"\/Agent-PC\.cmd"/);
  assert.match(worker, /telechargementPublic\(request, url\.pathname\)/);
  assert.match(page, /Invoke-WebRequest -UseBasicParsing/);
  assert.match(page, /Set-Content -Path/);
  assert.match(page, /JARVIS_CLE=/);
  assert.match(page, /\/Agent-PC\.cmd/);
  assert.match(page, /\/agent-pc\.py/);
  assert.equal(cmd, rootCmd, "le lanceur du depot et celui telechargeable sont identiques");
  assert.match(cmd, /curl\.exe -fsSL/);
  assert.match(cmd, /py -3 --version/);
  assert.match(cmd, /agent_pc\.py --boucle/);
  assert.equal(lire("../public/agent-pc.py"), lire("../../agent_pc.py"), "le fichier servi est le vrai agent");
  assert.match(sw, /jarvis-coquille-v87/);
  assert.match(page, /v202/);
});

test("agent PC : si Python refuse le certificat du site, les requetes passent par Windows", (t) => {
  const agent = lire("../public/agent-pc.py");
  const racine = lire("../../agent_pc.py");
  const cmd = lire("../public/Agent-PC.cmd");
  assert.equal(agent, racine, "le script servi est identique a la source");
  assert.match(agent, /def _requete\(/);
  assert.match(agent, /def _expliquer_ssl\(/);
  assert.match(agent, /def _lire_certificat_site\(/);
  assert.match(agent, /def _curl_requete\(/);
  assert.match(agent, /def _powershell_requete\(/);
  assert.match(agent, /CERTIFICATE_VERIFY_FAILED/);
  assert.match(agent, /"System32" \/ "curl\.exe"/, "curl.exe de Windows, pas celui d'un autre outil");
  assert.match(agent, /"System32" \/ "WindowsPowerShell" \/ "v1\.0" \/ "powershell\.exe"/, "chemin fixe de PowerShell 5.1");
  assert.match(agent, /"ctx": None/, "le contexte certifi est memorise");
  assert.match(agent, /\[Net\.ServicePointManager\]::SecurityProtocol/);
  assert.match(agent, /Invoke-WebRequest @params/);
  assert.match(agent, /"--data-binary"/);
  assert.match(agent, /"-K"/, "le jeton ne passe pas par la ligne de commande");
  assert.match(agent, /context=ctx/);
  assert.doesNotMatch(agent, /urllib\.request\.urlopen\(req, timeout=(?:45|90|8)\)/, "plus d'appel HTTPS direct sans repli");
  assert.match(cmd, /agent_pc\.py\.neuf/, "le lanceur reprend la derniere version de l'agent");
  assert.doesNotMatch(agent, /urlopen\(req, timeout=45\)/);
  assert.match(cmd, /findstr \/c:"def principal\(" "agent_pc\.py\.neuf"/, "le lanceur verifie que le fichier recu est bien l'agent");
  assert.match(cmd, /move \/Y "agent_pc\.py\.neuf" "agent_pc\.py"/);
  const script = [
    "import importlib.util, json, shutil, ssl, sys, threading, urllib.error, urllib.request",
    "from http.server import BaseHTTPRequestHandler, HTTPServer",
    "spec = importlib.util.spec_from_file_location('agent_pc', sys.argv[1])",
    "agent = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(agent)",
    "curl = shutil.which('curl')",
    "if not curl:",
    "    print('SANS_CURL'); sys.exit(0)",
    "class H(BaseHTTPRequestHandler):",
    "    def log_message(self, *a): pass",
    "    def repondre(self):",
    "        n = int(self.headers.get('Content-Length') or 0)",
    "        corps = self.rfile.read(n) if n else b''",
    "        if self.path == '/absent':",
    "            self.send_response(404); self.end_headers(); return",
    "        data = json.dumps({'ok': True, 'token': self.headers.get('X-Token'), 'ua': self.headers.get('User-Agent'), 'corps': corps.decode()}).encode()",
    "        self.send_response(200); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data)",
    "    do_GET = repondre",
    "    do_POST = repondre",
    "srv = HTTPServer(('127.0.0.1', 0), H)",
    "threading.Thread(target=srv.serve_forever, daemon=True).start()",
    "base = 'http://127.0.0.1:' + str(srv.server_port)",
    "d = json.loads(agent._curl_requete(curl, 'POST', base + '/test', b'{\"a\":1}', {'X-Token': 'secret', 'Content-Type': 'application/json', 'User-Agent': 'Jarvis-Agent-PC/5'}, 10))",
    "print('CURL', d['ok'], d['token'], d['ua'], d['corps'])",
    "try:",
    "    agent._curl_requete(curl, 'GET', base + '/absent', None, {}, 10)",
    "    print('HTTP404_MANQUE')",
    "except urllib.error.HTTPError as e:",
    "    print('HTTPCODE', e.code)",
    "agent.SITE = base",
    "def faux_urlopen(*a, **k):",
    "    raise urllib.error.URLError(ssl.SSLCertVerificationError(1, 'certificate has expired'))",
    "urllib.request.urlopen = faux_urlopen",
    "agent._curl_du_systeme = lambda: curl",
    "agent._powershell_du_systeme = lambda: ''",
    "brut = agent._requete('GET', base + '/repli', None, {'X-Token': 'secret'}, 10)",
    "print('REPLI', json.loads(brut)['ok'], agent._HTTPS['transport'])",
    "agent._HTTPS['transport'] = 'python'",
    "agent._HTTPS['diagnostic'] = True",
    "def reseau(*a, **k):",
    "    raise urllib.error.URLError('connexion refusee')",
    "urllib.request.urlopen = reseau",
    "try:",
    "    agent._requete('GET', base + '/x', None, {}, 10)",
    "    print('RESEAU_MANQUE')",
    "except urllib.error.URLError:",
    "    print('RESEAU', agent._HTTPS['transport'])",
    "agent._HTTPS['transport'] = 'curl'",
    "agent.CLE = 'secret'",
    "r = agent.appel('POST', '/actions-pc', {'id': 3})",
    "print('APPEL', r['ok'], r['corps'])",
    "srv.shutdown()",
  ].join("\n");
  const r = spawnSync("python3", ["-I", "-c", script, fileURLToPath(new URL("../../agent_pc.py", import.meta.url))], { encoding: "utf8", timeout: 60000 });
  if (r.error && r.error.code === "ENOENT") { t.skip("python3 absent"); return; }
  assert.equal(r.status, 0, String(r.stderr || "") + String(r.stdout || ""));
  if (/SANS_CURL/.test(r.stdout)) { t.skip("curl absent"); return; }
  assert.match(r.stdout, /CURL True secret Jarvis-Agent-PC\/5 \{"a":1\}/);
  assert.match(r.stdout, /HTTPCODE 404/);
  assert.match(r.stdout, /HTTPS refuse par Python/);
  assert.match(r.stdout, /essai avec la connexion securisee de Windows/);
  assert.match(r.stdout, /Connexion securisee via curl de Windows/);
  assert.match(r.stdout, /REPLI True curl/);
  assert.match(r.stdout, /RESEAU python/);
  assert.match(r.stdout, /APPEL True \{"id": 3\}/);
});

test("v183 : l'agent PC interroge Claude Code par stdin et retente sans --permission-mode", (t) => {
  if (process.platform === "win32") { t.skip("script shell de test"); return; }
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-claude-"));
  const faux = path.join(dossier, "claude");
  fs.writeFileSync(faux, "#!/bin/sh\n"
    + "for a in \"$@\"; do\n"
    + "  if [ \"$a\" = \"--permission-mode\" ]; then echo \"error: unknown option --permission-mode\" >&2; exit 2; fi\n"
    + "done\n"
    + "data=$(cat)\n"
    + "printf 'REPONSE:%s' \"$data\"\n");
  fs.chmodSync(faux, 0o755);
  const script = [
    "import importlib.util, os, sys",
    "spec = importlib.util.spec_from_file_location('agent_pc', sys.argv[1])",
    "agent = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(agent)",
    "dossier = sys.argv[2]",
    "os.environ['PATH'] = dossier + os.pathsep + os.environ.get('PATH', '')",
    "rep = agent.claude_question('Bonjour\\nMonde')",
    "print('REP=' + rep)",
    "os.environ['PATH'] = ''",
    "os.environ['USERPROFILE'] = dossier",
    "os.environ['APPDATA'] = dossier",
    "os.environ['TEMP'] = dossier",
    "try:",
    "    agent.claude_question('x')",
    "    print('SANS_ERREUR')",
    "except RuntimeError as e:",
    "    print('ERR=' + str(e))",
  ].join("\n");
  const r = spawnSync("python3", ["-I", "-c", script, fileURLToPath(new URL("../../agent_pc.py", import.meta.url)), dossier], { encoding: "utf8", timeout: 60000 });
  fs.rmSync(dossier, { recursive: true, force: true });
  if (r.error && r.error.code === "ENOENT") { t.skip("python3 absent"); return; }
  assert.equal(r.status, 0, String(r.stderr || "") + String(r.stdout || ""));
  assert.match(r.stdout, /REP=REPONSE:Bonjour\nMonde/);
  assert.match(r.stdout, /ERR=.*introuvable/);
  assert.doesNotMatch(r.stdout, /SANS_ERREUR/);
});

test("v181 : le pilote navigateur de l'agent PC fonctionne avec un Chrome simule", (t) => {
  const r = spawnSync("python3", ["-I", fileURLToPath(new URL("./navigateur_pc.py", ici))], { encoding: "utf8", timeout: 60000 });
  if (r.error && r.error.code === "ENOENT") { t.skip("python3 absent"); return; }
  assert.equal(r.status, 0, String(r.stderr || "") + String(r.stdout || ""));
  assert.match(r.stdout, /NAV_OK/);
});

test("v180 : l'agent refuse d'ouvrir un fichier avec ouvrir_dossier", (t) => {
  const script = [
    "import importlib.util, os, sys, tempfile",
    "spec = importlib.util.spec_from_file_location('agent_pc', sys.argv[1])",
    "agent = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(agent)",
    "vus = []",
    "agent.os.startfile = lambda p: vus.append(p)",
    "d = tempfile.mkdtemp()",
    "f = os.path.join(d, 'piege.exe')",
    "open(f, 'w').write('x')",
    "try:",
    "    agent.ouvrir_dossier(f)",
    "    print('FILE_ACCEPTED')",
    "except ValueError:",
    "    print('FILE_REFUSED')",
    "print('SF_FILE', len(vus))",
    "agent.ouvrir_dossier(d)",
    "print('SF_DIR', len(vus))",
    "print('OK_DIR', vus[0] == d)",
  ].join("\n");
  const r = spawnSync("python3", ["-I", "-c", script, fileURLToPath(new URL("../../agent_pc.py", ici))], { encoding: "utf8" });
  if (r.error && r.error.code === "ENOENT") { t.skip("python3 absent"); return; }
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /FILE_REFUSED/);
  assert.match(r.stdout, /SF_FILE 0/);
  assert.match(r.stdout, /SF_DIR 1/);
  assert.match(r.stdout, /OK_DIR True/);
});

test("v194 : réponses rapides, mode Questions développé, accusé de réception et voix continue", () => {
  const worker = lire("../worker.js");
  const page = lire("../public/index.html");
  const sw = lire("../public/sw.js");
  assert.match(worker, /const VERSION = "v202"/);
  assert.match(worker, /export const SYSTEM_VIF = \[/);
  assert.match(worker, /const CONSIGNE_ESPACE_VIVE =/);
  assert.match(worker, /const OUTILS_VIF = \[/);
  assert.match(worker, /function recherchePrevue\(texte, memes, o\)/);
  assert.match(worker, /conversationVive \? "chat-rapide" : "chat"/);
  assert.match(worker, /useCase === "chat-rapide" \? 2500 : 6000/);
  assert.match(worker, /maxOutputTokens: 400/);
  assert.match(worker, /maxOutputTokens: 6500/);
  assert.match(worker, /aussi complète et développée que Gemini/);
  assert.match(worker, /if \(typeof o\.onAck === "function" && recherchePrevue\(texte, memes, o\)\) o\.onAck\(ACK_RECHERCHE\)/);
  assert.match(worker, /export const ACK_RECHERCHE = "Je suis en train de rechercher ça sur le net, Monsieur\.";/);
  assert.match(worker, /export function ackPrevu\(texte, memes, o\)/);
  assert.match(worker, /if \(det && modeDemande !== "fluide"\) expert = det;/, "aucune promotion experte en conversation");
  assert.match(worker, /\+ consignePreferences\(prefs\)\s*\n\s*\+ consigneMode\(o\)/, "le mode s'impose aussi dans le flux");
  assert.match(worker, /if \(ackImmediat\) envoyerAck\(ackImmediat\);/);
  assert.match(worker, /if \(!aParle\) envoyerAck\(ACK_COURT\);/);
  assert.match(worker, /\}, ACK_DELAI_MS\);/);
  assert.match(worker, /ctxOpts = conversationFlux \? \{ rapide: true \}/);
  assert.match(page, /if \(enQuestion\(\) && !messageSansArchive\(texte\)\) corps\.archive = await archiveBridee/, "pas d'archive Gemini en conversation");
  assert.match(page, /ackDit = o\.ack;/);
  assert.match(page, /messages\[place\]\.texte = complet \|\| ackDit;/);
  assert.match(page, /voix\.pousser\(ackDit \+ " "\)/);
  assert.match(page, /phraseEnCours = paroles;/);
  assert.match(page, /for \(let essai = 0; essai < 2; essai \+= 1\)/);
  assert.match(page, /\?v=202/);
  assert.match(sw, /\?v=202/);
  assert.doesNotMatch(page, /\?v=193/);
  assert.doesNotMatch(sw, /\?v=193/);
});

test("v193 : alertes push Web Push (application fermée) et briefs automatiques", () => {
  const worker = lire("../worker.js");
  const push = lire("../push.js");
  const page = lire("../public/index.html");
  const sw = lire("../public/sw.js");
  const espace = lire("../public/espace.js");
  const veille = lire("../veille.js");
  const cerveau = lire("../cerveau.js");
  const serveur = lire("../espace_serveur.js");
  const dimensions = lire("../dimensions.js");
  assert.match(worker, /const VERSION = "v202"/);
  assert.match(worker, /import \{[^}]*envoyerPush[^}]*\} from "\.\/push\.js"/);
  assert.match(push, /export async function chiffrerPush\(/);
  assert.match(push, /export async function signerVapid\(/);
  assert.match(push, /export async function genererClesVapid\(/);
  assert.match(push, /export async function envoyerPush\(/);
  assert.match(push, /"aes128gcm"/);
  assert.match(push, /"HKDF"/);
  assert.match(push, /push_abonnements/);
  assert.match(push, /push_cles/);
  for (const route of ["/push/cle", "/push/etat", "/push/abonner", "/push/desabonner", "/push/essai"]) {
    assert.match(worker, new RegExp('url\\.pathname === "' + route.replace(/\//g, "\\/") + '"'));
  }
  assert.match(worker, /async function notifierPush\(/);
  assert.match(worker, /async function veilleQuotidienneCron\(/);
  assert.match(worker, /veilleQuotidienneCron\(env, push\)/);
  assert.match(worker, /export \{[^}]*veilleQuotidienneCron \};/);
  assert.match(dimensions, /const briefQuotidien = type === "matin" \|\| type === "soir"/);
  assert.match(worker, /r\.envoye \|\| r\.type === "silence" \|\| r\.raison === "déjà dit"/);
  assert.match(worker, /envoyerPush: push/);
  assert.match(worker, /quotidien_" \+ type/);
  assert.match(worker, /h === 7 \? "matin" : \(h === 19 \? "soir" : ""\)/);
  assert.match(sw, /addEventListener\("push"/);
  assert.match(sw, /showNotification\(/);
  assert.match(sw, /e\.notification\.data/);
  assert.match(espace, /data-action="push"/);
  assert.match(espace, /data-action="push-test"/);
  assert.match(espace, /data-action="push-off"/);
  assert.match(espace, /\/push\/desabonner/);
  assert.match(espace, /async function verifierPush\(/);
  assert.match(espace, /async function desactiverPush\(/);
  assert.match(espace, /pushManager\.subscribe\(/);
  assert.match(espace, /\/push\/abonner/);
  assert.match(espace, /\/push\/essai/);
  assert.match(espace, /applicationServerKey/);
  assert.match(veille, /ctx\.envoyerPush/);
  assert.match(cerveau, /ctx\.envoyerPush/);
  assert.match(serveur, /ctx\.envoyerPush/);
  assert.match(dimensions, /ctx\.envoyerPush/);
  assert.match(page, /\?v=202/);
  assert.match(sw, /\?v=202/);
  assert.doesNotMatch(page, /\?v=192/);
});

test("v195 : Skydive — page dédiée, agent Windows, outil de chat et téléchargements", () => {
  const worker = lire("../worker.js");
  const sw = lire("../public/sw.js");
  const page = lire("../public/index.html");
  const skydive = lire("../skydive.js");
  const serveur = lire("../espace_serveur.js");
  const html = lire("../public/skydive.html");
  const css = lire("../public/skydive.css");
  const js = lire("../public/skydive.js");
  const agent = lire("../public/skydive-pc.py");
  const cmd = lire("../public/Skydive-PC.cmd");
  assert.match(worker, /const VERSION = "v202"/);
  assert.match(worker, /import \{ skydiveAction, skydiveAgent \} from "\.\/skydive\.js"/);
  assert.match(worker, /TELECHARGEMENTS_PUBLICS = new Set\(\["\/agent-pc\.py", "\/Agent-PC\.cmd", "\/skydive-pc\.py", "\/Skydive-PC\.cmd", "\/freefall-pc\.py", "\/Freefall-PC\.cmd"\]\)/);
  assert.match(worker, /url\.pathname === "\/skydive" && request\.method === "POST"/);
  assert.match(worker, /url\.pathname === "\/skydive\/agent"/);
  assert.match(worker, /async function appelModeleSkydive/);
  assert.match(worker, /skydive: skydiveLancee/);
  assert.match(worker, /d\.name === "skydive"/);
  assert.match(serveur, /nom === "skydive"/);
  assert.match(serveur, /async function outilSkydive/);
  assert.match(skydive, /export async function skydiveAction/);
  assert.match(skydive, /export async function skydiveAgent/);
  assert.match(skydive, /thinkingLevel: "low"/);
  assert.match(skydive, /responseMimeType: "application\/json"/);
  assert.match(skydive, /MAX_ETAPES = 40/);
  assert.match(skydive, /RACCOURCIS_INTERDITS/);
  assert.match(html, /skydive\.css\?v=202/);
  assert.match(html, /skydive\.js\?v=202/);
  assert.match(html, /Skydive-PC\.cmd/);
  assert.match(html, /skydive-pc\.py/);
  assert.match(css, /\.sk-ecran/);
  assert.match(css, /body\.sk-page \{[^}]*display: flex !important;/);
  assert.match(css, /\.sk-tete \{[^}]*display: flex !important;/);
  assert.match(js, /trop_tard/);
  assert.match(js, /speechSynthesis/);
  assert.match(js, /SpeechRecognition/);
  assert.match(js, /repondreConfirmation\("confirmer"\)/);
  assert.match(js, /repondreConfirmation\("refuser"\)/);
  assert.match(js, /op: "stop"/);
  assert.match(agent, /Échap ×2/);
  assert.match(agent, /def principal\(/);
  assert.match(agent, /SKYDIVE_VERSION = "1"/);
  assert.match(cmd, /skydive-pc\.py/);
  assert.match(cmd, /--boucle/);
  assert.match(page, /data-pilote="skydive"/);
  assert.match(page, /o\.fin && o\.skydive/);
  assert.match(page, /location\.href = "\/skydive"/);
  assert.match(sw, /"\/skydive"/);
  assert.match(sw, /\/skydive\.js\?v=202/);
  assert.match(lire("../../skydive_pc.py"), /def principal\(/);
  assert.match(lire("../../Skydive-PC.cmd"), /skydive_pc\.py --boucle/);
});
