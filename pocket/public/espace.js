/* ===== ESPACE PERSONNEL — interface ===== */
(function () {
  "use strict";

  const racine = document.getElementById("espace");
  if (!racine) return;
  const $ = (id) => document.getElementById(id);
  const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
  const JOURS_COURTS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
  const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

  const S = {
    ouvert: false, charge: false, chargement: false,
    vue: "aujourdhui", vuePrecedente: "aujourdhui", derniereVue: "",
    data: { today: "", projets: [], taches: [], dossiers: [], notes: [], fichiers: [] },
    objectifs: [], jalons: [], alertes: [], journal: [], pc: [], routines: [],
    missions: [], missionsAgents: [], missionsCharge: false,
    semaine: lundiDe(new Date()), ecole: null, agenda: [], agendaCle: "", agendaCharge: false, agendaErreurs: [], agendaComptes: {},
    filtre: "jour", projet: null, dossier: null, requete: "", haut: true,
    vus: new Set(), envoi: 0, dispo: "equilibre", perso: null, persoDraft: null,
    pushEtat: "", pushActif: false, pushAbonnes: 0, pushVerifie: false,
  };

  const BLOCS_PERSO = [
    { id: "semaine", nom: "Bandeau de la semaine", col: "plein" },
    { id: "tuiles", nom: "Tuiles de synthèse", col: "plein" },
    { id: "priorite", nom: "Priorité du jour", col: "gauche" },
    { id: "jour", nom: "Tâches du jour", col: "gauche" },
    { id: "demain", nom: "Tâches de demain", col: "gauche" },
    { id: "retard", nom: "En retard", col: "gauche" },
    { id: "projets", nom: "Projets en cours", col: "gauche" },
    { id: "agenda", nom: "Agenda", col: "droite" },
    { id: "plan", nom: "Plan de la journée", col: "droite" },
    { id: "ecole", nom: "École", col: "droite" },
    { id: "alertes", nom: "Alertes de JARVIS", col: "droite" },
    { id: "pc", nom: "PC", col: "droite" },
    { id: "avenir", nom: "À venir (7 jours)", col: "droite" },
    { id: "raccourcis", nom: "Raccourcis", col: "droite" },
  ];

  function persoNormaliser(brut) {
    const connus = new Map(BLOCS_PERSO.map((b) => [b.id, b]));
    const vus = new Set();
    const liste = [];
    (Array.isArray(brut) ? brut : []).forEach((x) => {
      if (!x || !connus.has(x.id) || vus.has(x.id)) return;
      vus.add(x.id);
      liste.push({ id: x.id, col: ["gauche", "droite", "plein"].includes(x.col) ? x.col : "gauche", visible: x.visible !== false });
    });
    BLOCS_PERSO.forEach((b) => {
      if (!vus.has(b.id)) liste.push({ id: b.id, col: b.col, visible: false });
    });
    return liste;
  }

  try {
    const d = localStorage.getItem("jarvis-disposition-espace");
    if (["essentiel", "equilibre", "complet", "libre"].includes(d)) S.dispo = d;
    const p = localStorage.getItem("jarvis-espace-libre");
    if (p) S.perso = persoNormaliser(JSON.parse(p));
  } catch (err) { /* stockage indisponible */ }
  if (!S.perso) S.perso = persoNormaliser(null);
  S.persoDraft = S.perso.map((b) => ({ ...b }));

  // Le questionnaire de l'accueil peut changer la disposition de l'espace
  // sans fermer puis rouvrir l'espace.
  window.addEventListener("jarvis-disposition-espace", (ev) => {
    const d = ev && ev.detail;
    if (!["essentiel", "equilibre", "complet", "libre"].includes(d)) return;
    S.dispo = d;
    if (S.ouvert) rendre();
  });

  /* ---------- dates et petits outils ---------- */
  function lundiDe(d) {
    const x = new Date(d || new Date());
    x.setHours(12, 0, 0, 0);
    const j = x.getDay();
    x.setDate(x.getDate() - ((j + 6) % 7));
    return x;
  }
  function ajoutJours(d, n) {
    const x = new Date(d);
    x.setDate(x.getDate() + n);
    return x;
  }
  function dateDepuisJour(j) {
    if (j instanceof Date) return j;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(j || ""))) return new Date(j + "T12:00:00");
    return new Date(j);
  }
  function isoJour(d) {
    const x = d instanceof Date ? d : dateDepuisJour(d);
    if (!x || isNaN(x.getTime())) return "";
    return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
  }
  function aujourdhui() { return isoJour(new Date()); }
  function demain() { return isoJour(ajoutJours(new Date(), 1)); }
  function e(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function attr(v) { return e(v); }
  function court(v, n) {
    const s = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
    return s.length > n ? s.slice(0, n - 1) + "…" : s;
  }
  function mdEspace(v) {
    try { if (typeof md === "function") return md(String(v || "")); } catch (err) { /* repli */ }
    return e(v).replace(/\n/g, "<br>");
  }
  function dateLongue(j) {
    const d = dateDepuisJour(j);
    if (!d || isNaN(d.getTime())) return "";
    return JOURS[d.getDay()] + " " + d.getDate() + " " + MOIS[d.getMonth()] + " " + d.getFullYear();
  }
  function formatJour(j) {
    const today = S.data.today || aujourdhui();
    if (!j) return "";
    if (j === today) return "Aujourd'hui";
    if (j === demain()) return "Demain";
    const d = dateDepuisJour(j);
    if (isNaN(d.getTime())) return j;
    return JOURS_COURTS[d.getDay()] + " " + d.getDate() + " " + MOIS[d.getMonth()];
  }
  function formatHeure(v) {
    if (!v) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return "journée";
    const d = new Date(v);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  }
  function valeurDateHeure(v) {
    if (!v) return "";
    const d = new Date(v);
    if (isNaN(d.getTime())) return "";
    return isoJour(d) + "T" + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function isoDepuisLocal(v) {
    if (!v) return "";
    const d = new Date(v);
    return isNaN(d.getTime()) ? "" : d.toISOString();
  }
  function taille(n) {
    const x = Number(n) || 0;
    if (x < 1024) return x + " o";
    if (x < 1024 * 1024) return Math.round(x / 1024) + " Ko";
    return (x / (1024 * 1024)).toFixed(1).replace(".", ",") + " Mo";
  }
  function iconeFichier(nom, mime) {
    const m = String(mime || "");
    const n = String(nom || "").toLowerCase();
    if (m.indexOf("image") === 0) return "▧";
    if (m.indexOf("pdf") >= 0 || n.endsWith(".pdf")) return "▤";
    if (m.indexOf("word") >= 0 || n.endsWith(".docx") || n.endsWith(".doc")) return "▥";
    if (m.indexOf("sheet") >= 0 || n.endsWith(".xlsx") || n.endsWith(".csv")) return "▦";
    return "▦";
  }

  /* ---------- accès données ---------- */
  function delai(ms) {
    if (window.AbortSignal && typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
    const c = new AbortController();
    setTimeout(() => c.abort(), ms);
    return c.signal;
  }
  async function api(action, data) {
    let r;
    try {
      r = await fetch("/espace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.assign({ action }, data || {})),
        signal: delai(30000),
      });
    } catch (e) {
      if (action === "tache" && data && data.op === "creer") {
        const file = JSON.parse(localStorage.getItem("jarvis-attente") || "[]");
        file.push(data);
        localStorage.setItem("jarvis-attente", JSON.stringify(file));
        return { ok: true, en_attente: true };
      }
      throw new Error("hors ligne");
    }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.erreur) throw new Error(d.erreur || ("erreur " + r.status));
    return d;
  }

  let minuteurToast = null;
  function dire(msg, duree) {
    const t = $("esp-toast");
    if (!t) return;
    t.textContent = String(msg || "");
    t.hidden = false;
    clearTimeout(minuteurToast);
    minuteurToast = setTimeout(() => { t.hidden = true; }, duree || 3000);
  }

  function taches() { return S.data.taches || []; }
  function projets() { return S.data.projets || []; }
  function dossiers() { return S.data.dossiers || []; }
  function notes() { return S.data.notes || []; }
  function fichiers() { return S.data.fichiers || []; }
  function projetDe(id) { return projets().find((p) => Number(p.id) === Number(id)) || null; }
  function dossierDe(id) { return dossiers().find((d) => Number(d.id) === Number(id)) || null; }
  function noteDe(id) { return notes().find((n) => Number(n.id) === Number(id)) || null; }
  function objectifDe(id) { return S.objectifs.find((o) => Number(o.id) === Number(id)) || null; }
  function jalonDe(id) { return S.jalons.find((j) => Number(j.id) === Number(id)) || null; }
  function jalonsDe(id) { return S.jalons.filter((j) => Number(j.objectif_id) === Number(id)); }
  function progression(p) {
    const etapes = taches().filter((t) => Number(t.projet_id) === Number(p.id));
    const faites = etapes.filter((t) => t.fait).length;
    return { faites, total: etapes.length, pct: etapes.length ? Math.round((faites / etapes.length) * 100) : 0 };
  }
  function enfantsDossier(id) {
    const cible = id === null || id === undefined ? null : Number(id);
    return {
      dossiers: dossiers().filter((d) => (d.parent_id == null ? null : Number(d.parent_id)) === cible),
      notes: notes().filter((n) => (n.dossier_id == null ? null : Number(n.dossier_id)) === cible),
      fichiers: fichiers().filter((f) => (f.dossier_id == null ? null : Number(f.dossier_id)) === cible),
    };
  }
  function jourEvenement(ev) {
    if (!ev || !ev.debut) return "";
    if (ev.journee) return String(ev.debut).slice(0, 10);
    return isoJour(new Date(ev.debut));
  }
  function evenementsJour(jour) {
    return S.agenda
      .filter((ev) => jourEvenement(ev) === jour)
      .sort((a, b) => (b.journee ? 1 : 0) - (a.journee ? 1 : 0) || String(a.debut).localeCompare(String(b.debut)));
  }
  function cheminDossier(id) {
    const arr = [];
    let d = dossierDe(id);
    let garde = 0;
    while (d && garde < 30) { arr.unshift(d); d = d.parent_id ? dossierDe(d.parent_id) : null; garde++; }
    return arr;
  }

  /* ---------- chargement ---------- */
  async function charger(silencieux) {
    S.chargement = true;
    if (!silencieux) rendre();
    try {
      const [d, ob, al, jo, pc, ro] = await Promise.all([
        api("etat"),
        api("objectifs").catch(() => ({ objectifs: [], jalons: [] })),
        api("alertes").catch(() => ({ alertes: [] })),
        api("journal").catch(() => ({ journal: [] })),
        api("pc").catch(() => ({ actions: [] })),
        api("routine").catch(() => ({ routines: [] })),
      ]);
      S.data = Object.assign({ today: "", projets: [], taches: [], dossiers: [], notes: [], fichiers: [] }, d);
      S.objectifs = ob.objectifs || [];
      S.jalons = ob.jalons || [];
      S.alertes = al.alertes || [];
      S.journal = jo.journal || [];
      S.pc = pc.actions || [];
      S.routines = ro.routines || [];
      S.charge = true;
    } catch (err) {
      dire("Espace indisponible : " + err.message, 5000);
    } finally {
      S.chargement = false;
      rendre();
    }
  }

  async function chargerAgenda(force) {
    const cle = isoJour(S.semaine);
    if (!force && S.agendaCle === cle) return;
    S.agendaCle = cle;
    S.agendaCharge = true;
    rendre();
    const debut = new Date(S.semaine);
    debut.setHours(0, 0, 0, 0);
    const fin = ajoutJours(debut, 7);
    try {
      const d = await api("agenda", { debut: debut.toISOString(), fin: fin.toISOString() });
      if (S.agendaCle !== cle) return;
      S.agenda = d.evenements || [];
      S.agendaErreurs = d.erreurs || [];
      S.agendaComptes = d.comptes || {};
    } catch (err) {
      S.agenda = [];
      S.agendaErreurs = [err.message];
    } finally {
      S.agendaCharge = false;
      rendre();
    }
  }

  /* ---------- ouverture / fermeture ---------- */
  function majCompteMissions() {
    const el = $("esp-cpt-missions");
    if (!el) return;
    const n = (S.missions || []).filter((p) => !["deployee_cloudflare", "en_ligne", "refusee", "annulee"].includes(p.statut)).length;
    el.textContent = n ? String(n) : "";
  }

  let missionsEnCours = false;
  async function chargerMissions(discret) {
    if (missionsEnCours) return;
    missionsEnCours = true;
    try {
      const d = await api("missions");
      S.missions = d.demandes || [];
      S.missionsAgents = d.agents || [];
      S.missionsCharge = true;
      majCompteMissions();
    } catch (e) {
      if (!discret) dire("Missions indisponibles : " + e.message);
    } finally {
      missionsEnCours = false;
    }
    if (S.ouvert && S.vue === "missions") rendre();
  }

  let minuteurMissions = null;
  function demarrerMissions() {
    if (minuteurMissions) return;
    minuteurMissions = setInterval(() => { if (S.ouvert) chargerMissions(true); }, 30000);
  }

  function ouvrir() {
    racine.hidden = false;
    S.ouvert = true;
    S.vue = "aujourdhui";
    S.vuePrecedente = "aujourdhui";
    S.projet = null;
    S.dossier = null;
    S.requete = "";
    S.haut = true;
    S.semaine = lundiDe(new Date());
    const rech = $("esp-recherche");
    if (rech) rech.value = "";
    document.body.classList.add("espace-ouvert");
    S.chargement = true;
    rendre();
    // Toujours relire les taches : JARVIS peut en avoir ajoute une pendant
    // que l'espace etait ferme, ou juste avant que Monsieur le rouvre.
    charger(true);
    chargerMissions(true);
    demarrerMissions();
    fetch("/health", { cache: "no-store", signal: delai(15000) }).then((r) => r.json()).then((d) => { S.ecole = d.ecoleSync || null; if (S.ouvert) rendre(); }).catch(() => {});
    if (S.agendaCle !== isoJour(S.semaine)) chargerAgenda(true);
    demarrerRappels();
    verifierRappels();
    viderAttente();
    sauvegardeAuto();
    bilanAutomatique();
  }
  function fermer() {
    racine.hidden = true;
    S.ouvert = false;
    document.body.classList.remove("espace-ouvert");
    fermerModale();
    fermerDispoEspace();
  }

  /* ---------- rendu ---------- */
  function rendre() {
    if (!S.ouvert) return;
    const app = $("esp-app");
    const vue = $("esp-vue");
    if (!app || !vue) return;

    racine.querySelectorAll(".esp-nav [data-vue]").forEach((b) => {
      b.classList.toggle("actif", b.dataset.vue === S.vue);
    });
    const today = S.data.today || aujourdhui();
    const duJour = taches().filter((t) => t.jour === today);
    const enCours = taches().filter((t) => !t.fait);
    const projetsActifs = projets().filter((p) => p.statut !== "termine");
    const cpt = (id, n) => { const el = $(id); if (el) el.textContent = n ? String(n) : ""; };
    majCompteMissions();
    cpt("esp-cpt-jour", duJour.filter((t) => !t.fait).length);
    cpt("esp-cpt-taches", enCours.length);
    cpt("esp-cpt-projets", projetsActifs.length);
    cpt("esp-cpt-dossiers", dossiers().filter((d) => d.parent_id == null).length);
    cpt("esp-cpt-objectifs", S.objectifs.filter((o) => o.statut !== "termine").length);
    cpt("esp-cpt-routines", (S.routines || []).filter((r) => Number(r.actif)).length);

    const titre = titreVue();
    const sous = sousTitreVue();
    const h1 = $("esp-titre");
    const p = $("esp-sous-titre");
    if (h1) h1.textContent = titre;
    if (p) p.textContent = sous;

    if (S.chargement && !S.charge) {
      vue.innerHTML = vide("Chargement de l'espace…", "Tes tâches, projets et dossiers arrivent.");
      return;
    }

    const changee = S.derniereVue !== S.vue;
    S.derniereVue = S.vue;
    const y = changee || S.haut ? 0 : vue.scrollTop;
    S.haut = false;

    if (S.vue === "aujourdhui") vue.innerHTML = vueAujourdhui();
    else if (S.vue === "calendrier") vue.innerHTML = vueCalendrier();
    else if (S.vue === "taches") vue.innerHTML = vueTaches();
    else if (S.vue === "projets") vue.innerHTML = S.projet ? vueProjetDetail() : vueProjets();
    else if (S.vue === "dossiers") vue.innerHTML = vueDossiers();
    else if (S.vue === "objectifs") vue.innerHTML = vueObjectifs();
    else if (S.vue === "routines") vue.innerHTML = vueRoutines();
    else if (S.vue === "missions") vue.innerHTML = vueMissions();
    else if (S.vue === "reglages") vue.innerHTML = vueReglages();
    else if (S.vue === "recherche") vue.innerHTML = vueRecherche();
    else vue.innerHTML = vueAujourdhui();
    vue.scrollTop = y;
  }

  function titreVue() {
    if (S.vue === "aujourdhui") return "Aujourd'hui";
    if (S.vue === "calendrier") return "Calendrier";
    if (S.vue === "taches") return "Tâches";
    if (S.vue === "projets") return S.projet && projetDe(S.projet) ? projetDe(S.projet).titre : "Projets";
    if (S.vue === "dossiers") return S.dossier && dossierDe(S.dossier) ? dossierDe(S.dossier).nom : "Dossiers";
    if (S.vue === "objectifs") return "Objectifs";
    if (S.vue === "routines") return "Routines";
    if (S.vue === "missions") return "Missions";
    if (S.vue === "reglages") return "Réglages";
    if (S.vue === "recherche") return "Recherche";
    return "Espace";
  }
  function sousTitreVue() {
    if (S.chargement && !S.charge) return "chargement…";
    if (S.vue === "aujourdhui") return dateLongue(S.data.today || aujourdhui());
    if (S.vue === "calendrier") {
      const fin = ajoutJours(S.semaine, 6);
      return "semaine du " + S.semaine.getDate() + " " + MOIS[S.semaine.getMonth()] + " au " + fin.getDate() + " " + MOIS[fin.getMonth()] + " " + fin.getFullYear();
    }
    if (S.vue === "taches") return taches().filter((t) => !t.fait).length + " tâche(s) ouverte(s)";
    if (S.vue === "projets") return projets().filter((p) => p.statut !== "termine").length + " projet(s) en cours";
    if (S.vue === "dossiers") return "notes, fichiers et sous-dossiers";
    if (S.vue === "objectifs") return S.objectifs.filter((o) => o.statut !== "termine").length + " objectif(s) en cours — les tâches sont des moyens";
    if (S.vue === "routines") return "automatisées à heure fixe — JARVIS prépare tout seul";
    if (S.vue === "missions") return "tes demandes de code et les missions des agents, mises à jour toutes seules";
    if (S.vue === "reglages") return "sauvegarde, rappels et connexions";
    if (S.vue === "recherche") return S.requete ? "pour « " + S.requete + " »" : "tape au moins deux lettres";
    return "";
  }
  function vide(titre, texte) {
    return '<div class="esp-vide"><b>' + e(titre) + "</b>" + e(texte || "") + "</div>";
  }

  const DISPOS_ESPACE = [
    { id: "essentiel", nom: "Essentiel", texte: "priorité, tâches du jour, agenda et alertes" },
    { id: "equilibre", nom: "Équilibré", texte: "l'essentiel + projets, plan et école ; les outils sont repliés" },
    { id: "complet", nom: "Complet", texte: "toutes les cartes : suivi, PC, échéances et raccourcis" },
    { id: "libre", nom: "Libre", texte: "tu choisis les cartes, leur ordre et leur colonne" },
  ];

  function boutonsPerso() {
    return '<div class="esp-perso-actions">'
      + '<button type="button" class="esp-bouton" data-action="perso-retour">← Modèles</button>'
      + '<button type="button" class="esp-bouton" data-action="perso-reset">Réinitialiser</button>'
      + '<button type="button" class="esp-bouton principal" data-action="perso-enregistrer">Garder cette disposition</button>'
      + "</div>";
  }

  function ouvrirPersoEspace() {
    const p = $("esp-disposition");
    if (!p) return;
    S.persoDraft = (S.perso || persoNormaliser(null)).map((b) => ({ ...b }));
    p.hidden = false;
    p.innerHTML = '<div class="esp-disposition-carte esp-disposition-large">'
      + '<div class="esp-disposition-tete"><b>Ma disposition libre</b><button type="button" data-action="dispo-fermer" title="fermer">✕</button></div>'
      + '<p>Coche les cartes à afficher, choisis leur colonne et monte-les ou descends-les. Le choix est gardé sur cet appareil.</p>'
      + '<div class="esp-perso-liste">'
      + S.persoDraft.map((b, i) => {
        const def = BLOCS_PERSO.find((x) => x.id === b.id);
        if (!def) return "";
        return '<div class="esp-perso-ligne' + (b.visible ? "" : " off") + '">'
          + '<label><input type="checkbox" data-action="perso-visible" data-id="' + attr(b.id) + '"' + (b.visible ? " checked" : "") + ' /><b>' + e(def.nom) + '</b></label>'
          + '<select data-action="perso-col" data-id="' + attr(b.id) + '" aria-label="colonne de ' + attr(def.nom) + '">'
          + '<option value="gauche"' + (b.col === "gauche" ? " selected" : "") + '>Gauche</option>'
          + '<option value="droite"' + (b.col === "droite" ? " selected" : "") + '>Droite</option>'
          + '<option value="plein"' + (b.col === "plein" ? " selected" : "") + '>Pleine largeur</option>'
          + "</select>"
          + '<button type="button" class="esp-perso-fleche" data-action="perso-haut" data-id="' + attr(b.id) + '" title="monter"' + (i === 0 ? " disabled" : "") + '>↑</button>'
          + '<button type="button" class="esp-perso-fleche" data-action="perso-bas" data-id="' + attr(b.id) + '" title="descendre"' + (i === S.persoDraft.length - 1 ? " disabled" : "") + '>↓</button>'
          + "</div>";
      }).join("")
      + "</div>" + boutonsPerso() + "</div>";
  }

  function ouvrirDispoEspace() {
    const p = $("esp-disposition");
    if (!p) return;
    p.hidden = false;
    p.innerHTML = '<div class="esp-disposition-carte">'
      + '<div class="esp-disposition-tete"><b>Mise en page de l\'espace</b><button type="button" data-action="dispo-fermer" title="fermer">✕</button></div>'
      + '<p>Choisis un modèle, ou façonne toi-même les cartes de ton espace.</p>'
      + '<div class="esp-dispo-choix">'
      + DISPOS_ESPACE.map((d) => '<button type="button" data-action="dispo-espace" data-dispo="' + d.id + '" class="' + (S.dispo === d.id ? "actif" : "") + '"><b>' + e(d.nom) + '</b><small>' + e(d.texte) + "</small></button>").join("")
      + "</div>"
      + '<button type="button" class="esp-bouton principal esp-dispo-personnaliser" data-action="dispo-personnaliser">🛠 Personnaliser mes cartes</button>'
      + "</div>";
  }

  function fermerDispoEspace() {
    const p = $("esp-disposition");
    if (p) { p.hidden = true; p.innerHTML = ""; }
  }

  /* ---------- aujourd'hui ---------- */
  function bandeSemaine() {
    const today = S.data.today || aujourdhui();
    const lundi = lundiDe(new Date());
    let h = '<div class="esp-semaine">';
    for (let i = 0; i < 7; i++) {
      const d = ajoutJours(lundi, i);
      const iso = isoJour(d);
      const nEv = evenementsJour(iso).length;
      const nT = taches().filter((t) => !t.fait && (t.jour === iso || t.echeance === iso)).length;
      const detail = [nEv ? nEv + " évt" : "", nT ? nT + " tâche" + (nT > 1 ? "s" : "") : ""].filter(Boolean).join(" · ");
      h += '<button type="button" class="esp-jour' + (iso === today ? " actif" : "") + '" data-jour-semaine="' + iso + '">'
        + '<span>' + JOURS_COURTS[d.getDay()] + "</span><b>" + d.getDate() + "</b><small>" + detail + "</small></button>";
    }
    return h + "</div>";
  }

  function prochaineAction() {
    const today = S.data.today || aujourdhui();
    const ouvertes = taches().filter((t) => !t.fait);
    if (!ouvertes.length) return "";
    const rang = (t) => (t.jour && t.jour < today ? 0 : t.jour === today ? 1 : t.echeance && t.echeance <= today ? 1 : 2);
    const t = ouvertes.slice().sort((a, b) => rang(a) - rang(b) || (Number(b.priorite) || 0) - (Number(a.priorite) || 0))[0];
    return '<section class="esp-carte"><div class="esp-carte-tete"><h2>Priorité du jour</h2><span class="esp-sous-total">la plus urgente</span></div>'
      + '<div class="esp-liste">' + tacheHtml(t, { montrerJour: true }) + "</div></section>";
  }

  const PC_NOMS = {
    ouvrir_url: "Ouvrir un site", ouvrir_dossier: "Ouvrir un dossier", ouvrir_app: "Ouvrir une application",
    capture_ecran: "Capture d'écran", verrouiller: "Verrouiller le PC", eteindre: "Éteindre le PC",
    annuler_extinction: "Annuler l'extinction",
  };

  function cartePC() {
    if (!S.pc || !S.pc.length) return "";
    const ouvertes = S.pc.filter((a) => a.statut !== "faite" && a.statut !== "annulee" && a.statut !== "erreur");
    return '<section class="esp-carte"><div class="esp-carte-tete"><h2>Sur ton PC</h2><span class="esp-sous-total">'
      + (ouvertes.length ? ouvertes.length + " en attente" : "rien en attente") + '</span><button class="esp-bouton petit" type="button" data-action="pc-rafraichir">Actualiser</button></div>'
      + '<div class="esp-liste">' + S.pc.slice(0, 6).map((a) => '<div class="esp-pc-ligne"><span class="esp-pc-etat">'
        + (a.statut === "faite" ? "✓" : a.statut === "erreur" ? "!" : a.statut === "en_cours" ? "…" : a.statut === "annulee" ? "×" : "○")
        + "</span><span><b>" + e(PC_NOMS[a.action] || a.action) + "</b><small>"
        + e(a.args || "") + (a.resultat ? " · " + e(String(a.resultat).slice(0, 120)) : "")
        + "</small></span>"
        + (a.statut === "attente_confirmation" ? '<button class="esp-bouton petit" type="button" data-action="pc-confirmer" data-id="' + attr(a.id) + '">Confirmer</button>' : "")
        + (a.statut === "attente" || a.statut === "attente_confirmation" ? '<button class="esp-mini-icone" type="button" data-action="pc-annuler" data-id="' + attr(a.id) + '" title="annuler">✕</button>' : "")
        + "</div>").join("") + "</div>"
      + '<div class="esp-sous-total" style="margin-top:8px">Les actions partent quand le PC tourne avec <b>agent_pc.py</b>.</div>'
      + "</section>";
  }

  function cartePlan() {
    if (typeof planifierJour !== "function") return "";
    const today = S.data.today || aujourdhui();
    const r = planifierJour({ today, evenements: S.agenda, taches: taches() });
    if (!r.plan.length && !r.restants.length) return "";
    return '<section class="esp-carte"><div class="esp-carte-tete"><h2>Plan de la journée</h2><span class="esp-sous-total">'
      + (r.plan.length ? r.plan.length + " créneau" + (r.plan.length > 1 ? "x" : "") + " de " + r.duree + " min" : "rien ne rentre") + "</span></div>"
      + '<div class="esp-liste">' + r.plan.map((c) => '<button class="esp-plan-ligne" type="button" data-action="tache-editer" data-id="' + attr(c.id) + '"><b>' + e(c.debut) + "</b><span>" + e(c.titre) + (c.enRetard ? " · en retard" : "") + "</span></button>").join("") + "</div>"
      + (r.restants.length ? '<div class="esp-sous-total" style="margin-top:10px">' + r.restants.length + " tâche" + (r.restants.length > 1 ? "s" : "") + " ne rentre" + (r.restants.length > 1 ? "nt" : "") + " pas aujourd'hui : à reporter ou à couper.</div>" : "")
      + "</section>";
  }

  function carteAlertes() {
    if (!S.alertes.length) return "";
    return '<section class="esp-carte" style="border-color:#f0d9b5"><div class="esp-carte-tete"><h2>JARVIS t\'a prévenu</h2><button class="esp-bouton petit" type="button" data-action="alertes-vu">Tout vu</button></div>'
      + '<div class="esp-liste">' + S.alertes.map((a) => '<div class="esp-alerte"><span>•</span><div>' + e(a.texte) + "</div></div>").join("") + "</div></section>";
  }

  function objectifLigne(o) {
    const js = jalonsDe(o.id);
    const faites = js.filter((j) => Number(j.fait)).length;
    const pct = js.length ? Math.round((faites / js.length) * 100) : 0;
    return '<section class="esp-carte"><div class="esp-carte-tete"><h2>' + e(o.titre) + "</h2>"
      + '<span class="esp-sous-total">' + (o.echeance ? "échéance " + e(o.echeance) : "sans date") + "</span>"
      + '<button class="esp-mini-icone" type="button" data-action="objectif-editer" data-id="' + attr(o.id) + '" title="modifier">✎</button>'
      + '<button class="esp-mini-icone" type="button" data-action="objectif-suppr" data-id="' + attr(o.id) + '" title="supprimer">✕</button></div>'
      + (o.cible ? '<div class="esp-sous-total" style="margin:-6px 0 10px">' + e(o.cible) + "</div>" : "")
      + '<div class="esp-jauge" style="height:6px"><i style="width:' + pct + '%"></i></div>'
      + '<div class="esp-sous-total" style="margin:6px 0 10px">' + faites + " / " + js.length + " jalons · " + pct + " %</div>"
      + '<div class="esp-liste">' + (js.length ? js.map((j) => '<button class="esp-jalon' + (Number(j.fait) ? " fait" : "") + '" type="button" data-action="jalon-fait" data-id="' + attr(j.id) + '"><span>' + (Number(j.fait) ? "✓" : "○") + "</span>" + e(j.titre) + "</button>").join("") : vide("Aucun jalon", "Découpe l'objectif en étapes vérifiables.")) + "</div>"
      + '<div class="esp-ajout-ligne"><input id="esp-nouveau-jalon" maxlength="200" placeholder="Ajouter une étape…" autocomplete="off" /><button class="esp-bouton" type="button" data-action="jalon-ajout" data-id="' + attr(o.id) + '">Ajouter</button></div>'
      + "</section>";
  }

  function vueObjectifs() {
    const actifs = S.objectifs.filter((o) => o.statut !== "termine");
    const finis = S.objectifs.filter((o) => o.statut === "termine");
    return '<div class="esp-filtres"><span class="esp-sous-total">' + actifs.length + " objectif(s) en cours</span></div>"
      + '<div class="esp-colonne">'
      + (actifs.length ? actifs.map(objectifLigne).join("") : vide("Aucun objectif", "Un objectif n'est pas une tâche : c'est un résultat que tu veux atteindre. « Prêt pour le bac », « 500 € pour le vélo », « courir 10 km ». Les tâches deviennent les moyens."))
      + '<div class="esp-carte"><button class="esp-bouton principal" type="button" data-action="nouvel-objectif">＋ Nouvel objectif</button></div>'
      + (finis.length ? '<section class="esp-carte"><div class="esp-carte-tete"><h2>Atteints</h2><span class="esp-sous-total">' + finis.length + '</span></div><div class="esp-liste">' + finis.map(objectifLigne).join("") + "</div></section>" : "")
      + "</div>";
  }

  function carteEcole() {
    const ecole = S.ecole;
    let texte;
    let alerte = false;
    if (!ecole || !ecole.maj) {
      texte = "aucune synchronisation";
      alerte = true;
    } else {
      const age = (Date.now() - new Date(ecole.maj).getTime()) / 3600000;
      texte = age < 24 ? "synchronisé il y a " + Math.max(1, Math.round(age)) + " h" : "dernière synchro il y a " + Math.round(age / 24) + " j";
      alerte = age > 48;
    }
    return '<section class="esp-carte"><div class="esp-carte-tete"><h2>École</h2><span class="esp-sous-total">' + e(texte) + "</span></div>"
      + '<div class="esp-liste">'
      + '<button class="esp-resultat" type="button" data-action="ecole-ouvrir"><span class="esp-r-ico">' + (alerte ? "!" : "✓") + '</span><span><b>École Directe</b><small>'
      + (alerte ? "devoirs peut-être périmés — lance Synchroniser-Ecole.cmd sur le PC" : "devoirs à jour")
      + "</small></span></button>"
      + "</div></section>";
  }

  function vueAujourdhui() {
    const today = S.data.today || aujourdhui();
    const duJour = taches().filter((t) => t.jour === today);
    const faites = duJour.filter((t) => t.fait).length;
    const evs = evenementsJour(today);
    const enRetard = taches().filter((t) => !t.fait && t.jour && t.jour < today && t.projet_id);
    const actifs = projets().filter((p) => p.statut !== "termine");
    const retardTotal = taches().filter((t) => !t.fait && ((t.jour && t.jour < today) || (t.echeance && t.echeance < today))).length;
    const part = duJour.length ? Math.round((faites / duJour.length) * 100) : 0;
    const tuiles = '<div class="esp-tuiles">'
      + '<button class="esp-tuile" type="button" data-action="tuile" data-vue="taches" data-filtre="jour"><small>Tâches du jour</small><b>' + faites + ' <i>/ ' + duJour.length + '</i></b><span class="esp-jauge"><i style="width:' + part + '%"></i></span></button>'
      + '<button class="esp-tuile' + (retardTotal ? " alerte" : "") + '" type="button" data-action="tuile" data-vue="taches" data-filtre="retard"><small>En retard</small><b>' + retardTotal + '</b><span class="esp-jauge"><i style="width:' + (retardTotal ? "100" : "0") + '%;background:var(--esp-rouge)"></i></span></button>'
      + '<button class="esp-tuile" type="button" data-action="tuile" data-vue="calendrier"><small>Événements</small><b>' + (S.agendaCharge ? "…" : evs.length) + '</b><span class="esp-jauge"><i style="width:' + (evs.length ? "100" : "0") + '%;background:var(--esp-bleu)"></i></span></button>'
      + '<button class="esp-tuile" type="button" data-action="tuile" data-vue="projets"><small>Projets en cours</small><b>' + actifs.length + '</b><span class="esp-jauge"><i style="width:' + (actifs.length ? "100" : "0") + '%;background:var(--esp-ambre)"></i></span></button>'
      + "</div>";
    const blocJour = '<section class="esp-carte">'
      + '<div class="esp-carte-tete"><h2>Tâches du jour</h2><span class="esp-sous-total">' + faites + " / " + duJour.length + '</span><button class="esp-bouton petit" type="button" data-action="bilan" title="résumé de la journée">Bilan</button><button class="esp-bouton petit" type="button" data-action="importer-doc" title="lire une photo de document (facture, courrier, convocation)">▣</button></div>'
      + '<div class="esp-ajout-ligne"><input id="esp-nouvelle-tache" maxlength="300" placeholder="Ex. dentiste jeudi 15h, rendre le dossier vendredi…" autocomplete="off" /><button class="esp-bouton" data-action="dictee" data-cible="esp-nouvelle-tache" type="button" title="dicter">🎤</button><button class="esp-bouton principal" data-action="ajout-tache-jour" type="button">Ajouter</button></div>'
      + '<div class="esp-liste">' + (duJour.length ? duJour.map((t) => tacheHtml(t, { montrerJour: false })).join("") : vide("Rien pour aujourd'hui", "Écris une tâche ci-dessus, ou dis à JARVIS « ajoute une tâche… ».")) + "</div>"
      + '<input type="file" id="esp-doc-input" accept="image/*" capture="environment" hidden />'
      + "</section>";
    const demainListe = taches().filter((t) => t.jour === demain());
    const blocDemain = demainListe.length ? '<section class="esp-carte"><div class="esp-carte-tete"><h2>Demain</h2><span class="esp-sous-total">' + demainListe.length + "</span></div><div class=\"esp-liste\">" + demainListe.map((t) => tacheHtml(t, { montrerJour: false })).join("") + "</div></section>" : "";
    const blocRetard = enRetard.length ? '<section class="esp-carte"><div class="esp-carte-tete"><h2>En retard</h2><span class="esp-sous-total">' + enRetard.length + "</span></div><div class=\"esp-liste\">" + enRetard.map((t) => tacheHtml(t, { montrerJour: true })).join("") + "</div></section>" : "";
    const blocProjets = '<section class="esp-carte">'
      + '<div class="esp-carte-tete"><h2>Projets en cours</h2><button class="esp-mini-icone" data-action="nouveau-projet" type="button" title="nouveau projet">＋</button></div>'
      + (actifs.length ? '<div class="esp-liste">' + actifs.slice(0, 5).map(projetLigne).join("") + "</div>" : vide("Aucun projet", "Crée un projet pour suivre une démarche, un achat ou un entraînement."))
      + "</section>";
    const blocAgenda = '<section class="esp-carte">'
      + '<div class="esp-carte-tete"><h2>Agenda</h2><span class="esp-sous-total">' + (S.agendaCharge ? "…" : evs.length + " événement(s)") + "</span></div>"
      + (evs.length ? '<div class="esp-agenda-liste">' + evs.map((ev) => agendaLigne(ev)).join("") + "</div>" : vide("Agenda libre", "Aucun événement aujourd'hui sur les deux agendas."))
      + '<div class="esp-modale-pied"><button class="esp-bouton" type="button" data-action="ouvrir-calendrier">Voir la semaine</button><button class="esp-bouton" type="button" data-action="cal-event">＋ Événement</button></div>'
      + "</section>";
    const blocAvenir = '<section class="esp-carte"><div class="esp-carte-tete"><h2>Demain et à venir</h2><span class="esp-sous-total">7 jours</span></div>'
      + (aVenir7().length ? '<div class="esp-liste">' + aVenir7().map((t) => tacheHtml(t, { montrerJour: true })).join("") + "</div>" : vide("Rien de prévu", "Aucune tâche datée dans les sept prochains jours."))
      + "</section>";
    const blocRaccourcis = '<section class="esp-carte"><div class="esp-carte-tete"><h2>Raccourcis</h2></div>'
      + '<div class="esp-liste">'
      + '<button class="esp-resultat" type="button" data-action="nouvelle-note"><span class="esp-r-ico">▤</span><span><b>Nouvelle note</b><small>un carnet, une idée, une recette</small></span></button>'
      + '<button class="esp-resultat" type="button" data-action="nouveau-dossier"><span class="esp-r-ico">▦</span><span><b>Nouveau dossier</b><small>achat, sport, administration…</small></span></button>'
      + '<button class="esp-resultat" type="button" data-action="ouvrir-taches"><span class="esp-r-ico">✓</span><span><b>Toutes les tâches</b><small>en retard, à venir, sans date</small></span></button>'
      + "</div></section>";
    const blocOutils = '<details class="esp-carte esp-repli"><summary>À venir et outils<span class="esp-sous-total">7 jours · PC · raccourcis</span></summary><div class="esp-colonne">' + blocAvenir + cartePC() + blocRaccourcis + "</div></details>";
    const piedDispo = '<div class="esp-dispo-pied"><button class="esp-bouton petit" type="button" data-action="dispo-ouvrir">☷ Changer la mise en page</button><button class="esp-bouton petit" type="button" data-action="dispo-personnaliser">🛠 Personnaliser</button></div>';

    if (S.dispo === "libre") {
      const rendu = {
        semaine: bandeSemaine(),
        tuiles,
        priorite: prochaineAction(),
        jour: blocJour,
        retard: blocRetard,
        projets: blocProjets,
        agenda: blocAgenda,
        plan: cartePlan(),
        ecole: carteEcole(),
        alertes: carteAlertes(),
        pc: cartePC(),
        demain: blocDemain,
        avenir: blocAvenir,
        raccourcis: blocRaccourcis,
      };
      const cartes = (S.perso || persoNormaliser(null)).filter((b) => b.visible).map((b) => {
        const contenu = rendu[b.id];
        if (!contenu) return "";
        return '<div class="esp-perso-bloc ' + e(b.col) + '">' + contenu + "</div>";
      }).join("");
      return '<div class="esp-grille esp-grille-perso">' + cartes + "</div>" + piedDispo;
    }

    if (S.dispo === "essentiel") {
      return bandeSemaine() + tuiles
        + '<div class="esp-grille">'
        + '<div class="esp-colonne">' + prochaineAction() + blocJour + blocDemain + blocRetard + "</div>"
        + '<div class="esp-colonne">' + carteAlertes() + blocAgenda + "</div>"
        + "</div>" + piedDispo;
    }
    if (S.dispo === "equilibre") {
      return bandeSemaine() + tuiles
        + '<div class="esp-grille">'
        + '<div class="esp-colonne">' + prochaineAction() + blocJour + blocDemain + blocRetard + blocProjets + "</div>"
        + '<div class="esp-colonne">' + carteAlertes() + blocAgenda + cartePlan() + carteEcole() + "</div>"
        + "</div>" + blocOutils + piedDispo;
    }

    return bandeSemaine()
      + tuiles
      + '<div class="esp-grille">'
      + '<div class="esp-colonne">'
      + prochaineAction()
      + '<section class="esp-carte">'
      + '<div class="esp-carte-tete"><h2>Ma journée</h2><span class="esp-sous-total">' + faites + " / " + duJour.length + '</span><button class="esp-bouton petit" type="button" data-action="bilan" title="résumé de la journée">Bilan</button><button class="esp-bouton petit" type="button" data-action="importer-doc" title="lire une photo de document (facture, courrier, convocation)">▣</button></div>'
      + '<div class="esp-ajout-ligne"><input id="esp-nouvelle-tache" maxlength="300" placeholder="Ex. dentiste jeudi 15h, rendre le dossier vendredi…" autocomplete="off" /><button class="esp-bouton" data-action="dictee" data-cible="esp-nouvelle-tache" type="button" title="dicter">🎤</button><button class="esp-bouton principal" data-action="ajout-tache-jour" type="button">Ajouter</button></div>'
      + '<div class="esp-liste">' + (duJour.length ? duJour.map((t) => tacheHtml(t, { montrerJour: false })).join("") : vide("Rien pour aujourd'hui", "Écris une tâche ci-dessus, ou dis à JARVIS « ajoute une tâche… ».")) + "</div>"
      + '<input type="file" id="esp-doc-input" accept="image/*" capture="environment" hidden />'
      + "</section>"
      + blocDemain
      + cartePlan()
      + (enRetard.length ? '<section class="esp-carte"><div class="esp-carte-tete"><h2>En retard</h2><span class="esp-sous-total">' + enRetard.length + "</span></div><div class=\"esp-liste\">" + enRetard.map((t) => tacheHtml(t, { montrerJour: true })).join("") + "</div></section>" : "")
      + '<section class="esp-carte">'
      + '<div class="esp-carte-tete"><h2>Projets en cours</h2><button class="esp-mini-icone" data-action="nouveau-projet" type="button" title="nouveau projet">＋</button></div>'
      + (actifs.length ? '<div class="esp-liste">' + actifs.slice(0, 5).map(projetLigne).join("") + "</div>" : vide("Aucun projet", "Crée un projet pour suivre une démarche, un achat ou un entraînement."))
      + "</section>"
      + "</div>"
      + '<div class="esp-colonne">'
      + carteAlertes()
      + cartePC()
      + '<section class="esp-carte">'
      + '<div class="esp-carte-tete"><h2>Agenda</h2><span class="esp-sous-total">' + (S.agendaCharge ? "…" : evs.length + " événement(s)") + "</span></div>"
      + (evs.length ? '<div class="esp-agenda-liste">' + evs.map((ev) => agendaLigne(ev)).join("") + "</div>" : vide("Agenda libre", "Aucun événement aujourd'hui sur les deux agendas."))
      + '<div class="esp-modale-pied"><button class="esp-bouton" type="button" data-action="ouvrir-calendrier">Voir la semaine</button><button class="esp-bouton" type="button" data-action="cal-event">＋ Événement</button></div>'
      + "</section>"
      + carteEcole()
      + '<section class="esp-carte"><div class="esp-carte-tete"><h2>À venir (7 jours)</h2></div>'
      + (aVenir7().length ? '<div class="esp-liste">' + aVenir7().map((t) => tacheHtml(t, { montrerJour: true })).join("") + "</div>" : vide("Rien de prévu", "Aucune tâche datée dans les sept prochains jours."))
      + "</section>"
      + '<section class="esp-carte"><div class="esp-carte-tete"><h2>Raccourcis</h2></div>'
      + '<div class="esp-liste">'
      + '<button class="esp-resultat" type="button" data-action="nouvelle-note"><span class="esp-r-ico">▤</span><span><b>Nouvelle note</b><small>un carnet, une idée, une recette</small></span></button>'
      + '<button class="esp-resultat" type="button" data-action="nouveau-dossier"><span class="esp-r-ico">▦</span><span><b>Nouveau dossier</b><small>achat, sport, administration…</small></span></button>'
      + '<button class="esp-resultat" type="button" data-action="ouvrir-taches"><span class="esp-r-ico">✓</span><span><b>Toutes les tâches</b><small>en retard, à venir, sans date</small></span></button>'
      + "</div></section>"
      + "</div></div>";
  }

  function aVenir7() {
    const today = S.data.today || aujourdhui();
    const fin = isoJour(ajoutJours(dateDepuisJour(today), 7));
    return taches().filter((t) => !t.fait && t.jour && t.jour > today && t.jour <= fin)
      .sort((a, b) => String(a.jour).localeCompare(String(b.jour)) || String(a.heure || "99:99").localeCompare(String(b.heure || "99:99"))).slice(0, 8);
  }

  function projetLigne(p) {
    const pr = progression(p);
    return '<button class="esp-resultat" type="button" data-action="projet-ouvrir" data-id="' + p.id + '">'
      + '<span class="esp-r-ico">◇</span><span style="flex:1;min-width:0"><b>' + e(p.titre) + "</b>"
      + '<small>' + pr.faites + "/" + pr.total + " étape(s)" + (p.echeance ? " · " + e(formatJour(p.echeance)) : "") + "</small>"
      + '<span class="esp-jauge bleu" style="display:block;margin-top:6px"><i style="width:' + pr.pct + '%"></i></span></span></button>';
  }

  function agendaLigne(ev) {
    const h = ev.journee ? "journée" : formatHeure(ev.debut);
    return '<button class="esp-agenda-item esp-agenda-bouton" type="button" data-action="evenement-editer" data-id="' + attr(ev.id) + '" data-compte="' + attr(ev.compte) + '">'
      + '<span class="esp-agenda-heure">' + e(h) + "</span>"
      + '<span class="esp-agenda-corps"><span class="esp-agenda-titre"><i class="esp-point ' + (ev.compte === "ecole" ? "ecole" : "") + '"></i>' + e(ev.titre) + "</span>"
      + (ev.lieu ? '<span class="esp-agenda-sous">' + e(ev.lieu) + "</span>" : "") + "</span></button>";
  }

  function tacheHtml(t, opts) {
    const o = opts || {};
    const today = S.data.today || aujourdhui();
    const p = projetDe(t.projet_id);
    const retard = !t.fait && ((t.jour && t.jour < today) || (t.echeance && t.echeance < today));
    const metas = [];
    if (p) metas.push('<span class="esp-meta projet">' + e(p.titre) + "</span>");
    if (o.montrerJour && t.jour) metas.push('<span class="esp-meta">' + e(formatJour(t.jour)) + "</span>");
    if (t.heure) metas.push('<span class="esp-meta">🕒 ' + e(t.heure) + "</span>");
    if (t.echeance) metas.push('<span class="esp-meta' + (retard ? " retard" : "") + '">échéance ' + e(formatJour(t.echeance)) + "</span>");
    if (Number(t.reporte) > 0) metas.push('<span class="esp-meta reporte">reportée ×' + t.reporte + "</span>");
    if (t.rappel) metas.push('<span class="esp-meta rappel">⏰ ' + e(valeurDateHeure(t.rappel).replace("T", " ")) + "</span>");
    return '<div class="esp-tache' + (t.fait ? " faite" : "") + '">'
      + '<input type="checkbox" data-tache-fait="' + t.id + '"' + (t.fait ? " checked" : "") + ' aria-label="marquer comme faite" />'
      + '<div class="esp-tache-corps"><div class="esp-tache-titre" data-action="tache-editer" data-id="' + t.id + '">' + e(t.titre) + "</div>"
      + (metas.length ? '<div class="esp-tache-meta">' + metas.join("") + "</div>" : "") + "</div>"
      + '<div class="esp-tache-actions"><button class="esp-mini-icone" type="button" data-action="tache-editer" data-id="' + t.id + '" title="modifier">✎</button>'
      + '<button class="esp-mini-icone" type="button" data-action="tache-suppr" data-id="' + t.id + '" title="supprimer">✕</button></div></div>';
  }

  /* ---------- calendrier ---------- */
  function vueCalendrier() {
    const today = S.data.today || aujourdhui();
    const fin = ajoutJours(S.semaine, 6);
    const titre = S.semaine.getMonth() === fin.getMonth()
      ? S.semaine.getDate() + " – " + fin.getDate() + " " + MOIS[fin.getMonth()] + " " + fin.getFullYear()
      : S.semaine.getDate() + " " + MOIS[S.semaine.getMonth()] + " – " + fin.getDate() + " " + MOIS[fin.getMonth()] + " " + fin.getFullYear();
    const jours = [];
    for (let i = 0; i < 7; i++) {
      const d = ajoutJours(S.semaine, i);
      const j = isoJour(d);
      const evs = evenementsJour(j);
      const tks = taches().filter((t) => !t.fait && (t.jour === j || (!t.jour && t.echeance === j)));
      const morceaux = [];
      evs.forEach((ev) => {
        const h = ev.journee ? "journée" : formatHeure(ev.debut);
        morceaux.push('<button class="esp-evenement ' + (ev.compte === "ecole" ? "ecole " : "") + (ev.journee ? "journee" : "") + '" type="button" data-action="evenement-editer" data-id="' + attr(ev.id) + '" data-compte="' + attr(ev.compte) + '"><b>' + e(h) + "</b>" + e(ev.titre) + "</button>");
      });
      tks.slice(0, 8).forEach((t) => {
        morceaux.push('<button class="esp-evenement esp-evenement-tache" type="button" data-action="tache-editer" data-id="' + t.id + '"><b>' + e(t.heure || "tâche") + "</b>" + e(t.titre) + "</button>");
      });
      morceaux.push('<button class="esp-jour-ajout" type="button" data-action="jour-ajout" data-date="' + j + '">＋</button>');
      jours.push('<div class="esp-jour-cal' + (j === today ? " est-aujourdhui" : "") + '"><header><b>' + JOURS_COURTS[d.getDay()] + "</b><span>" + d.getDate() + "</span></header><div class=\"esp-jour-corps\">" + morceaux.join("") + "</div></div>");
    }
    const erreurs = S.agendaErreurs.length ? '<div class="esp-vide" style="text-align:left;padding:8px 2px">Agenda partiel : ' + e(S.agendaErreurs.join(" · ")) + "</div>" : "";
    const ecoleAbsente = S.agendaComptes && S.agendaComptes.ecole === false
      ? '<div class="esp-vide" style="text-align:left;padding:8px 2px;color:#b7791f">Le compte Google école n\'est pas connecté : seul l\'agenda perso est affiché.</div>' : "";
    return '<div class="esp-cal-tete"><h2>' + e(titre) + "</h2>"
      + '<button class="esp-bouton petit" type="button" data-action="cal-prec">←</button>'
      + '<button class="esp-bouton petit" type="button" data-action="cal-aujourdhui">Aujourd\'hui</button>'
      + '<button class="esp-bouton petit" type="button" data-action="cal-suiv">→</button>'
      + '<button class="esp-bouton principal petit" type="button" data-action="cal-event">＋ Événement</button></div>'
      + '<div class="esp-legende"><span><i class="esp-point"></i>perso</span><span><i class="esp-point ecole"></i>école</span><span><i class="esp-point" style="background:#b7791f"></i>tâches</span><span style="margin-left:auto">' + (S.agendaCharge ? "chargement…" : "") + "</span></div>"
      + erreurs
      + ecoleAbsente
      + '<div class="esp-semaine-cal">' + jours.join("") + "</div>";
  }

  /* ---------- tâches ---------- */
  function vueTaches() {
    if (!S.charge || (S.chargement && !taches().length)) {
      return '<div class="esp-vide" style="padding:24px 4px">Chargement des tâches…</div>';
    }
    const today = S.data.today || aujourdhui();
    const filtres = [["jour", "Aujourd'hui"], ["retard", "En retard"], ["avenir", "À venir"], ["sans", "Sans date"], ["faites", "Faites"], ["tout", "Tout"]];
    let liste = taches();
    if (S.filtre === "jour") liste = liste.filter((t) => t.jour === today);
    else if (S.filtre === "retard") liste = liste.filter((t) => !t.fait && ((t.jour && t.jour < today) || (t.echeance && t.echeance < today)));
    else if (S.filtre === "avenir") liste = liste.filter((t) => !t.fait && ((t.jour && t.jour > today) || (t.echeance && t.echeance > today)));
    else if (S.filtre === "sans") liste = liste.filter((t) => !t.fait && !t.jour && !t.echeance);
    else if (S.filtre === "faites") liste = liste.filter((t) => t.fait);
    liste = liste.slice().sort((a, b) => (a.fait ? 1 : 0) - (b.fait ? 1 : 0) || String(a.jour || "9999").localeCompare(String(b.jour || "9999")) || String(a.heure || "99:99").localeCompare(String(b.heure || "99:99")) || Number(b.priorite) - Number(a.priorite));
    return '<div class="esp-filtres">' + filtres.map((f) => '<button class="esp-filtre' + (S.filtre === f[0] ? " actif" : "") + '" type="button" data-action="filtre-taches" data-filtre="' + f[0] + '">' + f[1] + "</button>").join("") + "</div>"
      + '<section class="esp-carte"><div class="esp-carte-tete"><h2>' + e((filtres.find((f) => f[0] === S.filtre) || ["", "Tâches"])[1]) + '</h2><span class="esp-sous-total">' + liste.length + '</span><button class="esp-bouton principal petit" type="button" data-action="nouvelle-tache">＋ Tâche</button></div>'
      + '<div class="esp-liste">' + (liste.length ? liste.map((t) => tacheHtml(t, { montrerJour: true })).join("") : vide("Aucune tâche ici", "Ajoute une tâche ou change de filtre.")) + "</div></section>";
  }

  /* ---------- projets ---------- */
  function vueProjets() {
    const actifs = projets().filter((p) => p.statut !== "termine");
    const finis = projets().filter((p) => p.statut === "termine");
    return '<div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;flex-wrap:wrap"><span style="color:#667085;font-size:13px;flex:1">Un projet rassemble ses étapes, ses notes et ses fichiers.</span><button class="esp-bouton principal" type="button" data-action="nouveau-projet">＋ Nouveau projet</button></div>'
      + (actifs.length ? '<div class="esp-projets">' + actifs.map(projetCarte).join("") + "</div>" : vide("Aucun projet en cours", "Crée un projet pour une démarche, un achat, le sport, l'école…"))
      + (finis.length ? '<div class="esp-section-titre">Terminés</div><div class="esp-projets">' + finis.map(projetCarte).join("") + "</div>" : "");
  }

  function projetCarte(p) {
    const pr = progression(p);
    return '<div class="esp-projet" role="button" tabindex="0" data-action="projet-ouvrir" data-id="' + p.id + '">'
      + "<h3>" + e(p.titre) + "</h3>"
      + (p.description ? "<p>" + e(p.description) + "</p>" : "")
      + '<span class="esp-jauge bleu" style="display:block"><i style="width:' + pr.pct + '%"></i></span>'
      + '<div class="esp-projet-pied"><span>' + pr.faites + "/" + pr.total + " étape(s)</span>" + (p.echeance ? "<span>· " + e(formatJour(p.echeance)) + "</span>" : "") + "</div></div>";
  }

  function vueProjetDetail() {
    const p = projetDe(S.projet);
    if (!p) { S.projet = null; return vueProjets(); }
    const etapes = taches().filter((t) => Number(t.projet_id) === Number(p.id));
    const pr = progression(p);
    const dossier = dossiers().find((d) => Number(d.projet_id) === Number(p.id));
    return '<div class="esp-fil"><button type="button" data-action="projet-retour">← Projets</button><span class="sep">/</span><span>' + e(p.titre) + "</span></div>"
      + '<section class="esp-carte esp-projet-detail"><div style="display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap"><div style="flex:1;min-width:0"><h2>' + e(p.titre) + "</h2>"
      + '<div class="esp-statuts"><span class="esp-meta">' + e(p.statut === "termine" ? "terminé" : "en cours") + "</span>" + (p.echeance ? '<span class="esp-meta">échéance ' + e(formatJour(p.echeance)) + "</span>" : "") + '<span class="esp-meta">' + pr.faites + "/" + pr.total + " étapes</span></div></div>"
      + '<button class="esp-bouton petit" type="button" data-action="projet-modifier" data-id="' + p.id + '">Modifier</button>'
      + (dossier ? '<button class="esp-bouton petit" type="button" data-action="projet-dossier" data-id="' + dossier.id + '">Dossier</button>' : "")
      + '<button class="esp-bouton danger petit" type="button" data-action="projet-suppr" data-id="' + p.id + '">Supprimer</button></div>'
      + '<div class="esp-jauge bleu" style="margin:14px 0 8px"><i style="width:' + pr.pct + '%"></i></div>'
      + (p.description ? '<div class="esp-desc">' + e(p.description) + "</div>" : "")
      + '<div class="esp-carte-tete" style="margin-top:18px"><h2>Étapes</h2><span class="esp-sous-total">' + etapes.length + "</span></div>"
      + '<div class="esp-ajout-ligne"><input id="esp-nouvelle-etape" maxlength="300" placeholder="Ajouter une étape…" autocomplete="off" /><button class="esp-bouton principal" type="button" data-action="ajout-etape">＋</button></div>'
      + '<div class="esp-liste">' + (etapes.length ? etapes.map((t) => tacheHtml(t, { montrerJour: false })).join("") : vide("Aucune étape", "Ajoute la première étape de ce projet.")) + "</div></section>";
  }

  /* ---------- dossiers ---------- */
  function vueDossiers() {
    let courant = S.dossier ? dossierDe(S.dossier) : null;
    if (S.dossier && !courant) { S.dossier = null; }
    const id = courant ? Number(courant.id) : null;
    const enfants = enfantsDossier(id);
    const chemin = cheminDossier(id);
    const p = courant && courant.projet_id ? projetDe(courant.projet_id) : null;
    const fil = '<div class="esp-fil"><button type="button" data-action="dossier-ouvrir" data-id="">Dossiers</button>'
      + chemin.map((d) => '<span class="sep">/</span><button type="button" data-action="dossier-ouvrir" data-id="' + d.id + '">' + e(d.nom) + "</button>").join("") + "</div>";
    const boutons = '<button class="esp-bouton" type="button" data-action="nouveau-dossier">＋ Dossier</button>'
      + '<button class="esp-bouton" type="button" data-action="nouvelle-note">＋ Note</button>'
      + '<button class="esp-bouton principal" type="button" data-action="importer-fichier"' + (S.envoi ? " disabled" : "") + ">" + (S.envoi ? "Envoi…" : "＋ Fichier") + "</button>";
    const entete = '<div class="esp-entete-dossier"><h2>' + e(courant ? courant.nom : "Dossiers") + "</h2><div class=\"esp-actions\">" + boutons
      + (courant ? '<button class="esp-bouton danger petit" type="button" data-action="dossier-suppr" data-id="' + courant.id + '">Supprimer</button>' : "") + "</div></div>"
      + (p ? '<div class="esp-fil" style="margin-top:-6px"><span class="esp-meta projet">projet</span><button type="button" data-action="projet-ouvrir" data-id="' + p.id + '">' + e(p.titre) + "</button></div>" : "");
    const cartesDossiers = enfants.dossiers.map((d) => {
      const c = enfantsDossier(d.id);
      const total = c.dossiers.length + c.notes.length + c.fichiers.length;
      return '<button class="esp-dossier" type="button" data-action="dossier-ouvrir" data-id="' + d.id + '"><span class="esp-ico-d">▤</span><span style="min-width:0"><b>' + e(d.nom) + "</b><small>" + total + " élément(s)</small></span></button>";
    }).join("");
    const cartesNotes = enfants.notes.map((n) => '<div class="esp-note-carte" role="button" tabindex="0" data-action="note-editer" data-id="' + n.id + '"><b>' + e(n.titre) + "</b><p>" + e(court(String(n.contenu || "").replace(/[#*_>`~[\]()]/g, " "), 170)) + "</p><small>" + e(formatJour((n.maj || n.cree || "").slice(0, 10))) + "</small></div>").join("");
    const cartesFichiers = enfants.fichiers.map((f) => '<div class="esp-fichier"><span class="esp-ico-f">' + iconeFichier(f.nom, f.mime) + '</span><a href="' + attr(f.lien || "#") + '" target="_blank" rel="noopener" style="flex:1;min-width:0;color:inherit;text-decoration:none"><b>' + e(f.nom) + "</b><small>" + taille(f.taille) + (f.cree ? " · " + e(String(f.cree).slice(0, 10)) : "") + '</small></a><button class="esp-mini-icone" type="button" data-action="fichier-suppr" data-id="' + f.id + '" title="supprimer">✕</button></div>').join("");
    return fil + entete
      + '<input type="file" id="esp-fichier-input" multiple hidden />'
      + (enfants.dossiers.length ? '<div class="esp-section-titre">Sous-dossiers</div><div class="esp-dossiers">' + cartesDossiers + "</div>" : "")
      + (enfants.notes.length ? '<div class="esp-section-titre">Notes</div><div class="esp-dossiers">' + cartesNotes + "</div>" : "")
      + (enfants.fichiers.length ? '<div class="esp-section-titre">Fichiers</div><div class="esp-dossiers" style="grid-template-columns:repeat(auto-fill,minmax(240px,1fr))">' + cartesFichiers + "</div>" : "")
      + (!enfants.dossiers.length && !enfants.notes.length && !enfants.fichiers.length ? vide("Dossier vide", "Ajoute une note, un fichier ou un sous-dossier.") : "");
  }

  /* ---------- recherche ---------- */
  function vueRecherche() {
    const q = S.requete.toLowerCase();
    if (q.length < 2) return vide("Cherche dans tout l'espace", "Notes, tâches, projets, dossiers et noms de fichiers.");
    const tTr = taches().filter((t) => (t.titre + " " + (t.notes || "")).toLowerCase().indexOf(q) >= 0);
    const pTr = projets().filter((p) => (p.titre + " " + (p.description || "")).toLowerCase().indexOf(q) >= 0);
    const dTr = dossiers().filter((d) => String(d.nom || "").toLowerCase().indexOf(q) >= 0);
    const nTr = notes().filter((n) => (n.titre + " " + (n.contenu || "")).toLowerCase().indexOf(q) >= 0);
    const fTr = fichiers().filter((f) => String(f.nom || "").toLowerCase().indexOf(q) >= 0);
    if (!tTr.length && !pTr.length && !dTr.length && !nTr.length && !fTr.length) return vide("Aucun résultat", "Rien ne correspond à « " + S.requete + " ».");
    const bloc = (titre, items) => items.length ? '<section class="esp-recherche-bloc"><div class="esp-section-titre">' + titre + "</div>" + items.join("") + "</section>" : "";
    return bloc("Tâches", tTr.map((t) => '<button class="esp-resultat" type="button" data-action="tache-editer" data-id="' + t.id + '"><span class="esp-r-ico">✓</span><span><b>' + e(t.titre) + "</b><small>" + e(t.fait ? "faite" : (t.jour ? formatJour(t.jour) : "sans date")) + (t.notes ? " · " + e(court(t.notes, 80)) : "") + "</small></span></button>"))
      + bloc("Projets", pTr.map((p) => '<button class="esp-resultat" type="button" data-action="projet-ouvrir" data-id="' + p.id + '"><span class="esp-r-ico">◇</span><span><b>' + e(p.titre) + "</b><small>" + e(court(p.description || "", 100)) + "</small></span></button>"))
      + bloc("Dossiers", dTr.map((d) => '<button class="esp-resultat" type="button" data-action="dossier-ouvrir" data-id="' + d.id + '"><span class="esp-r-ico">▤</span><span><b>' + e(d.nom) + "</b></span></button>"))
      + bloc("Notes", nTr.map((n) => '<button class="esp-resultat" type="button" data-action="note-editer" data-id="' + n.id + '"><span class="esp-r-ico">▥</span><span><b>' + e(n.titre) + "</b><small>" + e(court(String(n.contenu || "").replace(/\s+/g, " "), 110)) + "</small></span></button>"))
      + bloc("Fichiers", fTr.map((f) => '<a class="esp-resultat" href="' + attr(f.lien || "#") + '" target="_blank" rel="noopener" style="text-decoration:none;color:inherit"><span class="esp-r-ico">' + iconeFichier(f.nom, f.mime) + "</span><span><b>" + e(f.nom) + "</b><small>" + taille(f.taille) + "</small></span></a>"));
  }

  /* ---------- réglages ---------- */
  const STATUTS_DEMANDE = {
    a_generer_web: "agent", a_generer: "préparation", attente_web: "à valider", attente: "prête",
    validee_web: "fusion", validee: "validation", appliquee: "fusionnée", deployee_cloudflare: "déployée",
    en_ligne: "déployée", a_confier_freebuff: "ancienne", refusee: "échec", annulee: "annulée",
  };
  const STATUTS_AGENT = { plan: "plan", travail: "travail", verif: "vérification", synthese: "synthèse", fini: "terminé", annulee: "annulée" };

  function dateMission(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })
      + " " + d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  }

  function classeMission(statut, erreur) {
    if (erreur) return " ko";
    if (["deployee_cloudflare", "en_ligne", "fini"].includes(statut)) return " ok";
    if (["refusee", "annulee"].includes(statut)) return " ko";
    if (statut) return " encours";
    return "";
  }

  function vueMissions() {
    if (!S.missionsCharge) return vide("Chargement des missions…", "Elles arrivent de l'atelier.");
    const demandes = S.missions || [];
    const agents = S.missionsAgents || [];
    const cartes = demandes.map((p) => {
      const statut = STATUTS_DEMANDE[p.statut] || p.statut || "?";
      return '<div class="esp-mission"><div>'
        + '<b>#' + e(p.id) + ' · ' + e(p.demande || "demande") + '</b>'
        + '<small>' + e(dateMission(p.maj || p.cree)) + (p.cible === "web" ? " · site" : "") + '</small>'
        + '</div><span class="esp-mission-statut' + classeMission(p.statut) + '">' + e(statut) + '</span>'
        + '<a class="esp-bouton" href="/atelier_page" target="_blank" rel="noopener">Atelier</a></div>';
    }).join("");
    const cartesAgents = agents.map((m) => {
      const statut = m.erreur ? "arrêtée" : (STATUTS_AGENT[m.statut] || m.statut || "?");
      return '<div class="esp-mission"><div><b>' + e(m.but || "mission") + '</b>'
        + '<small>' + e(dateMission(m.maj || m.cree)) + '</small></div>'
        + '<span class="esp-mission-statut' + classeMission(m.statut, m.erreur) + '">' + e(statut) + '</span></div>';
    }).join("");
    return '<div class="esp-missions">'
      + '<p class="esp-missions-intro">Chaque demande de modification et chaque mission d\'agent arrive ici automatiquement. L\'état se met à jour tout seul.</p>'
      + '<div class="esp-missions-tete"><h2>Demandes de code</h2><button class="esp-bouton" type="button" data-action="missions-rafraichir">Rafraîchir</button></div>'
      + (cartes || vide("Aucune demande", "Demande une modification à JARVIS dans le chat : elle apparaîtra ici."))
      + '<div class="esp-missions-tete"><h2>Missions des agents</h2></div>'
      + (cartesAgents || vide("Aucune mission d'agent", "Lance une mission dans Agents IA : elle apparaîtra ici."))
      + '</div>';
  }

  /* ---------- routines automatiques ---------- */
  const ACTIONS_ROUTINE = [
    ["nav_ouvrir|https://mail.google.com", "Ouvrir Gmail dans le navigateur"],
    ["nav_ouvrir|https://calendar.google.com", "Ouvrir l'agenda dans le navigateur"],
    ["nav_ouvrir|https://drive.google.com", "Ouvrir Drive dans le navigateur"],
    ["nav_ouvrir|https://www.youtube.com", "Ouvrir YouTube dans le navigateur"],
    ["ouvrir_dossier|telechargements", "Ouvrir mes téléchargements"],
    ["ouvrir_dossier|bureau", "Ouvrir mon bureau"],
    ["ouvrir_app|spotify", "Lancer Spotify"],
    ["media_lecture|", "Lire la musique"],
    ["capture_ecran|", "Faire une capture d'écran"],
    ["verrouiller|", "Verrouiller le PC"],
  ];
  const PRESETS_ROUTINES = [
    { id: "matin", nom: "Matin", heure: "07:30", jours: "12345", texte: "Matin · 7h30 · Gmail + agenda", actions: [{ action: "nav_ouvrir", cible: "https://mail.google.com" }, { action: "nav_ouvrir", cible: "https://calendar.google.com" }] },
    { id: "soir", nom: "Soir", heure: "22:30", jours: "", texte: "Soir · 22h30 · verrouiller le PC", actions: [{ action: "verrouiller", cible: "" }] },
    { id: "weekend", nom: "Week-end", heure: "10:00", jours: "67", texte: "Week-end · 10h · Drive + musique", actions: [{ action: "nav_ouvrir", cible: "https://drive.google.com" }, { action: "media_lecture", cible: "" }] },
  ];

  function joursRoutineFr(jours) {
    const s = String(jours || "");
    if (!s) return "tous les jours";
    if (s === "12345") return "du lundi au vendredi";
    if (s === "67") return "le week-end";
    const noms = { 1: "lun.", 2: "mar.", 3: "mer.", 4: "jeu.", 5: "ven.", 6: "sam.", 7: "dim." };
    return s.split("").map((c) => noms[c] || "").filter(Boolean).join(" ");
  }

  function libelleActionRoutine(action, cible) {
    const c = String(cible || "");
    if (action === "nav_ouvrir") return "Ouvrir " + (c || "le navigateur");
    if (action === "ouvrir_url") return "Ouvrir le site " + c;
    if (action === "ouvrir_app") return "Lancer " + c;
    if (action === "ouvrir_dossier") return "Ouvrir le dossier " + c;
    if (action === "media_lecture") return "Lire / mettre en pause la musique";
    if (action === "capture_ecran") return "Capture d'écran";
    if (action === "verrouiller") return "Verrouiller le PC";
    if (action === "eteindre") return "Éteindre le PC";
    if (action === "redemarrer") return "Redémarrer le PC";
    if (action === "fermer_app") return "Fermer " + c;
    if (action === "taper_texte") return "Taper du texte";
    if (action === "copier_texte") return "Copier un texte dans le presse-papiers";
    return action + (c ? " " + c : "");
  }

  function routineLigne(r) {
    const actions = Array.isArray(r.actions) ? r.actions : [];
    const actif = !!Number(r.actif);
    return '<div class="esp-routine">'
      + '<div class="esp-routine-tete"><b>' + e(r.nom) + '</b><span class="esp-mission-statut' + (actif ? " ok" : "") + '">' + (actif ? "active" : "en pause") + '</span></div>'
      + '<small>' + e(joursRoutineFr(r.jours)) + " à " + e(r.heure)
      + (r.derniere_exec ? " · dernière exécution le " + e(String(r.derniere_exec).slice(0, 10)) : " · jamais lancée") + '</small>'
      + '<div class="esp-routine-liste">' + (actions.length ? actions.map((x) => "<span>" + e(libelleActionRoutine(x.action, x.cible)) + "</span>").join("") : "<span>aucune action</span>") + '</div>'
      + '<div class="esp-routine-pied">'
      + '<button class="esp-bouton" type="button" data-action="routine-lancer" data-id="' + attr(r.id) + '">Lancer maintenant</button>'
      + '<button class="esp-bouton" type="button" data-action="routine-actif" data-id="' + attr(r.id) + '">' + (actif ? "Mettre en pause" : "Activer") + '</button>'
      + '<button class="esp-mini-icone" type="button" data-action="routine-suppr" data-id="' + attr(r.id) + '" title="supprimer">✕</button>'
      + '</div></div>';
  }

  function vueRoutines() {
    const liste = S.routines || [];
    const actives = liste.filter((r) => Number(r.actif)).length;
    return '<div class="esp-filtres"><span class="esp-sous-total">' + actives + " routine(s) active(s)</span></div>"
      + '<div class="esp-colonne">'
      + '<section class="esp-carte"><div class="esp-carte-tete"><h2>Routines</h2><span class="esp-sous-total">JARVIS agit seul</span></div>'
      + '<p class="esp-routines-intro">Une routine lance des actions sur ton PC à heure fixe, même si tu ne demandes rien : ouvrir Gmail et l\'agenda, lancer la musique, verrouiller le PC. Dis aussi à JARVIS dans le chat : « chaque lundi à 17h, ouvre ÉcoleDirecte dans le navigateur ».</p>'
      + '<div class="esp-routines-presets">' + PRESETS_ROUTINES.map((p) => '<button class="esp-bouton" type="button" data-action="routine-preset" data-preset="' + p.id + '">＋ ' + e(p.texte) + '</button>').join("") + '</div></section>'
      + (liste.length ? liste.map(routineLigne).join("") : vide("Aucune routine", "Crée-en une en un clic ci-dessus, ou décris-la à JARVIS : « tous les soirs à 22h30, verrouille le PC »."))
      + '<div class="esp-carte"><button class="esp-bouton principal" type="button" data-action="routine-nouvelle">＋ Nouvelle routine</button></div>'
      + '</div>';
  }

  function ouvrirRoutine() {
    const jours = [["1", "lun."], ["2", "mar."], ["3", "mer."], ["4", "jeu."], ["5", "ven."], ["6", "sam."], ["7", "dim."]];
    ouvrirModale('<form id="esp-form-routine">'
      + '<div class="esp-modale-tete"><h2>Nouvelle routine</h2><button type="button" class="esp-mini-icone" data-fermer>✕</button></div>'
      + '<div class="esp-champ"><label>Nom</label><input id="er-nom" maxlength="60" placeholder="Ex. Matin" required /></div>'
      + '<div class="esp-champ"><label>Heure (Paris)</label><input type="time" id="er-heure" value="07:30" required /></div>'
      + '<div class="esp-champ"><label>Jours</label><div class="esp-cases">'
      + jours.map(([v, n]) => '<label class="esp-case"><input type="checkbox" class="er-jour" value="' + v + '" checked />' + n + '</label>').join("")
      + '</div></div>'
      + '<div class="esp-champ"><label>Actions sur le PC, dans l\'ordre</label><div class="esp-cases">'
      + ACTIONS_ROUTINE.map(([v, n]) => '<label class="esp-case"><input type="checkbox" class="er-action" value="' + attr(v) + '" />' + e(n) + '</label>').join("")
      + '</div></div>'
      + '<div class="esp-champ"><label>Ou une adresse à ouvrir dans le navigateur (optionnel)</label><input id="er-url" maxlength="300" placeholder="ex. ecoledirecte.com" autocomplete="off" /></div>'
      + '<p class="esp-routine-note">Les actions partent toutes seules à l\'heure dite quand ton PC est allumé (sinon à son prochain démarrage). Une action sensible comme verrouiller part sans confirmation.</p>'
      + '<div class="esp-modale-pied"><button class="esp-bouton principal" type="submit">Créer</button><button class="esp-bouton" type="button" data-fermer>Annuler</button></div></form>');
    const f = $("esp-form-routine");
    if (!f) return;
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const nom = ($("er-nom").value || "").trim();
      const heure = ($("er-heure").value || "").trim();
      if (!nom) { dire("Il manque le nom."); return; }
      if (!heure) { dire("Il manque l'heure."); return; }
      const choisis = Array.from(f.querySelectorAll(".er-jour:checked")).map((x) => x.value);
      if (!choisis.length) { dire("Choisis au moins un jour."); return; }
      const actions = Array.from(f.querySelectorAll(".er-action:checked")).map((x) => {
        const v = String(x.value || "");
        const i = v.indexOf("|");
        return i >= 0 ? { action: v.slice(0, i), cible: v.slice(i + 1) } : { action: v, cible: "" };
      });
      const url = ($("er-url").value || "").trim();
      if (url) {
        const complete = /^https?:\/\//i.test(url) ? url : "https://" + url;
        try { new URL(complete); actions.push({ action: "nav_ouvrir", cible: complete }); }
        catch (err) { dire("Adresse invalide."); return; }
      }
      if (!actions.length) { dire("Choisis au moins une action."); return; }
      try {
        await api("routine", { op: "creer", nom, heure, jours: choisis.join(""), actions });
        fermerModale();
        dire("Routine « " + nom + " » créée.");
        S.haut = true;
        await charger(true);
      } catch (err) { dire("Création impossible : " + err.message); }
    });
  }

  /* ---------- alertes push (application fermée) ---------- */
  function octetsDepuisBase64Url(txt) {
    const b = String(txt || "").replace(/-/g, "+").replace(/_/g, "/");
    const pad = b + "===".slice((b.length + 3) % 4);
    const brut = atob(pad);
    const out = new Uint8Array(brut.length);
    for (let i = 0; i < brut.length; i += 1) out[i] = brut.charCodeAt(i);
    return out;
  }

  async function appelPush(route, corps) {
    const r = await fetch(route, {
      method: corps === undefined ? "GET" : "POST",
      headers: corps === undefined ? {} : { "Content-Type": "application/json" },
      body: corps === undefined ? undefined : JSON.stringify(corps),
      credentials: "same-origin",
      signal: delai(20000),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.erreur) throw new Error(d.erreur || ("erreur " + r.status));
    return d;
  }

  async function activerPush() {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent || "");
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") {
      if (ios && !navigator.standalone) {
        dire("Sur iPhone : ajoute JARVIS à l'écran d'accueil, ouvre-le depuis l'icône, puis active les alertes push.", 6000);
        S.pushEtat = "Sur iPhone, ajoute JARVIS à l'écran d'accueil puis active les alertes depuis l'icône.";
      } else {
        dire("Alertes push indisponibles sur ce navigateur.");
        S.pushEtat = "Alertes push indisponibles sur ce navigateur.";
      }
      rendre();
      return;
    }
    try {
      if (Notification.permission === "denied") {
        dire("Notifications refusées pour JARVIS : autorise-les dans les réglages du navigateur ou de l'iPhone.", 5000);
        return;
      }
      if (Notification.permission !== "granted") {
        const p = await Notification.requestPermission();
        if (p !== "granted") { dire("Notifications non accordées."); return; }
      }
      dire("Activation des alertes push…");
      const reg = await navigator.serviceWorker.ready;
      const rcle = await appelPush("/push/cle");
      let abo = await reg.pushManager.getSubscription();
      if (!abo) {
        abo = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: octetsDepuisBase64Url(rcle.cle),
        });
      }
      const r = await appelPush("/push/abonner", Object.assign(
        { libelle: ios ? "iPhone" : (/android/i.test(navigator.userAgent || "") ? "Android" : "Navigateur") },
        abo.toJSON(),
      ));
      S.pushActif = true;
      S.pushAbonnes = Number(r.abonnes) || S.pushAbonnes;
      S.pushEtat = "Alertes push activées sur cet appareil.";
      dire("Alertes push activées" + (r.abonnes ? " (" + r.abonnes + " appareil" + (r.abonnes > 1 ? "s" : "") + ")" : "") + ". Appuie sur Tester pour vérifier.", 5000);
      rendre();
    } catch (err) {
      dire("Activation push impossible : " + (err && err.message ? err.message : "erreur"), 5000);
    }
  }

  async function testerPush() {
    try {
      dire("Envoi d'une notification test…");
      const r = await appelPush("/push/essai", {});
      if (r.ok) dire("Notification test envoyée (" + r.envoyes + " appareil" + (r.envoyes > 1 ? "s" : "") + ").", 5000);
      else if (!r.abonnes) dire("Aucun appareil abonné : appuie d'abord sur Activer.", 5000);
      else dire("Envoi impossible pour l'instant" + (r.erreurs ? " (" + r.erreurs + " erreur" + (r.erreurs > 1 ? "s" : "") + ")" : "") + ".", 5000);
    } catch (err) {
      dire("Test push impossible : " + (err && err.message ? err.message : "erreur"), 5000);
    }
  }

  async function verifierPush() {
    if (S.pushVerifie) return;
    S.pushVerifie = true;
    try {
      if ("serviceWorker" in navigator && "PushManager" in window) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && reg.pushManager) S.pushActif = !!(await reg.pushManager.getSubscription());
      }
    } catch (err) { /* verification facultative */ }
    try {
      const etat = await appelPush("/push/etat");
      S.pushAbonnes = Number(etat.abonnes) || 0;
    } catch (err) { /* etat facultatif */ }
    if (S.vue === "reglages") rendre();
  }

  async function desactiverPush() {
    try {
      const reg = ("serviceWorker" in navigator) ? await navigator.serviceWorker.getRegistration() : null;
      const abo = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null;
      if (abo) {
        const endpoint = abo.endpoint;
        try { await abo.unsubscribe(); } catch (err) { /* deja desabonne */ }
        try { await appelPush("/push/desabonner", { endpoint }); } catch (err) { /* serveur deja purge */ }
      }
      S.pushActif = false;
      S.pushEtat = "Alertes push désactivées sur cet appareil.";
      try {
        const etat = await appelPush("/push/etat");
        S.pushAbonnes = Number(etat.abonnes) || 0;
      } catch (err) { /* etat facultatif */ }
      dire("Alertes push désactivées sur cet appareil.", 4000);
      rendre();
    } catch (err) {
      dire("Désactivation push impossible : " + (err && err.message ? err.message : "erreur"), 5000);
    }
  }

  function vueReglages() {
    const notif = typeof Notification !== "undefined" ? Notification.permission : "indisponible";
    const notifTexte = notif === "granted" ? "activées" : notif === "denied" ? "refusées par le navigateur" : "pas encore demandées";
    const infoPush = S.pushEtat || (S.pushActif ? "Alertes push activées sur cet appareil." : "Recevez briefs, rappels et alertes même application fermée. Sur iPhone : ajoutez d'abord JARVIS à l'écran d'accueil, puis ouvrez-le depuis l'icône.");
    const nbPush = S.pushAbonnes > 0 ? " · " + S.pushAbonnes + " appareil" + (S.pushAbonnes > 1 ? "s" : "") + " abonné" + (S.pushAbonnes > 1 ? "s" : "") : "";
    return '<div class="esp-reglages">'
      + '<section class="esp-carte"><div class="esp-carte-tete"><h2>Sauvegarde</h2></div>'
      + '<div class="esp-reglage-ligne"><div class="esp-r-txt"><b>Sauvegarde hebdomadaire</b><small>Un fichier JSON par semaine, créé dans ton Drive à l\'ouverture de l\'espace.</small></div><button class="esp-bouton" type="button" data-action="sauvegarde-drive">Sauvegarder</button></div>'
      + '<div class="esp-reglage-ligne"><div class="esp-r-txt"><b>Exporter tout l\'espace</b><small>Tâches, projets, dossiers, notes et fiches de fichiers, en JSON.</small></div><button class="esp-bouton" type="button" data-action="export">Exporter</button></div>'
      + '<div class="esp-reglage-ligne"><div class="esp-r-txt"><b>Importer une sauvegarde</b><small>Remplace le contenu actuel. Les fichiers restent dans Drive.</small></div><button class="esp-bouton" type="button" data-action="import">Importer</button></div>'
      + '<input type="file" id="esp-import-input" accept="application/json,.json" hidden />'
      + "</section>"
      + '<section class="esp-carte"><div class="esp-carte-tete"><h2>Ce que JARVIS a fait</h2><span class="esp-sous-total">annulable</span></div>'
      + '<div class="esp-liste">' + (S.journal.length ? S.journal.slice(0, 12).map((j) => '<div class="esp-resultat"><span class="esp-r-ico">' + (Number(j.annule) ? "↺" : "•") + "</span><span><b>" + e(j.resume) + "</b><small>" + e(String(j.quand || "").slice(0, 16).replace("T", " ")) + '</small></span>' + (j.annulable ? '<button class="esp-bouton petit" type="button" data-action="annuler-action" data-id="' + attr(j.id) + '">Annuler</button>' : "") + "</div>").join("") : vide("Rien encore", "Chaque création, modification ou suppression apparaîtra ici, avec la possibilité de l'annuler.")) + "</div></section>"
      + '<section class="esp-carte"><div class="esp-carte-tete"><h2>Rappels</h2></div>'
      + '<div class="esp-reglage-ligne"><div class="esp-r-txt"><b>Notifications du navigateur</b><small>' + e(notifTexte) + ". Telegram reçoit aussi les rappels quand il est configuré.</small></div><button class=\"esp-bouton\" type=\"button\" data-action=\"notif\">Activer</button></div>"
      + '<div class="esp-reglage-ligne"><div class="esp-r-txt"><b>Alertes push' + (S.pushActif ? " ✓" : "") + '</b><small>' + e(infoPush + nbPush) + '</small></div>'
      + '<button class="esp-bouton" type="button" data-action="push">' + (S.pushActif ? "Réactiver" : "Activer") + '</button>'
      + '<button class="esp-bouton petit" type="button" data-action="push-test">Tester</button>'
      + (S.pushActif ? '<button class="esp-bouton petit" type="button" data-action="push-off">Désactiver</button>' : "")
      + '</div>'
      + '<div class="esp-reglage-ligne"><div class="esp-r-txt"><b>Fonctionnement</b><small>Avec les alertes push activées, JARVIS envoie briefs, rappels et alertes même quand l\'application est fermée. Sans push, un rappel n\'arrive que JARVIS ouvert ou par Telegram s\'il est configuré.</small></div></div>'
      + "</section>"
      + '<section class="esp-carte"><div class="esp-carte-tete"><h2>Google</h2></div>'
      + '<div class="esp-reglage-ligne"><div class="esp-r-txt"><b>Agendas</b><small>' + (S.agendaComptes && S.agendaComptes.ecole === false ? "perso connecté · école non connecté" : S.agendaErreurs.length ? e(S.agendaErreurs.join(" · ")) : "Lecture des agendas perso et école ; création dans le compte choisi.") + "</small></div></div>"
      + '<div class="esp-reglage-ligne"><div class="esp-r-txt"><b>Google Tasks</b><small>Importer les tâches Google non terminées dans la liste générale, sans doublon.</small></div><button class="esp-bouton" type="button" data-action="google-taches">Importer</button></div>'
      + '<div class="esp-reglage-ligne"><div class="esp-r-txt"><b>Google Drive</b><small>Les fichiers importés dans un dossier sont déposés dans le Drive, dans le même dossier.</small></div></div>'
      + "</section>"
      + '<section class="esp-carte"><div class="esp-carte-tete"><h2>À propos</h2></div>'
      + '<div class="esp-reglage-ligne"><div class="esp-r-txt"><b>Espace personnel</b><small>JARVIS v39 · ' + taches().length + " tâches · " + projets().length + " projets · " + notes().length + " notes · " + fichiers().length + " fichiers.</small></div><button class=\"esp-bouton\" type=\"button\" data-action=\"recharger\">Recharger</button></div>"
      + '<div class="esp-reglage-ligne"><div class="esp-r-txt"><b>Rangement direct</b><small>Dis à JARVIS « range ça dans le dossier achat », « ajoute une tâche demain » ou « crée un projet » : il le fait directement.</small></div></div>'
      + "</section></div>";
  }

  /* ---------- actions ---------- */
  async function basculerTache(id, fait) {
    const t = taches().find((x) => Number(x.id) === Number(id));
    if (!t) return;
    t.fait = fait ? 1 : 0;
    rendre();
    try {
      await api("tache", { op: "fait", id, fait });
    } catch (err) {
      t.fait = fait ? 0 : 1;
      rendre();
      dire("Impossible de modifier la tâche : " + err.message);
    }
  }

  async function ajouterTacheRapide(titre, jour, projetId) {
    const t = String(titre || "").trim();
    if (!t) { dire("Écris d'abord la tâche."); return; }
    try {
      const d = await api("tache", { op: "creer", titre: t, jour, projet_id: projetId || null });
      if (d && d.en_attente) { dire("Hors ligne : tâche gardée, envoyée au retour du réseau.", 5000); return; }
      dire("Tâche ajoutée.");
      await charger(true);
    } catch (err) { dire("Ajout impossible : " + err.message); }
  }

  async function viderAttente() {
    let file = [];
    try { file = JSON.parse(localStorage.getItem("jarvis-attente") || "[]"); } catch (e) { file = []; }
    if (!file.length) return;
    const reste = [];
    for (const t of file) {
      try { await api("tache", t); } catch (e) { reste.push(t); }
    }
    localStorage.setItem("jarvis-attente", JSON.stringify(reste));
    if (reste.length !== file.length) { dire("Tâche(s) en attente envoyées."); await charger(true); }
  }

  /* ---------- capture en langage naturel ---------- */
  const JOURS_NOMS = { lundi: 1, mardi: 2, mercredi: 3, jeudi: 4, vendredi: 5, samedi: 6, dimanche: 0 };

  function capturer(brut) {
    let texte = String(brut || "").trim();
    if (!texte) { dire("Écris d'abord quelque chose."); return false; }
    const today = S.data.today || aujourdhui();
    let jour = today;
    let heure = "";
    const mh = texte.match(/\b(?:à|a|vers|pour)?\s*(\d{1,2})\s*(?:h|:)\s*(\d{2})?\b/i);
    if (mh) {
      const h = Math.min(23, Number(mh[1]));
      const mn = mh[2] ? Math.min(59, Number(mh[2])) : 0;
      heure = String(h).padStart(2, "0") + ":" + String(mn).padStart(2, "0");
      texte = (texte.slice(0, mh.index) + " " + texte.slice(mh.index + mh[0].length)).replace(/\s+/g, " ").trim();
    }
    const bas = texte.toLowerCase();
    if (/\bapres-demain\b|\baprès-demain\b/.test(bas)) {
      jour = isoJour(ajoutJours(dateDepuisJour(today), 2));
      texte = texte.replace(/\bapres-demain\b|\baprès-demain\b/gi, "").trim();
    } else if (/\bdemain\b/.test(bas)) {
      jour = isoJour(ajoutJours(dateDepuisJour(today), 1));
      texte = texte.replace(/\bdemain\b/gi, "").trim();
    } else if (/\baujourd'?hui\b/.test(bas)) {
      texte = texte.replace(/\baujourd'?hui\b/gi, "").trim();
    } else {
      const jn = Object.keys(JOURS_NOMS).find((d) => new RegExp("\\b" + d + "\\b", "i").test(bas));
      if (jn) {
        let d = dateDepuisJour(today);
        let pas = (JOURS_NOMS[jn] - d.getDay() + 7) % 7;
        if (pas === 0) pas = 7;
        jour = isoJour(ajoutJours(d, pas));
        texte = texte.replace(new RegExp("\\b" + jn + "\\b", "gi"), "").trim();
      }
    }
    texte = texte.replace(/^(?:le|la|pour|a|à)\s+/i, "").replace(/\s{2,}/g, " ").trim();
    if (!texte) { dire("Il me manque le titre."); return false; }
    if (heure) {
      const total = (Number(heure.slice(0, 2)) * 60 + Number(heure.slice(3)) + 60) % (24 * 60);
      const fin = String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
      ouvrirEvenement({ titre: texte, debut: jour + "T" + heure + ":00", fin: jour + "T" + fin + ":00", journee: false }, jour);
      dire("Rendez-vous proposé : vérifie puis enregistre.", 4500);
      return true;
    }
    ajouterTacheRapide(texte, jour, null);
    return true;
  }

  /* ---------- bilan du soir ---------- */
  function bilanDuSoir(avecVoix) {
    const today = S.data.today || aujourdhui();
    const demain = isoJour(ajoutJours(dateDepuisJour(today), 1));
    const duJour = taches().filter((t) => t.jour === today);
    const faites = duJour.filter((t) => t.fait).length;
    const reste = duJour.length - faites;
    const retard = taches().filter((t) => !t.fait && ((t.jour && t.jour < today) || (t.echeance && t.echeance < today))).length;
    const evs = evenementsJour(demain);
    const tks = taches().filter((t) => !t.fait && (t.jour === demain || (!t.jour && t.echeance === demain)));
    const morceaux = [];
    morceaux.push(faites ? faites + " tâche" + (faites > 1 ? "s" : "") + " terminée" + (faites > 1 ? "s" : "") : "aucune tâche terminée");
    if (reste > 0) morceaux.push(reste + " encore ouverte" + (reste > 1 ? "s" : ""));
    if (retard) morceaux.push(retard + " en retard");
    if (tks.length) morceaux.push("demain " + tks.length + " tâche" + (tks.length > 1 ? "s" : ""));
    if (evs.length) morceaux.push(evs.length + " rendez-vous demain");
    const phrase = "Bilan de ta journée : " + morceaux.join(", ") + ". "
      + (reste ? "Tu peux reporter le reste à demain." : "Tout est fait, bonne soirée.");
    dire(phrase, 8000);
    if (avecVoix !== false && typeof window.parler === "function") { try { window.parler(phrase); } catch (e) { /* voix indisponible */ } }
    return phrase;
  }

  function bilanAutomatique() {
    const cle = "jarvis-bilan-" + (S.data.today || aujourdhui());
    if (localStorage.getItem(cle)) return;
    if (new Date().getHours() < 20) return;
    localStorage.setItem(cle, "1");
    setTimeout(() => { if (S.ouvert) bilanDuSoir(true); }, 3000);
  }

  /* ---------- sauvegarde Drive ---------- */
  async function sauvegarderDrive(silencieux) {
    try {
      const d = await api("sauvegarde");
      localStorage.setItem("jarvis-sauvegarde-drive", String(Date.now()));
      if (d && d.lien) localStorage.setItem("jarvis-sauvegarde-lien", d.lien);
      if (!silencieux) dire("Sauvegarde envoyée dans Drive.", 4500);
      return d;
    } catch (e) { if (!silencieux) dire("Sauvegarde impossible : " + e.message); return null; }
  }

  function sauvegardeAuto() {
    const dernier = Number(localStorage.getItem("jarvis-sauvegarde-drive") || 0);
    if (Date.now() - dernier < 7 * 86400000) return;
    setTimeout(() => sauvegardeDrive(true), 6000);
  }

  /* ---------- dictee ---------- */
  let dicteeEnCours = false;
  async function dicter(idChamp, bouton) {
    if (dicteeEnCours) return;
    const inp = $(idChamp);
    if (!inp) return;
    if (!navigator.mediaDevices || !window.MediaRecorder) { dire("Le micro n'est pas disponible ici."); return; }
    let flux;
    try { flux = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) { dire("Micro refusé par le navigateur."); return; }
    dicteeEnCours = true;
    if (bouton) bouton.classList.add("ecoute");
    dire("je t'écoute… (8 s)", 8000);
    const rec = new MediaRecorder(flux);
    const morceaux = [];
    rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) morceaux.push(ev.data); };
    const arret = new Promise((res) => { rec.onstop = res; });
    rec.start();
    await new Promise((res) => setTimeout(res, 8000));
    try { rec.stop(); } catch (e) { /* deja arrete */ }
    await arret;
    flux.getTracks().forEach((t) => t.stop());
    if (bouton) bouton.classList.remove("ecoute");
    dicteeEnCours = false;
    try {
      const brut = new Blob(morceaux, { type: rec.mimeType || "audio/webm" });
      // Audio brut d'abord (petit et rapide) ; le WAV 16 kHz seulement si le
      // serveur le demande apres echec de Groq et de Gemini.
      let envoi = brut;
      let d = {};
      for (let essai = 0; essai < 2; essai += 1) {
        const url = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsDataURL(envoi); });
        const r = await fetch("/stt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ audio: url, mime: envoi.type || "audio/webm" }),
          signal: delai(45000),
        });
        d = await r.json().catch(() => ({}));
        if (r.ok && !d.besoin_wav) break;
        if (essai === 0 && d.besoin_wav && !/wav/i.test(String(envoi.type || "")) && typeof window.audioEnWav === "function") {
          let wav = null;
          try { wav = await window.audioEnWav(brut); } catch (e) { wav = null; }
          if (wav && wav !== brut) { envoi = wav; continue; }
        }
        break;
      }
      if (!d.texte) { dire(d.erreur || "je n'ai pas compris"); return; }
      inp.value = (inp.value ? inp.value.replace(/\s+$/, "") + " " : "") + d.texte;
      inp.focus();
      dire("dictée prête à ajouter.", 3500);
    } catch (e) { dire("dictée impossible : " + String((e && e.message) || e)); }
  }

  async function supprimerTache(id) {
    if (!window.confirm("Supprimer cette tâche ?")) return;
    try { await api("tache", { op: "suppr", id }); dire("Tâche supprimée."); await charger(true); }
    catch (err) { dire("Suppression impossible : " + err.message); }
  }

  /* ---------- modale ---------- */
  function ouvrirModale(html) {
    const m = $("esp-modale");
    if (!m) return;
    m.innerHTML = '<div class="esp-modale-carte">' + html + "</div>";
    m.hidden = false;
  }
  function fermerModale() {
    const m = $("esp-modale");
    if (!m) return;
    m.hidden = true;
    m.innerHTML = "";
  }

  function projetOptions(sel) {
    return '<option value="">Aucun</option>' + projets().map((p) => '<option value="' + p.id + '"' + (Number(sel) === Number(p.id) ? " selected" : "") + ">" + e(p.titre) + "</option>").join("");
  }

  function ouvrirPhotoDevoirs() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.style.display = "none";
    input.onchange = async () => {
      const f = input.files && input.files[0];
      input.remove();
      if (!f) return;
      if (!/^image\//.test(f.type)) { dire("Ce fichier n'est pas une image."); return; }
      if (f.size > 7 * 1024 * 1024) { dire("Photo trop lourde (7 Mo maximum)."); return; }
      dire("Je lis la photo et je prépare les tâches…", 90000);
      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const lecteur = new FileReader();
          lecteur.onload = () => resolve(String(lecteur.result || ""));
          lecteur.onerror = () => reject(new Error("photo illisible"));
          lecteur.readAsDataURL(f);
        });
        const base64 = String(dataUrl).split(",")[1] || "";
        const r = await fetch("/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            texte: "Voici une photo de devoirs, souvent issue d'EcoleDirecte. Lis-la et crée directement dans mon espace les tâches correspondant aux devoirs visibles, avec la date ou l'échéance indiquée. Utilise l'outil de création de tâche. Ne duplique pas un devoir déjà présent. Réponds en une phrase. Aujourd'hui : " + (S.data.today || aujourdhui()) + ".",
            image: { mime: f.type || "image/jpeg", data: base64 },
            canal: "telephone",
          }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.erreur || ("refus " + r.status));
        fermerModale();
        dire("Photo lue. " + court(d.reponse || "Les devoirs ont été ajoutés à tes tâches.", 220), 12000);
        await charger(true);
      } catch (err) {
        dire("Lecture impossible : " + String((err && err.message) || err), 7000);
      }
    };
    document.body.appendChild(input);
    input.click();
  }

  function ouvrirTache(t, jourDefaut) {
    const existe = !!(t && t.id);
    const x = t || {
      titre: "", notes: "", jour: jourDefaut === undefined ? (S.data.today || aujourdhui()) : jourDefaut,
      projet_id: S.vue === "projets" && S.projet ? S.projet : null, echeance: "", priorite: 0, rappel: "",
    };
    ouvrirModale('<form id="esp-form-tache">'
      + '<div class="esp-modale-tete"><h2>' + (existe ? "Modifier la tâche" : "Nouvelle tâche") + '</h2><button type="button" class="esp-mini-icone" data-fermer>✕</button></div>'
      + '<div class="esp-champ"><label>Titre</label><input id="et-titre" maxlength="300" value="' + attr(x.titre) + '" required /></div>'
      + '<div class="esp-champ"><label>Notes</label><textarea id="et-notes" placeholder="Détails, liens, contexte…">' + e(x.notes) + "</textarea></div>"
      + '<div class="esp-rangee"><div class="esp-champ"><label>Journée</label><input type="date" id="et-jour" value="' + attr(x.jour) + '" /></div>'
      + '<div class="esp-champ"><label>Heure</label><input type="time" id="et-heure" value="' + attr(x.heure || "") + '" step="300" /></div></div>'
      + '<div class="esp-rangee"><div class="esp-champ"><label>Échéance</label><input type="date" id="et-echeance" value="' + attr(x.echeance) + '" /></div></div>'
      + '<div class="esp-rangee"><div class="esp-champ"><label>Projet</label><select id="et-projet">' + projetOptions(x.projet_id) + "</select></div>"
      + '<div class="esp-champ"><label>Priorité</label><select id="et-priorite"><option value="0"' + (!Number(x.priorite) ? " selected" : "") + '>Normale</option><option value="1"' + (Number(x.priorite) ? " selected" : "") + '>Importante</option></select></div></div>'
      + '<div class="esp-champ"><label>Rappel</label><input type="datetime-local" id="et-rappel" value="' + attr(valeurDateHeure(x.rappel)) + '" /></div>'
      + '<div class="esp-modale-pied"><button class="esp-bouton principal" type="submit">Enregistrer</button>'
      + '<button class="esp-bouton" type="button" data-maction="photo-devoirs">📷 Photo école</button>'
      + (existe ? '<button class="esp-bouton danger" type="button" data-maction="suppr-tache" data-id="' + x.id + '">Supprimer</button>' : "")
      + '<button class="esp-bouton" type="button" data-fermer>Annuler</button></div></form>');
    const f = $("esp-form-tache");
    if (!f) return;
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const titre = ($("et-titre").value || "").trim();
      if (!titre) { dire("La tâche a besoin d'un titre."); return; }
      const pid = $("et-projet").value;
      const data = {
        op: existe ? "maj" : "creer", id: existe ? x.id : undefined, titre,
        notes: $("et-notes").value, jour: $("et-jour").value,
        heure: $("et-heure").value,
        projet_id: pid ? Number(pid) : null,
        echeance: $("et-echeance").value,
        priorite: Number($("et-priorite").value) || 0,
        rappel: isoDepuisLocal($("et-rappel").value),
      };
      try {
        await api("tache", data);
        fermerModale();
        dire(existe ? "Tâche modifiée." : "Tâche ajoutée.");
        await charger(true);
      } catch (err) { dire("Enregistrement impossible : " + err.message); }
    });
  }

  const MODELES_PROJET = [
    { id: "achat", nom: "Achat", titre: "Achat : ", description: "Comparer, choisir, acheter, ranger la facture.",
      taches: ["Lister les besoins", "Comparer les prix", "Vérifier les avis", "Acheter", "Ranger la facture"] },
    { id: "revisions", nom: "Révisions", titre: "Révisions ", description: "Préparer un contrôle étape par étape.",
      taches: ["Faire le point sur le programme", "Découper en séances", "Faire des fiches", "S'entraîner sur des annales"] },
    { id: "sport", nom: "Sport", titre: "Sport : ", description: "Objectif et séances.",
      taches: ["Fixer l'objectif", "Planifier trois séances", "Préparer le matériel"] },
    { id: "voyage", nom: "Voyage", titre: "Voyage : ", description: "",
      taches: ["Choisir les dates", "Réserver le transport", "Réserver le logement", "Préparer les documents"] },
  ];

  async function imageReduite(file) {
    const bitmap = await createImageBitmap(file);
    const max = 1600;
    const r = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(bitmap.width * r));
    c.height = Math.max(1, Math.round(bitmap.height * r));
    c.getContext("2d").drawImage(bitmap, 0, 0, c.width, c.height);
    try { bitmap.close(); } catch (e) { /* pas grave */ }
    return c.toDataURL("image/jpeg", 0.85);
  }

  async function traiterDocument(file) {
    if (!file) return;
    dire("Je lis le document…", 8000);
    let image;
    try { image = await imageReduite(file); }
    catch (e) {
      image = await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result));
        fr.onerror = rej;
        fr.readAsDataURL(file);
      });
    }
    const jeton = new URLSearchParams(location.search).get("t") || "";
    try {
      const r = await fetch("/document" + (jeton ? "?t=" + encodeURIComponent(jeton) : ""), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image, mime: "image/jpeg" }),
        signal: delai(60000),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.erreur) { dire(d.erreur || "lecture impossible", 7000); return; }
      ouvrirDocument(d);
    } catch (e) { dire("Envoi impossible : " + String((e && e.message) || e)); }
  }

  function ouvrirDocument(d) {
    const actions = Array.isArray(d.actions) ? d.actions : [];
    const today = S.data.today || aujourdhui();
    const ligne = (a, i) => '<label class="esp-doc-action"><input type="checkbox" id="doc-a-' + i + '" checked />'
      + "<span><b>" + e(a.titre) + "</b><small>"
      + e([a.heure ? "rendez-vous à " + a.heure : "", a.jour || d.echeance || ""].filter(Boolean).join(" · ") || "tâche")
      + "</small></span></label>";
    ouvrirModale('<div class="esp-modale-tete"><h2>Document lu</h2><button type="button" class="esp-mini-icone" data-fermer>✕</button></div>'
      + '<div class="esp-champ"><label>Ce que j\'ai compris</label><div class="esp-doc-resume">' + e(d.resume || "document lu") + "</div></div>"
      + '<div class="esp-sous-total" style="margin:-6px 0 10px">' + e([d.date ? "date " + d.date : "", d.echeance ? "échéance " + d.echeance : "", d.montant ? "montant " + d.montant : ""].filter(Boolean).join(" · ") || "aucune date relevée") + "</div>"
      + (actions.length ? '<div class="esp-champ"><label>Ce que je propose de créer</label><div class="esp-doc-liste">' + actions.map(ligne).join("") + "</div></div>" : '<div class="esp-sous-total" style="margin-bottom:12px">Rien à créer : ce document ne demande aucune action.</div>')
      + '<div class="esp-modale-pied"><button class="esp-bouton principal" type="button" id="doc-creer"' + (actions.length ? "" : " disabled") + ">Créer " + actions.length + " élément(s)</button>"
      + '<button class="esp-bouton" type="button" data-fermer>Fermer</button></div>');
    const bouton = $("doc-creer");
    if (!bouton) return;
    bouton.addEventListener("click", async () => {
      bouton.disabled = true;
      let faits = 0;
      for (let i = 0; i < actions.length; i++) {
        const case_ = $("doc-a-" + i);
        if (!case_ || !case_.checked) continue;
        const a = actions[i];
        try {
          if (a.heure) {
            const debut = new Date((a.jour || d.echeance || today) + "T" + a.heure + ":00");
            await api("evenement", {
              op: "creer", titre: a.titre, debut: debut.toISOString(),
              fin: new Date(debut.getTime() + 3600000).toISOString(),
            });
          } else {
            await api("tache", { op: "creer", titre: a.titre, jour: a.jour || d.echeance || today });
          }
          faits++;
        } catch (err) { dire("Création impossible pour « " + a.titre + " » : " + err.message, 6000); }
      }
      fermerModale();
      dire(faits + " élément(s) créé(s).", 4500);
      await charger(true);
      await chargerAgenda(true);
    });
  }

  function ouvrirObjectif(o) {
    const existe = !!(o && o.id);
    const x = o || { titre: "", cible: "", echeance: "", statut: "actif" };
    ouvrirModale('<form id="esp-form-objectif">'
      + '<div class="esp-modale-tete"><h2>' + (existe ? "Modifier l\'objectif" : "Nouvel objectif") + '</h2><button type="button" class="esp-mini-icone" data-fermer>✕</button></div>'
      + '<div class="esp-champ"><label>Objectif</label><input id="eo-titre" maxlength="160" value="' + attr(x.titre) + '" required placeholder="Ex. être prêt pour le bac" /></div>'
      + '<div class="esp-champ"><label>Pourquoi / cible</label><input id="eo-cible" maxlength="300" value="' + attr(x.cible) + '" placeholder="Ex. 14 de moyenne, 500 €, 10 km" /></div>'
      + '<div class="esp-rangee"><div class="esp-champ"><label>Échéance</label><input type="date" id="eo-echeance" value="' + attr(x.echeance) + '" /></div>'
      + '<div class="esp-champ"><label>Statut</label><select id="eo-statut"><option value="actif"' + (x.statut !== "termine" ? " selected" : "") + '>En cours</option><option value="termine"' + (x.statut === "termine" ? " selected" : "") + '>Atteint</option></select></div></div>'
      + (existe ? "" : '<div class="esp-champ"><label>Premières étapes</label><textarea id="eo-jalons" placeholder="Une étape par ligne"></textarea></div>')
      + '<div class="esp-modale-pied"><button class="esp-bouton principal" type="submit">Enregistrer</button><button class="esp-bouton" type="button" data-fermer>Annuler</button></div></form>');
    const f = $("esp-form-objectif");
    if (!f) return;
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const titre = ($("eo-titre").value || "").trim();
      if (!titre) { dire("Il manque l'objectif."); return; }
      const jalons = existe ? [] : String($("eo-jalons").value || "").split("\n").map((t) => t.trim()).filter(Boolean);
      try {
        await api("objectif", {
          op: existe ? "maj" : "creer", id: existe ? x.id : undefined,
          titre, cible: $("eo-cible").value, echeance: $("eo-echeance").value,
          statut: $("eo-statut").value, jalons,
        });
        fermerModale();
        dire(existe ? "Objectif modifié." : "Objectif créé.");
        S.haut = true;
        await charger(true);
      } catch (err) { dire("Enregistrement impossible : " + err.message); }
    });
  }

  function ouvrirProjet(p) {
    const existe = !!(p && p.id);
    const x = p || { titre: "", description: "", echeance: "", statut: "actif" };
    ouvrirModale('<form id="esp-form-projet">'
      + '<div class="esp-modale-tete"><h2>' + (existe ? "Modifier le projet" : "Nouveau projet") + '</h2><button type="button" class="esp-mini-icone" data-fermer>✕</button></div>'
      + '<div class="esp-champ"><label>Titre</label><input id="ep-titre" maxlength="160" value="' + attr(x.titre) + '" required /></div>'
      + '<div class="esp-champ"><label>Description</label><textarea id="ep-description" placeholder="But, contexte, prochaine action…">' + e(x.description) + "</textarea></div>"
      + '<div class="esp-rangee"><div class="esp-champ"><label>Échéance</label><input type="date" id="ep-echeance" value="' + attr(x.echeance) + '" /></div>'
      + '<div class="esp-champ"><label>Statut</label><select id="ep-statut"><option value="actif"' + (x.statut !== "termine" ? " selected" : "") + '>En cours</option><option value="termine"' + (x.statut === "termine" ? " selected" : "") + ">Terminé</option></select></div></div>"
      + (existe ? "" : '<div class="esp-champ"><label>Partir d\'un modèle</label><div class="esp-modeles">'
        + MODELES_PROJET.map((mo) => '<button class="esp-bouton petit" type="button" data-modele="' + mo.id + '">' + mo.nom + "</button>").join("")
        + "</div></div>")
      + '<div class="esp-modale-pied"><button class="esp-bouton principal" type="submit">Enregistrer</button><button class="esp-bouton" type="button" data-fermer>Annuler</button></div></form>');
    const f = $("esp-form-projet");
    if (!f) return;
    let modele = null;
    f.querySelectorAll("[data-modele]").forEach((bouton) => {
      bouton.addEventListener("click", () => {
        const mo = MODELES_PROJET.find((x) => x.id === bouton.dataset.modele);
        if (!mo) return;
        modele = mo;
        $("ep-titre").value = mo.titre;
        $("ep-description").value = mo.description || "";
        f.querySelectorAll("[data-modele]").forEach((b) => b.classList.toggle("principal", b === bouton));
        dire(mo.taches.length + " tâches seront créées avec le projet.", 4000);
      });
    });
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const titre = ($("ep-titre").value || "").trim();
      if (!titre) { dire("Le projet a besoin d'un titre."); return; }
      try {
        const d = await api("projet", {
          op: existe ? "maj" : "creer", id: existe ? x.id : undefined,
          titre, description: $("ep-description").value, echeance: $("ep-echeance").value,
          statut: $("ep-statut").value,
        });
        fermerModale();
        dire(existe ? "Projet modifié." : "Projet créé.");
        S.haut = true;
        if (!existe && d.id) {
          S.projet = d.id;
          if (modele) {
            for (const t of modele.taches) {
              try { await api("tache", { op: "creer", titre: t, jour: "", projet_id: d.id }); } catch (e) { /* on continue */ }
            }
          }
        }
        await charger(true);
      } catch (err) { dire("Enregistrement impossible : " + err.message); }
    });
  }

  function ouvrirDossier() {
    ouvrirModale('<form id="esp-form-dossier">'
      + '<div class="esp-modale-tete"><h2>Nouveau dossier</h2><button type="button" class="esp-mini-icone" data-fermer>✕</button></div>'
      + '<div class="esp-champ"><label>Nom</label><input id="ed-nom" maxlength="160" placeholder="achat, sport, administration…" required /></div>'
      + '<div class="esp-champ"><label>Dans</label><p style="margin:0;color:#667085;font-size:13px">' + e(S.dossier && dossierDe(S.dossier) ? dossierDe(S.dossier).nom : "Racine des dossiers") + "</p></div>"
      + '<div class="esp-modale-pied"><button class="esp-bouton principal" type="submit">Créer</button><button class="esp-bouton" type="button" data-fermer>Annuler</button></div></form>');
    const f = $("esp-form-dossier");
    if (!f) return;
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const nom = ($("ed-nom").value || "").trim();
      if (!nom) return;
      try {
        await api("dossier", { op: "creer", nom, parent_id: S.dossier || null });
        fermerModale();
        dire("Dossier créé.");
        await charger(true);
      } catch (err) { dire("Création impossible : " + err.message); }
    });
  }

  function ouvrirNoteLecture(n) {
    ouvrirModale('<div class="esp-modale-tete"><h2>' + e(n.titre) + '</h2><button type="button" class="esp-mini-icone" data-fermer>✕</button></div>'
      + '<div style="font-size:11.5px;color:#98a2b3;margin-bottom:12px">' + e(formatJour(String(n.maj || n.cree || "").slice(0, 10))) + (n.dossier_id && dossierDe(n.dossier_id) ? " · " + e(dossierDe(n.dossier_id).nom) : "") + "</div>"
      + '<div class="esp-md">' + mdEspace(n.contenu) + "</div>"
      + '<div class="esp-modale-pied"><button class="esp-bouton principal" type="button" data-maction="modifier-note" data-id="' + n.id + '">Modifier</button>'
      + '<button class="esp-bouton danger" type="button" data-maction="suppr-note" data-id="' + n.id + '">Supprimer</button>'
      + '<button class="esp-bouton" type="button" data-fermer>Fermer</button></div>');
  }

  function ouvrirNoteEdition(n, dossierId) {
    const existe = !!(n && n.id);
    const x = n || { titre: "", contenu: "" };
    const did = dossierId === undefined ? (S.dossier || null) : dossierId;
    ouvrirModale('<form id="esp-form-note">'
      + '<div class="esp-modale-tete"><h2>' + (existe ? "Modifier la note" : "Nouvelle note") + '</h2><button type="button" class="esp-mini-icone" data-fermer>✕</button></div>'
      + '<div class="esp-champ"><label>Titre</label><input id="en-titre" maxlength="200" value="' + attr(x.titre) + '" placeholder="Une note…" /></div>'
      + '<div class="esp-champ"><label>Contenu (Markdown simple)</label><textarea id="en-contenu" style="min-height:260px">' + e(x.contenu) + "</textarea></div>"
      + '<div class="esp-modale-pied"><button class="esp-bouton principal" type="submit">Enregistrer</button>'
      + (existe ? '<button class="esp-bouton danger" type="button" data-maction="suppr-note" data-id="' + x.id + '">Supprimer</button>' : "")
      + '<button class="esp-bouton" type="button" data-fermer>Annuler</button></div></form>');
    const f = $("esp-form-note");
    if (!f) return;
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      try {
        await api("note", {
          op: existe ? "maj" : "creer", id: existe ? x.id : undefined,
          titre: ($("en-titre").value || "").trim() || "Note",
          contenu: $("en-contenu").value,
          dossier_id: existe ? undefined : did,
        });
        fermerModale();
        dire("Note enregistrée.");
        await charger(true);
      } catch (err) { dire("Enregistrement impossible : " + err.message); }
    });
  }

  function ouvrirEvenement(ev, date) {
    const existe = !!(ev && ev.id);
    const x = ev || {};
    const jour = x.journee ? String(x.debut).slice(0, 10) : (x.debut ? String(x.debut).slice(0, 10) : (date || (S.data.today || aujourdhui())));
    const hDebut = x.debut && !x.journee ? new Date(x.debut).toTimeString().slice(0, 5) : "09:00";
    const hFin = x.fin && !x.journee ? new Date(x.fin).toTimeString().slice(0, 5) : "10:00";
    ouvrirModale('<form id="esp-form-evenement">'
      + '<div class="esp-modale-tete"><h2>' + (existe ? "Modifier l'événement" : "Nouvel événement") + '</h2><button type="button" class="esp-mini-icone" data-fermer>✕</button></div>'
      + '<div class="esp-champ"><label>Titre</label><input id="ee-titre" maxlength="200" value="' + attr(x.titre || "") + '" required /></div>'
      + '<div class="esp-rangee"><div class="esp-champ"><label>Agenda</label><select id="ee-compte"><option value="perso"' + (x.compte !== "ecole" ? " selected" : "") + '>Perso</option><option value="ecole"' + (x.compte === "ecole" ? " selected" : "") + ">École</option></select></div>"
      + '<div class="esp-champ"><label>Date</label><input type="date" id="ee-date" value="' + attr(jour) + '" required /></div></div>'
      + '<label style="display:flex;align-items:center;gap:8px;font-size:13px;color:#475467;margin:2px 0 12px"><input type="checkbox" id="ee-journee"' + (x.journee ? " checked" : "") + ' /> Toute la journée</label>'
      + '<div class="esp-rangee" id="ee-heures"' + (x.journee ? " hidden" : "") + '><div class="esp-champ"><label>Début</label><input type="time" id="ee-debut" value="' + attr(hDebut) + '" step="300" /></div><div class="esp-champ"><label>Fin</label><input type="time" id="ee-fin" value="' + attr(hFin) + '" step="300" /></div></div>'
      + '<div class="esp-champ"><label>Lieu</label><input id="ee-lieu" maxlength="200" value="' + attr(x.lieu || "") + '" /></div>'
      + '<div class="esp-champ"><label>Notes</label><textarea id="ee-notes" style="min-height:80px">' + e(x.description || "") + "</textarea></div>"
      + '<div class="esp-modale-pied"><button class="esp-bouton principal" type="submit">Enregistrer</button>'
      + (existe ? '<button class="esp-bouton danger" type="button" data-maction="suppr-event" data-id="' + attr(x.id) + '" data-compte="' + attr(x.compte || "perso") + '">Supprimer</button>' : "")
      + '<button class="esp-bouton" type="button" data-fermer>Annuler</button></div></form>');
    const f = $("esp-form-evenement");
    if (!f) return;
    const journee = $("ee-journee");
    journee.addEventListener("change", () => { $("ee-heures").hidden = journee.checked; });
    f.addEventListener("submit", async (even) => {
      even.preventDefault();
      const titre = ($("ee-titre").value || "").trim();
      if (!titre) return;
      const d = $("ee-date").value;
      if (!d) { dire("Choisis une date."); return; }
      const toutJour = journee.checked;
      let debut = d;
      let fin = "";
      if (!toutJour) {
        const hd = $("ee-debut").value || "09:00";
        const hf = $("ee-fin").value || "10:00";
        const dt = new Date(d + "T" + hd);
        const ft = new Date(d + "T" + hf);
        if (ft <= dt) ft.setTime(dt.getTime() + 3600000);
        debut = dt.toISOString();
        fin = ft.toISOString();
      }
      try {
        await api("evenement", {
          op: existe ? "maj" : "creer", id: existe ? x.id : undefined, compte: $("ee-compte").value,
          titre, journee: toutJour, debut, fin, lieu: $("ee-lieu").value, notes: $("ee-notes").value,
        });
        fermerModale();
        dire("Événement enregistré.");
        await chargerAgenda(true);
      } catch (err) { dire("Agenda : " + err.message); }
    });
  }

  function ouvrirSuppressionDossier() {
    const d = S.dossier ? dossierDe(S.dossier) : null;
    if (!d) return;
    if (!window.confirm("Supprimer le dossier « " + d.nom + " » et ses sous-dossiers, notes et fiches ? Les fichiers restent dans Drive.")) return;
    api("dossier", { op: "suppr", id: d.id }).then(async () => {
      S.dossier = null;
      S.haut = true;
      dire("Dossier supprimé.");
      await charger(true);
    }).catch((err) => dire("Suppression impossible : " + err.message));
  }

  /* ---------- fichiers ---------- */
  function lireBase64(f) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ""));
      r.onerror = () => reject(new Error("lecture impossible"));
      r.readAsDataURL(f);
    });
  }

  async function envoyerFichiers(files) {
    const liste = Array.from(files || []);
    if (!liste.length) return;
    S.envoi += liste.length;
    rendre();
    for (const f of liste) {
      try {
        if (f.size > 10 * 1024 * 1024) { dire(f.name + " dépasse 10 Mo."); continue; }
        const data = await lireBase64(f);
        await api("fichier", { dossier_id: S.dossier || null, nom: f.name, mime: f.type || "application/octet-stream", data });
        dire(f.name + " envoyé dans Drive.");
      } catch (err) { dire("Envoi impossible : " + err.message); }
    }
    S.envoi -= liste.length;
    await charger(true);
  }

  /* ---------- export / import ---------- */
  async function exporter() {
    try {
      dire("Préparation de la sauvegarde…");
      const d = await api("export");
      const blob = new Blob([JSON.stringify(d, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      const url = URL.createObjectURL(blob);
      a.href = url;
      a.download = "jarvis-espace-" + (S.data.today || aujourdhui()) + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      dire("Sauvegarde téléchargée.");
    } catch (err) { dire("Export impossible : " + err.message); }
  }

  async function importerSauvegarde(file) {
    try {
      const txt = await file.text();
      const obj = JSON.parse(txt);
      const data = obj && obj.data ? obj.data : obj;
      if (!window.confirm("Remplacer tout l'espace actuel par cette sauvegarde ?")) return;
      await api("import", { data });
      dire("Sauvegarde importée.");
      S.charge = false;
      await charger();
      await chargerAgenda(true);
    } catch (err) { dire("Import impossible : " + err.message); }
  }

  /* ---------- rappels et alertes ---------- */
  function afficherNotification(titre, options) {
    try {
      return new Notification(titre, options);
    } catch (err) {
      try {
        if (navigator.serviceWorker && navigator.serviceWorker.ready) {
          navigator.serviceWorker.ready.then((r) => r.showNotification(titre, options)).catch(() => {});
        }
      } catch (e2) { /* notifications indisponibles */ }
      return null;
    }
  }

  function banniereAlerte(texte) {
    try {
      let b = document.getElementById("jarvis-alerte-banniere");
      if (!b) {
        b = document.createElement("button");
        b.id = "jarvis-alerte-banniere";
        b.type = "button";
        b.style.cssText = "position:fixed;right:18px;bottom:18px;z-index:99999;max-width:min(380px,calc(100vw - 36px));padding:12px 14px;border-radius:12px;background:#1c1a17;color:#f6f1e7;border:1px solid rgba(245,196,111,.45);box-shadow:0 10px 30px rgba(0,0,0,.28);font:14px/1.45 system-ui,sans-serif;text-align:left;cursor:pointer;";
        document.body.appendChild(b);
      }
      b.onclick = () => {
        try { b.remove(); } catch (e) { /* deja retiree */ }
        try { window.focus(); } catch (e) { /* fenetre indisponible */ }
        if (typeof window.coquilleOuvrirChat === "function") window.coquilleOuvrirChat("principal");
      };
      b.textContent = "JARVIS — " + texte;
      b.hidden = false;
      clearTimeout(banniereAlerte.minuteur);
      banniereAlerte.minuteur = setTimeout(() => { try { b.remove(); } catch (e) { /* deja retiree */ } }, 15000);
    } catch (e) { /* page sans DOM modifiable */ }
  }

  async function verifierRappels() {
    const acces = document.getElementById("acces");
    if (acces && !acces.hidden) return;
    try {
      const d = await api("rappels");
      const peutNotifier = typeof Notification !== "undefined" && Notification.permission === "granted";
      if (!peutNotifier) return;
      for (const t of (d.rappels || [])) {
        if (S.vus.has(Number(t.id))) continue;
        S.vus.add(Number(t.id));
        try {
          new Notification("JARVIS — rappel", { body: t.titre + (t.notes ? "\n" + String(t.notes).slice(0, 200) : "") });
        } catch (err) { /* notifications indisponibles */ }
      }
    } catch (err) { /* silencieux */ }
  }

  // Les alertes de JARVIS (veille des mails, pouls, routines) sont poussees
  // dans la page : notification systeme si elle est autorisee, sinon banniere
  // cliquable qui ouvre la conversation. Le premier passage note les alertes
  // deja presentes pour ne pas renotifier l'ancien.
  async function verifierAlertes() {
    const acces = document.getElementById("acces");
    if (acces && !acces.hidden) return;
    try {
      const d = await api("alertes");
      const alertes = Array.isArray(d.alertes) ? d.alertes : [];
      const cle = "jarvis_alertes_vues";
      let vus = [];
      try { vus = JSON.parse(localStorage.getItem(cle) || "[]"); } catch (err) { vus = []; }
      if (!Array.isArray(vus)) vus = [];
      const connus = new Set(vus.map(String));
      let initialise = false;
      try { initialise = localStorage.getItem("jarvis_alertes_init") === "1"; } catch (err) { initialise = false; }
      const nouveaux = [];
      for (const a of alertes) {
        if (!a || a.id == null) continue;
        const id = String(a.id);
        if (connus.has(id)) continue;
        if (initialise) nouveaux.push(a);
        else connus.add(id);
      }
      if (!initialise) {
        try { localStorage.setItem(cle, JSON.stringify(Array.from(connus).slice(-200))); } catch (err) { /* stockage indisponible */ }
        try { localStorage.setItem("jarvis_alertes_init", "1"); } catch (err) { /* stockage indisponible */ }
        return;
      }
      if (!nouveaux.length) return;
      const peutNotifier = typeof Notification !== "undefined" && Notification.permission === "granted";
      const visible = typeof document !== "undefined" && document.visibilityState === "visible";
      // Page cachee sans permission : on ne marque pas vu, sinon l'alerte
      // disparaitrait sans jamais avoir ete montree. On reessaiera au retour.
      if (!peutNotifier && !visible) return;
      for (const a of nouveaux) {
        const texte = String(a.texte || "").trim();
        if (!texte) continue;
        connus.add(String(a.id));
        if (peutNotifier) {
          const n = afficherNotification("JARVIS", { body: texte, tag: "jarvis-alerte-" + a.id });
          if (n) n.onclick = () => {
            try { window.focus(); } catch (err) { /* fenetre indisponible */ }
            if (typeof window.coquilleOuvrirChat === "function") window.coquilleOuvrirChat("principal");
          };
          else if (visible) banniereAlerte(texte);
        } else if (visible) {
          banniereAlerte(texte);
        }
      }
      try { localStorage.setItem(cle, JSON.stringify(Array.from(connus).slice(-200))); } catch (err) { /* stockage indisponible */ }
      try { if (typeof window.coquilleRafraichir === "function") window.coquilleRafraichir(); } catch (err) { /* silencieux */ }
    } catch (err) { /* silencieux */ }
  }

  let minuteurRappels = null;
  function demarrerRappels() {
    if (minuteurRappels) return;
    minuteurRappels = setInterval(() => { verifierRappels(); verifierAlertes(); }, 60000);
    setTimeout(verifierRappels, 1500);
    setTimeout(verifierAlertes, 2500);
  }

  /* ---------- écouteurs ---------- */
  function brancher() {
    window.addEventListener("online", () => { viderAttente(); });
    const m = $("esp-modale");
    racine.addEventListener("change", (ev) => {
    if (ev.target && ev.target.id === "esp-doc-input") {
      const f = ev.target.files && ev.target.files[0];
      ev.target.value = "";
      if (f) traiterDocument(f);
    }
  });

  racine.addEventListener("click", async (ev) => {
      const nav = ev.target.closest("[data-vue]");
      if (nav) {
        S.vue = nav.dataset.vue;
        S.projet = null;
        S.dossier = null;
        S.requete = "";
        const rech = $("esp-recherche");
        if (rech) rech.value = "";
        S.haut = true;
        if (S.vue === "calendrier") chargerAgenda();
        if (S.vue === "missions") chargerMissions();
        rendre();
        $("esp-app").classList.remove("side-ouvert");
        return;
      }
      if (ev.target.closest("#esp-menu")) { $("esp-app").classList.toggle("side-ouvert"); return; }
      if (ev.target.closest("#esp-backdrop")) { $("esp-app").classList.remove("side-ouvert"); return; }
      if (ev.target.id === "esp-disposition") { fermerDispoEspace(); return; }
      if (ev.target.closest("#esp-fermer")) { fermer(); return; }
      if (ev.target.closest("#esp-ajout")) { ouvrirTache(null, undefined); return; }

      const b = ev.target.closest("[data-action]");
      if (!b) return;
      const a = b.dataset.action;
      const id = Number(b.dataset.id) || 0;
      if (a === "routine-nouvelle") {
        ouvrirRoutine();
      } else if (a === "routine-preset") {
        const p = PRESETS_ROUTINES.find((x) => x.id === b.dataset.preset);
        if (!p) return;
        try {
          await api("routine", { op: "creer", nom: p.nom, heure: p.heure, jours: p.jours, actions: p.actions });
          dire("Routine « " + p.nom + " » créée.");
          S.haut = true;
          await charger(true);
        } catch (err) { dire("Création impossible : " + err.message); }
      } else if (a === "routine-actif") {
        const r = (S.routines || []).find((x) => Number(x.id) === id);
        if (!r) return;
        try {
          await api("routine", { op: "actif", id, actif: !Number(r.actif) });
          dire(Number(r.actif) ? "Routine mise en pause." : "Routine activée.");
          await charger(true);
        } catch (err) { dire("Impossible : " + err.message); }
      } else if (a === "routine-lancer") {
        try {
          const d = await api("routine", { op: "executer", id });
          dire("Routine lancée : " + (d.lancees || 0) + " action(s) vers ton PC.");
          await charger(true);
        } catch (err) { dire("Lancement impossible : " + err.message); }
      } else if (a === "routine-suppr") {
        if (!window.confirm("Supprimer cette routine ?")) return;
        try {
          await api("routine", { op: "suppr", id });
          dire("Routine supprimée.");
          await charger(true);
        } catch (err) { dire("Suppression impossible : " + err.message); }
      } else if (a === "missions-rafraichir") {
        await chargerMissions();
      } else if (a === "ajout-tache-jour") {
        const inp = $("esp-nouvelle-tache");
        const ok = capturer(inp ? inp.value : "");
        if (ok && inp) inp.value = "";
      } else if (a === "pc-confirmer") {
        try { await api("pc", { op: "confirmer", id }); dire("Action confirmée : elle part au prochain passage du PC."); await charger(true); }
        catch (err) { dire("Impossible : " + err.message); }
      } else if (a === "pc-annuler") {
        try { await api("pc", { op: "annuler", id }); await charger(true); }
        catch (err) { dire("Impossible : " + err.message); }
      } else if (a === "pc-rafraichir") {
        await charger(true);
      } else if (a === "importer-doc") {
        const inp = $("esp-doc-input");
        if (inp) inp.click();
      } else if (a === "bilan") {
        bilanDuSoir(true);
      } else if (a === "dictee") {
        await dicter(b.dataset.cible, b);
      } else if (a === "sauvegarde-drive") {
        dire("Envoi vers Drive…", 4000);
        await sauvegarderDrive(false);
      } else if (a === "tache-editer") {
        const t = taches().find((x) => Number(x.id) === id);
        if (t) ouvrirTache(t);
      } else if (a === "tache-suppr") {
        await supprimerTache(id);
      } else if (a === "nouvelle-tache") {
        ouvrirTache(null, S.data.today || aujourdhui());
      } else if (a === "filtre-taches") {
        S.filtre = b.dataset.filtre || "jour"; S.haut = true; rendre();
      } else if (a === "nouvel-objectif") {
        ouvrirObjectif(null);
      } else if (a === "objectif-editer") {
        const o = objectifDe(id); if (o) ouvrirObjectif(o);
      } else if (a === "objectif-suppr") {
        if (!window.confirm("Supprimer cet objectif et ses jalons ? Les tâches liées restent.")) return;
        try { await api("objectif", { op: "suppr", id }); dire("Objectif supprimé."); await charger(true); }
        catch (err) { dire("Suppression impossible : " + err.message); }
      } else if (a === "jalon-fait") {
        const j = jalonDe(id);
        if (!j) return;
        try { await api("jalon", { op: "fait", id, fait: Number(j.fait) ? 0 : 1 }); await charger(true); }
        catch (err) { dire("Impossible : " + err.message); }
      } else if (a === "jalon-ajout") {
        const inp = $("esp-nouveau-jalon");
        const titre = inp ? String(inp.value || "").trim() : "";
        if (!titre) return;
        try { await api("jalon", { op: "creer", objectif_id: id, titre }); if (inp) inp.value = ""; await charger(true); }
        catch (err) { dire("Ajout impossible : " + err.message); }
      } else if (a === "alertes-vu") {
        try { await api("alertes", { op: "vu" }); S.alertes = []; rendre(); }
        catch (err) { dire("Impossible : " + err.message); }
      } else if (a === "annuler-action") {
        if (!window.confirm("Annuler cette action ?")) return;
        try { await api("annuler", { id }); dire("Action annulée."); await charger(true); }
        catch (err) { dire("Annulation impossible : " + err.message); }
      } else if (a === "nouveau-projet") {
        ouvrirProjet(null);
      } else if (a === "projet-ouvrir") {
        S.projet = id; S.vue = "projets"; S.haut = true; rendre();
      } else if (a === "projet-retour") {
        S.projet = null; S.haut = true; rendre();
      } else if (a === "projet-modifier") {
        const p = projetDe(id); if (p) ouvrirProjet(p);
      } else if (a === "projet-dossier") {
        S.dossier = id; S.vue = "dossiers"; S.projet = null; S.haut = true; rendre();
      } else if (a === "projet-suppr") {
        const p = projetDe(id);
        if (!p) return;
        if (!window.confirm("Supprimer le projet « " + p.titre + " » ? Ses tâches redeviennent générales, son dossier reste.")) return;
        try { await api("projet", { op: "suppr", id }); S.projet = null; S.haut = true; dire("Projet supprimé."); await charger(true); }
        catch (err) { dire("Suppression impossible : " + err.message); }
      } else if (a === "ajout-etape") {
        const inp = $("esp-nouvelle-etape");
        const titre = inp ? inp.value : "";
        if (!String(titre || "").trim()) return;
        try {
          await api("tache", { op: "creer", titre: String(titre).trim(), jour: "", projet_id: S.projet });
          if (inp) inp.value = "";
          await charger(true);
        } catch (err) { dire("Ajout impossible : " + err.message); }
      } else if (a === "dossier-ouvrir") {
        S.dossier = id || null; S.vue = "dossiers"; S.haut = true; rendre();
      } else if (a === "nouveau-dossier") {
        ouvrirDossier();
      } else if (a === "dossier-suppr") {
        ouvrirSuppressionDossier();
      } else if (a === "nouvelle-note") {
        ouvrirNoteEdition(null, S.dossier || null);
      } else if (a === "note-editer") {
        const n = noteDe(id); if (n) ouvrirNoteLecture(n);
      } else if (a === "fichier-suppr") {
        if (!window.confirm("Supprimer cette fiche ? Le fichier part aussi à la corbeille Drive.")) return;
        try { await api("fichier", { op: "suppr", id }); dire("Fiche supprimée."); await charger(true); }
        catch (err) { dire("Suppression impossible : " + err.message); }
      } else if (a === "importer-fichier") {
        const inp = $("esp-fichier-input"); if (inp) inp.click();
      } else if (a === "ouvrir-calendrier") {
        S.vue = "calendrier"; S.haut = true; chargerAgenda(); rendre();
      } else if (a === "cal-prec" || a === "cal-suiv") {
        S.semaine = ajoutJours(S.semaine, a === "cal-prec" ? -7 : 7); S.haut = true; rendre(); chargerAgenda();
      } else if (a === "cal-aujourdhui") {
        S.semaine = lundiDe(new Date()); S.haut = true; rendre(); chargerAgenda();
      } else if (a === "cal-event") {
        ouvrirEvenement(null, S.vue === "calendrier" ? isoJour(S.semaine) : undefined);
      } else if (a === "jour-ajout") {
        ouvrirEvenement(null, b.dataset.date);
      } else if (a === "evenement-editer") {
        const ev = S.agenda.find((x) => String(x.id) === String(b.dataset.id) && x.compte === b.dataset.compte);
        if (ev) ouvrirEvenement(ev);
      } else if (a === "ouvrir-taches") {
        S.vue = "taches"; S.haut = true; rendre();
      } else if (a === "export") {
        await exporter();
      } else if (a === "import") {
        const inp = $("esp-import-input"); if (inp) inp.click();
      } else if (a === "notif") {
        if (typeof Notification === "undefined") { dire("Notifications indisponibles sur ce navigateur."); return; }
        try { const p = await Notification.requestPermission(); dire(p === "granted" ? "Notifications activées." : "Notifications non accordées."); rendre(); }
        catch (err) { dire("Impossible d'activer les notifications."); }
      } else if (a === "push") {
        await activerPush();
      } else if (a === "push-test") {
        await testerPush();
      } else if (a === "push-off") {
        await desactiverPush();
      } else if (a === "google-taches") {
        try { dire("Import de Google Tasks…"); const d = await api("google_taches"); dire((d.importees || 0) + " tâche(s) importée(s)."); await charger(true); }
        catch (err) { dire("Import impossible : " + err.message); }
      } else if (a === "dispo-ouvrir") {
        ouvrirDispoEspace();
      } else if (a === "dispo-fermer") {
        fermerDispoEspace();
      } else if (a === "dispo-espace") {
        const choix = ["essentiel", "equilibre", "complet", "libre"].includes(b.dataset.dispo) ? b.dataset.dispo : "equilibre";
        S.dispo = choix;
        try { localStorage.setItem("jarvis-disposition-espace", S.dispo); } catch (err) { /* stockage indisponible */ }
        if (choix === "libre") { ouvrirPersoEspace(); return; }
        fermerDispoEspace();
        S.haut = true;
        rendre();
      } else if (a === "dispo-personnaliser") {
        ouvrirPersoEspace();
      } else if (a === "perso-retour") {
        ouvrirDispoEspace();
      } else if (a === "perso-reset") {
        S.persoDraft = persoNormaliser(null).map((x) => ({ ...x }));
        ouvrirPersoEspace();
      } else if (a === "perso-haut" || a === "perso-bas") {
        const id = b.dataset.id;
        const i = S.persoDraft.findIndex((x) => x.id === id);
        const j = a === "perso-haut" ? i - 1 : i + 1;
        if (i >= 0 && j >= 0 && j < S.persoDraft.length) {
          const x = S.persoDraft[i];
          S.persoDraft[i] = S.persoDraft[j];
          S.persoDraft[j] = x;
        }
        ouvrirPersoEspace();
      } else if (a === "perso-enregistrer") {
        S.perso = persoNormaliser(S.persoDraft);
        S.dispo = "libre";
        try {
          localStorage.setItem("jarvis-espace-libre", JSON.stringify(S.perso));
          localStorage.setItem("jarvis-disposition-espace", "libre");
        } catch (err) { /* stockage indisponible */ }
        fermerDispoEspace();
        S.haut = true;
        rendre();
        dire("Disposition libre enregistrée.");
      } else if (a === "recharger") {
        await charger(); await chargerAgenda(true); dire("Espace rechargé.");
      }
    });

    racine.addEventListener("change", (ev) => {
      const t = ev.target;
      if (!t || !t.dataset || !t.dataset.action || !Array.isArray(S.persoDraft)) return;
      const b = S.persoDraft.find((x) => x.id === t.dataset.id);
      if (!b) return;
      if (t.dataset.action === "perso-visible") {
        b.visible = !!t.checked;
        const ligne = t.closest(".esp-perso-ligne");
        if (ligne) ligne.classList.toggle("off", !b.visible);
      } else if (t.dataset.action === "perso-col") {
        b.col = ["gauche", "droite", "plein"].includes(t.value) ? t.value : "gauche";
      }
    });

    racine.addEventListener("keydown", async (ev) => {
      if (ev.key !== "Enter") return;
      if (ev.target.id === "esp-nouvelle-tache") {
        ev.preventDefault();
        await ajouterTacheRapide(ev.target.value, S.data.today || aujourdhui(), null);
      } else if (ev.target.id === "esp-nouvelle-etape") {
        ev.preventDefault();
        const titre = ev.target.value;
        if (!String(titre || "").trim()) return;
        try { await api("tache", { op: "creer", titre: String(titre).trim(), jour: "", projet_id: S.projet }); ev.target.value = ""; await charger(true); }
        catch (err) { dire("Ajout impossible : " + err.message); }
      }
    });

    racine.addEventListener("change", async (ev) => {
      if (ev.target.matches("[data-tache-fait]")) {
        await basculerTache(ev.target.dataset.tacheFait, ev.target.checked);
      } else if (ev.target.id === "esp-fichier-input") {
        await envoyerFichiers(ev.target.files);
      } else if (ev.target.id === "esp-import-input") {
        if (ev.target.files && ev.target.files[0]) await importerSauvegarde(ev.target.files[0]);
      }
    });

    racine.addEventListener("input", (ev) => {
      if (ev.target.id !== "esp-recherche") return;
      const v = String(ev.target.value || "").trim();
      S.requete = v;
      if (v.length >= 2) {
        if (S.vue !== "recherche") S.vuePrecedente = S.vue;
        S.vue = "recherche";
      } else if (S.vue === "recherche") {
        S.vue = S.vuePrecedente || "aujourdhui";
      }
      S.haut = true;
      rendre();
    });

    if (m) {
      m.addEventListener("click", async (ev) => {
        if (ev.target === m || ev.target.closest("[data-fermer]")) { fermerModale(); return; }
        const b = ev.target.closest("[data-maction]");
        if (!b) return;
        const a = b.dataset.maction;
        const id = Number(b.dataset.id) || 0;
        if (a === "photo-devoirs") {
          ouvrirPhotoDevoirs();
          return;
        }
        if (a === "suppr-tache") {
          if (!window.confirm("Supprimer cette tâche ?")) return;
          try { await api("tache", { op: "suppr", id }); fermerModale(); dire("Tâche supprimée."); await charger(true); }
          catch (err) { dire("Suppression impossible : " + err.message); }
        } else if (a === "suppr-note") {
          if (!window.confirm("Supprimer cette note ?")) return;
          try { await api("note", { op: "suppr", id }); fermerModale(); dire("Note supprimée."); await charger(true); }
          catch (err) { dire("Suppression impossible : " + err.message); }
        } else if (a === "modifier-note") {
          const n = noteDe(id);
          if (n) { fermerModale(); ouvrirNoteEdition(n); }
        } else if (a === "suppr-event") {
          if (!window.confirm("Supprimer cet événement de Google Agenda ?")) return;
          try { await api("evenement", { op: "suppr", id: b.dataset.id, compte: b.dataset.compte }); fermerModale(); dire("Événement supprimé."); await chargerAgenda(true); }
          catch (err) { dire("Suppression impossible : " + err.message); }
        }
      });
    }

    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && !$("esp-modale").hidden) fermerModale();
    });

    const bouton = document.getElementById("espace-bouton");
    if (bouton) bouton.addEventListener("click", ouvrir);
  }

  racine.addEventListener("click", (ev) => {
    const tuile = ev.target.closest('[data-action="tuile"]');
    if (tuile) {
      S.vue = tuile.dataset.vue;
      if (tuile.dataset.filtre) S.filtre = tuile.dataset.filtre;
      S.vuePrecedente = "aujourdhui";
      rendre();
      return;
    }
    if (ev.target.closest('[data-action="cal-imprimer"]')) {
      window.print();
      return;
    }
    if (ev.target.closest('[data-action="ecole-ouvrir"]')) {
      window.open("https://www.ecoledirecte.com", "_blank");
      return;
    }
    const b = ev.target.closest("[data-jour-semaine]");
    if (!b) return;
    S.semaine = dateDepuisJour(b.dataset.jourSemaine);
    S.vue = "calendrier";
    S.haut = true;
    chargerAgenda();
    rendre();
  });

  document.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && String(ev.key).toLowerCase() === "k") {
      ev.preventDefault();
      const bouton = document.getElementById("espace-bouton");
      if (racine.hidden && bouton) bouton.click();
      setTimeout(() => { const r = $("esp-recherche"); if (r) { r.focus(); r.select(); } }, 220);
    }
  });

  /* ---------- construction ---------- */
  racine.innerHTML = '<div class="esp-app" id="esp-app">'
    + '<aside class="esp-side">'
    + '<div class="esp-marque"><b>ESPACE</b><small>J.A.R.V.I.S. · personnel</small></div>'
    + '<nav class="esp-nav">'
    + '<button type="button" data-vue="aujourdhui"><span class="esp-ico">◷</span>Aujourd\'hui<span class="esp-compte" id="esp-cpt-jour"></span></button>'
    + '<button type="button" data-vue="calendrier"><span class="esp-ico">▦</span>Agenda</button>'
    + '<button type="button" data-vue="taches"><span class="esp-ico">✓</span>Tâches<span class="esp-compte" id="esp-cpt-taches"></span></button>'
    + '<button type="button" data-vue="projets"><span class="esp-ico">◇</span>Projets<span class="esp-compte" id="esp-cpt-projets"></span></button>'
    + '<button type="button" data-vue="dossiers"><span class="esp-ico">▤</span>Dossiers<span class="esp-compte" id="esp-cpt-dossiers"></span></button>'
    + '<button type="button" data-vue="objectifs"><span class="esp-ico">◎</span>Objectifs<span class="esp-compte" id="esp-cpt-objectifs"></span></button>'
    + '<button type="button" data-vue="routines"><span class="esp-ico">⏱</span>Routines<span class="esp-compte" id="esp-cpt-routines"></span></button>'
    + '<button type="button" data-vue="missions"><span class="esp-ico">◈</span>Missions<span class="esp-compte" id="esp-cpt-missions"></span></button>'
    + '<button type="button" data-vue="reglages"><span class="esp-ico">⚙</span>Réglages</button>'
    + "</nav>"
    + '<div class="esp-side-pied"><div class="esp-aide"><b>Dis-le à JARVIS.</b><br />« ajoute une tâche demain »<br />« range ça dans le dossier achat »<br />« crée un projet déménagement »</div></div>'
    + "</aside>"
    + '<div class="esp-backdrop" id="esp-backdrop"></div>'
    + '<section class="esp-principal">'
    + '<header class="esp-tete"><button class="esp-icone esp-menu" id="esp-menu" type="button" title="menu">☰</button>'
    + '<div class="esp-titre"><h1 id="esp-titre">Aujourd\'hui</h1><p id="esp-sous-titre"></p></div>'
    + '<div class="esp-actions"><label class="esp-recherche"><span>⌕</span><input id="esp-recherche" type="search" placeholder="Rechercher…" autocomplete="off" /></label>'
    + '<button class="esp-ajout" id="esp-ajout" type="button"><span>＋</span><span class="esp-texte-ajout">Ajouter</span></button>'
    + '<button class="esp-icone" id="esp-disposition-bouton" type="button" data-action="dispo-ouvrir" title="mise en page de l\'espace">☷</button>'
    + '<button class="esp-icone" id="esp-fermer" type="button" title="fermer">✕</button></div></header>'
    + '<main class="esp-vue" id="esp-vue"></main></section></div>'
    + '<div class="esp-disposition" id="esp-disposition" hidden></div>'
    + '<div class="esp-modale" id="esp-modale" hidden></div>'
    + '<div class="esp-toast" id="esp-toast" hidden></div>';

  brancher();
  demarrerRappels();
  verifierPush();
  window.ouvrirEspace = ouvrir;
  window.ouvrirEspaceVue = function (section, action, photo, filtre) {
    ouvrir();
    if (["aujourdhui", "calendrier", "taches", "projets", "dossiers", "objectifs", "routines", "missions", "reglages"].includes(section)) {
      S.vue = section;
      S.vuePrecedente = "aujourdhui";
      S.haut = true;
      if (section === "taches" && ["jour", "retard", "avenir", "sans", "faites", "tout"].includes(filtre)) {
        S.filtre = filtre;
      }
      if (section === "calendrier") chargerAgenda();
      if (section === "missions") chargerMissions();
      rendre();
    }
    if (action === "nouvelle-tache") {
      setTimeout(() => ouvrirTache(null, S.data.today || aujourdhui()), 280);
      if (photo) setTimeout(() => {
        const b = document.querySelector('[data-maction="photo-devoirs"]');
        if (b) b.scrollIntoView({ block: "center" });
      }, 600);
    }
  };
})();
