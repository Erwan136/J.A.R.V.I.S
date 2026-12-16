import test from "node:test";
import assert from "node:assert/strict";
import {
  resoudreCalcul, resoudreConversion, detecterRappel, reponseRappel,
  estDemandeJournee, formaterJournee, detecterCompetence, consigneCompetence,
  resoudreHasard, joursFeries, resoudreFeries, resoudreDate,
} from "../competences.js";

test("calcul : les operations courantes donnent un resultat exact", () => {
  assert.equal(resoudreCalcul("combien font 17 fois 23 ?"), "Ça fait 391, Monsieur.");
  assert.equal(resoudreCalcul("calcule 15 % de 80"), "Ça fait 12, Monsieur.");
  assert.equal(resoudreCalcul("(3 + 4) * 12"), "Ça fait 84, Monsieur.");
  assert.equal(resoudreCalcul("2 puissance 10"), "Ça fait 1 024, Monsieur.");
  assert.equal(resoudreCalcul("racine carrée de 144"), "Ça fait 12, Monsieur.");
  assert.equal(resoudreCalcul("Jarvis, combien fait 12,5 + 7,3 ?"), "Ça fait 19,8, Monsieur.");
  assert.equal(resoudreCalcul("calcule 10 / 4"), "Ça fait 2,5, Monsieur.");
  assert.equal(resoudreCalcul("3 x 4"), "Ça fait 12, Monsieur.");
  assert.equal(resoudreCalcul("18 moins 7"), "Ça fait 11, Monsieur.");
  assert.equal(resoudreCalcul("48 divisé par 6"), "Ça fait 8, Monsieur.");
  assert.equal(resoudreCalcul("48 / 6"), "Ça fait 8, Monsieur.");
  assert.equal(resoudreCalcul("100 moins 20 %"), "Ça fait 80, Monsieur.");
});

test("calcul : une phrase ordinaire ou une date ne devient pas un calcul", () => {
  assert.equal(resoudreCalcul("Quelle heure est-il ?"), "");
  assert.equal(resoudreCalcul("J'ai 3 fois plus de billes que toi"), "");
  assert.equal(resoudreCalcul("12/05"), "");
  assert.equal(resoudreCalcul("le 12/05 à 13h30"), "");
  assert.equal(resoudreCalcul("2026/12/16"), "");
  assert.equal(resoudreCalcul("calcule 10 / 0"), "");
  assert.equal(resoudreCalcul("Explique le théorème de Pythagore"), "");
  assert.equal(resoudreCalcul("Combien de temps pour aller à Paris ?"), "");
});

test("conversion : unites et temperatures", () => {
  assert.equal(resoudreConversion("convertis 10 km en miles"), "10 km font 6,2137 miles, Monsieur.");
  assert.equal(resoudreConversion("20 °C en °F"), "20 °C font 68 °F, Monsieur.");
  assert.equal(resoudreConversion("100 °F en °C"), "100 °F font 37,78 °C, Monsieur.");
  assert.equal(resoudreConversion("2 heures en minutes"), "2 heures font 120 minutes, Monsieur.");
  assert.equal(resoudreConversion("1 Go en Mo"), "1 Go font 1 024 Mo, Monsieur.");
  assert.equal(resoudreConversion("combien font 5 km en mètres"), "5 km font 5 000 mètres, Monsieur.");
  assert.equal(resoudreConversion("5 m³ en litres"), "5 m3 font 5 000 litres, Monsieur.");
});

test("conversion : une phrase sans unite connue reste au modele", () => {
  assert.equal(resoudreConversion("J'ai couru 10 km en 50 minutes"), "");
  assert.equal(resoudreConversion("10 km en vélo"), "");
  assert.equal(resoudreConversion("20 °C en km"), "");
  assert.equal(resoudreConversion("Bonjour Jarvis"), "");
});

test("rappel : heures relatives, heures de la journee et titre", () => {
  const maintenant = new Date("2026-12-16T10:00:00Z"); // 11 h à Paris
  const r1 = detecterRappel("rappelle-moi dans 10 minutes de sortir le pain", maintenant);
  assert.ok(r1);
  assert.equal(r1.minutes, 10);
  assert.equal(r1.titre, "sortir le pain");
  assert.equal(r1.cible.toISOString(), "2026-12-16T10:10:00.000Z");

  const r2 = detecterRappel("Dans deux heures, rappelle-moi d'appeler maman", maintenant);
  assert.ok(r2);
  assert.equal(r2.minutes, 120);
  assert.equal(r2.titre, "appeler maman");

  const r3 = detecterRappel("rappelle-moi de réviser les maths à 17h30", maintenant);
  assert.ok(r3);
  assert.equal(r3.titre, "réviser les maths");
  assert.equal(r3.cible.toISOString(), "2026-12-16T16:30:00.000Z");

  const r4 = detecterRappel("fais-moi penser à sortir les poubelles dans 5 minutes", maintenant);
  assert.ok(r4);
  assert.equal(r4.titre, "sortir les poubelles");
  assert.match(reponseRappel(r1), /Rappel à 11 h 10 : sortir le pain/);

  const r5 = detecterRappel("rappelle-moi dans 1h30 de réviser", maintenant);
  assert.ok(r5);
  assert.equal(r5.minutes, 90);
  assert.equal(r5.titre, "réviser");

  // À 6 h du matin, « demain à 8 h » vise bien le lendemain.
  const tot = new Date("2026-12-16T05:00:00Z");
  const r6 = detecterRappel("rappelle-moi demain à 8h de sortir les poubelles", tot);
  assert.ok(r6);
  assert.equal(r6.titre, "sortir les poubelles");
  assert.equal(r6.cible.toISOString(), "2026-12-17T07:00:00.000Z");
  assert.equal(r6.jour, "2026-12-17");
  assert.equal(r6.heure, "08:00");
});

test("rappel : sans duree ni heure, ou trop loin, on laisse le modele", () => {
  const maintenant = new Date("2026-12-16T10:00:00Z");
  assert.equal(detecterRappel("rappelle-moi de sortir le pain", maintenant), null);
  assert.equal(detecterRappel("tu me rappelles ton nom ?", maintenant), null);
  assert.equal(detecterRappel("rappelle-moi dans 3 jours de payer", maintenant), null);
  // « rappelle-toi », « ça me rappelle » ou « préviens-le » ne s'adressent pas à JARVIS.
  assert.equal(detecterRappel("rappelle-toi qu'à 18h on mange", maintenant), null);
  assert.equal(detecterRappel("ça me rappelle à 10h le train", maintenant), null);
  assert.equal(detecterRappel("préviens-le à 18h de venir", maintenant), null);
});

test("journee : detection et resume local des taches et rendez-vous", () => {
  for (const phrase of ["ma journée", "Qu'est-ce que j'ai aujourd'hui ?", "Qu'est-ce que j'ai à faire ?", "Qu'est-ce que j'ai de prévu aujourd'hui ?", "J'ai quoi de prévu ce soir ?", "montre-moi ma journée", "Jarvis, qu'est-ce que je dois faire aujourd'hui ?"]) {
    assert.equal(estDemandeJournee(phrase), true, phrase);
  }
  for (const phrase of ["organise ma journée", "ouvre ma journée", "explique-moi le théorème de Pythagore"]) {
    assert.equal(estDemandeJournee(phrase), false, phrase);
  }
  const maintenant = new Date("2026-12-16T10:00:00Z");
  const lignes = {
    taches: [
      { titre: "Réviser les maths", jour: "2026-12-16", heure: "17:00", fait: 0 },
      { titre: "Dentiste", jour: "2026-12-16", heure: "", fait: 0 },
      { titre: "Ranger le bureau", jour: "2026-12-15", fait: 0 },
      { titre: "Déjà fait", jour: "2026-12-16", fait: 1 },
    ],
    agenda: "- 2026-12-16T15:00:00+01:00 : Cours de piano\n- 2026-12-16 : Anniversaire de Léa\n- 2026-12-17T09:00:00+01:00 : Demain",
  };
  const rep = formaterJournee(lignes, maintenant);
  assert.match(rep, /Aujourd'hui, Monsieur/);
  assert.match(rep, /15 h Cours de piano/);
  assert.match(rep, /Anniversaire de Léa \(toute la journée\)/);
  assert.match(rep, /Réviser les maths à 17 h/);
  assert.match(rep, /Dentiste/);
  assert.match(rep, /En retard : Ranger le bureau/);
  assert.doesNotMatch(rep, /Déjà fait/);
  assert.doesNotMatch(rep, /Demain/);
  const vide = formaterJournee({ taches: [], agenda: "" }, maintenant);
  assert.match(vide, /Rien de prévu aujourd'hui/);
});

test("competences texte : traduction, correction, resume, reecriture", () => {
  const tr = detecterCompetence("Traduis en anglais : bonjour, comment ça va ?");
  assert.deepEqual(tr, { type: "traduction", langue: "anglais", texte: "bonjour, comment ça va ?" });
  assert.equal(consigneCompetence(tr).includes("en anglais"), true);

  const tr2 = detecterCompetence("Comment dit-on « joyeux anniversaire » en espagnol ?");
  assert.equal(tr2.type, "traduction");
  assert.equal(tr2.langue, "espagnol");
  assert.equal(tr2.texte, "joyeux anniversaire");

  const tr3 = detecterCompetence("traduis bonjour en allemand");
  assert.equal(tr3.type, "traduction");
  assert.equal(tr3.langue, "allemand");
  assert.equal(tr3.texte, "bonjour");

  const co = detecterCompetence("Corrige les fautes : je vais a l'ecole avec mes amis");
  assert.equal(co.type, "correction");
  assert.equal(co.texte, "je vais a l'ecole avec mes amis");

  const re = detecterCompetence("Résume : " + "Le renard roux habite les forêts tempérées. ".repeat(3));
  assert.equal(re.type, "resume");
  assert.match(re.texte, /Le renard roux/);

  const rr = detecterCompetence("Réécris ce message plus poliment : salut, envoie moi le fichier vite");
  assert.equal(rr.type, "reecriture");
  assert.equal(rr.texte, "salut, envoie moi le fichier vite");
  assert.match(rr.consigne, /plus poliment/);
  assert.match(consigneCompetence(rr), /plus poliment/);
});

test("competences texte : les demandes qui ont besoin du contexte ou d'outils restent au modele", () => {
  assert.equal(detecterCompetence("traduis ce que j'ai copié en anglais"), null);
  assert.equal(detecterCompetence("traduis-moi en anglais"), null);
  assert.equal(detecterCompetence("corrige mon exercice de maths"), null);
  assert.equal(detecterCompetence("corrige mon exercice : 2 + 2 = 5"), null);
  assert.equal(detecterCompetence("résume ce que j'ai copié"), null);
  assert.equal(detecterCompetence("résume l'histoire du film Titanic"), null);
  assert.equal(detecterCompetence("traduis ce mot en anglais"), null);
  assert.equal(detecterCompetence("traduis la phrase en anglais"), null);
  assert.equal(detecterCompetence("traduis le mot en anglais"), null);
  assert.equal(detecterCompetence("Comment dit-on ce mot en anglais ?"), null);
  assert.equal(detecterCompetence("La traduction de ce mot en anglais ?"), null);
  assert.equal(detecterCompetence("traduis vite en anglais"), null);
  assert.equal(detecterCompetence("corrige ce texte s'il te plaît"), null);
  assert.equal(detecterCompetence("Corrige ce message pour qu'il soit plus poli"), null);
  assert.equal(detecterCompetence("Relis ce texte et dis-moi s'il est clair"), null);
  assert.equal(detecterCompetence("corrige : 2+2=5"), null);
  assert.equal(detecterCompetence("ouvre ma journée"), null);
  assert.equal(detecterCompetence("Quelle est la météo demain ?"), null);
});

test("hasard : pile ou face, dés, tirage au sort et nombre", () => {
  assert.equal(resoudreHasard("pile ou face", () => 0.2), "Pile, Monsieur.");
  assert.equal(resoudreHasard("Pile ou face ?", () => 0.8), "Face, Monsieur.");
  assert.equal(resoudreHasard("Jarvis, lance un dé", () => 0), "Le dé fait 1, Monsieur.");
  assert.equal(resoudreHasard("lance un dé à 20 faces", () => 0.999), "Le dé fait 20, Monsieur.");
  assert.equal(resoudreHasard("jette deux dés", () => 0.5), "Les 2 dés font 8 (4 + 4), Monsieur.");
  assert.equal(resoudreHasard("tire au sort entre pizza, pâtes ou sushi", () => 0), "Je tire au sort : Pizza, Monsieur.");
  assert.equal(resoudreHasard("nombre aléatoire entre 1 et 10", () => 0.95), "Nombre tiré au hasard entre 1 et 10 : 10, Monsieur.");
  assert.equal(resoudreHasard("Explique le théorème de Pythagore"), "");
  assert.equal(resoudreHasard("J'ai lancé un défi à mon frère"), "");
  assert.equal(resoudreHasard("Je dois choisir entre le rouge et le bleu"), "");
});

test("jours fériés : calcul local exact et prochains jours", () => {
  const f2027 = joursFeries(2027);
  assert.equal(f2027.length, 11);
  const parDate = Object.fromEntries(f2027.map((x) => [x.date, x.nom]));
  assert.equal(parDate["2027-03-29"], "Lundi de Pâques");
  assert.equal(parDate["2027-05-06"], "Ascension");
  assert.equal(parDate["2027-05-17"], "Lundi de Pentecôte");
  assert.equal(parDate["2027-12-25"], "Noël");
  const maintenant = new Date("2026-12-16T10:00:00Z");
  assert.match(resoudreFeries("le 25 décembre est-il férié ?", maintenant), /Oui, Monsieur : le 25 décembre 2026 est férié \(Noël\)\./);
  assert.match(resoudreFeries("est-ce que le 15 août est férié", maintenant), /Oui, Monsieur : le 15 août 2026 est férié \(Assomption\)\./);
  assert.match(resoudreFeries("le 3 mai est-il férié ?", maintenant), /Non, Monsieur : le 3 mai 2026 n'est pas férié\./);
  assert.match(resoudreFeries("quels sont les jours fériés en 2027 ?", maintenant), /Jours fériés en 2027 : 1er janvier/);
  assert.match(resoudreFeries("prochain jour férié", maintenant), /Prochains jours fériés : 25 décembre 2026 \(vendredi\), Noël ; 1er janvier 2027 \(vendredi\), Jour de l'an/);
  assert.match(resoudreFeries("quand est le prochain jour férié ?", new Date("2026-12-20T10:00:00Z")), /25 décembre 2026 \(vendredi\), Noël/);
  assert.equal(resoudreFeries("Explique la fête nationale", maintenant), "");
  assert.equal(resoudreFeries("pourquoi le 1er mai est-il férié ?", maintenant), "");
  assert.equal(resoudreFeries("Explique-moi l'histoire des jours fériés", maintenant), "");
  assert.equal(resoudreFeries("Combien de jours fériés en France ?", maintenant), "");
  assert.equal(resoudreFeries("Quels sont les jours fériés en France ?", maintenant), "");
});

test("date : jour de la semaine et compte à rebours", () => {
  const maintenant = new Date("2026-12-16T10:00:00Z");
  assert.equal(resoudreDate("Quel jour sera le 25 décembre 2027 ?", maintenant), "Le 25 décembre 2027 est un samedi, Monsieur.");
  assert.equal(resoudreDate("quel jour tombe le 1er janvier 2027 ?", maintenant), "Le 1er janvier 2027 est un vendredi, Monsieur.");
  assert.equal(resoudreDate("dans combien de jours c'est Noël ?", maintenant), "Dans 9 jours, Monsieur (Noël).");
  assert.equal(resoudreDate("combien de jours avant le 25 décembre ?", maintenant), "Dans 9 jours, Monsieur (le 25 décembre 2026).");
  assert.equal(resoudreDate("dans combien de jours le 25 décembre ?", maintenant), "Dans 9 jours, Monsieur (le 25 décembre 2026).");
  assert.equal(resoudreDate("quel jour sommes-nous ?", maintenant), "");
  assert.equal(resoudreDate("Explique le théorème de Pythagore", maintenant), "");
  assert.equal(resoudreDate("combien de temps pour aller à Paris ?", maintenant), "");
  assert.equal(resoudreDate("combien de jours avant le 25 décembre 2026 ?", new Date("2026-12-26T10:00:00Z")), "");
  assert.equal(resoudreDate("dans combien de jours le 1er janvier 2026 ?", maintenant), "");
  const attendu29 = Math.round((Date.UTC(2028, 1, 29) - Date.UTC(2026, 11, 16)) / 86400000);
  assert.equal(resoudreDate("dans combien de jours le 29 février ?", maintenant), "Dans " + attendu29 + " jours, Monsieur (le 29 février 2028).");
});
