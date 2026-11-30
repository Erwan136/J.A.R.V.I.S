// JARVIS — widget iPhone pour Scriptable.
// Colle ce script dans une nouvelle scriptlet Scriptable, puis ajoute un
// widget Scriptable sur l'écran d'accueil et choisis « JARVIS ».
//
// Les deux valeurs ci-dessous sont remplies automatiquement par la page
// JARVIS > Outils > Widget iPhone. Si tu copies ce fichier à la main,
// remplace-les par l'adresse de ton JARVIS et par ta clé d'appareil.

const BASE = "__JARVIS_URL__".replace(/\/$/, "");
const CLE = "__JARVIS_CLE__";

const FOND = new Color("#05080f");
const CARTE = new Color("#0c1421");
const TRAIT = new Color("#1e2a3d");
const TEXTE = new Color("#e8eefc");
const DOUX = new Color("#8b9bb4");
const OR = new Color("#ffb347");
const VERT = new Color("#5dd39e");
const ROUGE = new Color("#ff7a70");

function nombre(n) {
  return String(Number(n) || 0);
}

function heureCourte(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const h = String(d.getHours()).padStart(2, "0");
  const m = String(d.getMinutes()).padStart(2, "0");
  return h + ":" + m;
}

function moment(e) {
  if (!e) return "";
  if (e.journee) return "journée";
  const h = heureCourte(e.debut);
  return h ? h : "aujourd’hui";
}

function mot(n, singulier, pluriel) {
  return nombre(n) + " " + (Number(n) > 1 ? pluriel : singulier);
}

function ajouterTexte(parent, valeur, taille, couleur, gras, lignes) {
  const t = parent.addText(String(valeur == null ? "" : valeur));
  t.font = gras ? Font.boldSystemFont(taille) : Font.systemFont(taille);
  t.textColor = couleur || TEXTE;
  t.lineLimit = lignes || 1;
  t.minimumScaleFactor = 0.72;
  return t;
}

function entete(w, d) {
  const s = w.addStack();
  s.layoutHorizontally();
  s.centerAlignContent();
  ajouterTexte(s, "J.A.R.V.I.S.", 10, OR, true, 1);
  s.addSpacer();
  ajouterTexte(s, d.heure || "", 9, DOUX, false, 1);
}

function bouton(parent, b) {
  const s = parent.addStack();
  s.layoutHorizontally();
  s.centerAlignContent();
  s.setPadding(4, 6, 4, 6);
  s.backgroundColor = CARTE;
  s.cornerRadius = 6;
  if (b.url) s.url = b.url;
  ajouterTexte(s, (b.icone ? b.icone + " " : "") + b.nom, 7.5, TEXTE, true, 1);
  return s;
}

function rangeeBoutons(parent, d, max) {
  const liste = (d.boutons || []).slice(0, max || 4);
  if (!liste.length) return;
  const row = parent.addStack();
  row.layoutHorizontally();
  row.spacing = 3;
  for (let i = 0; i < liste.length; i++) {
    bouton(row, liste[i]);
    if (i < liste.length - 1) row.addSpacer(2);
  }
}

function separateur(w) {
  w.addSpacer(5);
  const trait = w.addStack();
  trait.size = new Size(0, 1);
  trait.backgroundColor = TRAIT;
  w.addSpacer(5);
}

function petit(w, d) {
  const t = d.taches || {};
  const p = t.priorite;
  w.addSpacer(6);
  ajouterTexte(w, "PROCHAINE ACTION", 8, DOUX, true, 1);
  w.addSpacer(3);
  ajouterTexte(w, p ? p.titre : "Rien de prévu", 13, p ? TEXTE : DOUX, true, 3);
  if (p && p.projet) {
    w.addSpacer(2);
    ajouterTexte(w, p.projet, 9, OR, false, 1);
  }
  w.addSpacer();
  const stats = w.addStack();
  stats.layoutHorizontally();
  ajouterTexte(stats, nombre(t.restantes) + "/" + nombre(t.total) + " aujourd’hui", 9, DOUX, false, 1);
  stats.addSpacer();
  if (Number(t.retard) > 0) ajouterTexte(stats, "⚠ " + nombre(t.retard), 9, ROUGE, true, 1);
  w.addSpacer(3);
  const e = d.prochain;
  ajouterTexte(w, e ? "◷ " + moment(e) + " · " + e.titre : "Aucun événement à venir", 9, DOUX, false, 1);
}

function moyen(w, d) {
  const t = d.taches || {};
  const p = t.priorite;
  w.addSpacer(5);
  rangeeBoutons(w, d, 4);
  w.addSpacer(7);
  const cols = w.addStack();
  cols.layoutHorizontally();
  cols.spacing = 14;

  const gauche = cols.addStack();
  gauche.layoutVertically();
  gauche.spacing = 2;
  gauche.size = new Size(170, 0);
  ajouterTexte(gauche, "AUJOURD’HUI", 8, DOUX, true, 1);
  const gros = gauche.addStack();
  gros.layoutHorizontally();
  gros.centerAlignContent();
  ajouterTexte(gros, nombre(t.restantes), 24, OR, true, 1);
  ajouterTexte(gros, " restantes", 9, DOUX, false, 1);
  ajouterTexte(gauche, nombre(t.faites) + "/" + nombre(t.total) + " faites", 8, DOUX, false, 1);
  gauche.addSpacer(4);
  ajouterTexte(gauche, "PRIORITÉ", 8, DOUX, true, 1);
  ajouterTexte(gauche, p ? p.titre : "Rien de prévu", 10, p ? TEXTE : DOUX, true, 2);
  if (p && p.projet) ajouterTexte(gauche, p.projet, 9, OR, false, 1);

  const droite = cols.addStack();
  droite.layoutVertically();
  droite.spacing = 2;
  droite.size = new Size(115, 0);
  ajouterTexte(droite, "PROCHAIN", 8, DOUX, true, 1);
  const e = d.prochain;
  ajouterTexte(droite, e ? moment(e) : "—", 11, OR, true, 1);
  ajouterTexte(droite, e ? e.titre : "Aucun événement", 9, e ? TEXTE : DOUX, false, 2);
  droite.addSpacer(4);
  ajouterTexte(droite, "ALERTES", 8, DOUX, true, 1);
  const a = (d.alertes || [])[0];
  ajouterTexte(droite, a || "Rien à signaler", 8, a ? TEXTE : DOUX, false, 2);

  w.addSpacer();
  const bas = w.addStack();
  bas.layoutHorizontally();
  ajouterTexte(bas, d.date || "", 8, DOUX, false, 1);
  bas.addSpacer();
  if (Number(t.projets) > 0) ajouterTexte(bas, mot(t.projets, "projet", "projets"), 8, DOUX, false, 1);
  if (Number(t.retard) > 0) {
    bas.addSpacer(5);
    ajouterTexte(bas, "⚠ " + mot(t.retard, "retard", "retards"), 8, ROUGE, true, 1);
  }
}

function grand(w, d) {
  const t = d.taches || {};
  const p = t.priorite;
  const listeBoutons = (d.boutons || []).slice(0, 6);
  w.addSpacer(5);
  for (let i = 0; i < listeBoutons.length; i += 3) {
    const row = w.addStack();
    row.layoutHorizontally();
    row.spacing = 3;
    listeBoutons.slice(i, i + 3).forEach((b, j) => {
      bouton(row, b);
      if (j < 2) row.addSpacer(2);
    });
    w.addSpacer(4);
  }
  ajouterTexte(w, d.date || "", 9, DOUX, false, 1);
  w.addSpacer(7);

  const stats = w.addStack();
  stats.layoutHorizontally();
  stats.spacing = 7;
  const cases = [
    [nombre(t.restantes), "restantes", OR],
    [nombre(t.faites), "faites", VERT],
    [nombre(t.retard), "en retard", Number(t.retard) ? ROUGE : DOUX],
  ];
  for (const c of cases) {
    const boite = stats.addStack();
    boite.layoutVertically();
    boite.size = new Size(86, 0);
    boite.setPadding(7, 8, 7, 8);
    boite.backgroundColor = CARTE;
    boite.cornerRadius = 7;
    ajouterTexte(boite, c[0], 18, c[2], true, 1);
    ajouterTexte(boite, c[1], 8, DOUX, false, 1);
    stats.addSpacer(4);
  }

  separateur(w);
  ajouterTexte(w, "PRIORITÉ", 8, DOUX, true, 1);
  ajouterTexte(w, p ? p.titre : "Rien de prévu", 13, p ? TEXTE : DOUX, true, 2);
  if (p && p.projet) ajouterTexte(w, p.projet, 9, OR, false, 1);

  const liste = (t.liste || []).slice(0, 4);
  if (liste.length) {
    w.addSpacer(8);
    ajouterTexte(w, "TÂCHES", 8, DOUX, true, 1);
    for (const item of liste) {
      const ligne = w.addStack();
      ligne.layoutHorizontally();
      ajouterTexte(ligne, "•", 9, OR, true, 1);
      ligne.addSpacer(4);
      ajouterTexte(ligne, item.titre, 9, TEXTE, false, 1);
    }
  }

  const evts = (d.evenements || []).slice(0, 3);
  if (evts.length) {
    w.addSpacer(8);
    ajouterTexte(w, "AGENDA", 8, DOUX, true, 1);
    for (const e of evts) {
      const ligne = w.addStack();
      ligne.layoutHorizontally();
      ajouterTexte(ligne, moment(e), 9, OR, true, 1);
      ligne.addSpacer(5);
      ajouterTexte(ligne, e.titre, 9, TEXTE, false, 1);
    }
  }

  w.addSpacer();
  const bas = w.addStack();
  bas.layoutHorizontally();
  ajouterTexte(bas, "JARVIS" + (Number(t.projets) ? " · " + mot(t.projets, "projet", "projets") : ""), 8, DOUX, true, 1);
  bas.addSpacer();
  if (d.alertes && d.alertes.length) ajouterTexte(bas, "● " + mot(d.alertes.length, "alerte", "alertes"), 8, OR, false, 1);
}

async function charger() {
  const req = new Request(BASE + "/widget");
  req.headers = { "X-Token": CLE };
  req.timeoutInterval = 25;
  const d = await req.loadJSON();
  if (!d || d.ok !== true) throw new Error((d && d.erreur) || "réponse invalide");
  return d;
}

function widgetErreur(message) {
  const w = new ListWidget();
  w.backgroundColor = FOND;
  w.setPadding(14, 14, 14, 14);
  w.url = BASE;
  ajouterTexte(w, "J.A.R.V.I.S.", 11, OR, true, 1);
  w.addSpacer(8);
  ajouterTexte(w, "Connexion impossible", 12, ROUGE, true, 1);
  w.addSpacer(3);
  ajouterTexte(w, message || "Vérifie la clé et le réseau.", 9, DOUX, false, 3);
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
  Script.setWidget(w);
  Script.complete();
}

try {
  const d = await charger();
  const w = new ListWidget();
  w.backgroundColor = FOND;
  w.setPadding(14, 14, 14, 14);
  w.url = (d.boutons && d.boutons[0] && d.boutons[0].url) || BASE;
  entete(w, d);

  const famille = config.widgetFamily || "medium";
  if (famille === "small") petit(w, d);
  else if (famille === "large" || famille === "extraLarge") grand(w, d);
  else moyen(w, d);

  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  Script.setWidget(w);
  Script.complete();
} catch (e) {
  widgetErreur(String((e && e.message) || e));
}
