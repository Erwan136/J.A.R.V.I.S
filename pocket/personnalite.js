// JARVIS — voix et personnalite (P2.7).
//
// Un seul ton partout : pose, precis, legerement pince-sans-rire, et
// « Monsieur » tenu sans lourdeur. Ce module prepare aussi le texte pour la
// synthese vocale : pauses courtes, phrases prononcables, interjections
// discretes selon le ton (rassurant, taquin, factuel).

export function sansAccents(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

// Devine le ton utile d'apres la demande de Monsieur.
export function tonDe(texte) {
  const t = sansAccents(texte);
  if (/\b(?:stresse|stress|angoisse|peur|inquiet|triste|mal|fatigue|epuise|deprime|seul|panique)\b/.test(t)) return "rassurant";
  if (/\b(?:blague|drole|rigole|taquine|humour|plaisante|marrant)\b/.test(t)) return "taquin";
  if (/\b(?:urgent|vite|rapidement|tout de suite|maintenant|erreur|panne|probleme)\b/.test(t)) return "factuel";
  return "majordome";
}

// Nettoie le texte pour la voix : pas de Markdown, pas de listes a puces,
// phrases courtes. Le sens ne change pas.
export function textePourVoix(texte) {
  let t = String(texte || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/[*_>|]/g, " ")
    .replace(/https?:\/\/\S+/g, "un lien")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > 1800) {
    const coupe = t.slice(0, 1800);
    const fin = Math.max(coupe.lastIndexOf(". "), coupe.lastIndexOf("! "), coupe.lastIndexOf("? "));
    t = (fin > 600 ? coupe.slice(0, fin + 1) : coupe).trim();
  }
  return t;
}

// Ajoute une interjection courte au debut quand le ton s'y prete, sans jamais
// repeter « Monsieur » deux fois de suite ni alourdir une phrase deja longue.
export function styliserReponse(texte, ton = "majordome") {
  let t = textePourVoix(texte);
  if (!t) return "";
  const commenceParMonsieur = /^monsieur\b/i.test(t);
  if (ton === "rassurant" && !/^(?:je comprends|ne vous inquietez|rassurez-vous|tout va bien)/i.test(t)) {
    t = "Je comprends, Monsieur. " + t;
  } else if (ton === "taquin" && !/^(?:ah|tiens|voyons|eh bien|helas|hélas)/i.test(t)) {
    t = "Tiens, Monsieur. " + t;
  } else if (ton === "factuel" && !/^(?:c'est note|voici|tout de suite|je m'en occupe)/i.test(t)) {
    t = "Tout de suite, Monsieur. " + t;
  }
  // Style « Monsieur » tenu : une reponse sans aucune marque de respect est
  // terminee par une formule courte (sauf si elle en contient deja une).
  if (!commenceParMonsieur && !/\bmonsieur\b/i.test(t) && t.length < 400) {
    t = t.replace(/\s*$/, "") + (t.endsWith(".") ? " Monsieur." : ", Monsieur.");
  }
  // Deux « Monsieur » colles : on garde le premier.
  t = t.replace(/\b(Monsieur\b[^.!?]{0,40}?)\bMonsieur\b/gi, "$1");
  return t.replace(/\s+/g, " ").trim();
}

// Pauses naturelles pour la synthese : une virgule avant les connecteurs
// longs, une pause apres une phrase d'accroche. On ne touche pas aux nombres.
export function preparerTts(texte, ton = "majordome") {
  let t = styliserReponse(texte, ton);
  t = t.replace(/\s*:\s*/g, ", ");
  t = t.replace(/\s*;\s*/g, ". ");
  t = t.replace(/\s+—\s+/g, ", ");
  t = t.replace(/\.{3,}/g, "…");
  return t.slice(0, 2000);
}

// Verifie que la voix Fish reste la meme partout (meme identifiant, meme
// modele) : utile pour le diagnostic et les tests d'ecoute.
export function voixCoherente(env) {
  const voix = String((env && (env.FISH_VOICE_ID || env.FISH_VOICE_FR || env.FISH_VOICE)) || "").trim();
  const modele = String((env && env.FISH_MODEL) || "s3-pro-free").trim();
  return { ok: !!voix, voix: voix ? "definie" : "absente", modele, fournisseur: "fish" };
}

export default { tonDe, textePourVoix, styliserReponse, preparerTts, voixCoherente };
