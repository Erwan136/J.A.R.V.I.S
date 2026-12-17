/* JARVIS Freefall — tableau de bord de l'agent ecran open source.
   Chaque bouton envoie un outil MCP Freefall via /freefall ; le pont
   freefall_pc.py sur le PC l'execute en local et renvoie le resultat
   (capture d'ecran, taches, sortie) que cette page affiche. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var MODES = ["dry-run", "background", "drive", "guide"];

  var etat = null;
  var enLigne = false;
  var modeChoisi = "";
  var ecranVersion = -1;
  var actionEnCours = 0;
  var suiviEnCours = false;
  var tourEtatEnCours = false;
  var tachesVues = [];
  var minuterieToast = null;

  var el = {
    etat: $("ff-etat"), etatTexte: $("ff-etat-texte"),
    accueil: $("ff-accueil"), live: $("ff-live"),
    onboarding: $("ff-onboarding"), onboardEtat: $("ff-onboarding-etat"),
    verifier: $("ff-verifier"), depart: $("ff-depart"),     objectif: $("ff-objectif"), provider: $("ff-provider"), decideur: $("ff-decideur"),
    mic: $("ff-mic"), idees: $("ff-idees"), raccourcis: $("ff-raccourcis"), ouvrir: $("ff-ouvrir"),
    barreEtat: $("ff-barre-etat"), modeBadge: $("ff-mode-badge"),
    observer: $("ff-observer"), stop: $("ff-stop"), diagnostic: $("ff-diagnostic"), nouvelle: $("ff-nouvelle"),
    ecran: $("ff-ecran"), image: $("ff-image"), voile: $("ff-voile-vide"), ecranMeta: $("ff-ecran-meta"),
    tachesListe: $("ff-taches-liste"), rafraichirTaches: $("ff-rafraichir-taches"),
    statutId: $("ff-statut-id"), statut: $("ff-statut"),
    lignes: $("ff-lignes"), agir: $("ff-agir"),
    decNom: $("ff-dec-nom"), decKind: $("ff-dec-kind"), decInstructions: $("ff-dec-instructions"),
    decOptions: $("ff-dec-options"), decLevels: $("ff-dec-levels"), decJson: $("ff-dec-json"), decider: $("ff-decider"),
    pointInstruction: $("ff-point-instruction"), pointer: $("ff-pointer"),
    modeSelect: $("ff-mode-select"), mode: $("ff-mode"),
    capacites: $("ff-capacites"), modeles: $("ff-modeles"), infosMcp: $("ff-infos-mcp"),
    resultat: $("ff-resultat"), journal: $("ff-journal"), journalAide: $("ff-journal-aide"),
    toast: $("ff-toast"),
  };

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function toast(texte, erreur) {
    if (!el.toast) return;
    el.toast.textContent = texte;
    el.toast.classList.toggle("erreur", !!erreur);
    el.toast.hidden = false;
    if (minuterieToast) clearTimeout(minuterieToast);
    minuterieToast = setTimeout(function () { el.toast.hidden = true; }, erreur ? 4500 : 2700);
  }

  function heure(iso) {
    var d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) return "";
    try { return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(d); }
    catch (e) { return ""; }
  }

  function appel(corps) {
    return fetch("/freefall", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps || {}),
      cache: "no-store",
    }).then(function (r) {
      if (r.status === 401) {
        try { location.href = "/connexion?suite=" + encodeURIComponent("/freefall"); } catch (e) {}
        throw new Error("mot de passe requis");
      }
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok || d.erreur) throw new Error(d.erreur || ("erreur " + r.status));
        return d;
      });
    });
  }

  /* ---------- affichage ---------- */

  function afficherResultat(titre, valeur) {
    if (!el.resultat) return;
    var t = "";
    if (typeof valeur === "string") t = valeur;
    else if (valeur && typeof valeur === "object") {
      if (valeur.statut && valeur.outil) {
        t = (titre || valeur.outil) + " — " + (valeur.statut === "erreur" ? "erreur" : "terminé") + "\n";
        if (valeur.erreur) t += valeur.erreur + "\n";
        t += JSON.stringify(valeur.resultat != null ? valeur.resultat : {}, null, 2);
      } else {
        t = (titre ? titre + "\n" : "") + JSON.stringify(valeur, null, 2);
      }
    } else t = String(valeur == null ? "" : valeur);
    el.resultat.textContent = t.length > 12000 ? t.slice(0, 12000) + "\n…" : t;
  }

  function texteDeResultat(a) {
    var r = a && a.resultat;
    if (!r) return "";
    if (typeof r === "string") return r;
    if (r.texte) return String(r.texte);
    if (r.donnees != null) return typeof r.donnees === "string" ? r.donnees : JSON.stringify(r.donnees);
    return "";
  }

  function extraireListeTaches(donnees) {
    if (Array.isArray(donnees)) return donnees;
    if (donnees && typeof donnees === "object") {
      if (Array.isArray(donnees.tasks)) return donnees.tasks;
      if (Array.isArray(donnees.taches)) return donnees.taches;
      if (Array.isArray(donnees.task_states)) return donnees.task_states;
    }
    return null;
  }

  function renderTaches(liste) {
    if (!el.tachesListe) return;
    if (!Array.isArray(liste)) return;
    tachesVues = liste;
    el.tachesListe.textContent = "";
    if (!liste.length) {
      var vide = document.createElement("p");
      vide.className = "ff-vide";
      vide.textContent = "Aucune tâche dans cette session Freefall.";
      el.tachesListe.appendChild(vide);
      return;
    }
    liste.forEach(function (t) {
      if (!t || typeof t !== "object") t = { text: String(t) };
      var id = t.task_id != null ? t.task_id : (t.id != null ? t.id : null);
      var titre = t.title || t.text || t.request || (id != null ? "Tâche " + id : "Tâche");
      var etatT = String(t.state || t.statut || t.outcome || "").toLowerCase();
      var bloc = document.createElement("div");
      bloc.className = "ff-tache";
      bloc.dataset.etat = etatT;
      var b = document.createElement("b");
      b.textContent = (id != null ? "#" + id + " · " : "") + String(titre).slice(0, 180);
      bloc.appendChild(b);
      if (etatT) {
        var badge = document.createElement("span");
        badge.className = "ff-tache-etat";
        badge.textContent = etatT;
        bloc.appendChild(badge);
      }
      if (t.outcome && t.outcome !== etatT) {
        var out = document.createElement("small");
        out.textContent = "Résultat : " + String(t.outcome);
        bloc.appendChild(out);
      }
      var notes = t.notes || t.note || t.summary || "";
      if (Array.isArray(notes)) notes = notes.join(" · ");
      if (notes) {
        var p = document.createElement("small");
        p.textContent = String(notes).slice(0, 500);
        bloc.appendChild(p);
      }
      if (t.routine) {
        var r = document.createElement("small");
        r.textContent = "Routine : " + (typeof t.routine === "string" ? t.routine : JSON.stringify(t.routine)).slice(0, 240);
        bloc.appendChild(r);
      }
      el.tachesListe.appendChild(bloc);
    });
  }

  function renderJournal(journal) {
    if (!el.journal) return;
    var liste = Array.isArray(journal) ? journal : [];
    el.journal.textContent = "";
    if (!liste.length) {
      var vide = document.createElement("p");
      vide.className = "ff-vide";
      vide.textContent = "Aucun appel pour le moment.";
      el.journal.appendChild(vide);
      return;
    }
    liste.slice(0, 14).forEach(function (a) {
      var ligne = document.createElement("div");
      ligne.className = "ff-appel";
      ligne.dataset.statut = String(a.statut || "");
      var h = document.createElement("time");
      h.textContent = heure(a.maj || a.cree);
      var code = document.createElement("code");
      code.textContent = "#" + a.id + " " + (a.outil || "");
      var st = document.createElement("span");
      st.className = "ff-statut";
      st.textContent = a.statut === "en_attente" ? "envoyé" : (a.statut === "en_cours" ? "en cours" : a.statut);
      ligne.appendChild(h); ligne.appendChild(code); ligne.appendChild(st);
      var resume = texteDeResultat(a) || a.erreur || "";
      if (resume) {
        var p = document.createElement("p");
        p.textContent = resume.replace(/\s+/g, " ").slice(0, 240);
        ligne.appendChild(p);
      }
      el.journal.appendChild(ligne);
    });
    if (el.journalAide) {
      var info = etat && etat.infos ? etat.infos : {};
      var outils = Array.isArray(info.outils) ? info.outils.length : 0;
      el.journalAide.textContent = info.transport && info.transport !== "aucun"
        ? "MCP " + info.transport + (outils ? " · " + outils + " outil(s)" : "") + (info.mode ? " · " + info.mode : "")
        : (info.message || "");
    }
  }

  function majBadgeMode() {
    var mode = (etat && etat.infos && etat.infos.mode) || "";
    if (MODES.indexOf(mode) < 0) mode = "";
    if (el.modeBadge) el.modeBadge.textContent = mode ? "mode " + mode : "mode auto";
    if (mode && el.modeSelect) el.modeSelect.value = mode;
  }

  function majEtat() {
    if (!el.etat) return;
    var statut = !enLigne ? "off" : ((etat && etat.en_attente > 0) ? "travail" : "on");
    el.etat.dataset.etat = statut;
    el.etatTexte.textContent = !enLigne ? "Agent Freefall hors ligne"
      : (statut === "travail" ? "Freefall travaille" : "Agent Freefall en ligne");
    if (el.onboardEtat) el.onboardEtat.textContent = enLigne ? "Agent Freefall en ligne" : "Agent Freefall hors ligne";
    if (el.onboarding) el.onboarding.hidden = enLigne;
    if (el.raccourcis) el.raccourcis.hidden = !enLigne || !el.live.hidden;
    if (el.barreEtat) el.barreEtat.textContent = !enLigne ? "Freefall hors ligne — les demandes attendent l'agent" : "Freefall prêt";
    if (el.stop) el.stop.disabled = !enLigne;
    majBadgeMode();
    if (el.infosMcp && etat && etat.infos) {
      var info = etat.infos;
      var morceaux = [];
      morceaux.push(info.mcp ? "MCP " + (info.transport || "ok") : "MCP injoignable");
      if (info.cli) morceaux.push("CLI" + (info.version ? " " + info.version : ""));
      if (Array.isArray(info.outils) && info.outils.length) morceaux.push(info.outils.length + " outil(s)");
      if (info.provider) morceaux.push("modèle " + info.provider);
      if (info.message) morceaux.push(info.message);
      el.infosMcp.textContent = morceaux.join(" · ");
    }
  }

  /* ---------- capture d'écran ---------- */
  function chargerEcran(forcer) {
    return appel({ op: "ecran" }).then(function (d) {
      if (!d || !d.image) {
        if (forcer) {
          el.voile.hidden = false;
          el.image.removeAttribute("src");
          el.ecranMeta.textContent = "Aucune capture envoyée";
        }
        return d;
      }
      if (!forcer && d.version === ecranVersion) return d;
      ecranVersion = d.version;
      el.image.src = "data:" + (d.mime || "image/jpeg") + ";base64," + d.image;
      el.voile.hidden = true;
      var meta = d.meta || {};
      var morceaux = [];
      if (meta.texte) morceaux.push(String(meta.texte).replace(/\s+/g, " ").slice(0, 120));
      var dd = meta.donnees;
      if (dd && typeof dd === "object") {
        if (dd.mode) morceaux.push("mode " + dd.mode);
        if (dd.label) morceaux.push(String(dd.label).slice(0, 80));
        if (dd.seq != null) morceaux.push("image " + dd.seq);
        if (dd.app) morceaux.push(String(dd.app).slice(0, 60));
      }
      el.ecranMeta.textContent = morceaux.join(" · ") || "Capture Freefall";
      return d;
    });
  }

  /* ---------- appels Freefall ---------- */
  function apresResultat(outil, a) {
    var r = a && a.resultat;
    if (!r || typeof r !== "object") return;
    // La capture n'est telechargee que si ecran_version a change (dans chargerEtat) :
    // pas de nouveau telechargement d'image a chaque rafraichissement de l'etat.
    if (r.donnees && typeof r.donnees === "object") {
      if (r.donnees.mode && MODES.indexOf(r.donnees.mode) >= 0) {
        if (etat && etat.infos) etat.infos.mode = r.donnees.mode;
        if (el.modeSelect) el.modeSelect.value = r.donnees.mode;
        majBadgeMode();
      }
      var liste = extraireListeTaches(r.donnees);
      if (liste && (outil === "freefall_tasks" || outil === "freefall_observe")) renderTaches(liste);
    }
  }

  function appeler(outil, args, opts) {
    opts = opts || {};
    var silencieux = !!opts.silencieux;
    if (!silencieux) actionEnCours += 1;
    var idAppel = 0;
    var p = appel({ op: "appel", outil: outil, args: args || {} }).then(function (r) {
      idAppel = r.id;
      if (!silencieux) afficherResultat(outil, "Demande envoyée à Freefall (n°" + idAppel + "). J'attends sa réponse…");
      return suivreResultat(idAppel, 60000);
    }).then(function (a) {
      if (a) {
        if (!silencieux) afficherResultat(outil, a);
        apresResultat(outil, a);
        if (a.statut === "erreur" && !silencieux) toast("Freefall : " + (a.erreur || "échec"), true);
      } else if (!silencieux) {
        afficherResultat(outil, "Pas de réponse à temps pour l'appel n°" + idAppel + ".\n"
          + "La demande est peut-être encore en cours sur le PC : ne la relance pas tout de suite.\n"
          + "Suis-la dans le journal ou la page Freefall. Vérifie que Freefall tourne sur le PC\net que Freefall-PC.cmd est lancé (MCP local : freefall mcp --http 127.0.0.1:8766).");
        toast("Freefall n'a pas répondu à temps (n°" + idAppel + ")", true);
      }
      return a;
    }).catch(function (e) {
      if (!silencieux) { toast(String((e && e.message) || e), true); afficherResultat(outil, "Erreur : " + String((e && e.message) || e)); }
      return null;
    }).then(function (a) {
      if (!silencieux) {
        actionEnCours = Math.max(0, actionEnCours - 1);
        chargerEtat();
      }
      return a;
    });
    return p;
  }

  function suivreResultat(id, maxMs) {
    var debut = Date.now();
    function tour() {
      return appel({ op: "resultat", id: id }).then(function (d) {
        var a = d.appel || {};
        if (a.statut === "fait" || a.statut === "erreur") return a;
        if (Date.now() - debut > maxMs) return null;
        return sleep(450).then(tour);
      });
    }
    return tour();
  }

  function chargerEtat() {
    if (tourEtatEnCours) return Promise.resolve();
    tourEtatEnCours = true;
    return appel({ op: "etat" }).then(function (d) {
      etat = d || {};
      enLigne = !!etat.agent_en_ligne;
      renderJournal(etat.journal || []);
      majEtat();
      if (etat.ecran_version && etat.ecran_version !== ecranVersion) {
        chargerEcran(false).catch(function () {});
      }
      if (etat.dernier && enLigne && el.live && !el.live.hidden) apresResultat(etat.dernier.outil, etat.dernier);
      return d;
    }).catch(function (e) {
      enLigne = false;
      majEtat();
      if (el.infosMcp) el.infosMcp.textContent = String((e && e.message) || e);
    }).then(function () { tourEtatEnCours = false; });
  }

  function rafraichirTaches(silencieux) {
    return appeler("freefall_tasks", {}, { silencieux: !!silencieux }).then(function (a) {
      if (a && a.statut === "fait") {
        var r = a.resultat || {};
        var liste = extraireListeTaches(r.donnees);
        if (liste) renderTaches(liste);
        else if (!silencieux) afficherResultat("freefall_tasks", a);
      }
      return a;
    });
  }

  /* ---------- navigation accueil / console ---------- */
  function ouvrirConsole() {
    el.accueil.hidden = true;
    el.live.hidden = false;
    if (el.raccourcis) el.raccourcis.hidden = true;
    chargerEtat();
    chargerEcran(true).catch(function () {});
  }

  function nouvelleTache() {
    el.live.hidden = true;
    el.accueil.hidden = false;
    if (el.raccourcis) el.raccourcis.hidden = !enLigne;
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) {}
    setTimeout(function () { try { el.objectif.focus(); } catch (e) {} }, 60);
  }

  function lancerTache(texteBrut) {
    var texte = String(texteBrut || "").trim();
    if (!texte) { toast("Dis-moi ce que Freefall doit faire."); return; }
    if (actionEnCours > 0) return;
    el.objectif.value = "";
    ouvrirConsole();
    var args = { text: texte };
    if (modeChoisi && MODES.indexOf(modeChoisi) >= 0) args.mode = modeChoisi;
    var provider = el.provider ? el.provider.value.trim() : "";
    var decideur = el.decideur ? el.decideur.value.trim() : "";
    if (provider) args.provider = provider;
    if (decideur) args.decider = decideur;
    if (!enLigne) toast("Agent Freefall hors ligne : la tâche partira dès qu'il sera lancé.");
    appeler("freefall_run_task", args, { silencieux: false }).then(function (a) {
      if (a && a.statut === "fait") {
        toast("Freefall a reçu la tâche.");
        var d = a.resultat && a.resultat.donnees;
        if (d && d.mode && MODES.indexOf(d.mode) >= 0 && etat && etat.infos) etat.infos.mode = d.mode;
        apresResultat("freefall_run_task", a);
        chargerEtat();
      }
    });
  }

  /* ---------- voix (micro du navigateur) ---------- */
  var Reco = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  var reco = null;
  function arreterReco() {
    var r = reco; reco = null;
    if (el.mic) el.mic.classList.remove("ecoute");
    if (!r) return;
    try { r.onresult = null; r.onend = null; r.onerror = null; r.stop(); } catch (e) {}
  }
  function basculerReco() {
    if (!Reco) { toast("Le micro n'est pas disponible ici : écris la consigne."); return; }
    if (reco) { arreterReco(); return; }
    var r;
    try { r = new Reco(); } catch (e) { toast("Micro indisponible", true); return; }
    reco = r;
    el.mic.classList.add("ecoute");
    r.lang = "fr-FR"; r.continuous = false; r.interimResults = true; r.maxAlternatives = 1;
    var envoye = false;
    r.onresult = function (ev) {
      var texte = "";
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        texte += (ev.results[i][0] && ev.results[i][0].transcript) || "";
      }
      texte = texte.trim();
      if (!texte) return;
      if (el.objectif && document.activeElement !== el.objectif) el.objectif.value = texte;
      if (ev.results[ev.results.length - 1].isFinal && !envoye) {
        envoye = true;
        arreterReco();
        if (el.objectif && !el.objectif.value.trim()) el.objectif.value = texte;
        lancerTache(el.objectif ? el.objectif.value : texte);
      }
    };
    r.onerror = function (ev) {
      var code = String((ev && ev.error) || "");
      arreterReco();
      if (code === "not-allowed" || code === "service-not-allowed") toast("Micro refusé : autorise le micro dans le navigateur.", true);
      else if (code !== "aborted" && code !== "no-speech") toast("Je n'ai pas bien entendu.", true);
    };
    r.onend = function () { if (reco === r) arreterReco(); };
    try { r.start(); } catch (e) { arreterReco(); toast("Micro indisponible", true); }
  }

  /* ---------- actions du tableau de bord ---------- */
  function surClic(id, fn) {
    var b = $(id);
    if (!b) return;
    b.addEventListener("click", function () {
      if (actionEnCours > 0) return;
      try { fn(); } catch (e) { toast(String((e && e.message) || e), true); }
    });
  }

  function brancher() {
    if (el.depart) el.depart.addEventListener("submit", function (ev) {
      ev.preventDefault();
      lancerTache(el.objectif ? el.objectif.value : "");
    });
    if (el.objectif) el.objectif.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); lancerTache(el.objectif.value); }
    });
    document.querySelectorAll(".ff-mode").forEach(function (b) {
      b.addEventListener("click", function () {
        modeChoisi = String(b.dataset.mode || "");
        document.querySelectorAll(".ff-mode").forEach(function (x) { x.classList.toggle("actif", x === b); });
      });
    });
    if (el.mic) el.mic.addEventListener("click", basculerReco);
    document.querySelectorAll("#ff-idees button").forEach(function (b) {
      b.addEventListener("click", function () {
        if (el.objectif) { el.objectif.value = b.textContent; el.objectif.focus(); }
      });
    });
    surClic("ff-verifier", function () {
      chargerEtat().then(function () { toast(enLigne ? "Agent Freefall en ligne." : "Agent Freefall toujours hors ligne."); });
    });
    surClic("ff-ouvrir", ouvrirConsole);
    surClic("ff-observer", function () {
      appeler("freefall_observe", {}, {}).then(function (a) {
        if (a && a.statut === "fait") chargerEcran(true).catch(function () {});
      });
    });
    surClic("ff-stop", function () {
      appeler("freefall_stop", {}, {}).then(function (a) { if (a && a.statut === "fait") toast("Freefall arrêté."); });
    });
    surClic("ff-diagnostic", function () { appeler("freefall_diagnostic", {}, {}); });
    surClic("ff-nouvelle", nouvelleTache);
    surClic("ff-rafraichir-taches", function () {
      rafraichirTaches(false).then(function (a) { if (a) toast("Tâches actualisées."); });
    });
    surClic("ff-statut", function () {
      var brut = el.statutId ? String(el.statutId.value).trim() : "";
      var id = Number(brut);
      if (brut === "" || !Number.isInteger(id) || id < 0) { toast("Entre le numéro numérique d'une tâche Freefall."); return; }
      appeler("freefall_task_status", { id: id }, {});
    });
    surClic("ff-agir", function () {
      var lignes = String(el.lignes ? el.lignes.value : "").split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
      if (!lignes.length) { toast("Écris au moins une commande (ex. : scroll 640 400 0 3)."); return; }
      appeler("freefall_act", { lines: lignes }, {}).then(function (a) {
        if (a && a.statut === "fait") { toast("Commandes envoyées au garde-fou Freefall."); chargerEtat(); }
      });
    });
    surClic("ff-decider", function () {
      var questions = [];
      var json = el.decJson ? el.decJson.value.trim() : "";
      if (json) {
        var liste;
        try { liste = JSON.parse(json); } catch (e) { toast("Questions JSON invalide : " + String((e && e.message) || e), true); return; }
        if (!Array.isArray(liste) || !liste.length) { toast("Questions JSON : une liste de 1 à 8 questions est attendue."); return; }
        questions = liste;
      } else {
        var nom = (el.decNom && el.decNom.value.trim()) || "q1";
        var kind = (el.decKind && el.decKind.value) || "predicate";
        var instructions = el.decInstructions ? el.decInstructions.value.trim() : "";
        if (!instructions) { toast("Écris la question à poser au modèle."); return; }
        var q = { name: nom, kind: kind, instructions: instructions };
        if (kind === "choice") {
          var options = String(el.decOptions ? el.decOptions.value : "").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
          if (!options.length) { toast("Ajoute des options séparées par des virgules."); return; }
          q.options = options;
        }
        if (kind === "score") {
          var n = Number(el.decLevels ? el.decLevels.value : 5);
          if (Number.isInteger(n) && n >= 2 && n <= 10) q.levels = n;
        }
        questions = [q];
      }
      appeler("freefall_decide", { questions: questions }, {});
    });
    surClic("ff-pointer", function () {
      var instruction = el.pointInstruction ? el.pointInstruction.value.trim() : "";
      if (!instruction) { toast("Dis ce que le pointeur doit viser."); return; }
      appeler("freefall_point", { instruction: instruction }, {});
    });
    surClic("ff-mode", function () {
      var mode = el.modeSelect ? el.modeSelect.value : "";
      if (MODES.indexOf(mode) < 0) return;
      appeler("freefall_set_mode", { mode: mode }, {}).then(function (a) {
        if (a && a.statut === "fait") {
          if (etat && etat.infos) etat.infos.mode = mode;
          majBadgeMode();
          toast("Mode Freefall : " + mode + ".");
        }
      });
    });
    surClic("ff-capacites", function () {
      appeler("freefall_capacites", {}, {}).then(function (a) {
        if (!a || a.statut !== "fait") return;
        var d = (a.resultat && a.resultat.donnees) || {};
        var outils = Array.isArray(d.outils) ? d.outils : [];
        if (el.infosMcp) el.infosMcp.textContent = outils.length + " outil(s) MCP exposé(s) par Freefall.";
        if (etat && etat.infos) etat.infos.outils = outils;
      });
    });
    surClic("ff-modeles", function () { appeler("freefall_modeles", {}, {}); });
  }

  function tourSuivi() {
    if (suiviEnCours || actionEnCours > 0 || document.hidden) return;
    if (!enLigne || !el.live || el.live.hidden) return;
    suiviEnCours = true;
    rafraichirTaches(true).then(function () {
      return appeler("freefall_observe", {}, { silencieux: true });
    }).catch(function () {}).then(function () { suiviEnCours = false; });
  }

  brancher();
  chargerEtat();
  setInterval(chargerEtat, 2000);
  setInterval(tourSuivi, 5000);
})();
