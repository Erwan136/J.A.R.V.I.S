# J.A.R.V.I.S.

Assistant vocal personnel (Windows 11) : voix française/anglaise, cerveau Gemini ou Groq, oreille Groq Whisper, recherche web, et connexion à tes comptes Google (Gmail, Agenda, Contacts, Tâches, Drive).

## Fichiers nécessaires

Dans `C:\Users\Antoine\jarvis` :

- `jarvis_fish.py` — le cerveau complet (ne pas modifier).
- `Lancer-JARVIS.ps1` — le lanceur (tu y mets tes clés une fois).
- `.venv\` — créé par `scripts\setup.ps1`.
- (optionnel) `setup_google.py` + `client_secret.json` + `google_token.json` pour Google.
- (optionnel) `.env` pour surcharger des clés sans toucher au script.

## Installation (une fois)

```powershell
winget install Python.Python.3.11
cd C:\Users\Antoine\jarvis
python -m venv .venv
.venv\Scripts\pip install chuchote pvporcupine pynput requests
.venv\Scripts\pip install google-api-python-client google-auth-httplib2 google-auth-oauthlib
```

## Brancher les clés

Ouvre `Lancer-JARVIS.ps1` dans Bloc-notes et remplis la section `CLES` :

| Clé | Où l'obtenir | Obligatoire ? |
|---|---|---|
| `FISH_API_KEY` | https://fish.audio | oui (voix) |
| `FISH_VOICE_ID` | id de la voix anglaise | oui |
| `FISH_VOICE_FR` | id de la voix française | oui |
| `GROQ_API_KEY` | https://console.groq.com | oui (oreille + cerveau de secours) |
| `GEMINI_API_KEY` | https://aistudio.google.com/apikey | non (prioritaire si présent) |
| `EXA_API_KEY` | https://exa.ai | non (sinon DuckDuckGo) |
| `PICOVOICE_KEY` | https://console.picovoice.ai | non (sinon openWakeWord "hey_jarvis") |

## Lancer

Mot-clé « Jarvis » / « Hey Jarvis » (défaut) :
```powershell
cd C:\Users\Antoine\jarvis
powershell -ExecutionPolicy Bypass -File .\Lancer-JARVIS.ps1
```

Push-to-talk (maintenir espace ≥ 0,35 s) :
```powershell
powershell -ExecutionPolicy Bypass -File .\Lancer-JARVIS.ps1 -PushToTalk
```

Les deux modes sont actifs en même temps : tu peux dire « Jarvis » OU maintenir espace.

Au démarrage tu dois voir :
```
[voix: Fish FR+EN]
[oreille: Groq whisper-large-v3-turbo]
[cerveau: Gemini gemini-2.5-flash + DuckDuckGo]   (ou Groq si Gemini vide)
[mot-cle: Porcupine 'jarvis']   (ou openWakeWord 'hey_jarvis')
[google: lance setup_google.py pour activer google]   (tant que pas connecté)
Ready. Ctrl+C pour quitter.
```

## Google (Gmail, Agenda, Contacts, Tâches, Drive)

1. Google Cloud Console → créer un projet → activer les API : Calendar, Gmail, People, Tasks, Drive.
2. Identifiants → Créer un identifiant → ID client OAuth → Application de bureau → télécharger `client_secret.json` dans le dossier.
3. `pip install google-api-python-client google-auth-httplib2 google-auth-oauthlib`
4. `python setup_google.py` → ouvre le navigateur, autorise, crée `google_token.json`.
5. Relancer JARVIS : les outils Google sont actifs (tu verras `[google: outils ... actifs]`).

## Vitesse des réponses

- Pour plus de vitesse : dans `Lancer-JARVIS.ps1`, mets `GROQ_MODEL = "openai/gpt-oss-20b"`.
- Pour rester sur le plus intelligent : garde `"openai/gpt-oss-120b"`.
- Gemini est prioritaire si `GEMINI_API_KEY` est rempli.

## Commandes vocales

- « Jarvis, quel temps fait-il à Paris ? » (recherche web)
- « Jarvis, mes mails non lus »
- « Jarvis, mon agenda aujourd'hui »
- « Jarvis, crée un événement demain 14h réunion »
- « Jarvis, cherche le contact de Marie »
- « Jarvis, mes tâches »
- « Jarvis, liste mes fichiers Drive »
- « parle en anglais » / « speak english » pour changer de langue

## Agent autonome (iPhone, PC, webhooks)

Dans JARVIS : **⚙ Outils → 🤖 Agent autonome**. Le panneau crée une clé et affiche les trois entrées.

- **Raccourcis iPhone** : `POST /capture` avec l'en-tête `X-Token`. `{"type":"note","texte":"..."}` range une note dans `Captures` ; `{"type":"tache","texte":"..."}` crée une tâche ; une photo envoyée sur `/capture?type=ecole` est lue et ses actions deviennent des tâches du projet `Ecole`.
- **Agent PC** : `agent_pc.py` exécute les actions autorisées, surveille `JARVIS\Inbox` (textes, photos, vocaux) et s'installe au démarrage avec `python agent_pc.py --installer`. La clé se met dans `.env` : `JARVIS_CLE=...` et `JARVIS_SITE=https://...`.
- **Webhook** : `POST /webhook` avec `X-Token` accepte `note`, `tache` ou `evenement`. Un événement est écrit dans Google Agenda si le compte est connecté.

Les captures sont visibles dans le panneau et dans le dossier `Captures` de l'espace. Chaque envoi est dédoublonné par une empreinte SHA-256.

## Dépannage

| Symptôme | Solution |
|---|---|
| `python` non reconnu | utilise le chemin complet `.venv\Scripts\python.exe` |
| `[cerveau: AUCUNE CLE]` | remplis `GROQ_API_KEY` ou `GEMINI_API_KEY` dans le script |
| Voix absente/robotique | vérifie `FISH_API_KEY` et `FISH_VOICE_FR` |
| Mot-clé ne se déclenche pas | baisse la sensibilité : `pvporcupine.create(..., sensitivities=[0.6])` ou passe en push-to-talk |
| Espace déclenche trop facilement | augmente `PTT_MIN_SECONDS` à `0.5` |
| Google non connecté | lance `setup_google.py` avec `client_secret.json` présent |