/* ===== BUREAU — pages internes : réglages, espace, agents, atelier, connecteurs ===== */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const I = {
    bulle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M4 5.5h16v11H9l-5 4Z"/><path d="M8 9.5h8M8 12.5h5"/></svg>',
    cerveau: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M9.5 4.5A3 3 0 0 0 6.7 9a3 3 0 0 0 .3 5.4A3.2 3.2 0 0 0 12 18V5.5a1 1 0 0 0-1-1Z"/><path d="M14.5 4.5A3 3 0 0 1 17.3 9a3 3 0 0 1-.3 5.4A3.2 3.2 0 0 1 12 18"/></svg>',
    liste: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/></svg>',
    google: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.7 5.2 3.7 8.5S14.4 18.2 12 20.5C9.6 18.2 8.3 15.3 8.3 12S9.6 5.8 12 3.5Z"/></svg>',
    globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5v17"/></svg>',
    ecole: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3 9.5 12 4l9 5.5-9 5.5Z"/><path d="M6 11.5V17c2 1.7 4 2.5 6 2.5s4-.8 6-2.5v-5.5"/></svg>',
    telephone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M10.5 5.5h3"/></svg>',
    robot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4.5V8M9 13h.01M15 13h.01M9.5 16h5"/></svg>',
    cle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="8" cy="8" r="4"/><path d="m11 11 8 8M16 16l2-2M19 19l2-2"/></svg>',
    pouls: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2.5-6 4 12 2.5-6h5"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7"/></svg>',
    fleche: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    coche: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4.5 4.5L19 7"/></svg>',
  };

  function api(chemin, options) {
    const opt = Object.assign({ cache: "no-store" }, options || {});
    if (opt.body && typeof opt.body !== "string") {
      opt.headers = Object.assign({ "Content-Type": "application/json" }, opt.headers || {});
      opt.body = JSON.stringify(opt.body);
    }
    return fetch(chemin, opt).then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) {
        // Session expirée : l'écran d'accès doit reprendre la main.
        try { location.reload(); } catch (e) { /* page en cours de fermeture */ }
      }
      if (!r.ok || d.erreur) throw new Error(d.erreur || ("erreur " + r.status));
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

  function page(titre, sous, corps) {
    return '<div class="page"><div class="page-tete"><h1>' + esc(titre) + "</h1><p>" + esc(sous) + "</p></div>" + corps + "</div>";
  }

  function isoJour(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function dateLongue() {
    const t = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  function blancs(texte) {
    return esc(texte).replace(/\n/g, "<br>");
  }

  /* Rendu markdown (global `md` de la page principale, qui échappe le HTML
     avant de convertir). Repli sur le texte brut si la page ne l'expose pas. */
  function mdTexte(texte) {
    const t = String(texte == null ? "" : texte);
    if (typeof window.md === "function") {
      try { return window.md(t); } catch (e) { /* repli */ }
    }
    return "<p>" + blancs(t) + "</p>";
  }

  /* ---------- feuille modale ---------- */
  function feuille(titre, corps) {
    const deja = document.querySelector(".feuille-voile");
    if (deja) deja.remove();
    const v = document.createElement("div");
    v.className = "voile feuille-voile";
    v.innerHTML = '<div class="panneau feuille-panneau" role="dialog" aria-modal="true">'
      + '<div class="panneau-tete"><b>' + esc(titre) + '</b><button type="button" data-fermer title="fermer">✕</button></div>'
      + '<div class="feuille-corps">' + corps + "</div></div>";
    v.addEventListener("click", (e) => {
      if (e.target === v || e.target.closest("[data-fermer]")) { v.remove(); return; }
      const a = e.target.closest("[data-aller]");
      if (a) { v.remove(); const b = $("lat-" + a.dataset.aller); if (b) b.click(); return; }
      const o = e.target.closest("[data-outil]");
      if (o) { v.remove(); const b = $(o.dataset.outil); if (b) b.click(); }
    });
    document.body.appendChild(v);
    return v;
  }

  /* ---------- réglages ---------- */
  const REGLAGES = [
    ["Toi et JARVIS", [
      ["Préférences de réponse", "Ton, longueur, émojis et consignes libres.", I.bulle, { outil: "outil-prefs" }],
      ["Mémoire", "Ce que JARVIS retient de toi. À corriger ou à effacer.", I.cerveau, { outil: "outil-memoire" }],
      ["Questionnaire", "Régler JARVIS et la mise en page de ton espace.", I.liste, { outil: "outil-questionnaire" }],
    ]],
    ["Applications", [
      ["Applications connectées", "Google, GitHub, Telegram, ÉcoleDirecte et sites : un seul endroit pour tout brancher.", I.google, { vue: "connecteurs" }],
    ]],
    ["Appareils", [
      ["Agent PC", "Relier ce PC pour ouvrir des applications et voir l’écran.", I.cle, { outil: "cle-appareil" }],
      ["Widget iPhone", "Les données JARVIS sur l’écran d’accueil.", I.telephone, { outil: "outil-widget" }],
      ["Captures et webhooks", "Recevoir une note, une photo ou une tâche depuis le téléphone.", I.robot, { outil: "outil-agent" }],
    ]],
    ["Système", [
      ["État du système", "Version, services, clés et mémoire. Un seul diagnostic.", I.pouls, { feuille: "etat" }],
    ]],
  ];

  function dessinerReglages() {
    const zone = $("vue-reglages");
    if (!zone) return;
    let corps = "";
    for (const [titre, lignes] of REGLAGES) {
      corps += '<section class="page-section"><h2>' + esc(titre) + '</h2><div class="carte">'
        + lignes.map(([nom, desc, icone, act]) => {
          const attr = act.outil ? 'data-outil="' + esc(act.outil) + '"'
            : act.vue ? 'data-vue-page="' + esc(act.vue) + '"'
            : 'data-feuille="' + esc(act.feuille) + '"';
          return '<button class="rangee" type="button" ' + attr + '><span class="rangee-ico">' + icone + "</span>"
            + '<span class="rangee-texte"><b>' + esc(nom) + "</b><small>" + esc(desc) + "</small></span>"
            + '<span class="rangee-fin">' + I.chevron + "</span></button>";
        }).join("") + "</div></section>";
    }
    zone.innerHTML = page("Réglages", "Ce qui change JARVIS, ce qui le relie, et son état. Tout est ici.", corps);
    if (!zone.dataset.lie) {
      zone.dataset.lie = "1";
      zone.addEventListener("click", (e) => {
        const b = e.target.closest("[data-outil],[data-feuille],[data-vue-page]");
        if (!b) return;
        if (b.dataset.vuePage) {
          if (window.coquilleVue) window.coquilleVue(b.dataset.vuePage);
          else toast("Cette page n’est pas disponible ici.");
          return;
        }
        if (b.dataset.feuille === "google") return feuilleGoogle();
        if (b.dataset.feuille === "site") return feuilleSite();
        if (b.dataset.feuille === "etat") return feuilleEtat();
        const el = $(b.dataset.outil);
        if (el) el.click(); else toast("Cette option n’est pas disponible ici.");
      });
    }
  }

  /* ---------- état du système ---------- */
  async function feuilleEtat() {
    const v = feuille("État du système", '<p>Chargement…</p>');
    const corps = v.querySelector(".feuille-corps");
    try {
      const h = await api("/health");
      const lignes = [
        ["Version", h.version || "—"],
        ["Gemini", h.gemini ? "Actif" : "Inactif"],
        ["Clés Gemini", h.clesGemini != null ? String(h.clesGemini) : "—"],
        ["Google", h.google ? "Connecté" : "Non connecté"],
        ["Telegram", h.telegram ? "Connecté" : "Non connecté"],
        ["École", h.ecoleSync ? "Synchronisée" : "Pas de synchronisation"],
        ["Base D1", h.base === false ? "Absente" : "Disponible"],
      ];
      corps.innerHTML = '<p>Les services réellement branchés sur le Worker, en une seule vue.</p>' + lignes.map(([k, val]) =>
        '<div class="feuille-ligne"><span>' + esc(k) + "</span><b>" + esc(val) + "</b></div>").join("")
        + '<button class="bouton noir" type="button" data-outil="sante-btn">Voir le détail : clés, dictée, mémoire</button>';
    } catch (e) {
      corps.innerHTML = '<p class="feuille-sortie ko">État indisponible : ' + esc(e.message) + "</p>";
    }
  }

  /* ---------- Google ---------- */
  function lireJetonGoogle(texte) {
    let d = null;
    try { d = JSON.parse(texte); } catch (e) { return { type: "invalide", message: "Ce fichier n’est pas du JSON lisible." }; }
    if (d && d.refresh_token) return { type: "jeton" };
    const bloc = d && (d.installed || d.web);
    if (bloc && bloc.client_id && bloc.client_secret) return { type: "client", message: "C’est un client_secret.json : il va dans les options avancées." };
    return { type: "inconnu", message: "Ce fichier ne contient pas de jeton Google (refresh_token)." };
  }

  function feuilleGoogle() {
    const v = feuille("Connecter Google", '<p>JARVIS peut lire Gmail, l’agenda et Drive. Le jeton reste dans la base Cloudflare de JARVIS, jamais dans une page publique.</p>'
      + '<div class="aide-etapes">'
      + '<div class="aide-etape"><span>1</span><div><b>Ouvre le dossier JARVIS</b><small>Celui qui contient déjà <b>client_secret.json</b>.</small></div></div>'
      + '<div class="aide-etape"><span>2</span><div><b>Prends le fichier google_token.json</b><small>Il ressemble à {"token":"…","refresh_token":"…"}.</small></div></div>'
      + '<div class="aide-etape"><span>3</span><div><b>Ajoute-le ici</b><small>Le bouton ouvre l’explorateur de fichiers.</small></div></div>'
      + "</div>"
      + '<label class="fichier-bouton"><input type="file" id="g-fichier" accept=".json,application/json" hidden /><span>Choisir google_token.json</span></label>'
      + '<p class="fichier-nom" id="g-nom">Aucun fichier choisi.</p>'
      + '<details class="feuille-details"><summary>Le fichier n’existe pas encore ?</summary>'
      + '<p><a href="/jarvis-google.zip" download>Télécharger le dossier Google (ZIP)</a></p>'
      + '<ol class="feuille-etapes"><li>Décompresse le ZIP dans ton dossier JARVIS, à côté de <b>client_secret.json</b>.</li>'
      + '<li>Double-clique sur <b>connecter_google.cmd</b>. Il installe Python si besoin, ouvre la page Google et crée <b>google_token.json</b>.</li>'
      + '<li>Reviens ici et choisis le fichier.</li></ol>'
      + '<p>Python absent ? Le lanceur te donne le lien. Un client OAuth « Desktop app » est nécessaire dans Google Cloud Console.</p></details>'
      + '<details class="feuille-details"><summary>Ou coller le contenu à la main</summary><textarea id="g-token" placeholder=\'{"token":"…","refresh_token":"…"}\'></textarea></details>'
      + '<details class="feuille-details" id="g-avance"><summary>Options avancées (client_secret.json)</summary><textarea id="g-client" placeholder=\'{"installed":{"client_id":"…","client_secret":"…"}}\'></textarea></details>'
      + '<button class="bouton noir" id="g-save" type="button" disabled>Enregistrer et tester</button>'
      + '<p class="feuille-sortie" id="g-sortie"></p>');
    const sortie = v.querySelector("#g-sortie");
    const bouton = v.querySelector("#g-save");
    const champ = v.querySelector("#g-token");
    const client = v.querySelector("#g-client");
    const nom = v.querySelector("#g-nom");
    const fichier = v.querySelector("#g-fichier");
    fichier.addEventListener("change", async () => {
      const f = fichier.files && fichier.files[0];
      if (!f) return;
      let texte = "";
      try { texte = await f.text(); } catch (e) { texte = ""; }
      const r = lireJetonGoogle(texte);
      if (r.type === "jeton") {
        champ.value = texte;
        nom.textContent = f.name + " · jeton reconnu";
        nom.className = "fichier-nom ok";
        bouton.disabled = false;
      } else if (r.type === "client") {
        client.value = texte;
        v.querySelector("#g-avance").open = true;
        nom.textContent = f.name + " · client_secret.json placé dans les options avancées";
        nom.className = "fichier-nom";
        bouton.disabled = true;
      } else {
        nom.textContent = f.name + " · " + r.message;
        nom.className = "fichier-nom ko";
        bouton.disabled = true;
      }
    });
    champ.addEventListener("input", () => {
      bouton.disabled = !champ.value.trim() || lireJetonGoogle(champ.value).type !== "jeton";
    });
    bouton.addEventListener("click", async () => {
      const token = champ.value.trim();
      if (!token || lireJetonGoogle(token).type !== "jeton") {
        sortie.textContent = "Choisis le fichier google_token.json (avec un refresh_token).";
        sortie.className = "feuille-sortie ko";
        return;
      }
      bouton.disabled = true;
      sortie.textContent = "Vérification auprès de Google…";
      sortie.className = "feuille-sortie";
      try {
        const d = await api("/google/enregistrer", { method: "POST", body: { token, client: client.value.trim() } });
        const morceaux = [d.email ? "Gmail : " + d.email : "Gmail : non vérifié", d.drive ? "Drive : accessible" : "Drive : refusé"];
        sortie.textContent = morceaux.join(" · ");
        sortie.className = "feuille-sortie " + (d.email && d.drive ? "ok" : "ko");
        if (d.email || d.drive) {
          toast("Google enregistré");
          if (window.bureauConnecteurs) dessinerConnecteurs();
          bouton.textContent = "Fermer";
          bouton.disabled = false;
          bouton.onclick = () => v.remove();
        } else {
          bouton.disabled = false;
        }
      } catch (e) {
        sortie.textContent = "Échec : " + e.message;
        sortie.className = "feuille-sortie ko";
        bouton.disabled = false;
      }
    });
  }

  /* ---------- site ---------- */
  function feuilleSite() {
    const v = feuille("Relier un site", '<p>JARVIS lit un flux RSS, une page ou une API JSON, puis s’en sert comme source.</p>'
      + '<input id="s-url" type="url" placeholder="https://exemple.fr/flux.xml" />'
      + '<button class="bouton noir" id="s-save" type="button">Relier ce site</button>'
      + '<p class="feuille-sortie" id="s-sortie"></p>');
    const sortie = v.querySelector("#s-sortie");
    const bouton = v.querySelector("#s-save");
    bouton.addEventListener("click", async () => {
      const url = v.querySelector("#s-url").value.trim();
      if (!url) { sortie.textContent = "Écris une adresse."; sortie.className = "feuille-sortie ko"; return; }
      bouton.disabled = true;
      sortie.textContent = "Lecture du site…";
      sortie.className = "feuille-sortie";
      try {
        const d = await api("/sites/brancher", { method: "POST", body: { url } });
        sortie.textContent = "Site relié : " + (d.titre || d.nom || url);
        sortie.className = "feuille-sortie ok";
        toast("Site relié");
        setTimeout(() => { v.remove(); dessinerConnecteurs(); }, 900);
      } catch (e) {
        sortie.textContent = "Impossible : " + e.message;
        sortie.className = "feuille-sortie ko";
      } finally {
        bouton.disabled = false;
      }
    });
  }

  /* ---------- connecteurs ---------- */
  let connListe = [];
  let connFamille = "Tous";
  let connRecherche = "";
  const LOGOS = { google: "G", gmail: "M", agenda: "A", drive: "D", github: "GH", telegram: "T", ecoledirecte: "ED", sites: "WWW", notion: "N", slack: "S", discord: "D", obsidian: "O" };

  async function dessinerConnecteurs() {
    const zone = $("vue-connecteurs");
    if (!zone) return;
    zone.innerHTML = page("Connecteurs", "Relie JARVIS à tes applications. Chaque carte dit la vérité sur son état.",
      '<div class="conn-barre"><input id="conn-q" type="search" placeholder="Rechercher une application" autocomplete="off" />'
      + '<div class="conn-familles" id="conn-familles"></div></div>'
      + '<div class="conn-grille" id="conn-grille"><div class="conn-note">Chargement…</div></div>');
    try {
      connListe = (await api("/connecteurs")).connecteurs || [];
    } catch (e) {
      $("conn-grille").innerHTML = '<div class="conn-note">Connecteurs indisponibles : ' + esc(e.message) + "</div>";
      return;
    }
    dessinerCartesConnexions();
    $("conn-q").addEventListener("input", (e) => { connRecherche = e.target.value.toLowerCase(); dessinerCartesConnexions(); });
    $("conn-familles").addEventListener("click", (e) => {
      const b = e.target.closest("[data-fam]");
      if (!b) return;
      connFamille = b.dataset.fam;
      dessinerCartesConnexions();
    });
    $("conn-grille").addEventListener("click", (e) => {
      const b = e.target.closest("[data-conn]");
      if (!b) return;
      const c = connListe.find((x) => x.id === b.dataset.conn);
      if (c) ouvrirConnecteur(c);
    });
  }

  function dessinerCartesConnexions() {
    const familles = ["Tous"].concat([...new Set(connListe.map((c) => c.famille).filter(Boolean))]);
    const barre = $("conn-familles");
    if (barre) barre.innerHTML = familles.map((f) => '<button class="conn-famille' + (f === connFamille ? " actif" : "") + '" type="button" data-fam="' + esc(f) + '">' + esc(f) + "</button>").join("");
    const visibles = connListe.filter((c) => {
      if (connFamille !== "Tous" && c.famille !== connFamille) return false;
      if (connRecherche && (c.nom + " " + c.description).toLowerCase().indexOf(connRecherche) < 0) return false;
      return true;
    });
    const grille = $("conn-grille");
    if (!grille) return;
    if (!visibles.length) { grille.innerHTML = '<div class="conn-note">Aucune application ne correspond.</div>'; return; }
    grille.innerHTML = visibles.map((c) => {
      const etat = c.etat === "connecte" ? '<span class="conn-etat ok"><i></i>Connecté</span>'
        : c.etat === "bientot" ? '<span class="conn-etat"><i></i>Bientôt</span>'
        : '<span class="conn-etat"><i></i>Non connecté</span>';
      const libelle = c.etat === "connecte" ? "Gérer" : c.etat === "bientot" ? "Voir" : "Connecter";
      return '<article class="conn-carte"><div class="conn-tete"><span class="conn-logo">' + esc(LOGOS[c.id] || c.nom.slice(0, 2).toUpperCase()) + "</span>"
        + "<div><b>" + esc(c.nom) + "</b><small>" + esc(c.famille || "") + "</small></div></div>"
        + '<p class="conn-desc">' + esc(c.description || "") + "</p>"
        + '<div class="conn-pied">' + etat + '<button class="projet-bouton" type="button" data-conn="' + esc(c.id) + '">' + libelle + "</button></div></article>";
    }).join("");
  }

  function ouvrirConnecteur(c) {
    if (!c) return;
    if (["google", "gmail", "agenda", "drive"].indexOf(c.id) >= 0) return feuilleGoogle();
    if (c.id === "sites") return feuilleSite();
    if (c.etat === "bientot") {
      return feuille(c.nom, '<p>Ce connecteur n’est pas encore disponible. Je ne veux pas afficher un bouton Connecter qui ne ferait rien.</p>'
        + '<p>Les connecteurs réellement branchés : Google, GitHub, Telegram, EcoleDirecte et les sites.</p>');
    }
    if (c.id === "github") {
      return feuille("GitHub", '<p>L’atelier travaille sur le dépôt <b>Erwan136/J.A.R.V.I.S.</b> : il code, teste, fusionne et publie.</p>'
        + '<button class="bouton noir" type="button" data-aller="atelier">Ouvrir l’atelier</button>');
    }
    if (c.id === "telegram") {
      return feuille("Telegram", '<p>' + (c.etat === "connecte"
        ? "Le bot est actif : JARVIS peut envoyer ses réponses et ses rappels sur ton téléphone."
        : "Ajoute <b>TELEGRAM_TOKEN</b> dans les variables du Worker, puis recharge cette page.") + "</p>");
    }
    if (c.id === "ecoledirecte") {
      return feuille("EcoleDirecte", '<p>Le relevé se lance depuis ton PC, avec le script local. JARVIS range ensuite les notes, les devoirs et l’emploi du temps.</p>'
        + '<button class="bouton noir" type="button" data-outil="outil-ecole">Lancer le relevé</button>');
    }
    feuille(c.nom, '<p>' + esc(c.description || "") + "</p>");
  }

  /* ---------- espace ---------- */
  let dernierEspace = null;

  async function chargerEspace() {
    const debut = new Date();
    const fin = new Date(Date.now() + 7 * 86400000);
    const [etat, ag, ob] = await Promise.all([
      api("/espace", { method: "POST", body: { action: "etat" } }),
      api("/espace", { method: "POST", body: { action: "agenda", debut: debut.toISOString(), fin: fin.toISOString() } }).catch((e) => ({ evenements: [], erreurs: [e.message] })),
      api("/espace", { method: "POST", body: { action: "objectifs" } }).catch(() => ({ objectifs: [] })),
    ]);
    dernierEspace = Object.assign({}, etat, {
      agenda: (ag && ag.evenements) || [],
      agendaErreur: (ag && ag.erreurs && ag.erreurs[0]) || "",
      objectifs: (ob && ob.objectifs) || [],
    });
    return dernierEspace;
  }

  async function dessinerEspace() {
    const zone = $("vue-espace");
    if (!zone) return;
    zone.innerHTML = page("Mon espace", "Tes tâches, ton agenda, tes notes et tes fichiers, ici même.", '<div class="vide-page">Chargement…</div>');
    try {
      await chargerEspace();
      rendreEspace();
    } catch (e) {
      zone.innerHTML = page("Mon espace", "Tes tâches, ton agenda, tes notes et tes fichiers.", '<div class="vide-page">Espace indisponible : ' + esc(e.message) + "</div>");
    }
  }

  function rendreEspace() {
    const zone = $("vue-espace");
    const d = dernierEspace || {};
    const today = d.today || isoJour(new Date());
    const taches = d.taches || [];
    const projets = d.projets || [];
    const dossiers = d.dossiers || [];
    const agenda = (d.agenda || []).slice(0, 4);
    const notes = (d.notes || []).slice(0, 3);
    const fichiers = (d.fichiers || []).slice(0, 3);
    const objectifs = (d.objectifs || []).filter((o) => o.statut !== "termine").slice(0, 3);
    const jour = taches.filter((t) => t.jour === today);
    const retard = taches.filter((t) => !t.fait && ((t.jour && t.jour < today) || (t.echeance && t.echeance < today)));
    const vues = new Map();
    [...retard, ...jour].forEach((t) => vues.set(String(t.id), t));
    const liste = [...vues.values()].filter((t) => !t.fait).slice(0, 10);
    const projetDe = (id) => projets.find((p) => Number(p.id) === Number(id));

    const htmlTuiles = '<div class="tuiles">'
      + '<div class="tuile"><b>' + jour.filter((t) => !t.fait).length + "</b><span>Aujourd’hui</span></div>"
      + '<div class="tuile"><b>' + retard.length + "</b><span>En retard</span></div>"
      + '<div class="tuile"><b>' + projets.length + "</b><span>Projets</span></div>"
      + '<div class="tuile"><b>' + dossiers.length + "</b><span>Dossiers</span></div></div>";

    const htmlTaches = '<section class="bloc-page"><div class="bloc-tete"><h2>À faire</h2><small>' + esc(dateLongue()) + "</small></div>"
      + (liste.length ? liste.map((t) => {
        const p = projetDe(t.projet_id);
        return '<div class="ligne-objet' + (t.fait ? " faite" : "") + '"><button class="coche" type="button" data-tache="' + esc(t.id) + '" data-fait="' + (t.fait ? "0" : "1") + '" title="' + (t.fait ? "Rouvrir" : "Marquer faite") + '">' + I.coche + "</button>"
          + "<span>" + esc(t.titre || "tâche") + "</span>"
          + '<span class="meta">' + esc(p ? p.nom || p.titre || "" : (t.jour && t.jour < today ? "en retard" : "")) + "</span></div>";
      }).join("") : '<div class="vide-page">Rien à faire. Ajoute une tâche ci-dessous.</div>')
      + '<form class="ajout" id="espace-ajout"><input id="espace-titre" type="text" placeholder="Ajouter une tâche…" autocomplete="off" /><button class="bouton" type="submit">Ajouter</button></form></section>';

    const htmlProjets = '<section class="bloc-page"><div class="bloc-tete"><h2>Projets</h2><small>' + projets.length + "</small></div>"
      + (projets.length ? projets.slice(0, 6).map((p) => {
        const n = taches.filter((t) => Number(t.projet_id) === Number(p.id) && !t.fait).length;
        return '<div class="ligne-objet"><span>' + esc(p.nom || p.titre || "projet") + '</span><span class="meta">' + n + " ouverte" + (n > 1 ? "s" : "") + "</span></div>";
      }).join("") : '<div class="vide-page">Aucun projet.</div>') + "</section>";

    const htmlDossiers = '<section class="bloc-page" style="margin-top:14px"><div class="bloc-tete"><h2>Dossiers</h2><small>' + dossiers.length + "</small></div>"
      + (dossiers.length ? dossiers.slice(0, 6).map((f) => '<div class="ligne-objet"><span>' + esc(f.nom || "dossier") + "</span></div>").join("") : '<div class="vide-page">Aucun dossier.</div>') + "</section>";

    const quand = (iso) => {
      if (!iso) return "";
      const x = new Date(iso);
      if (isNaN(x)) return "";
      return x.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" }) + " · " + x.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    };
    const taille = (n) => {
      const x = Number(n) || 0;
      return x < 1024 ? Math.max(1, Math.round(x)) + " o" : Math.round(x / 1024) + " Ko";
    };
    const bloc = (titre, compte, contenu, vide) => '<section class="bloc-page"><div class="bloc-tete"><h2>' + esc(titre) + "</h2><small>" + esc(String(compte)) + "</small></div>"
      + (contenu || '<div class="vide-page">' + esc(vide) + "</div>") + "</section>";
    const htmlAgenda = bloc("Agenda", "7 jours",
      agenda.map((ev) => '<div class="ligne-objet"><span class="quand">' + esc(quand(ev.debut)) + "</span><span>" + esc(ev.titre || "événement") + "</span></div>").join(""),
      d.agendaErreur || "Aucun rendez-vous cette semaine.");
    const htmlNotes = bloc("Notes", notes.length,
      notes.map((n) => '<div class="ligne-objet"><span>' + esc(n.titre || "note") + '</span><span class="meta">' + esc(String(n.maj || n.cree || "").slice(0, 10)) + "</span></div>").join(""),
      "Aucune note.");
    const htmlFichiers = bloc("Fichiers", fichiers.length,
      fichiers.map((f) => '<div class="ligne-objet"><a href="' + esc(f.lien || "#") + '" target="_blank" rel="noopener">' + esc(f.nom || "fichier") + "</a>" + (f.taille ? '<span class="meta">' + taille(f.taille) + "</span>" : "") + "</div>").join(""),
      "Aucun fichier.");
    const htmlObjectifs = bloc("Objectifs", objectifs.length,
      objectifs.map((o) => '<div class="ligne-objet"><span>' + esc(o.titre || "objectif") + '</span><span class="meta">en cours</span></div>').join(""),
      "Aucun objectif en cours.");
    const htmlGerer = '<div class="espace-gerer"><button class="bouton" id="espace-gerer" type="button">Gérer notes, fichiers et agenda</button></div>';

    zone.innerHTML = page("Mon espace", "Tes tâches, ton agenda, tes notes et tes fichiers, ici même.",
      htmlGerer + htmlTuiles + '<div class="grille-2">' + htmlTaches + "<div>" + htmlProjets + htmlDossiers + "</div></div>"
      + '<div class="grille-2">' + htmlAgenda + htmlNotes + "</div>"
      + '<div class="grille-2">' + htmlFichiers + htmlObjectifs + "</div>");

    const gerer = $("espace-gerer");
    if (gerer) gerer.onclick = () => {
      const bouton = document.getElementById("espace-bouton");
      if (bouton) bouton.click();
      else toast("L’espace complet n’est pas disponible ici.");
    };

    zone.querySelectorAll("[data-tache]").forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try {
          await api("/espace", { method: "POST", body: { action: "tache", op: "fait", id: Number(b.dataset.tache), fait: Number(b.dataset.fait) } });
          await chargerEspace();
          rendreEspace();
        } catch (e) { toast("Tâche non modifiée : " + e.message); b.disabled = false; }
      };
    });
    const form = $("espace-ajout");
    if (form) form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const champ = $("espace-titre");
      const titre = (champ.value || "").trim();
      if (!titre) return;
      const jourCree = (dernierEspace && dernierEspace.today) || isoJour(new Date());
      champ.disabled = true;
      try {
        await api("/espace", { method: "POST", body: { action: "tache", op: "creer", titre, jour: jourCree } });
        await chargerEspace();
        rendreEspace();
      } catch (err) { toast("Ajout impossible : " + err.message); champ.disabled = false; }
    });
  }

  /* ---------- agents ---------- */
  const EQUIPE = [
    ["Chef d’orchestre", "Découpe la mission et signe la réponse finale.", "#c96442"],
    ["Chercheur", "Trouve les faits, les chiffres et les sources.", "#4d7aa8"],
    ["Analyste", "Compare, argumente, repère les risques.", "#3d7a57"],
    ["Rédacteur", "Écrit un brouillon clair et structuré.", "#b98a2e"],
    ["Planificateur", "Transforme la mission en étapes concrètes.", "#7a5a9e"],
    ["Vérificateur", "Contrôle ce qui est prouvé et ce qui manque.", "#6f6b62"],
  ];
  let agentTimer = null;
  let agentEssais = 0;
  let agentGen = 0;
  let agentVu = "";

  function stopAgent() {
    agentGen += 1;
    if (agentTimer) { clearTimeout(agentTimer); clearInterval(agentTimer); agentTimer = null; }
  }

  function dessinerAgents() {
    const zone = $("vue-agents");
    if (!zone) return;
    agentVu = "";
    zone.innerHTML = page("Agents", "Une mission, plusieurs rôles, une réponse vérifiée.",
      '<section class="carte"><form class="champ-carte" id="agent-form">'
      + '<textarea id="agent-but" maxlength="600" placeholder="Ex. Prépare un plan de révision de 3 jours pour un contrôle de maths en 3e."></textarea>'
      + '<div class="puces"><button class="puce" type="button" data-exemple="Compare trois méthodes pour réviser un contrôle de maths et dis laquelle est la plus efficace.">Comparer trois méthodes</button>'
      + '<button class="puce" type="button" data-exemple="Organise une journée de révision de 4 heures avec des pauses, en gardant du temps pour le sport.">Organiser une journée</button>'
      + '<button class="puce" type="button" data-exemple="Explique simplement la dérivation à un élève de première, avec un exemple et un piège à éviter.">Expliquer un sujet complexe</button></div>'
      + '<div class="form-pied"><span class="form-note" id="agent-compte">0 / 600</span><button class="bouton noir" type="submit" id="agent-lancer">Lancer la mission</button></div></form></section>'
      + '<div id="agent-etat" style="margin-top:14px"></div>'
      + '<section class="page-section"><h2>L’équipe</h2><div class="equipe">'
      + EQUIPE.map(([nom, desc, col]) => '<div class="role"><span class="point" style="background:' + col + '"></span><b>' + esc(nom) + "</b><small>" + esc(desc) + "</small></div>").join("")
      + "</div></section>"
      + '<section class="page-section"><h2>Historique</h2><div class="carte" id="agent-historique"><div class="vide-page">Chargement…</div></div></section>');

    const champ = $("agent-but");
    champ.addEventListener("input", () => { $("agent-compte").textContent = champ.value.length + " / 600"; });
    zone.querySelectorAll("[data-exemple]").forEach((b) => b.addEventListener("click", () => { champ.value = b.dataset.exemple; champ.dispatchEvent(new Event("input")); }));
    $("agent-form").addEventListener("submit", (e) => {
      e.preventDefault();
      lancerAgent(champ.value);
    });
    $("agent-historique").addEventListener("click", (e) => {
      const b = e.target.closest("[data-mission]");
      if (b) ouvrirAgent(b.dataset.mission);
    });
    chargerAgents();
    stopAgent();
  }

  async function chargerAgents() {
    const zone = $("agent-historique");
    if (!zone) return;
    try {
      const d = await api("/agents");
      const liste = d.missions || [];
      zone.innerHTML = liste.length ? liste.map((m) => {
        const fini = m.statut === "fini";
        return '<button class="hist-ligne" type="button" data-mission="' + esc(m.id) + '"><span>' + esc(m.but || "mission") + "</span><em>"
          + (fini ? "terminée" : m.erreur ? "arrêtée" : progressionMission(m) + " %") + "</em></button>";
      }).join("") : '<div class="vide-page">Aucune mission pour l’instant.</div>';
      zone.querySelectorAll(".hist-ligne").forEach((l) => l.classList.toggle("actif", l.dataset.mission === agentVu));
      // Une mission interrompue par un rechargement reprend toute seule.
      if (!agentTimer) {
        const active = liste.find((m) => m.statut !== "fini" && !m.erreur);
        if (active) ouvrirAgent(active.id);
      }
    } catch (e) {
      zone.innerHTML = '<div class="vide-page">' + esc(e.message) + "</div>";
    }
  }

  async function lancerAgent(texte) {
    const but = String(texte || "").trim();
    if (but.length < 8) { toast("Écris une mission d’au moins 8 caractères."); return; }
    const bouton = $("agent-lancer");
    bouton.disabled = true;
    try {
      const d = await api("/agents", { method: "POST", body: { but } });
      $("agent-but").value = "";
      $("agent-compte").textContent = "0 / 600";
      rendreAgent(d.mission);
      chargerAgents();
      if (window.coquilleMissions) window.coquilleMissions();
      suivreAgent(d.mission.id);
    } catch (e) {
      toast("Mission impossible : " + e.message);
    } finally {
      bouton.disabled = false;
    }
  }

  async function ouvrirAgent(id) {
    try {
      const d = await api("/agents?id=" + encodeURIComponent(id));
      if (!d.mission) return;
      if (d.mission.statut !== "fini" && !d.mission.erreur) {
        rendreAgent(d.mission);
        suivreAgent(d.mission.id);
      } else {
        // Consulter une mission terminée ne doit pas être écrasé par le suivi d'une autre.
        stopAgent();
        rendreAgent(d.mission);
      }
    } catch (e) { toast(e.message); }
  }

  /* Le suivi ne s’arrête plus au premier échec : une requête coupée (le pas
     peut durer 50 s) réessaie avec un délai qui grandit et le dit à l’écran. */
  function suivreAgent(id) {
    stopAgent();
    // Jeton de génération : si un autre suivi démarre pendant qu'une requête
    // est en vol, l'ancienne chaîne s'arrête au lieu de replanifier en double.
    const gen = agentGen;
    agentEssais = 0;
    const tour = async () => {
      let delai = 1500;
      try {
        const d = await api("/agents/run", { method: "POST", body: { id } });
        if (gen !== agentGen) return;
        agentEssais = 0;
        if (!d.mission) { stopAgent(); return; }
        rendreAgent(d.mission);
        if (d.mission.statut === "fini" || d.mission.erreur) {
          stopAgent();
          chargerAgents();
          if (window.coquilleMissions) window.coquilleMissions();
          return;
        }
      } catch (e) {
        if (gen !== agentGen) return;
        agentEssais += 1;
        suiviEnAttente(e.message, agentEssais);
        delai = Math.min(8000, 1500 * Math.pow(2, Math.min(agentEssais, 3)));
        if (agentEssais >= 15) {
          stopAgent();
          toast("Le serveur ne répond plus. Clique sur « Reprendre le suivi ».");
          return;
        }
      }
      if (gen === agentGen) agentTimer = setTimeout(tour, delai);
    };
    agentTimer = setTimeout(tour, 1500);
  }

  function suiviEnAttente(message, n) {
    const zone = $("agent-etat");
    const courant = zone && zone.querySelector(".courant");
    if (!courant) return;
    let p = courant.querySelector(".agent-attente");
    if (!p) {
      p = document.createElement("p");
      p.className = "agent-attente";
      const bouton = courant.querySelector("#agent-reprendre");
      if (bouton) courant.insertBefore(p, bouton);
      else courant.appendChild(p);
    }
    p.textContent = "En attente du serveur (essai " + n + ") : " + message;
  }

  function ilYA(iso) {
    const d = new Date(iso);
    if (!iso || isNaN(d)) return "";
    const s = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
    if (s < 60) return "à l’instant";
    if (s < 3600) return "il y a " + Math.round(s / 60) + " min";
    return "il y a " + Math.round(s / 3600) + " h";
  }

  /* Le serveur renvoie l’avancement à côté de la mission, pas dedans. Le
     pourcentage se calcule donc ici, sinon l’écran reste bloqué à 0 %. */
  function progressionMission(m) {
    if (!m) return 0;
    if (m.statut === "fini") return 100;
    const donne = Number(m.progression);
    if (donne > 0) return Math.min(100, donne);
    if (m.statut === "synthese") return 90;
    if (m.statut === "verif") return 82;
    if (m.statut === "travail") {
      const total = Math.max(1, (m.plan || []).length);
      const faites = (m.plan || []).filter((t) => t.resultat).length;
      return 12 + Math.round((66 * faites) / total);
    }
    return 5;
  }

  function etapeAgent(m, courante) {
    if (m.statut === "plan") return "Le chef d’orchestre prépare le plan.";
    if (m.statut === "travail") return courante
      ? "L’agent " + (courante.role || "analyste") + " travaille : " + (courante.titre || "étape")
      : "Les agents ont fini leur travail.";
    if (m.statut === "verif") return "Le vérificateur contrôle le travail.";
    if (m.statut === "synthese") return "Le chef d’orchestre rédige la réponse finale.";
    return "Mission en attente.";
  }

  function rendreAgent(m) {
    const zone = $("agent-etat");
    if (!zone || !m) return;
    const fini = m.statut === "fini";
    const enCours = !fini && !m.erreur;
    const progres = Math.max(0, Math.min(100, progressionMission(m)));
    const courante = (m.plan || []).find((t) => !t.resultat);
    const badge = fini ? '<span class="badge-statut ok">terminée</span>'
      : m.erreur ? '<span class="badge-statut ko">arrêtée</span>'
      : '<span class="badge-statut encours">en cours · ' + progres + " %</span>";
    zone.innerHTML = '<div class="courant"><p class="courant-but">' + esc(m.but || "mission") + " " + badge + "</p>"
      + (enCours ? '<p class="agent-etape">' + esc(etapeAgent(m, courante)) + (m.maj ? " · " + esc(ilYA(m.maj)) : "") + "</p>" : "")
      + (enCours ? '<div class="barre-progres"><i style="width:' + Math.max(4, progres) + '%"></i></div>' : "")
      + (m.erreur ? '<p class="feuille-sortie ko">' + esc(m.erreur) + "</p>" : "")
      + (enCours ? '<button class="bouton" type="button" id="agent-reprendre">Reprendre le suivi</button>' : "")
      + (fini && m.reponse ? '<div class="md reponse-agent">' + mdTexte(m.reponse) + "</div>" : "");
    const reprendre = $("agent-reprendre");
    if (reprendre) reprendre.onclick = () => { suivreAgent(m.id); toast("Suivi relancé"); };
    if (window.coquilleMissionMaj) window.coquilleMissionMaj(m);
    // La ligne de l'historique suit l'avancement et marque la mission affichée.
    agentVu = String(m.id);
    document.querySelectorAll("#agent-historique .hist-ligne").forEach((l) => {
      const moi = l.dataset.mission === String(m.id);
      l.classList.toggle("actif", moi);
      if (moi) {
        const em = l.querySelector("em");
        if (em) em.textContent = fini ? "terminée" : m.erreur ? "arrêtée" : progres + " %";
      }
    });
  }

  /* ---------- atelier ---------- */
  const STATUTS = {
    a_generer: "En attente", a_generer_web: "En attente", attente: "En attente", attente_web: "En attente",
    validee: "Validée", validee_web: "Validée", appliquee: "Appliquée", deployee_cloudflare: "Publiée",
    en_ligne: "En ligne", refusee: "Refusée", annulee: "Annulée", a_confier_freebuff: "À relancer",
  };
  const STATUTS_FINIS = ["appliquee", "deployee_cloudflare", "en_ligne", "refusee", "annulee"];
  let atelierTimer = null;
  let atelierCourant = null;
  let atelierFige = false;

  function stopAtelier() {
    if (atelierTimer) { clearInterval(atelierTimer); atelierTimer = null; }
  }

  function dessinerAtelier() {
    const zone = $("vue-atelier");
    if (!zone) return;
    atelierFige = false;
    zone.innerHTML = page("Atelier", "Tu décris la modification. L’agent la code, teste, fusionne et publie.",
      '<section class="carte"><form class="champ-carte" id="atelier-form">'
      + '<textarea id="atelier-demande" maxlength="600" placeholder="Ex. Dans les réponses, le bouton Copier doit disparaître. Garde le bouton Relire."></textarea>'
      + '<div class="puces"><button class="puce" type="button" data-exemple="Corrige le bouton qui ne répond pas dans l’écran des tâches et explique la cause dans la réponse.">Corriger un bouton cassé</button>'
      + '<button class="puce" type="button" data-exemple="Rends la page d’accueil plus lisible sur téléphone : moins de boutons dans la barre du haut, mêmes fonctions.">Simplifier le mobile</button></div>'
      + '<div class="form-pied"><span class="form-note" id="atelier-compte">0 / 600</span><button class="bouton noir" type="submit" id="atelier-lancer">Lancer la modification</button></div></form></section>'
      + '<div id="atelier-courant" style="margin-top:14px"></div>'
      + '<section class="page-section"><h2>Demandes</h2><div class="carte historique-page" id="atelier-historique"><div class="vide-page">Chargement…</div></div></section>');

    const champ = $("atelier-demande");
    champ.addEventListener("input", () => { $("atelier-compte").textContent = champ.value.length + " / 600"; });
    zone.querySelectorAll("[data-exemple]").forEach((b) => b.addEventListener("click", () => { champ.value = b.dataset.exemple; champ.dispatchEvent(new Event("input")); }));
    $("atelier-form").addEventListener("submit", (e) => { e.preventDefault(); lancerAtelier(champ.value); });
    $("atelier-historique").addEventListener("click", async (e) => {
      const b = e.target.closest("[data-prop]");
      if (!b) return;
      try {
        const d = await api("/propositions?id=" + encodeURIComponent(b.dataset.prop));
        if (d.proposition) { atelierFige = true; atelierCourant = d.proposition; dessinerAtelierCourant(); }
      } catch (err) { toast(err.message); }
    });
    chargerAtelier();
  }

  async function chargerAtelier() {
    try {
      const d = await api("/propositions");
      const liste = d.propositions || [];
      if (!atelierFige) atelierCourant = liste[0] || null;
      dessinerAtelierCourant();
      const zone = $("atelier-historique");
      if (zone) {
        zone.innerHTML = liste.length ? liste.map((p) => {
          const cls = STATUTS_FINIS.indexOf(p.statut) >= 0 ? (p.statut === "refusee" || p.statut === "annulee" ? "ko" : "ok") : "encours";
          return '<button class="hist-ligne" type="button" data-prop="' + esc(p.id) + '"><span>' + esc(p.demande || "modification") + "</span>"
            + '<em class="badge-statut ' + cls + '">' + esc(STATUTS[p.statut] || p.statut || "—") + "</em></button>";
        }).join("") : '<div class="vide-page">Aucune demande pour l’instant.</div>';
      }
      if (atelierCourant && STATUTS_FINIS.indexOf(atelierCourant.statut) < 0) demarrerAtelierBoucle(); else stopAtelier();
    } catch (e) {
      const zone = $("atelier-historique");
      if (zone) zone.innerHTML = '<div class="vide-page">' + esc(e.message) + "</div>";
    }
  }

  function dessinerAtelierCourant() {
    const zone = $("atelier-courant");
    if (!zone) return;
    const p = atelierCourant;
    if (!p) { zone.innerHTML = ""; return; }
    const actif = STATUTS_FINIS.indexOf(p.statut) < 0;
    const cls = actif ? "encours" : p.statut === "refusee" || p.statut === "annulee" ? "ko" : "ok";
    const progres = Math.max(0, Math.min(100, Number(p.progres) || 0));
    const noms = ["agent", "tests", "fusion", "publication"];
    const position = progres < 25 ? 0 : progres < 60 ? 1 : progres < 95 ? 2 : 3;
    const dateMaj = p.maj ? new Date(p.maj) : null;
    const age = dateMaj && !isNaN(dateMaj) ? Math.max(0, Math.round((Date.now() - dateMaj.getTime()) / 1000)) : 0;
    const gele = actif && age > 180;
    // Un run GitHub dure plusieurs minutes et ne s’annule pas : une seule
    // relance toutes les 10 minutes, sinon les runs s’empilent.
    let dernierLancement = 0;
    try { dernierLancement = Number(localStorage.getItem("jarvis_relance_" + p.id) || 0) || 0; } catch (e) { dernierLancement = 0; }
    const attenteRelance = Math.max(0, 600000 - (Date.now() - dernierLancement));
    zone.innerHTML = '<div class="courant"><p class="courant-but">' + esc(p.demande || "modification") + ' <span class="badge-statut ' + cls + '">' + esc(STATUTS[p.statut] || p.statut || "—") + "</span></p>"
      + (actif ? '<div class="barre-progres"><i style="width:' + Math.max(4, progres) + '%"></i></div><div class="etapes">'
        + noms.map((n, i) => '<span class="etape-p' + (i < position ? " faite" : i === position ? " courante" : "") + '">' + n + "</span>").join("") + "</div>" : "")
      + (p.maj ? '<p class="atelier-maj">Dernière activité : ' + esc(ilYA(p.maj)) + "</p>" : "")
      + (gele ? '<p class="feuille-sortie ko">Aucun agent n’a bougé depuis ' + Math.round(age / 60) + " min. La demande est enregistrée mais personne ne la traite.</p>"
        + (attenteRelance > 0
          ? '<p class="atelier-maj">Agent relancé il y a ' + Math.max(1, Math.round((600000 - attenteRelance) / 60000)) + " min. Nouvelle relance possible dans " + Math.ceil(attenteRelance / 60000) + " min.</p>"
          : '<button class="bouton" type="button" id="atelier-relancer">Relancer l’agent</button>') : "")
      + (p.resume ? '<pre class="pre-reponse">' + esc(p.resume) + "</pre>" : "");
    const relancer = $("atelier-relancer");
    if (relancer) relancer.onclick = async () => {
      relancer.disabled = true;
      try {
        await api("/propositions?id=" + encodeURIComponent(p.id), { method: "POST", body: { statut: "validee_web" } });
        try { localStorage.setItem("jarvis_relance_" + p.id, String(Date.now())); } catch (e) { /* mémoire du navigateur fermée */ }
        toast("Agent relancé");
        await chargerAtelier();
      } catch (e) {
        toast("Relance impossible : " + e.message);
        relancer.disabled = false;
      }
    };
  }

  async function lancerAtelier(texte) {
    const demande = String(texte || "").trim();
    if (demande.length < 8) { toast("Décris la modification en quelques mots."); return; }
    const bouton = $("atelier-lancer");
    bouton.disabled = true;
    try {
      const d = await api("/propositions", { method: "POST", body: { demande, cible: "web", direct: true } });
      atelierFige = false;
      $("atelier-demande").value = "";
      $("atelier-compte").textContent = "0 / 600";
      await chargerAtelier();
      if (d.agent === false) {
        toast(d.agentConfigure ? "Demande enregistrée, mais l’agent GitHub n’a pas démarré" : "Demande enregistrée. L’agent GitHub n’est pas configuré");
      } else {
        toast("Demande envoyée : l’agent travaille");
      }
    } catch (e) {
      toast("Envoi impossible : " + e.message);
    } finally {
      bouton.disabled = false;
    }
  }

  function demarrerAtelierBoucle() {
    if (atelierTimer) return;
    atelierTimer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const d = await api("/propositions");
        const liste = d.propositions || [];
        if (liste.length && !atelierFige) { atelierCourant = liste[0]; dessinerAtelierCourant(); }
        const zone = $("atelier-historique");
        if (zone) {
          zone.innerHTML = liste.map((p) => {
            const cls = STATUTS_FINIS.indexOf(p.statut) >= 0 ? (p.statut === "refusee" || p.statut === "annulee" ? "ko" : "ok") : "encours";
            return '<button class="hist-ligne" type="button" data-prop="' + esc(p.id) + '"><span>' + esc(p.demande || "modification") + "</span>"
              + '<em class="badge-statut ' + cls + '">' + esc(STATUTS[p.statut] || p.statut || "—") + "</em></button>";
          }).join("");
        }
        if (!atelierCourant || STATUTS_FINIS.indexOf(atelierCourant.statut) >= 0) stopAtelier();
      } catch (e) { /* coupure passagère : la boucle continue, l'écran garde son état */ }
    }, 4000);
  }

  /* ---------- compte rendu d’une mission ---------- */
  let rapportTimer = null;
  let rapportEssais = 0;
  let rapportId = "";
  let rapportGen = 0;
  let rapportCle = "";

  function stopRapport() {
    rapportGen += 1;
    if (rapportTimer) { clearTimeout(rapportTimer); rapportTimer = null; }
    rapportEssais = 0;
  }

  // Signature de ce qui est affiché : un pas sans changement ne redessine
  // rien (le texte sélectionné et les détails ouverts restent en place).
  function cleMission(m) {
    return JSON.stringify([
      m.statut || "", m.progression || 0, m.erreur || "",
      (m.plan || []).map((t) => t.resultat || ""), m.reponse || "",
    ]);
  }

  function texteRapport(m) {
    const lignes = [m.but || "Mission", ""];
    const d = m.cree ? new Date(m.cree) : null;
    if (d && !isNaN(d)) lignes.push(d.toLocaleString("fr-FR"), "");
    lignes.push("Réponse :", m.reponse || "—", "", "Étapes :");
    (m.plan || []).forEach((t, i) => {
      lignes.push((i + 1) + ". " + (t.titre || "étape") + " — " + (t.role || ""));
      if (t.resultat) lignes.push(t.resultat);
      lignes.push("");
    });
    return lignes.join("\n");
  }

  /* Le compte rendu d'une mission en cours vit : il fait avancer la mission
     (comme la page Agents) et se redessine à chaque étape. Si le serveur ne
     répond pas, il réessaie de plus en plus espacé au lieu de se figer. */
  function suivreRapport(id) {
    stopRapport();
    const gen = rapportGen;
    const tour = async () => {
      let delai = 2000;
      try {
        const d = await api("/agents/run", { method: "POST", body: { id } });
        if (gen !== rapportGen) return;
        rapportEssais = 0;
        if (!d.mission) { stopRapport(); return; }
        if (window.coquilleMissionMaj) window.coquilleMissionMaj(d.mission);
        const zone = $("vue-rapport");
        if (rapportId === String(id) && zone && !zone.hidden && cleMission(d.mission) !== rapportCle) rendreRapport(d.mission);
        if (d.mission.statut === "fini" || d.mission.erreur) {
          stopRapport();
          if (window.coquilleMissions) window.coquilleMissions();
          return;
        }
      } catch (e) {
        if (gen !== rapportGen) return;
        rapportEssais += 1;
        const attente = $("rapport-attente");
        if (attente) attente.textContent = "En attente du serveur (essai " + rapportEssais + ") : " + e.message;
        delai = Math.min(8000, 2000 * Math.pow(2, Math.min(rapportEssais, 2)));
        if (rapportEssais >= 15) {
          stopRapport();
          if (window.coquilleMissions) window.coquilleMissions();
          return;
        }
      }
      if (gen === rapportGen) rapportTimer = setTimeout(tour, delai);
    };
    rapportTimer = setTimeout(tour, 1800);
  }

  function dessinerRapport(m) {
    if (!m) return;
    stopRapport();
    rapportId = String(m.id || "");
    rendreRapport(m);
    if (m.statut !== "fini" && !m.erreur) suivreRapport(m.id);
  }

  function rendreRapport(m) {
    const zone = $("vue-rapport");
    if (!zone || !m) return;
    rapportCle = cleMission(m);
    const fini = m.statut === "fini";
    const actif = !fini && !m.erreur;
    const plan = m.plan || [];
    const faites = plan.filter((t) => t.resultat).length;
    const dateCree = m.cree ? new Date(m.cree) : null;
    const quand = dateCree && !isNaN(dateCree) ? dateCree.toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" }) : "";
    const badge = fini ? '<span class="rapport-badge ok">terminée</span>'
      : m.erreur ? '<span class="rapport-badge ko">arrêtée</span>'
      : '<span class="rapport-badge">en cours · ' + progressionMission(m) + " %</span>";
    const etapes = plan.length ? '<ol class="rapport-etapes">' + plan.map((t, i) => {
      const res = String(t.resultat || "");
      const corps = res
        ? (res.length > 600
          ? '<details><summary>Voir le résultat</summary><div class="md">' + mdTexte(res) + "</div></details>"
          : '<div class="md">' + mdTexte(res) + "</div>")
        : '<p class="rapport-attente">Pas encore de résultat.</p>';
      return '<li class="rapport-etape"><div class="rapport-etape-tete"><span class="rapport-num">' + (i + 1) + "</span><b>" + esc(t.titre || "étape") + "</b><em>" + esc(t.role || "") + "</em></div>" + corps + "</li>";
    }).join("") + "</ol>" : '<div class="vide-page">Aucune étape enregistrée.</div>';
    const reponse = m.reponse
      ? '<div class="rapport-reponse md">' + mdTexte(m.reponse) + "</div>"
      : m.erreur
        ? '<p class="feuille-sortie ko">' + esc(m.erreur) + "</p>"
        : fini
          ? '<div class="vide-page">La mission est terminée sans réponse enregistrée.</div>'
          : '<div class="vide-page">La réponse finale arrive à la fin de la mission.</div>';

    zone.innerHTML = page("Compte rendu", "Ce que l’agent a fait, étape par étape, et sa réponse.",
      '<div class="rapport-meta">' + badge + (quand ? "<span>" + esc(quand) + "</span>" : "")
      + "<span>" + faites + " / " + plan.length + " étapes faites</span></div>"
      + '<h2 style="font-size:15px;margin:0 0 8px">Mission</h2><p class="rapport-but">' + esc(m.but || "") + "</p>"
      + '<section class="page-section" style="margin-top:0"><h2>Réponse finale</h2><section class="carte" style="padding:16px">' + reponse + "</section></section>"
      + '<section class="page-section"><h2>Étapes</h2><section class="carte" style="padding:16px">' + etapes + "</section></section>"
      + (actif ? '<p class="agent-attente" id="rapport-attente">Le compte rendu se met à jour tout seul.</p>' : "")
      + '<div class="rapport-actions"><button class="bouton noir" type="button" id="rapport-copier">Copier le compte rendu</button>'
      + (!fini ? '<button class="bouton" type="button" id="rapport-reprendre">' + (actif ? "Reprendre le suivi" : "Reprendre la mission") + "</button>" : "")
      + '<button class="bouton" type="button" id="rapport-nouveau">Nouvelle mission</button>'
      + '<button class="bouton" type="button" id="rapport-retour">Retour</button>'
      + (!actif ? '<button class="bouton danger" type="button" id="rapport-supprimer">Supprimer</button>' : "")
      + "</div>");
    window.jarvis.titre(m.but || "Compte rendu");
    const copier = $("rapport-copier");
    if (copier) copier.onclick = async () => {
      try {
        await navigator.clipboard.writeText(texteRapport(m));
        toast("Compte rendu copié");
      } catch (e) { toast("Copie impossible : " + e.message); }
    };
    const reprendre = $("rapport-reprendre");
    if (reprendre) reprendre.onclick = () => {
      suivreRapport(m.id);
      toast(actif ? "Suivi relancé" : "Mission relancée");
    };
    const nouveau = $("rapport-nouveau");
    if (nouveau) nouveau.onclick = () => { if (window.coquilleVue) window.coquilleVue("agents"); };
    const retour = $("rapport-retour");
    if (retour) retour.onclick = () => {
      if (window.coquilleRetour) window.coquilleRetour();
      else if (window.coquilleVue) window.coquilleVue("chat");
    };
    const supprimer = $("rapport-supprimer");
    if (supprimer) supprimer.onclick = async () => {
      if (!window.confirm("Supprimer cette mission et son compte rendu ?")) return;
      supprimer.disabled = true;
      try {
        await api("/agents?id=" + encodeURIComponent(m.id), { method: "DELETE" });
        stopRapport();
        rapportId = "";
        toast("Mission supprimée");
        if (window.coquilleMissions) await window.coquilleMissions();
        if (window.coquilleVue) window.coquilleVue("chat");
      } catch (e) {
        toast("Suppression impossible : " + e.message);
        supprimer.disabled = false;
      }
    };
  }

  /* Échap ferme la feuille ouverte (état, Google, site…). */
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const v = document.querySelector(".feuille-voile");
    if (v) { v.remove(); e.preventDefault(); }
  });

  /* ---------- entrée ---------- */
  window.bureauRapport = dessinerRapport;
  window.bureauVue = function (nom) {
    if (nom !== "agents") stopAgent();
    if (nom !== "atelier") stopAtelier();
    if (nom !== "rapport") stopRapport();
    if (nom === "reglages") dessinerReglages();
    else if (nom === "espace") dessinerEspace();
    else if (nom === "agents") dessinerAgents();
    else if (nom === "atelier") dessinerAtelier();
    else if (nom === "connecteurs") dessinerConnecteurs();
  };
  window.bureauConnecteurs = dessinerConnecteurs;
})();
