// Moteur Codebuff : le SDK travaille directement dans le dépôt (lecture,
// écriture, commandes), puis le script historique se charge du commit, de la
// PR et de la validation. On ne laisse jamais le SDK toucher à Git.
function mimeImage(base64) {
  const b = String(base64 || "").replace(/^data:[^,]+,/, "");
  if (b.startsWith("/9j/")) return "image/jpeg";
  if (b.startsWith("iVBOR")) return "image/png";
  if (b.startsWith("UklGR")) return "image/webp";
  return "image/jpeg";
}

function consigne(proposition) {
  const demande = String(proposition.demande || "").trim();
  return [
    "Tu es l'agent de code de JARVIS, l'assistant de Monsieur.",
    "",
    "Demande de Monsieur :",
    demande,
    "",
    "Le dépôt est déjà sur une branche de travail. Réalise cette demande en modifiant les fichiers.",
    "",
    "Règles strictes :",
    "- Le code de l'application est dans pocket/ : worker.js (Worker Cloudflare + D1), public/index.html (interface), espace_serveur.js (actions locales), test/ (tests).",
    "- Modifie uniquement les fichiers nécessaires. Ne touche jamais à .env, aux secrets, à package-lock.json, à dist/, à node_modules/, ni à .github/.",
    "- N'ajoute aucune dépendance.",
    "- Ne fais aucun commit, aucun push, aucun changement de branche et aucune PR : le script s'en occupe après toi.",
    "- Après tes modifications, lance `npm test` puis `npm run build` dans pocket/ et corrige jusqu'à ce que les deux passent. Ne lance pas de serveur.",
    "- Si la demande est impossible, dangereuse ou trop ambiguë, ne modifie rien et explique-le clairement.",
    "- Termine par un résumé court en français : fichiers touchés, tests lancés, résultat.",
  ].join("\n");
}

function texteDeSortie(run, texte) {
  const o = run && run.output;
  if (o && o.type === "error") throw new Error(o.message || "erreur Codebuff");
  if (o && o.type === "structuredOutput" && o.value) return JSON.stringify(o.value);
  if (o && Array.isArray(o.value)) {
    const t = o.value.map((m) => {
      if (typeof m === "string") return m;
      if (m && Array.isArray(m.content)) {
        return m.content.map((c) => (c && typeof c.text === "string" ? c.text : "")).join("");
      }
      if (m && typeof m.text === "string") return m.text;
      return "";
    }).join("\n").trim();
    if (t) return t;
  }
  return String(texte || "").trim();
}

export async function boucleCodebuff({ proposition, root, signaler, apiKey }) {
  if (!apiKey) throw new Error("clé Codebuff absente");
  let sdk;
  try {
    sdk = await import("@codebuff/sdk");
  } catch (e) {
    throw new Error("SDK Codebuff introuvable : " + String((e && e.message) || e).slice(0, 300));
  }
  const image = String(proposition.image || "").replace(/^data:[^,]+,/, "");
  const contenu = image
    ? [{ type: "image", image, mediaType: mimeImage(image) }]
    : undefined;
  let texte = "";
  let erreur = "";
  let etapes = 0;

  const client = new sdk.CodebuffClient({ apiKey, cwd: root });
  await signaler(proposition.id, "Codebuff analyse le dépôt", 12);
  const run = await client.run({
    agent: "base",
    prompt: consigne(proposition),
    content: contenu,
    maxAgentSteps: 40,
    signal: AbortSignal.timeout(10 * 60 * 1000),
    handleEvent: (ev) => {
      if (!ev) return;
      if (ev.type === "tool_call") {
        etapes++;
        const nom = String(ev.toolName || "outil").slice(0, 40);
        signaler(proposition.id, "Codebuff : " + nom, Math.min(30 + etapes * 2, 70)).catch(() => {});
      } else if (ev.type === "text") {
        texte += String(ev.text || "");
      } else if (ev.type === "error") {
        erreur = String(ev.message || "erreur Codebuff");
      }
    },
  });
  if (erreur) throw new Error(erreur);
  const resume = texteDeSortie(run, texte);
  return (resume || "modification appliquée par Codebuff").slice(0, 1800);
}
