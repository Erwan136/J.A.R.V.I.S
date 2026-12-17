/* JARVIS Skydive — page de pilotage visuel du PC.
   Parle ou écris une tâche ; l'agent PC voit l'écran et agit. Cette page
   suit la session, montre l'écran, lit les phrases de JARVIS et demande la
   confirmation pour les actions sensibles. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var ACTIFS = { active: 1, confirme: 1, pause: 1 };

  var session = null;
  var vueSessionId = 0;
  var journalVus = 0;
  var premierRendu = true;
  var frameVersionVue = -1;
  var enLigne = false;
  var sonVoix = true;
  var vitesseChoisie = "normal";
  var requeteEtatEnCours = false;
  var masquerId = 0;
  var requeteFrameEnCours = false;
  var envoiEnCours = false;
  var minuterieToast = null;
  // Session terminée/arrêtée que Monsieur a masquée en touchant « Nouvelle tâche ».

  var el = {
    etat: $("sk-etat"), etatTexte: $("sk-etat-texte"), voix: $("sk-voix"),
    accueil: $("sk-accueil"), live: $("sk-live"), onboarding: $("sk-onboarding"),
    onboardEtat: $("sk-onboarding-etat"), verifier: $("sk-verifier"),
    depart: $("sk-depart"), objectif: $("sk-objectif"), idees: $("sk-idees"),
    ecran: $("sk-ecran"), image: $("sk-image"), voile: $("sk-voile-vide"),
    badge: $("sk-live-badge"), statutPc: $("sk-statut-pc"),
    legende: $("sk-legende"), legendeTexte: $("sk-legende-texte"),
    fil: $("sk-fil"), etapes: $("sk-etapes"),
    confirme: $("sk-confirme"), confirmeDis: $("sk-confirme-dis"), confirmeActions: $("sk-confirme-actions"),
    confirmer: $("sk-confirmer"), refuser: $("sk-refuser"),
    fin: $("sk-fin"), finTitre: $("sk-fin-titre"), finTexte: $("sk-fin-texte"), nouvelle: $("sk-nouvelle"),
    dire: $("sk-dire"), consigne: $("sk-consigne"), envoyer: $("sk-envoyer"),
    arreter: $("sk-arreter"), toast: $("sk-toast"),
    micAccueil: $("sk-mic-accueil"), micLive: $("sk-mic-live"),
  };

  function toast(texte, erreur) {
    if (!el.toast) return;
    el.toast.textContent = texte;
    el.toast.classList.toggle("erreur", !!erreur);
    el.toast.hidden = false;
    if (minuterieToast) clearTimeout(minuterieToast);
    minuterieToast = setTimeout(function () { el.toast.hidden = true; }, erreur ? 4200 : 2600);
  }

  /* ---------- appels serveur ---------- */
  function appel(corps) {
    return fetch("/skydive", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps || {}),
      cache: "no-store",
    }).then(function (r) {
      if (r.status === 401) {
        try { location.href = "/connexion?suite=" + encodeURIComponent("/skydive"); } catch (e) {}
        throw new Error("mot de passe requis");
      }
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok || d.erreur) throw new Error(d.erreur || ("erreur " + r.status));
        return d;
      });
    });
  }

  /* ---------- voix ---------- */
  function direVoix(texte) {
    var t = String(texte || "").trim();
    if (!t || !sonVoix) return;
    try {
      if (!window.speechSynthesis || typeof SpeechSynthesisUtterance !== "function") return;
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(t);
      u.lang = "fr-FR";
      u.rate = 1.04;
      u.pitch = 1;
      window.speechSynthesis.speak(u);
    } catch (e) { /* voix navigateur indisponible */ }
  }

  var Reco = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  var reco = null;
  var recoBouton = null;
  var recoCible = null;
  var recoFinal = "";

  function arreterReco() {
    var r = reco;
    reco = null;
    if (recoBouton) recoBouton.classList.remove("ecoute");
    recoBouton = null;
    recoCible = null;
    if (!r) return;
    try { r.onresult = null; r.onend = null; r.onerror = null; r.stop(); } catch (e) {}
  }

  function basculerReco(bouton, champ, surTexte) {
    if (!Reco) { toast("Le micro n'est pas disponible sur cet appareil : écris la consigne."); return; }
    if (reco) {
      var meme = recoBouton === bouton;
      arreterReco();
      if (meme) return;
    }
    var r;
    try { r = new Reco(); } catch (e) { toast("Micro indisponible"); return; }
    reco = r;
    recoBouton = bouton;
    recoCible = surTexte;
    recoFinal = "";
    bouton.classList.add("ecoute");
    r.lang = "fr-FR";
    r.continuous = false;
    r.interimResults = true;
    r.maxAlternatives = 1;
    var dejaEnvoye = false;
    r.onresult = function (ev) {
      var texte = "";
      var final = false;
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        texte += (ev.results[i][0] && ev.results[i][0].transcript) || "";
        if (ev.results[i].isFinal) final = true;
      }
      texte = texte.trim();
      if (!texte) return;
      if (champ) champ.value = texte;
      if (final && !dejaEnvoye) {
        dejaEnvoye = true;
        recoFinal = texte;
        var cb = surTexte;
        arreterReco();
        if (typeof cb === "function") cb(recoFinal);
      }
    };
    r.onerror = function (ev) {
      var code = String((ev && ev.error) || "");
      arreterReco();
      if (code === "not-allowed" || code === "service-not-allowed") toast("Micro refusé : autorise le micro dans le navigateur.", true);
      else if (code !== "aborted" && code !== "no-speech") toast("Je n'ai pas bien entendu.", true);
    };
    r.onend = function () {
      if (reco === r) {
        reco = null;
        if (recoBouton) recoBouton.classList.remove("ecoute");
        recoBouton = null;
      }
    };
    try { r.start(); } catch (e) {
      arreterReco();
      toast("Micro indisponible");
    }
  }

  /* ---------- affichage ---------- */
  function heureCourte(iso) {
    var d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) return "";
    try {
      return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(d);
    } catch (e) { return ""; }
  }

  function majEtat() {
    if (!el.etat) return;
    var statut = session && ACTIFS[session.statut] ? session.statut : "";
    var travail = statut === "active" && enLigne;
    var etat = !enLigne ? "off" : (travail ? "travail" : "on");
    el.etat.dataset.etat = etat;
    var dire = !enLigne ? "Agent PC hors ligne" : (travail ? "Skydive travaille" : "Agent en ligne");
    el.etatTexte.textContent = dire;
    if (el.onboardEtat) {
      el.onboardEtat.textContent = enLigne ? "Agent en ligne" : "Agent PC hors ligne";
    }
  }

  function decrireAction(a) {
    if (!a || typeof a !== "object") return "Action";
    var t = String(a.type || "");
    if (t === "clic") {
      if (a.bouton === "double") return "Double-cliquer à l'écran (" + a.x + " / " + a.y + ")";
      if (a.bouton === "droit") return "Clic droit à l'écran (" + a.x + " / " + a.y + ")";
      return "Cliquer à l'écran (" + a.x + " / " + a.y + ")";
    }
    if (t === "glisser") return "Glisser un élément de (" + a.x1 + " / " + a.y1 + ") vers (" + a.x2 + " / " + a.y2 + ")";
    if (t === "defiler") return "Défiler vers le " + a.sens + " (" + a.quantite + " crans)";
    if (t === "taper") {
      var tx = String(a.texte || "");
      return "Taper « " + (tx.length > 90 ? tx.slice(0, 90) + "…" : tx) + " »";
    }
    if (t === "touche") return "Appuyer sur la touche " + a.nom;
    if (t === "raccourci") return "Raccourci " + a.nom;
    if (t === "ouvrir") return "Ouvrir " + (a.quoi === "url" ? "l'adresse " + a.cible : (a.quoi === "dossier" ? "le dossier " + a.cible : "l'application " + a.cible));
    if (t === "attendre") return "Attendre " + Math.round((Number(a.ms) || 0) / 100) / 10 + " s";
    if (t === "annoter") return "Afficher une annotation sur l'écran";
    return t || "Action";
  }

  function ajouterMessage(m) {
    if (!m || !m.texte) return;
    var qui = m.qui === "moi" ? "moi" : (m.qui === "jarvis" ? "jarvis" : "systeme");
    var bloc = document.createElement("div");
    bloc.className = "sk-msg sk-msg-" + qui;
    var tete = document.createElement("small");
    tete.textContent = (qui === "moi" ? "Moi" : (qui === "jarvis" ? "JARVIS" : "Info")) + (m.t ? " · " + m.t : "");
    var p = document.createElement("p");
    p.textContent = m.texte;
    bloc.appendChild(tete);
    bloc.appendChild(p);
    el.fil.appendChild(bloc);
    while (el.fil.children.length > 80) el.fil.removeChild(el.fil.firstChild);
    el.fil.scrollTop = el.fil.scrollHeight;
  }

  function derniereParole() {
    if (!session) return "";
    var j = session.journal || [];
    for (var i = j.length - 1; i >= 0; i--) {
      if (j[i] && j[i].qui === "jarvis" && j[i].texte) return j[i].texte;
      if (j[i] && j[i].qui === "moi") break;
    }
    return session.dis || "";
  }

  function majLegende() {
    var texte = "";
    if (session) {
      if (session.statut === "pause" && session.question) texte = session.question;
      else if (session.statut === "confirme" && session.dis) texte = session.dis;
      else if (session.dis) texte = session.dis;
      if (!texte) texte = derniereParole();
    }
    if (texte) {
      el.legende.hidden = false;
      el.legendeTexte.textContent = texte;
    } else {
      el.legende.hidden = true;
      el.legendeTexte.textContent = "";
    }
  }

  function majVitesse() {
    var v = session && session.vitesse ? session.vitesse : vitesseChoisie;
    var boutons = document.querySelectorAll("[data-vitesse]");
    for (var i = 0; i < boutons.length; i++) {
      boutons[i].classList.toggle("actif", boutons[i].dataset.vitesse === v);
    }
  }

  function majConfirmation() {
    var montre = !!(session && session.statut === "confirme" && Array.isArray(session.actions) && session.actions.length);
    el.confirme.hidden = !montre;
    if (!montre) return;
    el.confirmeDis.textContent = session.dis || "Je m'apprête à faire une action sensible.";
    el.confirmeActions.textContent = "";
    session.actions.forEach(function (a) {
      var li = document.createElement("li");
      li.textContent = decrireAction(a);
      el.confirmeActions.appendChild(li);
    });
  }

  function majFin() {
    var fini = !!(session && (session.statut === "termine" || session.statut === "arrete"));
    el.fin.hidden = !fini;
    if (!fini) return;
    el.finTitre.textContent = session.statut === "termine" ? "Skydive a terminé" : "Skydive est arrêté";
    var texte = session.statut === "termine" ? (session.dis || "C'est fait.") : (session.dis || "Arrêté.");
    el.finTexte.textContent = texte;
  }

  function majStatutPc() {
    if (!session) return;
    el.ecran.dataset.statut = session.statut || "active";
    var st = session.statut;
    var dire;
    if (st === "active") {
      dire = !enLigne ? "Agent PC hors ligne — en attente de son lancement" : ("Skydive agit · étape " + (session.etapes || 0));
    } else if (st === "confirme") dire = "J'attends ta confirmation";
    else if (st === "pause") dire = "JARVIS attend ta réponse";
    else if (st === "termine") dire = "Terminé";
    else dire = "Arrêté";
    el.statutPc.textContent = dire;
    el.badge.lastChild.textContent = st === "active" ? "EN DIRECT" : (st === "confirme" ? "EN ATTENTE" : (st === "pause" ? "EN PAUSE" : "TERMINÉ"));
    el.etapes.textContent = session.etapes ? (session.etapes + (session.etapes > 1 ? " étapes" : " étape")) : "";
  }

  function chargerFrame() {
    if (!session || requeteFrameEnCours) return;
    if (typeof session.frame_version !== "number") return;
    if (session.frame_version === frameVersionVue) return;
    if (!session.frame_version) return;
    if (!(ACTIFS[session.statut] || session.statut === "termine")) return;
    requeteFrameEnCours = true;
    var idDemande = session.id;
    var versionDemandee = session.frame_version;
    appel({ op: "frame", id: idDemande }).then(function (d) {
      if (!session || session.id !== idDemande) return;
      if (d && d.frame) {
        el.image.src = "data:image/jpeg;base64," + d.frame;
        el.voile.hidden = true;
      }
      frameVersionVue = versionDemandee;
    }).catch(function () { /* nouvel essai au prochain tour */ }).then(function () {
      requeteFrameEnCours = false;
    });
  }

  function appliquer(d) {
    if (!d) return;
    enLigne = !!d.agent_en_ligne;
    var nouvelle = d.session || null;
    if (nouvelle && masquerId && nouvelle.id === masquerId && (nouvelle.statut === "termine" || nouvelle.statut === "arrete")) nouvelle = null;
    if (nouvelle && masquerId && nouvelle.id !== masquerId) masquerId = 0;
    if (!nouvelle) {
      if (session) {
        session = null;
        vueSessionId = 0;
        journalVus = 0;
        premierRendu = true;
        frameVersionVue = -1;
        el.fil.textContent = "";
        el.image.removeAttribute("src");
        el.voile.hidden = false;
      }
      el.accueil.hidden = false;
      el.live.hidden = true;
      el.onboarding.hidden = enLigne;
      majEtat();
      return;
    }
    if (nouvelle.id !== vueSessionId) {
      vueSessionId = nouvelle.id;
      journalVus = 0;
      premierRendu = true;
      frameVersionVue = -1;
      el.fil.textContent = "";
      el.image.removeAttribute("src");
      el.voile.hidden = false;
    }
    session = nouvelle;
    if (ACTIFS[session.statut] || session.statut === "termine" || session.statut === "arrete") {
      el.accueil.hidden = true;
      el.live.hidden = false;
    } else {
      el.accueil.hidden = false;
      el.live.hidden = true;
    }
    // Journal : on n'affiche et ne lit que les nouveaux messages.
    var journal = Array.isArray(session.journal) ? session.journal : [];
    var nouveaux = [];
    for (var i = journalVus; i < journal.length; i++) nouveaux.push(journal[i]);
    journalVus = journal.length;
    nouveaux.forEach(function (m) {
      ajouterMessage(m);
      if (!premierRendu && m && m.qui === "jarvis" && m.texte) direVoix(m.texte);
    });
    premierRendu = false;
    majEtat();
    majLegende();
    majVitesse();
    majConfirmation();
    majFin();
    majStatutPc();
    chargerFrame();
  }

  /* ---------- boucle ---------- */
  function tour() {
    if (requeteEtatEnCours || document.hidden) return;
    requeteEtatEnCours = true;
    appel({ op: "etat" }).then(appliquer).catch(function () { /* on retente */ }).then(function () {
      requeteEtatEnCours = false;
    });
  }
  tour();
  setInterval(tour, 1000);

  /* ---------- actions ---------- */
  function lancerObjectif(brut) {
    var texte = String(brut || "").trim();
    if (!texte) { toast("Dis-moi ce que je dois faire sur ton PC."); return; }
    if (envoiEnCours) return;
    envoiEnCours = true;
    var bouton = el.depart.querySelector(".sk-lancer");
    if (bouton) bouton.disabled = true;
    masquerId = 0;
    appel({ op: "demarrer", objectif: texte, vitesse: vitesseChoisie }).then(function (d) {
      if (el.objectif) el.objectif.value = "";
      var ses = d.session || null;
      if (ses) { vueSessionId = -1; }
      appliquer({ agent_en_ligne: typeof d.agent_en_ligne === "boolean" ? d.agent_en_ligne : enLigne, session: ses });
      if (!d.agent_en_ligne) toast("Agent Skydive hors ligne : la tâche démarrera dès qu'il sera lancé.");
    }).catch(function (e) {
      toast(String((e && e.message) || e), true);
    }).then(function () {
      envoiEnCours = false;
      if (bouton) bouton.disabled = false;
    });
  }

  function envoyerConsigne(brut) {
    var texte = String(brut || "").trim();
    if (!texte) return;
    if (envoiEnCours) return;
    envoiEnCours = true;
    appel({ op: "dire", texte: texte }).then(function (d) {
      if (el.consigne) el.consigne.value = "";
      if (d && d.session) {
        if (d.session.id !== vueSessionId) { vueSessionId = -1; }
        appliquer({ agent_en_ligne: enLigne, session: d.session });
      }
    }).catch(function (e) {
      toast(String((e && e.message) || e), true);
    }).then(function () { envoiEnCours = false; });
  }

  function repondreConfirmation(op) {
    if (envoiEnCours) return;
    envoiEnCours = true;
    appel({ op: op }).then(function (d) {
      if (d && d.session) appliquer({ agent_en_ligne: enLigne, session: d.session });
      if (op === "confirmer") toast(d && d.trop_tard ? "L'écran a changé : JARVIS revérifie avant d'agir." : "C'est confirmé, JARVIS y va.");
      else toast("D'accord, il ne le fait pas.");
    }).catch(function (e) {
      toast(String((e && e.message) || e), true);
    }).then(function () { envoiEnCours = false; });
  }

  function arreter() {
    appel({ op: "stop" }).then(function (d) {
      if (d && d.session) appliquer({ agent_en_ligne: enLigne, session: d.session });
      else appliquer({ agent_en_ligne: enLigne, session: null });
      toast("Skydive arrêté.");
    }).catch(function (e) { toast(String((e && e.message) || e), true); });
  }

  function nouvelleTache() {
    if (session) masquerId = session.id;
    session = null;
    vueSessionId = 0;
    journalVus = 0;
    premierRendu = true;
    frameVersionVue = -1;
    el.fil.textContent = "";
    el.image.removeAttribute("src");
    el.voile.hidden = false;
    el.accueil.hidden = false;
    el.live.hidden = true;
    try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {}
    majEtat();
    setTimeout(function () { try { el.objectif.focus(); } catch (e) {} }, 80);
  }

  function majVitesseLimite(valeur) {
    if (valeur !== "lent" && valeur !== "normal" && valeur !== "rapide") return;
    vitesseChoisie = valeur;
    if (session && ACTIFS[session.statut]) {
      appel({ op: "vitesse", valeur: valeur }).catch(function () { /* pas bloquant */ });
      session.vitesse = valeur;
    }
    majVitesse();
  }

  /* ---------- evenements ---------- */
  el.depart.addEventListener("submit", function (e) {
    e.preventDefault();
    lancerObjectif(el.objectif.value);
  });
  el.objectif.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      lancerObjectif(el.objectif.value);
    }
  });
  el.objectif.addEventListener("input", function () {
    el.objectif.style.height = "auto";
    el.objectif.style.height = Math.min(180, Math.max(58, el.objectif.scrollHeight)) + "px";
  });
  el.idees.addEventListener("click", function (e) {
    var b = e.target && e.target.closest ? e.target.closest("button") : null;
    if (!b) return;
    el.objectif.value = b.textContent || "";
    lancerObjectif(el.objectif.value);
  });
  el.dire.addEventListener("submit", function (e) {
    e.preventDefault();
    envoyerConsigne(el.consigne.value);
  });
  el.confirmer.addEventListener("click", function () { repondreConfirmation("confirmer"); });
  el.refuser.addEventListener("click", function () { repondreConfirmation("refuser"); });
  el.arreter.addEventListener("click", arreter);
  el.nouvelle.addEventListener("click", nouvelleTache);
  el.verifier.addEventListener("click", function () {
    appel({ op: "etat" }).then(function (d) {
      appliquer(d);
      toast(d && d.agent_en_ligne ? "Agent Skydive en ligne." : "Toujours hors ligne : lance Skydive-PC.cmd sur le PC.");
    }).catch(function () { toast("Serveur indisponible.", true); });
  });
  el.voix.addEventListener("click", function () {
    sonVoix = !sonVoix;
    el.voix.setAttribute("aria-pressed", sonVoix ? "true" : "false");
    if (!sonVoix) { try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {} }
  });
  var boutonsVitesse = document.querySelectorAll("[data-vitesse]");
  for (var i = 0; i < boutonsVitesse.length; i++) {
    boutonsVitesse[i].addEventListener("click", function () { majVitesseLimite(this.dataset.vitesse); });
  }
  el.micAccueil.addEventListener("click", function () {
    basculerReco(el.micAccueil, el.objectif, function (texte) { lancerObjectif(texte); });
  });
  el.micLive.addEventListener("click", function () {
    basculerReco(el.micLive, el.consigne, function (texte) { envoyerConsigne(texte); });
  });
  if (!Reco) {
    el.micAccueil.title = "Micro indisponible : écris ta demande";
    el.micLive.title = "Micro indisponible : écris ta consigne";
  }
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) tour();
  });
  majVitesse();
})();
