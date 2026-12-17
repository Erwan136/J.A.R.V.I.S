// JARVIS — aiguillage des routes de la refonte v197 (P0 a P2).
//
// worker.js appelle gererRoutesRefonte() apres le controle d'acces. Chaque
// module rend une Response pour ses chemins, ou null pour laisser passer.
// Les dependances du Worker (transcription, execution d'outils, PC, meteo...)
// sont passees dans `deps` pour eviter tout import circulaire.

import { gererRoutesStt } from "./stt_flux.js";
import { gererRoutesMesures } from "./mesures.js";
import { gererRoutesMemoireV2 } from "./memoire_v2.js";
import { gererRoutesProactivite, briefActionnable } from "./proactivite.js";
import { gererRoutesOutils } from "./outils.js";
import { gererRoutesPresence } from "./presence.js";
import { gererRoutesConnaissance } from "./connaissance.js";
import { gererRoutesCouts } from "./couts.js";
import { gererRoutesRoutines } from "./routines.js";
import { gererRoutesContexte } from "./contexte.js";
import { gererRoutesMissionsLongues } from "./missions_longues.js";
import { gererRoutesLocal } from "./local.js";
import { gererRoutesProduit } from "./produit.js";
import { configLive } from "./live.js";
import { voixCoherente, tonDe } from "./personnalite.js";

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function gererRoutesRefonte(request, env, url, deps = {}) {
  const p = url.pathname;

  if (p.startsWith("/stt/")) {
    return await gererRoutesStt(request, env, url, {
      transcrireGroq: deps.transcrireGroq,
      transcrireGemini: deps.transcrireGemini,
      attente: deps.attente,
    });
  }
  if (p === "/mesures" || p === "/mesures/resume" || p === "/cockpit/mesures") {
    return await gererRoutesMesures(request, env, url);
  }
  if (p === "/memoire/v2" || p.startsWith("/memoire/v2/")) {
    return await gererRoutesMemoireV2(request, env, url);
  }
  if (p.startsWith("/proactivite") || p === "/brief/action") {
    if (p === "/proactivite/brief" && request.method === "POST") {
      const b = await request.json().catch(() => ({}));
      return json(await briefActionnable(env, {
        type: b && b.type === "soir" ? "soir" : "matin",
        deps: { meteo: deps.meteo, marees: deps.marees, taches: deps.taches, agenda: deps.agenda, ecole: deps.ecole },
      }));
    }
    return await gererRoutesProactivite(request, env, url, deps);
  }
  if (p === "/outils/registre" || p === "/approbations" || p === "/audit" || p === "/securite/etat") {
    return await gererRoutesOutils(request, env, url);
  }
  if (p === "/presence" || p === "/presence/choisir" || p === "/presence/reprendre" || p === "/liens/profonds") {
    return await gererRoutesPresence(request, env, url);
  }
  if (p === "/connaissance" || p.startsWith("/connaissance/") || p === "/graphe") {
    return await gererRoutesConnaissance(request, env, url, {
      embedding: deps.embedding,
      envoyerActionPC: deps.envoyerActionPC,
    });
  }
  if (p.startsWith("/couts")) {
    return await gererRoutesCouts(request, env, url);
  }
  if (p.startsWith("/routines")) {
    return await gererRoutesRoutines(request, env, url, { executer: deps.executerOutil });
  }
  if (p === "/contexte" || p.startsWith("/contexte/")) {
    return await gererRoutesContexte(request, env, url, {
      meteo: deps.meteo,
      marees: deps.marees,
      taches: deps.taches,
    });
  }
  if (p.startsWith("/missions/longues")) {
    return await gererRoutesMissionsLongues(request, env, url, { executerEtape: deps.executerEtape });
  }
  if (p.startsWith("/local/")) {
    return await gererRoutesLocal(request, env, url, { fetchImpl: deps.fetchImpl });
  }
  if (p === "/export" || p === "/savoir" || p === "/audit-securite" || p === "/onboarding" || p === "/produit/etat") {
    return await gererRoutesProduit(request, env, url);
  }
  if (p === "/live/etat" && request.method === "GET") {
    const cfg = configLive(env);
    return json({ ok: true, disponible: cfg.disponible, fournisseur: cfg.fournisseur, modele: cfg.modele, voix: cfg.voix });
  }
  if (p === "/personnalite/etat" && request.method === "GET") {
    return json({ ok: true, voix: voixCoherente(env), tons: ["majordome", "rassurant", "taquin", "factuel"] });
  }
  if (p === "/personnalite/ton" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    return json({ ok: true, ton: tonDe(b.texte || "") });
  }
  return null;
}

export default { gererRoutesRefonte };
