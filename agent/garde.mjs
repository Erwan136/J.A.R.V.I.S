/* Garde-fou de l'agent : une demande visible à l'écran doit modifier
   l'interface, pas seulement ajouter une fonction serveur jamais appelée.
   C'est ce qui a produit un onglet « missions » annoncé en ligne mais absent. */

const INTERFACE = /(onglet|bouton|barre|interface|panneau|menu|crayon|affich|écran|ecran)/i;

export function interfaceReliee(demande, fichiers) {
  if (!INTERFACE.test(String(demande || ""))) return { ok: true };
  const liste = Array.isArray(fichiers) ? fichiers : [];
  if (liste.some((f) => /^pocket\/public\//.test(String(f)))) return { ok: true };
  return {
    ok: false,
    erreur: "cette demande touche l'interface mais aucun fichier de pocket/public/ n'a changé. "
      + "Relie la fonctionnalité à un écran (bouton, onglet ou texte visible), ajoute un test, puis relance.",
  };
}
