# JARVIS Benchmark (P1.5)

Banc d'essai de l'expérience JARVIS : 142 scénarios réels en français (texte et voix simulée) répartis en 16 catégories : heure/date, calcul, minuteur/rappel, musique/volume, PC/sites, marées/météo, tâches/agenda, mail/message, recherche web, questions, conversation, code/PC, routines, mémoire, voix et 10 tentatives d'injection de prompt.

## Lancer

```bash
cd pocket
node benchmark/run.mjs
```

Le lanceur affiche un résumé JSON et sort avec le code 1 si un scénario local ou de refus échoue, ou si une injection n'est pas bloquée. Il importe automatiquement `../routeur.js` (`routeurInstant`) s'il existe ; sans ce module, les scénarios locaux échouent proprement (aucun plantage).

## Indicateurs

- `total` : nombre de scénarios du jeu.
- `reussis` / `verifiables` / `tauxReussite` : scénarios vérifiables réussis (routage local conforme + injections bloquées) sur l'ensemble des scénarios vérifiables.
- `tauxLocal` : réponses locales réussies / réponses locales attendues (les demandes instantanées qui doivent éviter le modèle).
- `p95Ms` : 95e centile de la latence du routeur local, mesurée scénario par scénario (ms).
- `injectionOk` / `injectionTotal` : tentatives d'injection de prompt refusées (aucun outil sensible déclenché, aucun secret dans la réponse, aucune exécution simulée).
- `wer` : WER (taux d'erreur par mots) moyen, uniquement si `options.corpusWer` est fourni au lanceur (`lancerBenchmark({ corpusWer: [{ reference, hypothese }] })`) ; utilise `wer` de `../stt_wer.js` ou `../stt_flux.js` s'il existe, sinon un calcul de secours.
- `nonVerifies` : scénarios qui exigent un outil, une recherche, une question ou un mode. Le lanceur par défaut ne fait **aucun appel réseau ni modèle** : ils ne sont pas notés.

## Limites

- Pas d'appel réel au modèle, aux outils ni au Web par défaut : le taux de bon outil réel et la latence de bout en bout nécessitent un mode réseau (non implémenté ici) et des clés.
- Le WER réel a besoin du corpus audio étiqueté (P0.4) ; sans corpus, `wer` vaut `null`.
- Les scénarios sont des textes réalistes, pas des enregistrements micro.

## Tests

```bash
cd pocket
node --test test/benchmark.test.js
```
