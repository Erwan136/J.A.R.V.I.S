# Comparatif des modèles — coût réel d'une modification JARVIS

Document préparé le 29 novembre 2026. Prix vérifiés à cette date, en dollars par million de tokens (entrée / sortie).

## Ce que consomme une proposition

Mesures faites sur le code de l'agent, pas des estimations au doigt mouillé :

| Élément | Tokens approximatifs |
|---|---|
| Consigne de l'agent + consigne de franchise | ~1 500 |
| Catalogue des fichiers de `pocket/` | ~150 |
| Une lecture de 300 lignes | ~3 500 |
| **Entrée cumulée d'un run de 8 à 12 étapes** | **~150 000** |
| **Sortie (décisions, diff)** | **~6 000** |

Repère : **1 million de tokens ≈ 750 000 mots ≈ 5 romans de poche**.
Une proposition = environ **un septième de million**, soit un chapitre de roman.

## Coût par proposition

| Modèle | Entrée | Sortie | Coût par proposition |
|---|---|---|---|
| Claude Opus 5.5 | 4 $/M | 20 $/M | ~0,70 $ (≈ 0,65 €) |
| Gemini 4 Carbon | 3 $/M | 15 $/M | ~0,55 $ |
| GPT-6.1 Sol | 2 $/M | 10 $/M | ~0,35 $ |
| Claude Sonnet 5.5 | 2 $/M | 10 $/M | ~0,35 $ |
| DeepSeek V4.1 Flash | 0,30 $/M | 1,20 $/M | ~0,05 $ |
| Gemini Flash (actuel, gratuit) | — | — | quelques centimes |

Deux remarques qui comptent :

1. **La sortie coûte 5 fois l'entrée**, mais l'agent écrit peu et lit beaucoup : la facture est surtout de l'entrée.
2. **Un run raté coûte quand même.** Compter 1,5 fois le prix en cas d'échecs ou de relances.

## À l'échelle d'un mois

| Usage | Opus 5.5 | GPT-6.1 Sol | DeepSeek |
|---|---|---|---|
| 10 propositions | ~7 € | ~3,50 € | ~0,50 € |
| 30 propositions | ~20 € | ~10 € | ~1,50 € |

Un café = une proposition avec Opus.

## Le vrai levier n'est pas le modèle

C'est le nombre d'étapes : un agent qui lit 800 lignes au lieu de 300 quadruple sa consommation. Les limites actuelles (24 étapes, 8 minutes) protègent autant le quota que le portefeuille.

## Activer un modèle payant (quand la carte sera là)

Dans GitHub → `J.A.R.V.I.S` → Settings → Secrets and variables → Actions :

| Secret | Valeur |
|---|---|
| `OPENAI_API_KEY` | clé OpenRouter (ou Freebuff) |
| `OPENAI_BASE_URL` | `https://openrouter.ai/api/v1` |
| `OPENAI_MODEL` | slug exact du modèle, copié depuis la fiche du fournisseur |

L'agent utilise ce fournisseur en premier, puis retombe sur Gemini, puis Groq. Les captures d'écran restent envoyées à Gemini quand une clé Gemini existe.

## Version gratuite : ce qui a été fait

- Modèle complet `gemini-3.5-flash` au lieu de `lite`.
- Clé dédiée possible pour l'agent : secret `GEMINI_API_KEY_AGENT` (une seconde clé gratuite AI Studio double le quota et évite de subir les 429 du site).
- Reprise sur 429 : attente croissante en respectant l'en-tête `Retry-After`, jusqu'à quatre essais, avant de basculer sur le modèle de secours.
- Tests automatiques (`npm test`) exécutés par l'agent avant chaque proposition.
- Captures d'écran transmises au modèle.
