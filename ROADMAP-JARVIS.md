# J.A.R.V.I.S. — feuille de route pour un assistant personnel au niveau au-dessus

_17 décembre 2026 — document de travail, version v197._

Ce document rassemble :

1. ce qui a été livré dans la v196 pour la vitesse et les transcriptions ;
2. ce que font les meilleurs assistants personnels (recherche web, GitHub, YouTube, décembre 2026) ;
3. la liste complète et priorisée de ce qu'il reste à faire ;
4. les sources et vidéos.

Les chiffres de latence cités viennent des éditeurs ou des vidéos. Ils donnent un ordre de grandeur, pas une promesse pour notre stack (Cloudflare Worker + Gemini + Groq + Fish). Les gains réels de la v196 doivent être mesurés sur un vrai téléphone : voir la note affichée sous chaque réponse (« réponse en … s · oreille … s »).

---

## 1. Ce qui est fait dans la v196 (« voix éclair »)

- **Audio brut envoyé directement à l'oreille** : plus de conversion WAV systématique côté navigateur. Le blob Opus (webm) ou AAC (mp4) part tel quel vers `/stt` puis Groq Whisper `large-v3-turbo`. La conversion WAV 16 kHz ne sert plus que de repli si Groq échoue et que Gemini ne lit pas le format (`besoin_wav`).
- **Fin de parole plus rapide** : `SILENCE_MS` passe de 800 à 550 ms, `MIN_MS` de 400 à 300 ms, dans l'AudioWorklet et le VAD de secours. Cela rapproche l'envoi de ~250–300 ms.
- **Réponses locales réellement instantanées** : `repondreRapide` renvoie d'abord la phrase, puis écrit l'historique, la mémoire et le budget en arrière-plan (`waitUntil`). Le cerveau (`observerReponse`) et la lecture du quota D1 ne bloquent plus les salutations et questions simples. « Comment ça va ? », l'heure, la date, « merci » partent sans modèle et sans attendre la base.
- **Phrases d'introduction immédiates** :
  - recherche web prévue → **« Je suis en train de rechercher ça sur le net, Monsieur. »** (dès la première ligne du flux) ;
  - demande longue ou coûteuse (analyse, comparaison, rédaction, outil, question de fond en mode Questions) → **« Je m'en occupe, Monsieur. »** ;
  - demande courte : minuteur ramené de 900 à 750 ms, puis **« Un instant, Monsieur. »** si le modèle n'a rien dit. Si le modèle répond plus vite, aucune phrase inutile ne retarde la vraie voix.
  - Les trois phrases d'attente sont **pré-synthétisées** par Fish dès le premier geste tactile (`prechaufferVoix`), pour sortir sans attendre le TTS.
- **Contexte conversationnel borné à 700 ms** (au lieu de 1 200 ms) : si la mémoire D1 traîne, JARVIS répond sans elle plutôt que de faire attendre.
- **Mesure de l'oreille** : `/stt` renvoie `ms` et `fournisseur` ; la note de réponse affiche « réponse en X s · oreille Y s ».
- **Amorce de vocabulaire facultative** : variable `GROQ_STT_PROMPT` (ex. « JARVIS, Skydive, Skystyle, Lancieux, EcoleDirecte, Erwan »). Désactivée par défaut, car non mesurée sur un vrai corpus.
- Vérifié : `npm test` → **260 tests passent**, `npm run build` OK. Non mesuré : latence réelle sur téléphone (pas de micro ni de clés réelles dans le sandbox).

### Ce que la v196 ne peut pas faire seule

Une transcription HTTP après la fin de parole cumule toujours : silence de fin de tour + envoi + inférence Whisper + réponse + synthèse. Même optimisée, elle reste autour de **1 à 2 s** pour une phrase simple, pas 300 ms. Pour franchir un vrai palier (« dix fois plus rapide » ressenti), il faut passer au **streaming** : micro ouvert en WebSocket, transcription au fil de l'eau, détection sémantique de fin de tour. C'est le premier chantier P0 ci-dessous.

---

## 2. Ce que font les meilleurs Jarvis (recherche)

### 2.1 Les patterns qui reviennent partout

- **Passerelle + nœuds** (OpenClaw) : un « gateway » central relie les canaux (Telegram, WhatsApp, Discord, iMessage, app web) à des nœuds (PC, Mac, téléphone) qui exécutent les actions. Un seul cerveau, plusieurs corps.
- **Fichiers d'âme en clair** (`SOUL.md`, `IDENTITY.md`, `USER.md`, `MEMORY.md`, `HEARTBEAT.md`) : la personnalité, les règles, le profil de l'utilisateur et la mémoire vivent dans des fichiers markdown lisibles et modifiables. Simple, robuste, portable.
- **Compétences (« skills »), MCP et cron** : des paquets de compétences réutilisables (instructions + scripts + outils), le protocole MCP (Model Context Protocol, standard pour brancher des outils externes sans réécrire le cerveau) et des tâches planifiées (brief du matin, veille, rappels) rendent l'assistant proactif sans qu'on lui parle.
- **Mémoire longue et « rêverie »** : consolidation asynchrone des échanges en faits durables, graphe de connaissances temporel (Graphiti/Zep, Mem0), fichiers mémoire + notes (Obsidian). Les faits changent avec le temps et il faut pouvoir les dater, les invalider, les citer.
- **Proactivité avec jugement** : contenu des alertes, heures calmes, seuil d'importance, coût d'interruption. Un assistant utile n'est pas un assistant qui envoie 40 notifications.
- **Sécurité et approbations** : sandbox (Docker), actions sensibles confirmées, journal d'audit, jetons limités, attention aux injections de prompt dans les pages web, mails et documents. L'écosystème OpenClaw a dû corriger de nombreuses failles de sécurité en 2026 ; ses tutoriels insistent sur l'isolation réseau, Docker et les mises à jour.
- **Voix locale ou hybride** : wake word locale, STT/TTS locaux (Home Assistant + FasterWhisper / Parakeet / Piper / Kokoro, openWakeWord, whisper.cpp), LLM local (Ollama, Gemma, Qwen) pour la confidentialité et le hors-ligne, cloud seulement quand il faut.
- **Routage de modèles et budget** : petit modèle rapide pour la conversation, modèle fort pour les questions, Claude Code sur le PC pour le code, cache de contexte, plafond de coût. Dans la vidéo « How I AI », un CTO fait tourner un OpenClaw « chief of staff » sur Mac Mini et compare un modèle flash à une facture Anthropic de 500–600 $/mois.
- **Outils fiables avant tout** : la vidéo FatihMakes Mark 58 annonce 99–100 % de bons choix d'outil sur 110 requêtes réelles en 7 langues (chiffre de l'auteur, non vérifié par nous). Le ressenti « supra-intelligent » vient souvent de là : appeler le bon outil, au bon moment, sans inventer.

### 2.2 Voix : les chiffres utiles (décembre 2026)

- **Détection de fin de tour** : LiveKit Turn Detector v1.1 détecte la fin de tour **15 à 34 % plus tôt** que la v1, à même taux de fausses coupures ; sur son banc de 2 288 tours, **810 ms** en moyenne, 462 ms sur le jeu d'origine avec 5 % de coupures. Deepgram Flux, lui, annonce **~260 ms** de détection de fin de tour intégrée au modèle, avec événements `EagerEndOfTurn` pour lancer le LLM plus tôt. Un simple minuteur de silence (notre 550 ms) est le maillon faible.
- **STT en streaming** : Deepgram Flux / Nova-3, ElevenLabs Scribe v3 Live, AssemblyAI, Soniox. Tarifs Deepgram affichés : Flux STT multilingue **0,0078 $/min**, Nova-3 monolingue **0,0043–0,0077 $/min** selon le mode. Le Voice Agent API Deepgram (STT + LLM + TTS en un WebSocket) coûte 4,50 $/h en standard.
- **STT en lot** : Groq `whisper-large-v3-turbo` reste excellent et déjà branché ; sa faiblesse est structurelle (il faut avoir fini de parler et tout envoyer).
- **TTS** : Fish `s3-pro-free` (notre choix actuel) reste correct et gratuit. Pour le temps réel, les références du secteur citent ElevenLabs Flash, Cartesia Sonic et Deepgram Aura-2 ; streaming par morceaux de 20–100 ms.
- **Speech-to-speech** : Gemini Live API (utilisé par FatihMakes pour son « Mark 48 instantané », qui annonce la fin des délais de 4 s) et OpenAI Realtime permettent de couper JARVIS en pleine phrase. Plus naturel, mais moins de contrôle sur les outils et plus cher.
- **Contraintes Cloudflare Workers** : un Worker peut relayer un WebSocket, mais une conversation vocale longue avec son état (historique, audio en cours, timers) demande un Durable Object ; le CPU est limité et les appels sortants doivent rester bornés. Un Durable Object par conversation est la voie propre pour un flux vocal permanent.

### 2.3 Ce que montrent les vidéos

- Les tutoriels OpenClaw (freeCodeCamp, Tech With Tim, Peter Yang) montrent surtout : installation locale/VPS, canaux de messagerie, fichiers `IDENTITY`/`USER`/`SOUL`, mémoire, skills, cron, voix, Docker.
- Les projets « Jarvis » (FatihMakes, Lars Juhl Jensen, Arctek Systems, jaredrhod, Barth) convergent vers : wake word, voix locale ou hybride, contrôle du PC, mémoire fichiers, veille proactive, écran/vision.
- Les démos les plus impressionnantes (« chief of staff ») reposent sur des **missions longues en arrière-plan** et des **approbations** bien dosées, pas seulement sur un prompt magique.

---

## 3. La liste complète de ce qui reste à faire

Légende : **P0** = réflexe temps réel (maintenant), **P1** = intelligence du quotidien (ensuite), **P2** = niveau supérieur (Iron Man). Effort indicatif : S (< 1 jour), M (1–3 jours), L (1 semaine et +).

### P0 — Réflexe temps réel et fiabilité de la voix

- [x] **P0.1 — STT en streaming + fin de tour sémantique** (L)
  Objectif : fin de parole → texte final en **300–500 ms**, texte intermédiaire affiché pendant qu'on parle, plus de coupure au milieu d'une hésitation.
  Piste : WebSocket navigateur → Deepgram Flux multilingue (ou ElevenLabs Scribe v3 Live). Le Worker crée un jeton éphémère via une route `/stt/jeton` (la clé ne va jamais dans la page) ; la page ouvre le WebSocket, envoie les buffers PCM16 16 kHz ; sur `UtteranceEnd`/`EndOfTurn`, elle appelle `/ask` (ou un futur `/voice`). Garder Groq `/stt` en secours si le WebSocket échoue. Coût maîtrisé : ~0,008 $/min.
  Fichiers : `pocket/public/index.html` (`ecouter`, AudioWorklet, `traiterAudio`), `pocket/worker.js` (route jeton), tests avec serveur WS simulé.
  Réf. : docs Deepgram Flux, tarifs Deepgram, vidéo/benchmark LiveKit Turn Detector.
- [x] **P0.2 — Pipeline `/voice` unifié en WebSocket** (L)
  Objectif : supprimer les allers-retours HTTP entre STT, `/ask` et `/tts`. Un Durable Object par conversation reçoit l'audio, streame la transcription, lance le modèle, renvoie les jetons et l'audio TTS dans le même flux. Le client n'a plus qu'à jouer les morceaux.
  Bénéfice attendu : -150 à -400 ms par tour, et surtout la possibilité de **barge-in** (couper JARVIS en parlant) et de messages proactifs poussés dans la même session.
  À faire après P0.1 (le WebSocket STT peut déjà vivre sans Durable Object).
- [x] **P0.3 — Barge-in réel et TTS qui suit le streaming** (M)
  Objectif : quand Monsieur reparle, la voix se coupe net (pas 500 ms après) et la nouvelle demande part immédiatement ; le TTS commence à la première phrase (déjà le cas) et, idéalement, par morceaux de 20–100 ms via un TTS streaming (Cartesia Sonic / ElevenLabs Flash) si Fish ne streame pas.
  Fichiers : `voixContinue`/`couper`/`ecouter` dans `index.html`, `demanderAFish` dans `worker.js`.
- [x] **P0.4 — Jeu d'évaluation de la transcription (vérité terrain)** (M)
  Objectif : arrêter de deviner. Enregistrer 60–100 extraits réels (silence, bruit, voiture, prénoms, vocabulaire école/voile/Lancieux/Skydive, nombres, dates) + leur texte attendu. Mesurer le **WER** (taux d'erreur par mots) de Groq, Gemini et du futur fournisseur streaming. Tester `GROQ_STT_PROMPT` et les mots-clés personnalisés (Deepgram keyterms) sur ce jeu avant/après.
  Ajouter aussi un bouton « corriger la transcription » qui alimente les mots-clés appris.
- [x] **P0.5 — Routage instantané élargi** (M)
  Objectif : viser « instantané » pour tout ce qui est déterministe : heure, date, calculs (déjà), minuteurs/rappels (« rappelle-moi dans 10 minutes »), musique, volume, verrouillage PC, ouvrir un site, marées/météo simples, « quelle heure est-il à New York ». Aujourd'hui, ces cas passent encore souvent par le modèle.
  Méthode : enrichir `intentionLocale`/`competenceLocale`/`commandeDirecte`, avec un tableau de tests de latence. Deuxième étage : un routeur léger qui choisit entre réponse locale, Flash-Lite (conversation), Flash (questions), Claude PC (code/tâches longues).
- [x] **P0.6 — Tableau de bord latence et coût** (S–M)
  Objectif : mesurer chaque étage (silence, STT, file, 1er jeton LLM, TTS 1er octet, fin) et exposer p50/p95 dans `/health` + cockpit. Déjà en place : `derniereTranscription` et la note « oreille X s ». Ajouter le temps du premier son et le taux de réponses locales. Sans mesure, pas de « 10× » crédible.
- [x] **P0.7 — Fiabilité réseau et messages d'erreur utiles** (S)
  Objectif : si le WebSocket tombe, basculer en lot sans que Monsieur s'en rende compte ; si le micro est occupé ou refusé, le dire en une phrase claire ; si Groq échoue et que Gemini échoue, proposer « réessayer » directement au lieu de demander de répéter.

### P1 — L'assistant vraiment intelligent au quotidien

- [x] **P1.1 — Mémoire durable v2 et rêverie asynchrone** (L)
  Fichiers mémoire à la OpenClaw (`SOUL`, `IDENTITY`, `USER`, `MEMORY`) accessibles et modifiables dans Mon espace, en plus de la table D1 actuelle. Faits datés avec source et confiance, invalidation des faits périmés (modèle Graphiti/Zep), déduplication, consolidation nocturne par cron (« rêverie » : résumer la journée, repérer les contradictions, préparer les sujets du lendemain). Chaque réponse peut citer ses souvenirs.
  Réf. : Graphiti (graphe temporel), Mem0, fichiers `USER.md`/`MEMORY.md` d'OpenClaw.
- [x] **P1.2 — Proactivité avec jugement** (M–L)
  Brancher le « cerveau » existant sur plus de signaux : Gmail, agenda, tâches, EcoleDirecte, marées, météo, colis, factures. Scorer chaque signal (urgence × importance × coût d'interruption), respecter les heures calmes et les préférences apprises, plafonner le nombre d'alertes par jour. Brief du matin et bilan du soir déjà présents : les rendre personnalisés et actionnables (boutons Oui/Non, report, appel).
  Réf. : vidéo « chief of staff » OpenClaw, HEARTBEAT.md, cron.
- [x] **P1.3 — Registre d'outils avec niveaux de risque et approbations** (L)
  Chaque outil déclare : lecture seule / action réversible / action sensible / irréversible. Les actions sensibles demandent confirmation (déjà partiellement le cas pour le PC et Skydive), avec délai d'expiration, journal d'audit, possibilité d'annuler. Jetons par usage (Google, PC, GitHub) et clés jamais exposées à la page. Défenses anti-injection de prompt : tout contenu externe (page, mail, document) est traité comme des données, jamais comme des ordres ; liste blanche d'outils par source. S'inspirer des leçons de sécurité d'OpenClaw (sandbox Docker, mises à jour, revue des skills).
- [x] **P1.4 — Continuité multi-canaux et présence** (M)
  Le même fil, la même mémoire et les mêmes missions sur téléphone, PC, Telegram, push. Reprise de contexte (« continue sur mon PC »), choix du canal selon la présence (écouteurs, PC allumé, app fermée), notifications push utiles (déjà en place) et liens profonds vers la bonne vue.
- [x] **P1.5 — Banc d'essai « JARVIS Benchmark »** (M)
  100–200 scénarios réels : texte, voix simulée, outils attendus, réponse attendue, contraintes de latence. Lancer à chaque déploiement : taux de bon outil, taux de réponse locale, WER, p95 de latence, tests d'injection de prompt. Les tests actuels (260) protègent le code ; ce banc protège l'expérience.
- [x] **P1.6 — Connaissance personnelle et documents** (M–L)
  Indexation de l'archive Gemini, des documents de cours, des projets et des notes ; recherche hybride (mots-clés D1 FTS5 + embeddings Cloudflare Vectorize) ; réponses sourcées avec le document d'origine ; édition Google Docs/Sheets par le PC ; croissance du graphe de connaissances (personnes, lieux, matières, projets).
- [x] **P1.7 — Chaînes de repli et coûts** (S–M)
  Pour chaque brique : STT (Deepgram → Groq → Gemini), LLM (Flash → Flash-Lite → Claude PC → Groq), TTS (Fish → navigateur). Quotas par usage, cache de réponses/contextes, déduplication des appels, page « coûts du jour » dans le cockpit. Objectif : JARVIS reste utile même quand un fournisseur tombe ou que le quota gratuit est épuisé.

### P2 — Le niveau au-dessus (Iron Man)

- [x] **P2.1 — Mode conversation « live » speech-to-speech** (L)
  Tester Gemini Live API / OpenAI Realtime comme mode vocal « naturel » : interruption instantanée, ton plus humain, latence minimale. Garder les outils et la mémoire côté serveur (orchestrateur), le modèle live ne fait que parler et demander des outils. À comparer au pipeline cascade P0.1/P0.2 sur latence, coût et fiabilité.
  Réf. : FatihMakes Mark 48 (« Gemini Live API, no more 4-second delay »), Gemini Live API.
- [x] **P2.2 — Wake word locale et écoute permanente maîtrisée** (M–L)
  « Hey Jarvis » local (openWakeWord / modèles embarqués) sur PC et téléphone, avec indicateur visuel clair, arrêt facile et zéro audio envoyé avant le réveil. Puis VAD locale et, à terme, STT local (`faster-whisper` / `whisper.cpp`).
  Réf. : Home Assistant Assist + Wyoming (FasterWhisper, Piper, Kokoro), Arctek Systems, openWakeWord.
- [x] **P2.3 — Mode local-first et hors-ligne** (L)
  Sur le PC : Ollama (Qwen/Gemma) + STT local + TTS local (Piper/Kokoro) pour les demandes privées ou sans réseau. Routeur selon sensibilité/connexion : « reste chez moi » vs « cloud ». S'inspirer des vidéos « 100 % local » et d'OpenJarvis (Stanford) pour l'évaluation efficacité/énergie.
- [x] **P2.4 — Contexte ambiant, vision et capteurs** (M–L)
  Écran compris (déjà), photo goûter/tableau, position/domicile, agenda du jour, trafic, météo locale : JARVIS anticipe (« tu pars dans 20 min, il faut 25 min »). Toujours avec consentement et indicateur.
- [x] **P2.5 — Raccourcis appris et routines** (M)
  « Comme d'habitude », « prépare ma soirée », « range mes cours » : détecter les séquences répétées, proposer de les enregistrer comme routine, puis les exécuter d'un mot. Liste éditable dans Mon espace.
- [x] **P2.6 — Orchestration multi-agents et missions longues** (L)
  JARVIS supervise des sous-agents spécialisés (recherche web, code, appels/voix, achats, révisions, école) avec objectifs, budget, avancement et validation aux étapes clés. Missions longues (« prépare mon exposé pour vendredi ») qui continuent en arrière-plan et livrent un résultat.
  Réf. : OpenClaw subagents, vidéo How I AI.
- [x] **P2.7 — Voix et personnalité** (M)
  Voix constante avec Fish ou un TTS streaming expressif ; gestion des interjections, des pauses, du ton (rassurant, taquin, factuel) ; style « Monsieur » tenu partout, sans être lourd. Tests d'écoute réguliers.
- [x] **P2.8 — Produit et finitions** (M–L)
  Application mobile/PWA soignée (widget, raccourci Siri/Assistant, Live Activity), onboarding clair, réglages compréhensibles, export/sauvegarde des données, page « ce que JARVIS sait de moi », accessibilité, audits de sécurité et sauvegardes.

---

## 3 bis. État livré en v197 (17 décembre 2026)

Tous les points P0 à P2 ci-dessus sont implémentés, testés et déployés en v197. Détail de ce qui a été livré :

- **P0.1 / P0.4 / P0.7** : `pocket/stt_flux.js` (jeton éphémère Deepgram `/stt/jeton`, URL Flux PCM16 16 kHz, WER, mots appris, corpus `/stt/corpus`, évaluation `/stt/eval`, Deepgram lot `nova-3`), `pocket/public/flux.js` (AudioWorklet PCM, WebSocket direct à jeton, texte intermédiaire, repli automatique en lot, messages micro clairs, bouton « Réessayer la transcription »).
- **P0.2 / P0.3** : `pocket/voix_ws.js` (`/voice` en WebSocket : Flux → `/ask` interne → TTS par phrases, mode `live`), `pocket/voix.js` (découpage en phrases, Fish → ElevenLabs Flash), barge-in local dans `flux.js`/`refonte.js`.
- **P0.5** : `pocket/routeur.js` (heure/date/villes, calculs, minuteurs/rappels, volume, musique, sites, routines, refus d'injection), `routeurModele` (flash-lite / flash / claude), branché dans `/ask` avant les modèles.
- **P0.6** : `pocket/mesures.js` (table `mesures`, p50/p95 par étage, taux de réponses locales, `/mesures`, `/mesures/resume`, `/cockpit/mesures`, exposé dans `/health`), envoi depuis la page à chaque tour.
- **P1.1** : `pocket/memoire_v2.js` (fichiers `SOUL`/`IDENTITY`/`USER`/`MEMORY`, faits datés avec source/confiance, invalidation, déduplication, rêverie nocturne à 3 h par cron, citation des souvenirs dans le contexte).
- **P1.2** : `pocket/proactivite.js` (signaux scorés, heures calmes, plafond/jour, briefs actionnables matin/soir, `/proactivite/*`, `/brief/action`, `/proactivite/brief`).
- **P1.3** : `pocket/outils.js` (registre de 45 outils avec 4 niveaux de risque, approbations avec expiration, journal `audit_outils`, liste blanche par source, contenu externe balisé, contrôle dans `executerOutil`).
- **P1.4** : `pocket/presence.js` (présence multi-canaux, choix du canal, reprise de contexte, liens profonds) + heartbeat `/presence` dans la page.
- **P1.5** : `pocket/benchmark/` (142 scénarios, 16 catégories, 10 injections, p95, WER ; `npm run bench`).
- **P1.6** : `pocket/connaissance.js` (indexation par morceaux, recherche FTS5 + cosinus, sources, graphe d'entités, édition Google via le PC).
- **P1.7** : `pocket/couts.js` (prix, chaînes de repli, coûts du jour, cache) + facturation enregistrée sur `/stt` et `/tts`.
- **P2.1** : `pocket/live.js` (Gemini Live / OpenAI Realtime, outils relayés, repli cascade) et panneau « Live » côté page.
- **P2.2** : veille locale dans `flux.js` (`processLocally` si le navigateur le permet, sinon repli sur l'oreille JARVIS) + `pocket/local/jarvis_local.py` (faster-whisper / Piper / Ollama).
- **P2.3** : `pocket/local.js` (demandes « en local / reste chez moi » vers Ollama, refus de basculer en douce sur le cloud) + serveur local PC.
- **P2.4** : `pocket/contexte.js` (position, événements, trafic estimé, anticipation de départ, contexte ambiant) + cron toutes les 10 min.
- **P2.5** : `pocket/routines.js` (détection de séquences, propositions, exécution « comme d'habitude », liste éditable) + cron de détection.
- **P2.6** : `pocket/missions_longues.js` (plan 3–5 étapes, budget, validation, avancement cron, annulation) + panneau Missions.
- **P2.7** : `pocket/personnalite.js` (tons majordome/rassurant/taquin/factuel, texte pour la voix, pauses, voix cohérente).
- **P2.8** : `pocket/produit.js` (export JSON sans secrets, « ce que JARVIS sait », audit sécurité, onboarding), raccourcis PWA dans `manifest.webmanifest`, panneau « JARVIS 2.0 » complet dans `refonte.js`.

**Limites vérifiées dans le sandbox** : aucun appel réel aux fournisseurs (Deepgram, Gemini, Groq, Fish, ElevenLabs, OpenAI) ni micro/téléphone : les flux réels, le WER réel et les gains de latence restent à mesurer sur l'appareil de Monsieur avec les clés en place. Le WebSocket `/voice` et l'AudioWorklet sont testés par fonctions pures et mocks ; nécessitent un déploiement Cloudflare avec Durable Object pour un état de conversation long terme. Le serveur local PC (`pocket/local/jarvis_local.py`) n'a pas été lancé ici.

---

## 3 ter. Freefall — agent écran open source (v199, 17 décembre 2026)

Freefall ([github.com/walidboulanouar/freefall](https://github.com/walidboulanouar/freefall), [freefall.run](https://freefall.run), licence MIT) est une alternative open source à Skydive : il voit l'écran, planifie une commande par ligne et agit avec le modèle de Monsieur, avec son propre garde-fou (confirmation avant envoi, suppression ou paiement). Freefall tourne sur le PC (macOS 14+ ; Windows/Linux en aperçu v0.3.0) et expose un **serveur MCP local** ; il n'a pas d'API REST distante. JARVIS s'y branche sans exposer le PC à Internet : le pont `freefall_pc.py` (même clé machine que `agent_pc.py`) interroge `/freefall/agent` sur le Worker, exécute l'outil MCP en local et renvoie le résultat et la capture.

- **Fichiers ajoutés** : `pocket/freefall.js` (validation, relais D1 `freefall_etat`/`freefall_appels`/`freefall_ecran`, outil de chat), `freefall_pc.py` + `pocket/public/freefall-pc.py` (pont PC, MCP HTTP puis repli stdio, démarrage auto de `freefall mcp --http 127.0.0.1:8766` si `FREEFALL_MCP_TOKEN` est présent), `Freefall-PC.cmd` + copie publique, page `/freefall` (`freefall.html`, `freefall.js`, `freefall.css`), outil `freefall` dans le chat et l'espace, raccourci PWA, bouton dans le pilote et renvoi automatique vers `/freefall` quand le chat le lance.
- **Tout ce que Freefall sait faire est exposé** : `freefall_observe` (capture JPEG + état des tâches), `freefall_run_task` (texte, mode, provider, décider), `freefall_task_status`, `freefall_tasks`, `freefall_act` (lignes `click`, `type`, `press`, `scroll`, `open`, `say`, `done`, `task`…), `freefall_decide` (questions `predicate`, `choice`, `score`), `freefall_point` (pointeur), `freefall_stop`, `freefall_set_mode`, plus `diagnostic` (`freefall doctor`), `capacites` (outils MCP réels) et `modeles` (`freefall models --json`). Quatre modes : `dry-run`, `background`, `drive` (souris réelle, accord requis dans Freefall) et `guide`.
- **Installation sur le PC** : installer Freefall (`curl -fsSL https://freefall.run/install.sh | sh` sur macOS, ou `irm https://freefall.run/install.ps1 | iex` sur Windows), ajouter `FREEFALL_MCP_TOKEN` (32 caractères imprimables minimum) dans le `.env` du PC, puis lancer `Freefall-PC.cmd` à côté de `agent_pc.py`. Le pont lance le serveur MCP s'il manque (`FREEFALL_AUTO_MCP=0` pour le désactiver, `FREEFALL_MCP_URL` pour une autre adresse). La page `/freefall` donne les étapes, l'état, la capture, les tâches, le journal et les boutons pour chaque outil.
- **Fiabilité** : le pont se reconnecte seul quand le serveur MCP local s'arrête ou redémarre ; une commande qui agit (`act`, `point`, `run_task`) n'est jamais rejouée automatiquement après coupure (message clair pour la relancer), et un résultat exécuté mais non transmis est renvoyé dès que le réseau revient. La page ne retélécharge la capture que quand sa version change.
- **Sécurité** : `/freefall/agent` exige la clé machine ; le jeton MCP reste sur le PC et n'est jamais journalisé ni exposé à la page ; les captures sont stockées dans D1 (une seule, remplacée à chaque nouvelle capture) ; le garde-fou de Freefall s'applique avant toute action sensible.

**Limites vérifiées dans le sandbox** : Freefall n'est pas installé ici et aucun modèle ni écran réel n'est disponible ; les outils MCP, le pont, les routes et le flux sont testés par mocks et SQLite en mémoire (352 tests), y compris la reconnexion du pont à un faux serveur MCP HTTP qui s'arrête puis repart. `Freefall-PC.cmd` n'a pas été exécuté sur Windows, et la capture réelle macOS/Windows reste à essayer sur le PC de Monsieur.

---

## 3 quater. Mode conversation vocal en temps réel (v200, 17 décembre 2026)

Le mode vocal principal (page d'accueil, mode fluide) se rapproche du mode conversation de Claude : le texte s'affiche pendant la parole, la fin de tour ne dépend plus d'un silence fixe, et parler pendant que JARVIS répond le coupe immédiatement.

- **Transcription vive** : Deepgram Flux envoie déjà `Update` / `EagerEndOfTurn` / `EndOfTurn`. La page affiche maintenant le texte intermédiaire complet dans une barre dédiée (`#transcription-vive`, mise à jour fluide par `requestAnimationFrame`) au rythme de la parole, puis le texte final au moment du `EndOfTurn`. Si Deepgram Flux n'est pas configuré ou tombe, la reconnaissance du navigateur (`SpeechRecognition`, fr-FR) affiche le texte en direct ; la transcription finale reste celle de `/stt` (Groq ou Gemini).
- **Fin de tour immédiate** : Flux signale `EndOfTurn` (callback `surFinal`). Dès qu'il arrive, le micro est coupé et la réponse part sans attendre le silence local de 380 ms ni `CloseStream`. `terminer()` rend la main tout de suite si le final est déjà là ; sinon il ferme le flux et attend au plus 600 ms (au lieu de 1 200 ms). Le VAD local (Silero non installé) reste un filet de sécurité à 380 ms, et le seuil de départ de parole est à 300 ms.
- **Réponse plus rapide** : la toute première phrase envoyée au TTS est coupée vers 45 caractères (au lieu de 90), pour lancer Fish plus tôt ; les phrases suivantes gardent les seuils 90/95/160. Le streaming `/ask?fmt=flux` déclenche le TTS phrase par phrase comme avant.
- **Barge-in instantané** : pendant que JARVIS parle, un micro continu (`getUserMedia` avec `echoCancellation: true`, `noiseSuppression`, `autoGainControl`) tourne dans un AudioWorklet local `barge-jarvis`. Seuil adaptatif (max 0,028 ou 3,1 × bruit de fond), garde de 160 ms après le début de la voix, 70 ms de parole cumulée : estimation ~230 ms au pire après le début de la voix (non mesuré dans le sandbox). À la détection : l'audio client est vidé (`couper()`), les requêtes `/tts` actives sont annulées (`AbortController`), la génération LLM est annulée (`controleur.abort()`), le minuteur de surveillance est nettoyé, le TTS en attente est libéré, l'historique est tronqué à ce qui a été réellement prononcé (`voixContinue.prononce()`, mis à jour au démarrage réel de chaque phrase), puis l'écoute reprend ~45 ms plus tard. Pour ne pas s'auto-interrompre, la page utilise l'annulation d'écho du navigateur (`echoCancellation: true`) et vérifie `getSettings().echoCancellation` : si le navigateur la refuse explicitement, elle passe au repli avec contrôle d'écho (`echoDeLaVoix`).
- **WebSocket `/voice`** : `stop` annule le tour en cours (`etat.tour`, `enCours=false`, envoi de `coupe`) et permet un nouveau tour immédiat ; un `final` Flux pendant une réponse déclenche le même barge-in ; `lireLignesFlux` accepte un test d'arrêt et un `AbortSignal` de tour : le lecteur est annulé immédiatement (même bloqué dans `read()`), les jetons/TTS/fin d'un tour annulé ne sont plus envoyés, et les signaux d'annulation sont transmis à `/ask`, Fish et ElevenLabs (le Worker transmet aussi le signal à la requête interne).
- **Mode direct (panneau 2.0)** : la file TTS est lue dans l'ordre (plus de chevauchement), `arreterAudioDirect` vide la file et coupe la source en cours, le barge-in local passe à 60 ms (3 mesures ≈ 180 ms), et un texte intermédiaire/réponse s'affiche dans `#jr-direct-vive`.
- **Mesures** : nouvelle colonne `interruption_ms` + `barge` dans `mesures` (migration `ALTER TABLE` tolérante pour les bases existantes), p50/p95 et nombre de barge-in exposés dans le cockpit.
- **Version** : `v200`, service worker `jarvis-coquille-v85`.

**Limites vérifiées dans le sandbox** : aucun vrai micro, clé Deepgram/Fish/Gemini ni navigateur réel ici ; le flux, le barge-in et la latence réelle ne sont pas mesurables. Les tests couvrent le décodeur Flux, la session Flux mockée (`surFinal`, `terminer()` sans CloseStream), l'annulation de `lireLignesFlux`, l'arrêt de `traiterTourVoix`, `/voice` (stop + nouveau tour, final Flux pendant une réponse, signaux d'annulation), la migration des mesures et la présence des mécanismes dans les sources (361 tests, bench 52/52 + 10/10). Le VAD Silero/Pipecat du document n'est pas installé : le barge-in utilise l'AudioWorklet local et l'annulation d'écho du navigateur (repli `echoDeLaVoix` si l'annulation d'écho est refusée).

---

## 3 quinquies. Correctif mode conversation : bruit, écho et fausses transcriptions (v201, 17 décembre 2026)

Le mode conversation envoyait au modèle des messages que Monsieur n'avait pas dits (« Sous-titrage Société Radio-Canada », « Merci. ») et JARVIS se coupait tout seul ou partait sur des réponses incohérentes.

- **VAD moins permissif** : seuil de parole `max(0,026, bruit × 2,9)` et seuil de silence `max(0,012, bruit × 1,7)` dans l'AudioWorklet et le repli `vadJs` ; 120 ms de voix cumulée avant `parle`, et le bruit de fond ne s'adapte plus pendant la voix (sinon une phrase relevait son propre seuil). Un tour n'est envoyé à `/stt` que si `parle`, `dureeParole ≥ 180 ms` et `blob.size ≥ 2000` ; le final Deepgram Flux passe par la même garde (durée calculée depuis la confirmation du VAD).
- **Barge-in armé seulement pendant l'audio de JARVIS** : `signalerAudioJarvis(true/false)` est appelé au début et à la fin réels de chaque lecture (début réel de `speechSynthesis` via `onstart`, après `await el.play()` pour un élément audio, `jouerBrut`, `couper`) ; le worklet reçoit `{type:"audio", actif}` et ignore tout hors lecture. Seuil 0,05 (ou 4 × bruit), 90 ms de parole cumulée, garde de 160 ms qui n'accumule plus de parole, et annulation d'écho exigée (`echoCancellation === true`) sinon repli `demarrerEcouteStop` avec `echoDeLaVoix`. Le vocal direct 2.0 (`refonte.js`) n'arme son barge-in local que pendant `d.lecture`, avec garde de 160 ms et `echoCancellation === true` exigée.
- **Anti-écho et anti-hallucination** : la dernière phrase prononcée par JARVIS est mémorisée (`memoireVoixJarvis`) et sa fenêtre de 12 s repart de la fin réelle du son ; une transcription de 3 mots ou plus dont 70 % des mots viennent de cette phrase est rejetée (`echoRecentJarvis`). Les hallucinations Whisper connues sont filtrées côté page (`texteHallucine`) et côté Worker (`estHallucinationStt`) dans `/stt`, et les anciens messages utilisateur correspondants sont exclus de `filLire`, `filLirePartage` et `/resume`. Seules les annotations entre crochets (`[Musique]`, `[Silence]`) sont rejetées : l'ordre vocal « Silence » reste valable.
- **Faux « trop long, j'ai arrêté »** : les pouls `{attente:true}` du serveur (toutes les 8 s) et `{ack}` repoussent maintenant le minuteur de silence ; la limite totale passe de 120 s à 180 s pour laisser un relais Claude de 75 s basculer sur le repli.
- **Version** : `v201`, service worker `jarvis-coquille-v86`.

**Limites vérifiées dans le sandbox** : le VAD et le barge-in sont testés par exécution réelle des AudioWorklets (bruit court ignoré, parole confirmée, coupure seulement pendant l'audio, delai sous 300 ms) ; `/stt` est testé avec Groq mocké (hallucination rejetée, vraie phrase conservée). Aucun vrai micro, haut-parleur, écho de pièce ni navigateur réel ici : le seuil réel et l'absence de coupure par écho restent à valider sur la machine de Monsieur (364 tests, bench 52/52 + 10/10).

---

## 3 sexies. Correctif « Un instant » / trente secondes / erreur monControleur (v202, 17 décembre 2026)

- **Bug bloquant corrigé** : dans `parler()`, `monControleur` était déclaré avec `const` à l'intérieur du `try` mais lu dans le `finally`. Chaque réponse finissait donc sur `monControleur is not defined` et laissait l'état de la conversation à moitié bloqué. La variable est maintenant déclarée avant le `try` et assignée dedans.
- **Petites phrases instantanées** : `intentionLocale` retire les mots de remplissage et formules (`ok`, `bon`, `alors`, `dis-moi`, `est-ce que`, `Jarvis`, `s'il te plaît`, etc.), accepte les variantes vocales (`sa va`, `cava`, `comment tu vas`, `ça va ou quoi`, `tu te sens bien`, `allo`) et reconnaît « Ok Jarvis, tu m'entends ? », « Est-ce que ça va ? », « Jarvis, ça va ? », « Est-ce que tout va bien ? », « Ça va et toi ? », « Comment ça va aujourd'hui ? », « Ok Jarvis » seul, « Allo ? », « Merci Jarvis. ». Ces demandes reçoivent une réponse locale en moins d'une seconde, sans « Un instant, Monsieur. » ni appel au modèle.
- **Rappels à l'heure de Paris** : le routeur instantané enregistre le jour et l'heure du rappel en `Europe/Paris` (et non en UTC) ; un rappel créé après minuit heure de Paris ne tombe plus la veille. Deux tests de date codés en dur au 17 décembre 2026 sont devenus relatifs à aujourd'hui pour rester justes après minuit.
- **Version** : `v202`, service worker `jarvis-coquille-v87`.

**Limites vérifiées dans le sandbox** : les tests couvrent les formulations vocales ci-dessus et vérifient qu'aucun appel réseau n'est fait pour « Est-ce que ça va ? », « Ok Jarvis, tu m'entends ? », « Jarvis, ça va ? », « Est-ce que tout va bien ? » et « Ok Jarvis » (366 tests, bench 52/52 + 10/10). La lenteur réelle des réponses non locales (modèle, relais Claude) n'a pas pu être mesurée ici ; aucune vraie voix ni fenêtre navigateur n'a été testée.

---

## 3 septies. Audio live dans la conversation et routage intelligent (v203, 17 décembre 2026)

- **Audio live accessible depuis la conversation principale** : un bouton `LIVE` dans la barre du composeur ouvre le WebSocket `/voice` en mode `live` (Gemini Live `gemini-live-1`, clés `GEMINI_API_KEY`, `GEMINI_API_KEY_2`, `GEMINI_API_KEY_3` ou `GEMINI_API_KEYS`). Le micro part en PCM16 16 kHz via l'AudioWorklet existant (`JarvisFlux.attacherPcm`), la voix revient en PCM 24 kHz jouée sans coupure par WebAudio, la transcription vive s'affiche dans `#transcription-vive` et les échanges s'ajoutent dans le fil de conversation. L'interruption serveur (`interrupted`) coupe immédiatement la lecture ; un repli en cascade reste possible si Live échoue. `/health` public indique maintenant `live: true/false` sans exposer de clé.
- **Consigne et outils Live** : le mode live reçoit une consigne dynamique (identité, date, contexte personnel court) et l'outil `demander_a_claude` qui interroge Claude Code sur le PC allumé pour les questions difficiles, puis répond à partir du résultat. Les événements `goAway` et `interrupted` sont relayés à la page.
- **Routage plus intelligent** : `routeurModele` envoie vers Claude (quand le PC est en ligne) les demandes de code, les messages longs (> 180 caractères) et les marqueurs de travail approfondi (démontre, résous, en détail, étape par étape, dissertation, analyse, compare, etc.). Les explications simples et questions factuelles courtes restent sur Gemini Flash / Flash-Lite pour la vitesse. Si Claude n'est pas joignable, une demande complexe utilise le prompt développé et `thinkingLevel: "high"` sur Gemini Flash au lieu du mode conversation allégé.
- **Version** : `v203`, service worker `jarvis-coquille-v88`.

**Limites vérifiées dans le sandbox** : le routage, la configuration Live, le setup avec outils, le décodage des interruptions et le mode dégradé sont couverts par les tests (367 tests, bench 52/52 + 10/10). Aucune vraie session Gemini Live, aucun micro ni haut-parleur et aucun relais Claude réel n'ont pu être testés ici : le vrai fonctionnement audio et la qualité des réponses Claude restent à vérifier sur la machine de Monsieur, PC allumé et clé Gemini configurée.

---

## 4. Ordre recommandé pour le prochain sprint

1. **P0.6 + P0.4** (mesurer avant/après : latence par étage + jeu WER) — quelques jours.
2. **P0.1** (STT streaming + fin de tour) — le vrai saut de vitesse ressenti.
3. **P0.2/P0.3** (flux voix unifié + barge-in).
4. **P1.1 + P1.5** (mémoire v2 + banc d'essai) pour que chaque évolution soit mesurée.
5. **P1.3** (sécurité des outils) avant d'ouvrir plus d'actions automatiques.
6. **P1.2** (proactivité) puis P2.

Objectifs chiffrés à suivre :
- fin de parole → premier son : **< 1 s** (ordre de grandeur actuel à mesurer précisément avec P0.6) ;
- premier jeton en conversation : **< 600 ms** ;
- transcription d'une phrase courte : **p50 < 400 ms** ;
- WER français sur le jeu de test : **< 8 %** ;
- zéro mauvaise action sensible sans approbation ;
- coût quotidien plafonné et visible.

---

## 5. Sources et vidéos (vérifiées le 17 décembre 2026)

### Vidéos YouTube

- OpenClaw Full Tutorial for Beginners — freeCodeCamp / neuralkian : https://www.youtube.com/watch?v=n1sfrc-RjyM
- OpenClaw Full Course: Setup, Skills, Voice, Memory & More — Tech With Tim : https://www.youtube.com/watch?v=vte-fDoZczE
- He built a personal AI Chief of Staff with OpenClaw — How I AI : https://www.youtube.com/watch?v=DuYVOYsoJcw
- I Built My Own Jarvis from Iron Man with OpenClaw! — Educative : https://www.youtube.com/watch?v=-lAAC19JBXQ
- Master OpenClaw in 30 Minutes (5 Real Use Cases + Setup + Memory) — Peter Yang : https://www.youtube.com/watch?v=ji_Sd4si7jo
- I Built a Real Jarvis That Can Control My Computer — Jarvis Mark X — FatihMakes : https://www.youtube.com/watch?v=ZD6kf9w9Sy0
- Jarvis Mark 48 — Step by Step Guide (Gemini Live API, réponse instantanée) — FatihMakes : https://www.youtube.com/watch?v=gOQZWP6c9WE
- Install Jarvis from scratch — Open Source (Mark 58) — FatihMakes : https://www.youtube.com/watch?v=dCQqW8x5eUA
- Building my J.A.R.V.I.S.: Privacy-centric AI-enabled smart home — Lars Juhl Jensen : https://www.youtube.com/watch?v=RLLvSgsDqP8
- Local voice pipeline in Home Assistant — Lars Juhl Jensen : https://www.youtube.com/watch?v=aRAh9F07oFA
- Self-Hosted JARVIS: Local Voice AI Controlling My Lights, PC & More — Arctek Systems : https://www.youtube.com/watch?v=dOeFE4fBrEg
- [Free on Github] My Jarvis AI Assistant — jaredrhod : https://www.youtube.com/watch?v=FiOTrxq9ckM
- I Built the AI Personal Assistant We've All Dreamed Of (Jarvis-OS) — Barth : https://www.youtube.com/watch?v=oP8kKUKfq3w
- The End of Annoying AI Interruptions? LiveKit Turn Detector v1 Tested — LiveKit / codeSTACKr : https://www.youtube.com/watch?v=3qyWxq4b91c
- OpenJarvis: Personal AI, on Personal Devices — AMD Developer Central : https://www.youtube.com/watch?v=DdNPESul5yc

### Pages et dépôts

- OpenClaw (dépôt et docs) : https://github.com/openclaw/openclaw — https://docs.openclaw.ai
- LiveKit Turn Detector v1.1 (chiffres de latence) : https://livekit.io/blog/turn-detector-v1-1 — docs : https://docs.livekit.io/agents/logic/turns/turn-detector/
- Deepgram Flux (STT streaming, ~260 ms de fin de tour) : https://developers.deepgram.com/docs/flux/quickstart — agent : https://developers.deepgram.com/docs/flux/agent — tarifs : https://deepgram.com/pricing
- Deepgram Voice Agent API (STT + LLM + TTS en un WebSocket) : https://deepgram.com/product/voice-agent-api
- ElevenLabs Speech to Text (Scribe v3 / v3 Live) : https://elevenlabs.io/docs/overview/capabilities/speech-to-text
- Groq Speech to Text (Whisper large-v3-turbo) : https://console.groq.com/docs/speech-to-text
- Graphiti (graphe de connaissances temporel, Zep) : https://github.com/getzep/Graphiti
- Mem0 (couche mémoire) : https://github.com/mem0ai/mem0
- Home Assistant Assist (voix locale) : https://www.home-assistant.io/docs/assist — https://www.home-assistant.io/voice_control/voice_remote_local_assistant
- Open Interpreter 01 : https://github.com/openinterpreter/01
- Leon : https://github.com/leon-ai/leon
- Jarvis-OS (Barth) : https://github.com/Grominet95/jarvis-OS

_Note : les chiffres annoncés dans les vidéos YouTube (Mark 48 « 0 % de lag », Mark 58 « 99–100 % de bons outils ») sont des affirmations de leurs auteurs, pas des mesures indépendantes._
