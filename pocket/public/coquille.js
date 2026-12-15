/* ===== Coquille JARVIS : barre latérale, conversations, projets, connecteurs ===== */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const CLE_LATERAL = "jarvis_lateral";

  const ICONES = {
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    plusPetit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 6v12M6 12h12"/></svg>',
    points: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6Z"/><path d="M14 3v5h4"/></svg>',
    corbeille: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>',
    globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.3 3.8 5.2 3.8 8.5S14.5 18.2 12 20.5C9.5 18.2 8.2 15.3 8.2 12S9.5 5.8 12 3.5Z"/></svg>',
    idees: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 1 3.5 10.9c-.6.4-1 1-1 1.7V16H9.5v-.4c0-.7-.4-1.3-1-1.7A6 6 0 0 1 12 3Z"/></svg>',
    etoile: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5c.5 4.7 2.8 7 7.5 7.5-4.7.5-7 2.8-7.5 7.5-.5-4.7-2.8-7-7.5-7.5 4.7-.5 7-2.8 7.5-7.5Z"/></svg>',
    retour: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
    crayon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16Z"/><path d="M13.5 6.5l4 4"/></svg>',
    bouclier: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 3 5 6v6c0 4.2 2.9 7.6 7 9 4.1-1.4 7-4.8 7-9V6Z"/></svg>',
  };

  let chats = [];
  let projets = [];
  let missions = [];
  let chatOuvert = "principal";
  let projetOuvert = 0;
  let rapportOuvert = "";
  let rapportTitre = "";
  let vue = "chat";
  let vueAvantRapport = "chat";

  function api(chemin, options) {
    const opt = Object.assign({ cache: "no-store" }, options || {});
    if (opt.body && typeof opt.body !== "string") {
      opt.headers = Object.assign({ "Content-Type": "application/json" }, opt.headers || {});
      opt.body = JSON.stringify(opt.body);
    }
    return fetch(chemin, opt).then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) {
        // Session expirée : on repasse par l'écran d'accès au lieu de laisser
        // chaque bouton échouer en silence.
        try { location.reload(); } catch (e) { /* page en cours de fermeture */ }
      }
      if (!r.ok) throw new Error(d.erreur || ("erreur " + r.status));
      return d;
    });
  }

  function toast(texte) {
    const deja = document.querySelector(".lat-toast");
    if (deja) deja.remove();
    const d = document.createElement("div");
    d.className = "lat-toast";
    d.textContent = texte;
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 3200);
  }

  /* ---------- vue ---------- */
  const CONTENEURS = {
    chat: "vue-chat", projet: "vue-projet", connecteurs: "vue-connecteurs",
    reglages: "vue-reglages", espace: "vue-espace", agents: "vue-agents", atelier: "vue-atelier",
    rapport: "vue-rapport",
  };
  const LIEN_ACTIF = {
    reglages: "lat-reglages", espace: "lat-espace", atelier: "lat-atelier",
  };

  function montrerVue(nom) {
    if (nom !== "espace" && location.hash === "#espace") history.replaceState(null, "", location.pathname + location.search);
    // On retient d'où l'on vient pour que « Retour » ramène au bon endroit.
    if (nom === "rapport" && vue !== "rapport") vueAvantRapport = vue;
    vue = nom;
    Object.keys(CONTENEURS).forEach((cle) => {
      const el = $(CONTENEURS[cle]);
      if (el) el.hidden = cle !== nom;
    });
    document.querySelectorAll(".lat-lien").forEach((b) => b.classList.remove("actif"));
    const lien = LIEN_ACTIF[nom] ? $(LIEN_ACTIF[nom]) : null;
    if (lien) lien.classList.add("actif");
    if (nom === "projet") window.jarvis.definirProjet(projetOuvert);
    else if (nom === "chat") {
      const c = chats.find((x) => x.id === chatOuvert);
      window.jarvis.definirProjet(c && c.projet_id ? c.projet_id : 0);
    } else window.jarvis.definirProjet(0);
    majTitre();
    if (nom !== "rapport" && missions.length) rendreMissions();
    if (window.bureauVue) window.bureauVue(nom);
    if (nom !== "chat" && window.innerWidth <= 760) fermerLateral();
  }

  function majTitre() {
    if (vue === "rapport") { window.jarvis.titre(rapportTitre || "Compte rendu"); return; }
    if (vue === "projet") {
      const p = projets.find((x) => Number(x.id) === Number(projetOuvert));
      window.jarvis.titre(p ? p.titre : "Projet");
      return;
    }
    if (vue === "connecteurs") { window.jarvis.titre("Connecteurs"); return; }
    if (vue === "reglages") { window.jarvis.titre("Réglages"); return; }
    if (vue === "espace") { window.jarvis.titre("Mon espace"); return; }
    if (vue === "agents") { window.jarvis.titre("Agents"); return; }
    if (vue === "atelier") { window.jarvis.titre("Atelier"); return; }
    const c = chats.find((x) => x.id === chatOuvert);
    window.jarvis.titre(c ? c.titre : "Nouvelle conversation");
  }

  /* ---------- latéral ---------- */
  // La fermeture automatique sur téléphone ne doit pas masquer le menu sur
  // ordinateur la fois suivante : seul le bouton de fermeture s'en souvient.
  function fermerLateral(persister) {
    document.body.classList.add("lat-fermee");
    if (persister) { try { localStorage.setItem(CLE_LATERAL, "ferme"); } catch (e) {} }
  }
  function ouvrirLateral() {
    document.body.classList.remove("lat-fermee");
    try { localStorage.setItem(CLE_LATERAL, "ouvert"); } catch (e) {}
  }

  function jourDe(iso) {
    if (!iso) return "Plus ancien";
    const d = new Date(iso);
    if (isNaN(d)) return "Plus ancien";
    const a = new Date();
    const minuit = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const jours = Math.round((minuit(a) - minuit(d)) / 86400000);
    if (jours <= 0) return "Aujourd’hui";
    if (jours === 1) return "Hier";
    if (jours <= 7) return "7 derniers jours";
    if (jours <= 30) return "30 derniers jours";
    return "Plus ancien";
  }

  function jourCourt(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d)) return "";
    return d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  }

  function rendreChats() {
    const liste = $("lat-chats-liste");
    if (!liste) return;
    const q = ($("lat-recherche").value || "").trim().toLowerCase();
    const visibles = chats.filter((c) => {
      if (c.projet_id) return false;
      if (!q) return true;
      return (c.titre + " " + (c.extrait || "")).toLowerCase().includes(q);
    });
    if (!visibles.length) {
      liste.innerHTML = '<div class="lat-vide">' + (q ? "Aucune conversation." : "Vos conversations apparaîtront ici.") + "</div>";
      return;
    }
    const groupes = new Map();
    for (const c of visibles) {
      const g = jourDe(c.maj);
      if (!groupes.has(g)) groupes.set(g, []);
      groupes.get(g).push(c);
    }
    let html = "";
    for (const [g, items] of groupes) {
      html += '<div class="lat-groupe">' + esc(g) + "</div>";
      for (const c of items) {
        html += '<div class="lat-item' + (c.id === chatOuvert && vue === "chat" ? " actif" : "") + '" data-chat="' + esc(c.id) + '">'
          + '<button class="lat-nom" type="button" title="' + esc(c.titre) + '">' + esc(c.titre) + "</button>"
          + '<button class="lat-plus lat-menu" type="button" data-menu="' + esc(c.id) + '" title="Renommer ou supprimer">' + ICONES.points + "</button>"
          + "</div>";
      }
    }
    liste.innerHTML = html;
  }

  function rendreProjets() {
    const liste = $("lat-projets-liste");
    if (!liste) return;
    if (!projets.length) {
      liste.innerHTML = '<div class="lat-vide">Créez un projet pour rassembler vos documents.</div>';
      return;
    }
    liste.innerHTML = projets.map((p) =>
      '<div class="lat-item' + (vue === "projet" && Number(p.id) === Number(projetOuvert) ? " actif" : "") + '" data-projet="' + esc(p.id) + '">'
      + '<button class="lat-nom" type="button" title="' + esc(p.titre) + '">' + esc(p.titre) + "</button>"
      + "</div>").join("");
  }

  function rendreMissions() {
    const liste = $("lat-missions-liste");
    if (!liste) return;
    if (!missions.length) {
      liste.innerHTML = '<div class="lat-vide">Aucune mission. Le + en lance une.</div>';
      return;
    }
    const tri = missions.slice().sort((a, b) => (b.statut === "fini" ? 1 : 0) - (a.statut === "fini" ? 1 : 0));
    liste.innerHTML = tri.map((m) => {
      const fini = m.statut === "fini";
      const etat = fini ? '<small class="ok">' + esc(jourCourt(m.maj || m.cree)) + " · compte rendu</small>"
        : m.erreur ? '<small class="ko">arrêtée</small>'
        : '<small>en cours · ' + Math.max(5, Math.min(99, Number(m.progression) || 0)) + " %</small>";
      return '<button class="lat-mission' + (String(m.id) === rapportOuvert && vue === "rapport" ? " actif" : "") + '" type="button" data-rapport="' + esc(m.id) + '" title="Ouvrir le compte rendu">'
        + '<span class="lat-mission-but">' + esc(m.but || "mission") + "</span>" + etat + "</button>";
    }).join("");
  }

  async function chargerMissions() {
    try {
      const d = await api("/agents");
      missions = d.missions || [];
      rendreMissions();
    } catch (e) { /* le reste du menu reste utilisable */ }
  }

  async function ouvrirRapport(id) {
    try {
      const d = await api("/agents?id=" + encodeURIComponent(id));
      if (!d.mission) throw new Error("mission introuvable");
      rapportOuvert = String(d.mission.id || id);
      rapportTitre = d.mission.but || "Compte rendu";
      if (window.bureauRapport) window.bureauRapport(d.mission);
      montrerVue("rapport");
      rendreMissions();
    } catch (e) {
      toast("Compte rendu indisponible : " + e.message);
    }
  }

  async function chargerChats() {
    try {
      const d = await api("/chats");
      chats = d.chats || [];
      rendreChats();
      majTitre();
    } catch (e) { /* la conversation reste utilisable */ }
  }

  async function chargerProjets() {
    try {
      const d = await api("/projets");
      projets = d.projets || [];
      rendreProjets();
      if (vue === "projet" && projetOuvert) dessinerProjet();
    } catch (e) { /* silencieux */ }
  }

  /* ---------- conversations ---------- */
  async function ouvrirChat(id, titre) {
    id = String(id || "principal");
    let messages = [];
    let secours = false;
    try {
      const d = await api("/chats/messages?id=" + encodeURIComponent(id));
      messages = d.messages || [];
      if (d.chat && d.chat.titre) titre = d.chat.titre;
    } catch (e) {
      toast("Conversation indisponible");
      // Une conversation supprimée ailleurs ne garde pas le chat ouvert dans le
      // vide : on revient sur la conversation principale.
      if (id !== "principal") return ouvrirChat("principal");
      secours = true;
    }
    chatOuvert = id;
    window.jarvis.definirChat(id);
    const c = chats.find((x) => x.id === id);
    window.jarvis.definirProjet(c && c.projet_id ? c.projet_id : 0);
    if (secours) {
      // Le repli charge déjà l'historique : le charger avec une liste vide
      // juste après l'effaçait aussitôt.
      if (window.jarvis.historique) { try { await window.jarvis.historique(); } catch (err) {} }
    } else {
      window.jarvis.charger(messages.map((m) => ({
        qui: m.role === "user" ? "moi" : "lui",
        texte: m.texte,
        iso: m.cree,
      })));
    }
    if (vue !== "chat") montrerVue("chat");
    window.jarvis.titre(titre || (c && c.titre) || "Nouvelle conversation");
    chatOuvert = id;
    rendreChats();
    if (window.innerWidth <= 760) fermerLateral();
    const champ = $("champ");
    if (champ && window.innerWidth > 760 && window.matchMedia("(pointer: fine)").matches) setTimeout(() => champ.focus(), 120);
  }

  async function nouveauChat(projetId) {
    const pid = Number(projetId) || 0;
    try {
      const d = await api("/chats", { method: "POST", body: { projet_id: pid || undefined } });
      const id = d.chat.id;
      chatOuvert = id;
      window.jarvis.definirChat(id);
      window.jarvis.vider();
      montrerVue("chat");
      window.jarvis.definirProjet(pid);
      window.jarvis.titre("Nouvelle conversation");
      if (pid) {
        const p = projets.find((x) => Number(x.id) === pid);
        window.jarvis.titre("Nouvelle conversation · " + (p ? p.titre : "Projet"));
      }
      rendreChats();
      if (window.innerWidth <= 760) fermerLateral();
      const champ = $("champ");
      if (champ) setTimeout(() => champ.focus(), 120);
    } catch (e) {
      chatOuvert = "principal";
      window.jarvis.definirChat("principal");
      window.jarvis.definirProjet(0);
      window.jarvis.vider();
      montrerVue("chat");
      window.jarvis.titre("Nouvelle conversation");
      toast("Impossible de créer la conversation : " + e.message);
    }
  }

  function menuChat(ancre, id) {
    document.querySelectorAll(".menu-flottant").forEach((m) => m.remove());
    const c = chats.find((x) => x.id === id);
    if (!c) return;
    const m = document.createElement("div");
    m.className = "menu-flottant";
    m.innerHTML = '<button type="button" data-acte="renommer">Renommer</button><button type="button" class="danger" data-acte="supprimer">Supprimer</button>';
    document.body.appendChild(m);
    const r = ancre.getBoundingClientRect();
    m.style.top = Math.min(window.innerHeight - 90, r.bottom + 4) + "px";
    m.style.left = Math.max(8, Math.min(window.innerWidth - 170, r.right - 150)) + "px";
    m.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-acte]");
      if (!b) return;
      m.remove();
      if (b.dataset.acte === "renommer") {
        const t = window.prompt("Nom de la conversation", c.titre);
        if (!t || !t.trim()) return;
        try { await api("/chats", { method: "PATCH", body: { id, titre: t.trim() } }); }
        catch (err) { toast("Renommage impossible"); return; }
        await chargerChats();
        if (chatOuvert === id) window.jarvis.titre(t.trim());
      } else {
        const message = id === "principal"
          ? "Supprimer la conversation principale effacera tout l’historique de JARVIS sur tes appareils. Continuer ?"
          : "Supprimer cette conversation ?";
        if (!window.confirm(message)) return;
        try { await api("/chats?id=" + encodeURIComponent(id), { method: "DELETE" }); }
        catch (err) { toast("Suppression impossible"); return; }
        if (chatOuvert === id) await ouvrirChat("principal");
        await chargerChats();
      }
    });
    setTimeout(() => document.addEventListener("click", function fermer(ev) {
      if (!m.contains(ev.target)) { m.remove(); document.removeEventListener("click", fermer); }
    }), 0);
  }

  /* ---------- projets ---------- */
  function formaterTaille(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " car.";
    return (n / 1024).toFixed(n < 10240 ? 1 : 0) + " ko";
  }

  async function dessinerProjet() {
    const zone = $("vue-projet");
    const p = projets.find((x) => Number(x.id) === Number(projetOuvert));
    if (!p) { montrerVue("chat"); return; }
    const docs = p.docs || [];
    const mesChats = chats.filter((c) => Number(c.projet_id) === Number(p.id));
    const docsHtml = docs.length
      ? docs.map((d) => '<div class="doc-ligne"><span class="doc-ico">' + ICONES.doc + "</span>"
        + '<span class="doc-nom" data-doc="' + esc(d.id) + '" title="Ouvrir">' + esc(d.nom) + "<small>" + formaterTaille(d.taille) + "</small></span>"
        + '<button type="button" data-suppr-doc="' + esc(d.id) + '" title="Retirer">' + ICONES.corbeille + "</button></div>").join("")
      : '<div class="projet-vide">Aucun document. Ajoutez un fichier texte (.txt, .md, .csv, .json…) ou collez du texte : JARVIS s’appuiera dessus dans chaque conversation du projet.</div>';
    const chatsHtml = mesChats.length
      ? mesChats.map((c) => '<div class="projet-chat"><a href="#" data-chat-projet="' + esc(c.id) + '">' + esc(c.titre) + "</a><span>" + esc(jourDe(c.maj)) + "</span></div>").join("")
      : '<div class="projet-vide">Aucune conversation dans ce projet.</div>';

    zone.innerHTML = '<div class="projet-largeur">'
      + '<div class="projet-haut"><div><h1>' + esc(p.titre) + "</h1><p>" + esc(p.description || "Documents, instructions et conversations réunis ici.") + "</p></div>"
      + '<div class="projet-actions"><button class="projet-bouton" type="button" id="projet-retour">' + ICONES.retour + "Retour</button>"
      + '<button class="projet-bouton" type="button" id="projet-renommer">' + ICONES.crayon + "Renommer</button>"
      + '<button class="projet-bouton" type="button" id="projet-supprimer">' + ICONES.corbeille + "</button></div></div>"
      + '<div class="projet-grille"><section class="projet-carte"><h2>Connaissances du projet</h2><p class="projet-sous">JARVIS s’appuie sur ces documents à chaque question posée dans ce projet (18 000 caractères au total).</p>'
      + docsHtml
      + '<div class="projet-ajout"><label class="projet-bouton" for="projet-fichier">' + ICONES.plus + " Ajouter un fichier</label>"
      + '<input id="projet-fichier" type="file" accept=".txt,.md,.markdown,.csv,.json,.html,.htm,.xml,.yml,.yaml,.js,.ts,.py,.sql,.log,.css" multiple hidden />'
      + '<input id="projet-nom-doc" type="text" placeholder="Nom du document collé" />'
      + '<textarea id="projet-texte-doc" placeholder="Ou collez ici le texte du document (PDF : copiez le texte)…"></textarea>'
      + '<button class="projet-bouton" type="button" id="projet-ajouter-texte">' + ICONES.plus + " Ajouter ce texte</button></div>"
      + '</section><section class="projet-carte"><h2>Instructions</h2><p class="projet-sous">Donnez à JARVIS le contexte et le ton attendus dans ce projet.</p>'
      + '<textarea class="projet-instructions" id="projet-instructions" placeholder="Ex. : réponds en français, cite les documents, style simple et direct…">' + esc(p.instructions || "") + "</textarea>"
      + '<div class="projet-ajout"><button class="projet-bouton" type="button" id="projet-enregistrer-instructions">Enregistrer</button></div>'
      + '<h2 style="margin-top:20px">Conversations</h2><p class="projet-sous">Reprenez un échange ou lancez-en un nouveau.</p>'
      + chatsHtml
      + '<div class="projet-ajout"><button class="projet-bouton principal" type="button" id="projet-nouveau-chat">' + ICONES.plus + " Nouvelle conversation</button></div>"
      + "</section></div></div>";
    window.jarvis.titre(p.titre);
    brancherProjet(p);
  }

  function brancherProjet(p) {
    const zone = $("vue-projet");
    $("projet-retour").onclick = () => { montrerVue("chat"); };
    $("projet-renommer").onclick = async () => {
      const t = window.prompt("Nom du projet", p.titre);
      if (!t || !t.trim()) return;
      try {
        const d = await api("/projets", { method: "PATCH", body: { id: p.id, titre: t.trim() } });
        const i = projets.findIndex((x) => Number(x.id) === Number(p.id));
        if (i >= 0) projets[i] = d.projet;
        await chargerChats();
        dessinerProjet();
        rendreProjets();
      } catch (e) { toast("Renommage impossible"); }
    };
    $("projet-supprimer").onclick = async () => {
      if (!window.confirm("Supprimer le projet « " + p.titre + " » et ses documents ? Les conversations seront conservées.")) return;
      try {
        await api("/projets?id=" + encodeURIComponent(p.id), { method: "DELETE" });
        projetOuvert = 0;
        window.jarvis.definirProjet(0);
        await chargerProjets();
        await chargerChats();
        montrerVue("chat");
      } catch (e) { toast("Suppression impossible"); }
    };
    $("projet-nouveau-chat").onclick = () => nouveauChat(p.id);
    $("projet-enregistrer-instructions").onclick = async () => {
      try {
        const d = await api("/projets", { method: "PATCH", body: { id: p.id, instructions: $("projet-instructions").value } });
        const i = projets.findIndex((x) => Number(x.id) === Number(p.id));
        if (i >= 0) projets[i] = d.projet;
        toast("Instructions enregistrées");
      } catch (e) { toast("Enregistrement impossible"); }
    };
    $("projet-fichier").onchange = async (e) => {
      const fichiers = Array.from(e.target.files || []);
      for (const f of fichiers) {
        if (f.size > 2 * 1024 * 1024) { toast(f.name + " : trop lourd (2 Mo max)"); continue; }
        let texte = "";
        try { texte = await f.text(); } catch (err) { toast(f.name + " : illisible"); continue; }
        if (!texte.trim()) { toast(f.name + " : vide"); continue; }
        try {
          await api("/projets/docs", { method: "POST", body: { projet_id: p.id, nom: f.name, texte } });
        } catch (err) { toast(f.name + " : " + err.message); }
      }
      e.target.value = "";
      await chargerProjets();
      dessinerProjet();
    };
    $("projet-ajouter-texte").onclick = async () => {
      const texte = $("projet-texte-doc").value;
      if (!texte.trim()) { toast("Collez d’abord le texte du document"); return; }
      const nom = ($("projet-nom-doc").value || "").trim() || "Note " + new Date().toLocaleDateString("fr-FR");
      try {
        await api("/projets/docs", { method: "POST", body: { projet_id: p.id, nom, texte } });
        await chargerProjets();
        dessinerProjet();
        toast("Document ajouté");
      } catch (err) { toast("Ajout impossible : " + err.message); }
    };
    zone.querySelectorAll("[data-doc]").forEach((el) => {
      el.onclick = () => ouvrirDoc(el.dataset.doc);
    });
    zone.querySelectorAll("[data-suppr-doc]").forEach((el) => {
      el.onclick = async () => {
        if (!window.confirm("Retirer ce document du projet ?")) return;
        try {
          await api("/projets/docs?id=" + encodeURIComponent(el.dataset.supprDoc), { method: "DELETE" });
          await chargerProjets();
          dessinerProjet();
        } catch (err) { toast("Suppression impossible"); }
      };
    });
    zone.querySelectorAll("[data-chat-projet]").forEach((el) => {
      el.onclick = (ev) => { ev.preventDefault(); ouvrirChat(el.dataset.chatProjet); };
    });
  }

  async function ouvrirDoc(id) {
    let doc = null;
    try { doc = (await api("/projets/docs?id=" + encodeURIComponent(id))).doc; }
    catch (e) { toast("Document indisponible"); return; }
    const voile = document.createElement("div");
    voile.className = "voile";
    voile.innerHTML = '<div class="panneau" role="dialog" aria-modal="true"><div class="panneau-tete"><b>' + esc(doc.nom)
      + '</b><button type="button" data-fermer aria-label="Fermer">✕</button></div><div class="panneau-liste"><pre class="doc-pre"></pre></div></div>';
    voile.querySelector(".doc-pre").textContent = doc.texte || "";
    voile.addEventListener("click", (e) => { if (e.target === voile || e.target.closest("[data-fermer]")) voile.remove(); });
    document.body.appendChild(voile);
  }

  async function creerProjet() {
    const t = window.prompt("Nom du projet (ex. : Droit, SVT, Projet perso)");
    if (!t || !t.trim()) return;
    try {
      const d = await api("/projets", { method: "POST", body: { titre: t.trim() } });
      await chargerProjets();
      ouvrirProjet(d.projet.id);
      rendreProjets();
    } catch (e) { toast("Création impossible : " + e.message); }
  }

  async function ouvrirProjet(id) {
    projetOuvert = Number(id) || 0;
    window.jarvis.definirProjet(projetOuvert);
    montrerVue("projet");
    await chargerChats();
    dessinerProjet();
    rendreProjets();
  }

  /* ---------- accueil ---------- */
  function heureAccueil() {
    const h = new Date().getHours();
    if (h < 6) return "Bonne nuit";
    if (h < 12) return "Bonjour";
    if (h < 18) return "Bon après-midi";
    return "Bonsoir";
  }

  window.coquilleAccueil = function () {
    const suggestions = [
      ["Fais-moi le brief du jour : agenda, tâches et priorités.", ICONES.etoile],
      ["Résume mes mails non lus et dis-moi ce qui attend une réponse.", ICONES.idees],
      ["Aide-moi à réviser : pose-moi des questions sur mon cours.", ICONES.bouclier],
      ["Écris un document propre à partir de mes notes.", ICONES.doc],
    ];
    return '<div class="accueil-marque">' + ICONES.etoile + "</div>"
      + "<h1>" + heureAccueil() + ", Erwan.</h1>"
      + "<p>Comment puis-je vous aider aujourd’hui ?</p>"
      + '<div class="accueil-suggestions">'
      + suggestions.map(([t, i]) => '<button class="accueil-suggestion" type="button" data-suggestion="' + esc(t) + '">' + i + "<span>" + esc(t) + "</span></button>").join("")
      + "</div>";
  };

  /* ---------- init ---------- */
  async function demarrer() {
    // les fenêtres modales doivent vivre hors de la coquille
    document.querySelectorAll(".voile, .gvoile").forEach((el) => document.body.appendChild(el));
    if (window.innerWidth <= 760) document.body.classList.add("lat-fermee");
    else if (localStorage.getItem(CLE_LATERAL) === "ferme") document.body.classList.add("lat-fermee");

    await Promise.all([chargerChats(), chargerProjets(), chargerMissions()]);

    const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
    const demandé = hash.get("chat");
    if (demandé && chats.some((c) => c.id === demandé)) await ouvrirChat(demandé);
    else if (chats.some((c) => c.id === "principal")) await ouvrirChat("principal");
    else await ouvrirChat("principal");

    const f = $("form");
    if (f) f.addEventListener("submit", () => setTimeout(() => { const c = $("champ"); if (c) c.style.height = "auto"; }, 0));

    const champ = $("champ");
    if (champ) {
      const grandir = () => {
        champ.style.height = "auto";
        champ.style.height = Math.min(champ.scrollHeight || 26, 190) + "px";
      };
      champ.addEventListener("input", grandir);
      champ.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          const f = $("form");
          if (f && typeof f.requestSubmit === "function") f.requestSubmit();
        }
      });
      setTimeout(grandir, 60);
    }

    const flottant = $("disposition-flottant");
    if (flottant) flottant.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 7h16M4 12h10M4 17h16"/></svg>';

    window.addEventListener("resize", () => {
      if (window.innerWidth > 760 && document.body.classList.contains("lat-fermee") && localStorage.getItem(CLE_LATERAL) !== "ferme") {
        document.body.classList.remove("lat-fermee");
      }
    });
    if (location.hash === "#espace") montrerVue("espace");
  }

  // liens de la barre latérale
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-suggestion]");
    if (t) {
      e.preventDefault();
      if (window.jarvis && window.jarvis.parler) window.jarvis.parler(t.dataset.suggestion);
      return;
    }
    const chat = e.target.closest("[data-chat]");
    if (chat && !e.target.closest("[data-menu]")) { e.preventDefault(); ouvrirChat(chat.dataset.chat); return; }
    const menu = e.target.closest("[data-menu]");
    if (menu) { e.preventDefault(); e.stopPropagation(); menuChat(menu, menu.dataset.menu); return; }
    const projet = e.target.closest("[data-projet]");
    if (projet) { e.preventDefault(); ouvrirProjet(projet.dataset.projet); return; }
    const rap = e.target.closest("[data-rapport]");
    if (rap) { e.preventDefault(); ouvrirRapport(rap.dataset.rapport); return; }
  });

  document.addEventListener("DOMContentLoaded", () => {
    const lier = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    lier("lat-fermer", () => fermerLateral(window.innerWidth > 760));
    lier("lat-ouvrir", ouvrirLateral);
    lier("lat-voile", () => fermerLateral(false));
    lier("lat-nouveau", () => nouveauChat(0));
    lier("haut-nouveau", () => nouveauChat(0));
    lier("lat-projet-plus", creerProjet);
    lier("lat-biblio", () => { const b = $("ouvrir-biblio"); if (b) b.click(); });
    lier("lat-dossiers", () => { const b = $("matiere-bouton"); if (b) b.click(); });
    lier("lat-espace", () => montrerVue("espace"));
    lier("lat-reglages", () => montrerVue("reglages"));
    lier("haut-reglages", () => montrerVue("reglages"));
    lier("lat-agents", () => montrerVue("agents"));
    lier("lat-atelier", () => montrerVue("atelier"));
    const rech = $("lat-recherche");
    if (rech) rech.addEventListener("input", rendreChats);
  });

  window.coquilleDemarrer = demarrer;
  window.coquilleVue = montrerVue;
  window.coquilleMissions = chargerMissions;
  window.coquilleRetour = () => montrerVue(vueAvantRapport || "chat");
  // Met à jour une mission dans le menu sans recharger toute la liste : le
  // pourcentage et l'étape avancent en direct pendant le suivi.
  window.coquilleMissionMaj = function (m) {
    if (!m || !m.id) return;
    const i = missions.findIndex((x) => String(x.id) === String(m.id));
    const resume = { id: m.id, but: m.but, statut: m.statut, progression: m.progression, erreur: m.erreur || "", cree: m.cree, maj: m.maj };
    if (i >= 0) missions[i] = Object.assign({}, missions[i], resume);
    else missions.unshift(resume);
    rendreMissions();
  };
  window.coquilleOuvrirChat = (id) => ouvrirChat(id || "principal");
  window.coquilleRafraichir = async () => {
    await chargerChats();
    await chargerMissions();
    if (vue === "projet") await chargerProjets();
  };
})();
