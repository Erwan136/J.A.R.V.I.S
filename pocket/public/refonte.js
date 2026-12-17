/* JARVIS — panneau « JARVIS 2.0 » (v202, P0 a P2).
 *
 * Un seul bouton flottant ouvre un panneau a onglets qui donne acces a tous
 * les nouveaux modules : memoire v2, proactivite, securite et approbations,
 * savoir source, couts, routines, contexte, missions longues, oreille/voix,
 * mode Live / local et donnees personnelles (export, audit, onboarding).
 * Aucun cadre : DOM natif, fetch, et window.JarvisFlux pour le vocal direct.
 */
(function () {
  "use strict";
  if (typeof document === "undefined" || window.__jarvisRefonte) return;
  window.__jarvisRefonte = true;

  var esc = function (s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  };
  var lire = function (chemin) {
    return fetch(chemin, { headers: { Accept: "application/json" }, cache: "no-store" }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error((d && (d.erreur || d.message)) || ("erreur " + r.status));
        return d;
      });
    });
  };
  var poster = function (chemin, corps, methode) {
    return fetch(chemin, {
      method: methode || "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(corps || {}),
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error((d && d.erreur) || ("erreur " + r.status));
        return d;
      });
    });
  };
  var dire = function (msg) { try { if (typeof window.note === "function") window.note(msg); } catch (e) {} };
  var toast = function (msg) { try { if (typeof window.toast === "function") window.toast(msg); else dire(msg); } catch (e) {} };

  /* ---------- vocal direct (/voice WebSocket : cascade ou Live) ---------- */

  var direct = null;

  function arreterDirect() {
    if (!direct) return;
    var d = direct;
    direct = null;
    try { d.ws && d.ws.close(); } catch (e) {}
    try { d.detacher && d.detacher(); } catch (e) {}
    try { d.flux && d.flux.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    arreterAudioDirect(d);
    try { d.surBarge && clearInterval(d.surBarge); } catch (e) {}
    majBoutonDirect();
  }

  // Vide la file audio et coupe le son en cours immediatement (barge-in).
  function arreterAudioDirect(d) {
    if (!d) return;
    d.epoque = (d.epoque || 0) + 1;
    d.fileTts = [];
    d.enLecture = false;
    d.lecture = false;
    d.repond = false;
    d.fini = false;
    var src = d.srcAudio;
    d.srcAudio = null;
    try { if (src) src.stop(); } catch (e) {}
  }

  function majDirectVive(txt, etat) {
    var el = document.getElementById("jr-direct-vive");
    if (!el) { if (txt) dire(txt); return; }
    el.dataset.etat = etat || "";
    el.textContent = String(txt || "");
  }

  // Lit les morceaux TTS dans l'ordre, un seul a la fois (pas de chevauchement).
  function lancerFileDirect(d) {
    if (d.enLecture || !d.fileTts.length) return;
    var epoque = d.epoque || 0;
    d.enLecture = true;
    (async function () {
      while (direct === d && d.enLecture && epoque === (d.epoque || 0) && d.fileTts.length) {
        var item = d.fileTts.shift();
        if (!item || item.epoque !== epoque) continue;
        await jouerDirect(d, item.audio);
      }
      if (direct === d && epoque === (d.epoque || 0)) {
        d.enLecture = false;
        if (!d.lecture && d.fini) { d.repond = false; d.fini = false; }
      }
    })();
  }

  function majBoutonDirect() {
    var b = document.getElementById("jr-direct-etat");
    if (b) b.textContent = direct ? ("direct actif (" + direct.mode + ")") : "direct arrêté";
  }

  function jouerDirect(d, audio) {
    return new Promise(function (ok) {
      try {
        d.ctxAudio = d.ctxAudio || new (window.AudioContext || window.webkitAudioContext)();
        var ctx = d.ctxAudio;
        if (ctx.state === "suspended") { try { ctx.resume().catch(function () {}); } catch (e) {} }
        var epoque = d.epoque || 0;
        ctx.decodeAudioData(audio.slice ? audio.slice(0) : audio).then(function (buf) {
          if (!direct || direct !== d || epoque !== (d.epoque || 0)) { ok(); return; }
          var src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(ctx.destination);
          d.srcAudio = src;
          d.lecture = true;
          d.debutLecture = Date.now();
          src.onended = function () { if (d.srcAudio === src) { d.srcAudio = null; d.lecture = false; } ok(); };
          src.start(0);
          setTimeout(function () { if (d.srcAudio === src) { d.srcAudio = null; d.lecture = false; } ok(); }, 30000);
        }).catch(function () { ok(); });
      } catch (e) { ok(); }
    });
  }

  async function demarrerDirect(mode) {
    arreterDirect();
    if (!window.JarvisFlux || !window.JarvisFlux.fluxPossible()) { toast("vocal direct indisponible sur ce navigateur"); return; }
    var proto = location.protocol === "https:" ? "wss:" : "ws:";
    var d = { mode: mode === "live" ? "live" : "cascade", ws: null, fileAudio: [], lecture: false, srcAudio: null, fileTts: [], enLecture: false, epoque: 0, reponse: "", repond: false, fini: false, echoOk: false, debutLecture: 0 };
    direct = d;
    majBoutonDirect();
    try {
      var flux = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      // Un arret ou un autre demarrage pendant la demande de micro ne doit pas
      // laisser un micro orphelin ni lancer deux sessions.
      if (direct !== d) { try { flux.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} return; }
      d.flux = flux;
      try {
        var pisteDirect = flux.getAudioTracks()[0];
        var regDirect = pisteDirect && pisteDirect.getSettings ? pisteDirect.getSettings() : {};
        d.echoOk = regDirect.echoCancellation === true;
      } catch (e) { d.echoOk = false; }
      var AC = window.AudioContext || window.webkitAudioContext;
      d.ctx = new AC();
      if (d.ctx.state === "suspended") { try { await d.ctx.resume(); } catch (e) {} }
      if (direct !== d) { try { flux.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} try { d.ctx.close(); } catch (e) {} return; }
      var src = d.ctx.createMediaStreamSource(flux);
      var attache = await window.JarvisFlux.attacherPcm(d.ctx, src, function (buffer) {
        if (!direct || direct !== d) return;
        if (d.ws && d.ws.readyState === 1) { try { d.ws.send(buffer); } catch (e) {} }
        else if (d.fileAudio.length < 80) d.fileAudio.push(buffer);
      });
      if (direct !== d) {
        try { attache && attache.detacher && attache.detacher(); } catch (e) {}
        try { flux.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
        try { d.ctx.close(); } catch (e) {}
        return;
      }
      d.detacher = attache.detacher;
      var ws = new WebSocket(proto + "//" + location.host + "/voice");
      d.ws = ws;
      ws.binaryType = "arraybuffer";
      ws.onopen = function () {
        try { ws.send(JSON.stringify({ type: "config", mode: d.mode, canal: "voix" })); } catch (e) {}
        while (d.fileAudio.length && ws.readyState === 1) { try { ws.send(d.fileAudio.shift()); } catch (e) {} }
      };
      ws.onmessage = async function (ev) {
        if (typeof ev.data !== "string") return;
        var m = null;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (!m || !m.type) return;
        if (m.type === "bienvenue") { dire("vocal direct prêt"); return; }
        if (m.type === "pret") { dire("direct : " + (m.fournisseur || m.mode || "")); return; }
        if (m.type === "interim" || m.type === "eager" || m.type === "reprise") {
          majDirectVive("… " + (m.texte || ""), "ecoute"); return;
        }
        if (m.type === "final") {
          d.reponse = "";
          d.repond = true;
          d.fini = false;
          majDirectVive("« " + (m.texte || "") + " »", "final"); return;
        }
        if (m.type === "ack") { d.reponse = String(m.texte || ""); d.repond = true; majDirectVive(d.reponse, "parle"); return; }
        if (m.type === "token") {
          d.reponse = (d.reponse + String(m.texte || "")).slice(-1200);
          d.repond = true;
          majDirectVive(d.reponse, "parle"); return;
        }
        if (m.type === "fin") {
          d.fini = true;
          if (!d.lecture && !d.enLecture && !d.fileTts.length) { d.repond = false; d.fini = false; }
          return;
        }
        if (m.type === "tts_erreur") { dire("voix indisponible : " + (m.message || "")); return; }
        if (m.type === "tts" && m.audio) {
          var bin = atob(m.audio);
          var octets = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) octets[i] = bin.charCodeAt(i);
          var donneesAudio = octets.buffer;
          // Le mode Live renvoie du PCM brut 24 kHz : on l'emballe en WAV.
          if (m.mime && /pcm/i.test(String(m.mime))) {
            var taux = Number((/rate=(\d+)/.exec(String(m.mime)) || [])[1]) || 24000;
            var pcm = new Int16Array(octets.buffer, 0, Math.floor(octets.length / 2));
            if (window.JarvisFlux && JarvisFlux.pcm16VersWav) donneesAudio = JarvisFlux.pcm16VersWav(pcm, taux);
          }
          d.repond = true;
          d.fileTts.push({ audio: donneesAudio, epoque: d.epoque || 0 });
          lancerFileDirect(d);
          return;
        }
        if (m.type === "coupe") { arreterAudioDirect(d); majDirectVive("voix coupée", ""); return; }
        if (m.type === "indisponible" || m.type === "erreur") { dire("direct indisponible : " + (m.raison || m.message || "")); arreterDirect(); return; }
        if (m.type === "info") { dire(m.message || ""); }
      };
      ws.onerror = function () { dire("direct en erreur"); arreterDirect(); };
      ws.onclose = function () { if (direct === d) arreterDirect(); };
      // Barge-in local : parler par-dessus JARVIS coupe sa voix.
      var ana = d.ctx.createAnalyser();
      ana.fftSize = 1024;
      src.connect(ana);
      var tampon = new Float32Array(1024);
      var fort = 0;
      d.surBarge = setInterval(function () {
        // Arme uniquement pendant la lecture audio reelle (pas avant le TTS
        // ni dans les blancs), et seulement si l'annulation d'echo est active.
        if (!direct || direct !== d || !d.lecture || !d.echoOk) { fort = 0; return; }
        // Garde de 160 ms apres le debut du son pour ignorer l'attaque du HP.
        if (Date.now() - (d.debutLecture || 0) < 160) { fort = 0; return; }
        ana.getFloatTimeDomainData(tampon);
        var s = 0;
        for (var k = 0; k < tampon.length; k++) s += tampon[k] * tampon[k];
        var rms = Math.sqrt(s / tampon.length);
        // 3 mesures de 60 ms au-dessus du seuil = ~180 ms : la voix s'arrete
        // avant 300 ms, et l'annulation d'echo evite de se couper soi-meme.
        if (rms > 0.05) fort += 1; else fort = 0;
        if (fort >= 3) {
          fort = 0;
          try { ws.send(JSON.stringify({ type: "stop" })); } catch (e) {}
          arreterAudioDirect(d);
          majDirectVive("je vous écoute…", "ecoute");
        }
      }, 60);
      toast("mode " + d.mode + " : parle, JARVIS répond en direct");
    } catch (e) {
      arreterDirect();
      toast("micro refusé ou vocal direct impossible : " + (window.JarvisFlux ? window.JarvisFlux.messageMicro(e) : String(e && e.message || e)));
    }
  }

  /* ---------- panneau ---------- */

  var ONGLETS = [
    ["memoire", "Mémoire"],
    ["proactivite", "Proactivité"],
    ["securite", "Sécurité"],
    ["savoir", "Savoir"],
    ["couts", "Coûts"],
    ["mesures", "Mesures"],
    ["routines", "Routines"],
    ["contexte", "Contexte"],
    ["missions", "Missions"],
    ["voix", "Oreille & voix"],
    ["direct", "Live & local"],
    ["donnees", "Données"],
  ];

  function dessiner() {
    if (document.getElementById("jr-refonte")) return;
    var style = document.createElement("style");
    style.textContent = [
      "#jr-fab{position:fixed;left:14px;bottom:14px;z-index:9500;width:46px;height:46px;border-radius:50%;border:1px solid rgba(245,196,111,.55);background:#1c1a17;color:#f5c46f;font:600 12px/1 system-ui,sans-serif;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.28)}",
      "#jr-refonte{position:fixed;inset:0;z-index:9600;background:rgba(12,11,9,.55);display:flex;align-items:center;justify-content:center;padding:12px}",
      "#jr-refonte[hidden]{display:none}",
      ".jr-boite{width:min(760px,100%);max-height:88vh;display:flex;flex-direction:column;background:#fbf7ef;color:#1c1a17;border:1px solid rgba(28,26,23,.16);border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.35);font:14px/1.45 system-ui,sans-serif;overflow:hidden}",
      ".jr-tete{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid rgba(28,26,23,.1);background:#1c1a17;color:#f6f1e7}",
      ".jr-tete b{font-size:15px;letter-spacing:.04em}",
      ".jr-tete button{margin-left:auto;background:none;border:1px solid rgba(246,241,231,.3);color:#f6f1e7;border-radius:8px;padding:5px 10px;cursor:pointer}",
      ".jr-onglets{display:flex;flex-wrap:wrap;gap:4px;padding:8px 10px;border-bottom:1px solid rgba(28,26,23,.08)}",
      ".jr-onglets button{border:1px solid rgba(28,26,23,.15);background:#fff;border-radius:999px;padding:5px 10px;font:12px system-ui,sans-serif;cursor:pointer}",
      ".jr-onglets button.actif{background:#1c1a17;color:#f5c46f;border-color:#1c1a17}",
      ".jr-corps{padding:14px;overflow:auto;flex:1}",
      ".jr-corps h3{margin:12px 0 6px;font-size:13px;letter-spacing:.06em;text-transform:uppercase;opacity:.65}",
      ".jr-corps textarea,.jr-corps input{width:100%;box-sizing:border-box;border:1px solid rgba(28,26,23,.2);border-radius:8px;padding:8px;font:13px/1.4 system-ui,sans-serif;background:#fff}",
      ".jr-corps textarea{min-height:70px;resize:vertical}",
      ".jr-ligne{display:flex;gap:6px;align-items:center;margin:4px 0}",
      ".jr-ligne > *{flex:1}",
      ".jr-ligne button,.jr-corps .jr-btn{flex:none;border:1px solid rgba(28,26,23,.2);background:#fff;border-radius:8px;padding:6px 10px;font:12px system-ui,sans-serif;cursor:pointer}",
      ".jr-corps .jr-btn{background:#1c1a17;color:#f5c46f;border-color:#1c1a17}",
      ".jr-corps ul{margin:6px 0;padding-left:18px}",
      ".jr-corps li{margin:4px 0}",
      ".jr-aide{opacity:.65;font-size:12px}",
      ".jr-ok{color:#1c6b3a}.jr-ko{color:#a02b1f}",
      ".jr-vive{min-height:22px;margin:10px 0 0;padding:8px 10px;border:1px solid rgba(28,26,23,.14);border-radius:8px;background:#fff;font:13px/1.5 system-ui,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere}",
      ".jr-vive:empty{display:none}.jr-vive[data-etat=\"ecoute\"]{border-color:rgba(59,110,165,.4)}",
    ].join("");
    document.head.appendChild(style);
    var fab = document.createElement("button");
    fab.id = "jr-fab";
    fab.type = "button";
    fab.title = "JARVIS 2.0 — mémoire, sécurité, savoir, coûts, Live";
    fab.textContent = "2.0";
    document.body.appendChild(fab);
    var voile = document.createElement("div");
    voile.id = "jr-refonte";
    voile.hidden = true;
    voile.innerHTML = '<div class="jr-boite" role="dialog" aria-label="JARVIS 2.0">'
      + '<div class="jr-tete"><b>JARVIS 2.0</b><span class="jr-aide" id="jr-direct-etat"></span><button type="button" id="jr-fermer">Fermer</button></div>'
      + '<div class="jr-onglets" id="jr-onglets"></div><div class="jr-corps" id="jr-corps"></div></div>';
    document.body.appendChild(voile);
    var nav = document.getElementById("jr-onglets");
    ONGLETS.forEach(function (o) {
      var b = document.createElement("button");
      b.type = "button"; b.dataset.onglet = o[0]; b.textContent = o[1];
      b.addEventListener("click", function () { ouvrirOnglet(o[0]); });
      nav.appendChild(b);
    });
    fab.addEventListener("click", function () { voile.hidden = false; ouvrirOnglet("memoire"); });
    document.getElementById("jr-fermer").addEventListener("click", function () { voile.hidden = true; });
    voile.addEventListener("click", function (e) { if (e.target === voile) voile.hidden = true; });
    majBoutonDirect();
  }

  var ongletActif = "memoire";
  function corps() { return document.getElementById("jr-corps"); }
  function message(txt, mauvais) {
    var zone = document.getElementById("jr-message");
    if (!zone) return;
    zone.className = mauvais ? "jr-ko" : "jr-ok";
    zone.textContent = txt || "";
  }
  function surErreur(e) { message(String(e && e.message || e), true); }

  async function ouvrirOnglet(nom) {
    ongletActif = nom;
    document.querySelectorAll("#jr-onglets button").forEach(function (b) { b.classList.toggle("actif", b.dataset.onglet === nom); });
    var c = corps();
    c.innerHTML = '<p class="jr-aide">Chargement…</p>';
    try {
      if (nom === "memoire") await ongletMemoire(c);
      else if (nom === "proactivite") await ongletProactivite(c);
      else if (nom === "securite") await ongletSecurite(c);
      else if (nom === "savoir") await ongletSavoir(c);
      else if (nom === "couts") await ongletCouts(c);
      else if (nom === "mesures") await ongletMesures(c);
      else if (nom === "routines") await ongletRoutines(c);
      else if (nom === "contexte") await ongletContexte(c);
      else if (nom === "missions") await ongletMissions(c);
      else if (nom === "voix") await ongletVoix(c);
      else if (nom === "direct") await ongletDirect(c);
      else if (nom === "donnees") await ongletDonnees(c);
    } catch (e) {
      c.innerHTML = '<p id="jr-message" class="jr-ko"></p>';
      surErreur(e);
    }
  }

  /* ---------- onglets ---------- */

  async function ongletMemoire(c) {
    var d = await lire("/memoire/v2");
    var fichiers = d.fichiers || [];
    var html = '<p id="jr-message" class="jr-ok"></p><h3>Fichiers mémoire</h3>';
    fichiers.forEach(function (f, i) {
      html += '<div><b>' + esc(f.nom) + '</b> <span class="jr-aide">' + esc(f.titre || "") + ' · ' + esc(f.caracteres != null ? f.caracteres + " caractères" : "") + '</span>'
        + '<textarea data-fichier="' + esc(f.nom) + '" rows="4">' + esc(f.contenu || "") + '</textarea>'
        + '<div class="jr-ligne"><button type="button" class="jr-btn" data-enregistrer="' + i + '">Enregistrer</button></div></div>';
    });
    html += '<div class="jr-ligne"><button type="button" class="jr-btn" id="jr-reverie">Lancer la rêverie</button></div>';
    html += '<h3>Faits connus (' + (d.faits || []).length + ')</h3><ul>';
    (d.faits || []).slice(0, 30).forEach(function (f) {
      html += '<li>' + esc(f.texte) + ' <span class="jr-aide">' + esc(f.categorie || "") + ' · ' + esc(f.confiance || "") + '%</span>'
        + ' <button type="button" data-invalider="' + esc(f.id) + '">Invalider</button></li>';
    });
    html += '</ul><div class="jr-ligne"><input id="jr-fait-texte" placeholder="Ajouter un fait (ex. : je bois mon café sans sucre)" />'
      + '<button type="button" class="jr-btn" id="jr-fait-ajouter">Ajouter</button></div>';
    c.innerHTML = html;
    c.querySelectorAll("[data-enregistrer]").forEach(function (b) {
      b.addEventListener("click", async function () {
        var i = Number(b.dataset.enregistrer);
        var ta = c.querySelector('[data-fichier="' + fichiers[i].nom + '"]');
        try { await poster("/memoire/v2", { fichier: fichiers[i].nom, contenu: ta.value }); message("Fichier " + fichiers[i].nom + " enregistré."); } catch (e) { surErreur(e); }
      });
    });
    c.querySelectorAll("[data-invalider]").forEach(function (b) {
      b.addEventListener("click", async function () {
        try { await poster("/memoire/v2/faits", { action: "invalider", id: Number(b.dataset.invalider) }); toast("fait invalidé"); await ouvrirOnglet("memoire"); } catch (e) { surErreur(e); }
      });
    });
    document.getElementById("jr-fait-ajouter").addEventListener("click", async function () {
      var v = document.getElementById("jr-fait-texte").value.trim();
      if (!v) return;
      try { await poster("/memoire/v2/faits", { texte: v }); toast("fait ajouté"); await ouvrirOnglet("memoire"); } catch (e) { surErreur(e); }
    });
    document.getElementById("jr-reverie").addEventListener("click", async function () {
      try { var r = await poster("/memoire/v2/reverie", {}); message("Rêverie terminée : " + (r.resume || r.faits || "consolidation faite")); } catch (e) { surErreur(e); }
    });
  }

  async function ongletProactivite(c) {
    var etat = await lire("/proactivite/etat");
    var reg = etat.reglages || etat || {};
    var enPause = Number(reg.plafondJour) === 0;
    c.innerHTML = '<p id="jr-message" class="jr-ok"></p><h3>Réglages</h3>'
      + '<p>' + (enPause ? '<b>En pause</b>' : '<b>Actif</b>') + ' · heures calmes : ' + esc(reg.heuresCalmesDebut != null ? reg.heuresCalmesDebut : 22) + ' h → ' + esc(reg.heuresCalmesFin != null ? reg.heuresCalmesFin : 7) + ' h · plafond : ' + esc(reg.plafondJour != null ? reg.plafondJour : 4) + ' alertes/jour · seuil : ' + esc(reg.seuil != null ? reg.seuil : 55) + '</p>'
      + '<div class="jr-ligne"><button type="button" class="jr-btn" id="jr-proactif-bascule">' + (enPause ? "Réactiver" : "Mettre en pause") + '</button>'
      + '<button type="button" class="jr-btn" id="jr-brief-matin">Brief du matin</button><button type="button" class="jr-btn" id="jr-brief-soir">Brief du soir</button></div>'
      + '<h3>Derniers briefs</h3><div id="jr-briefs" class="jr-aide">Chargement…</div>'
      + '<h3>Signaux</h3><div id="jr-signaux" class="jr-aide">Chargement…</div>';
    var briefs = etat.briefs || [];
    if (briefs.length) {
      var zoneBriefs = document.getElementById("jr-briefs");
      zoneBriefs.innerHTML = '<ul>' + briefs.map(function (b) {
        return '<li><b>' + esc(b.type === "soir" ? "Soir" : "Matin") + ' · ' + esc(b.jour || "") + '</b> <span class="jr-aide">' + esc(String(b.texte || "").slice(0, 140)) + ' · ' + esc(b.statut || "") + '</span>'
          + (b.statut === "envoye" || b.statut === "propose" ? ' <button type="button" data-brief-oui="' + esc(b.id) + '">C\'est fait</button> <button type="button" data-brief-reporter="' + esc(b.id) + '">Reporter</button>' : '')
          + '</li>';
      }).join("") + '</ul>';
      c.querySelectorAll("[data-brief-oui]").forEach(function (btn) {
        btn.addEventListener("click", async function () { try { var r = await poster("/brief/action", { id: Number(btn.dataset.briefOui), action: "oui" }); toast(r.message || "noté"); await ouvrirOnglet("proactivite"); } catch (e) { surErreur(e); } });
      });
      c.querySelectorAll("[data-brief-reporter]").forEach(function (btn) {
        btn.addEventListener("click", async function () { try { var r = await poster("/brief/action", { id: Number(btn.dataset.briefReporter), action: "reporter" }); toast(r.message || "reporté"); await ouvrirOnglet("proactivite"); } catch (e) { surErreur(e); } });
      });
    } else document.getElementById("jr-briefs").innerHTML = '<span class="jr-aide">Aucun brief pour le moment.</span>';
    try {
      var s = await lire("/proactivite/signaux");
      var signaux = s.signaux || s || [];
      document.getElementById("jr-signaux").innerHTML = Array.isArray(signaux) && signaux.length
        ? '<ul>' + signaux.map(function (x) { return '<li>' + esc(x.titre || x.texte || x.type || JSON.stringify(x)) + (x.score != null ? ' <span class="jr-aide">score ' + esc(x.score) + '</span>' : '') + '</li>'; }).join("") + '</ul>'
        : '<span class="jr-aide">Aucun signal pour le moment.</span>';
    } catch (e) { document.getElementById("jr-signaux").textContent = String(e.message || e); }
    document.getElementById("jr-proactif-bascule").addEventListener("click", async function () {
      try { await poster("/proactivite/reglages", { plafondJour: enPause ? 4 : 0 }); toast("réglages enregistrés"); await ouvrirOnglet("proactivite"); } catch (e) { surErreur(e); }
    });
    document.getElementById("jr-brief-matin").addEventListener("click", async function () {
      try { var r = await poster("/proactivite/brief", { type: "matin" }); message(r.texte || "Brief du matin prêt."); } catch (e) { surErreur(e); }
    });
    document.getElementById("jr-brief-soir").addEventListener("click", async function () {
      try { var r = await poster("/proactivite/brief", { type: "soir" }); message(r.texte || "Brief du soir prêt."); } catch (e) { surErreur(e); }
    });
  }

  async function ongletSecurite(c) {
    var r = await lire("/outils/registre");
    var ap = await lire("/approbations").catch(function () { return {}; });
    var outils = r.outils || r.registre || [];
    var appros = ap.approbations || ap.enAttente || [];
    var html = '<p id="jr-message" class="jr-ok"></p><h3>Approbations en attente</h3>';
    if (appros.length) {
      html += '<ul>' + appros.map(function (a) {
        return '<li>' + esc(a.outil) + ' <span class="jr-aide">' + esc(a.resume || JSON.stringify(a.args || {}).slice(0, 120)) + '</span> '
          + '<button type="button" data-approuver="' + esc(a.id) + '" data-jeton="' + esc(a.jeton || "") + '">Valider</button> '
          + '<button type="button" data-refuser="' + esc(a.id) + '" data-jeton="' + esc(a.jeton || "") + '">Refuser</button></li>';
      }).join("") + '</ul>';
    } else html += '<p class="jr-aide">Aucune approbation en attente.</p>';
    html += '<h3>Registre des outils (' + outils.length + ')</h3><ul>';
    outils.slice(0, 60).forEach(function (o) {
      html += '<li>' + esc(o.nom || o.outil || o) + ' <span class="jr-aide">' + esc(o.risque || "") + (o.description ? " · " + esc(String(o.description).slice(0, 90)) : "") + '</span></li>';
    });
    html += '</ul><h3>Journal d\'audit</h3><div id="jr-audit" class="jr-aide">Chargement…</div>';
    c.innerHTML = html;
    c.querySelectorAll("[data-approuver]").forEach(function (b) {
      b.addEventListener("click", async function () {
        try { await poster("/approbations", { id: b.dataset.approuver, jeton: b.dataset.jeton, decision: "approuver" }); toast("approuvé"); await ouvrirOnglet("securite"); } catch (e) { surErreur(e); }
      });
    });
    c.querySelectorAll("[data-refuser]").forEach(function (b) {
      b.addEventListener("click", async function () {
        try { await poster("/approbations", { id: b.dataset.refuser, jeton: b.dataset.jeton, decision: "refuser" }); toast("refusé"); await ouvrirOnglet("securite"); } catch (e) { surErreur(e); }
      });
    });
    try {
      var au = await lire("/audit?limite=20");
      var lignes = au.lignes || au.audit || au.journal || [];
      document.getElementById("jr-audit").innerHTML = lignes.length ? '<ul>' + lignes.slice(0, 20).map(function (l) {
        return '<li>' + esc(l.quand || "") + ' · ' + esc(l.outil || "") + ' · ' + esc(l.statut || l.risque || "") + '</li>';
      }).join("") + '</ul>' : '<span class="jr-aide">Journal vide.</span>';
    } catch (e) { document.getElementById("jr-audit").textContent = String(e.message || e); }
  }

  async function ongletSavoir(c) {
    c.innerHTML = '<p id="jr-message" class="jr-ok"></p><h3>Ajouter un document</h3>'
      + '<div class="jr-ligne"><input id="jr-doc-titre" placeholder="Titre (ex. : cours de maths chapitre 4)" /></div>'
      + '<textarea id="jr-doc-texte" placeholder="Colle ici le texte du document"></textarea>'
      + '<div class="jr-ligne"><button type="button" class="jr-btn" id="jr-doc-ajouter">Indexer</button></div>'
      + '<h3>Rechercher dans le savoir</h3><div class="jr-ligne"><input id="jr-doc-req" placeholder="ta question" /><button type="button" class="jr-btn" id="jr-doc-chercher">Chercher</button></div>'
      + '<div id="jr-doc-res" class="jr-aide"></div>';
    document.getElementById("jr-doc-ajouter").addEventListener("click", async function () {
      var titre = document.getElementById("jr-doc-titre").value.trim();
      var texte = document.getElementById("jr-doc-texte").value.trim();
      if (!texte) { message("Texte vide.", true); return; }
      try { var r = await poster("/connaissance/ajouter", { titre: titre || "document", texte: texte, source: "panneau" }); message("Document indexé (" + (r.chunks || r.parties || 1) + " morceaux)."); } catch (e) { surErreur(e); }
    });
    document.getElementById("jr-doc-chercher").addEventListener("click", async function () {
      var q = document.getElementById("jr-doc-req").value.trim();
      if (!q) return;
      try {
        var r = await poster("/connaissance/rechercher", { question: q });
        var res = r.resultats || [];
        document.getElementById("jr-doc-res").innerHTML = res.length
          ? '<ul>' + res.slice(0, 6).map(function (x) { return '<li><b>' + esc(x.titre || x.source || "source") + '</b> — ' + esc(String(x.texte || x.extrait || "").slice(0, 220)) + ' <span class="jr-aide">score ' + esc(Math.round((x.score || 0) * 100) / 100) + '</span></li>'; }).join("") + '</ul>'
          : "Aucun résultat.";
      } catch (e) { surErreur(e); }
    });
  }

  async function ongletCouts(c) {
    var d = await lire("/couts/jour");
    var jour = d.jour || d;
    var html = '<p id="jr-message" class="jr-ok"></p><h3>Coûts du jour</h3>';
    html += '<p>Total : <b>' + esc((jour.totalUsd != null ? jour.totalUsd : (d.totalUsd || 0))) + ' $</b> · ' + esc(jour.appels != null ? jour.appels : (d.appels || 0)) + ' appels</p>';
    var lignes = jour.parFournisseur || d.parFournisseur || d.fournisseurs || [];
    if (Array.isArray(lignes) && lignes.length) {
      html += '<ul>' + lignes.map(function (l) { return '<li>' + esc(l.fournisseur || l.nom) + ' : ' + esc(l.coutUsd != null ? l.coutUsd + " $" : "") + ' <span class="jr-aide">' + esc(l.appels != null ? l.appels + " appels" : "") + '</span></li>'; }).join("") + '</ul>';
    }
    c.innerHTML = html;
  }

  async function ongletMesures(c) {
    var d = await lire("/cockpit/mesures?n=200");
    var p50 = d.p50 || {}; var p95 = d.p95 || {};
    var html = '<p id="jr-message" class="jr-ok"></p><h3>Latence par étage (' + esc(d.nombre || 0) + ' tours)</h3>'
      + '<ul>'
      + '<li>Oreille (STT) : p50 <b>' + esc(p50.oreilleMs != null ? p50.oreilleMs + " ms" : "—") + '</b> · p95 ' + esc(p95.oreilleMs != null ? p95.oreilleMs + " ms" : "—") + '</li>'
      + '<li>Silence de fin : p50 ' + esc(p50.silenceMs != null ? p50.silenceMs + " ms" : "—") + ' · p95 ' + esc(p95.silenceMs != null ? p95.silenceMs + " ms" : "—") + '</li>'
      + '<li>Premier jeton : p50 ' + esc(p50.premierJetonMs != null ? p50.premierJetonMs + " ms" : "—") + ' · p95 ' + esc(p95.premierJetonMs != null ? p95.premierJetonMs + " ms" : "—") + '</li>'
      + '<li>Premier son : p50 ' + esc(p50.premierSonMs != null ? p50.premierSonMs + " ms" : "—") + ' · p95 ' + esc(p95.premierSonMs != null ? p95.premierSonMs + " ms" : "—") + '</li>'
      + '<li>Fin du tour : p50 ' + esc(p50.finMs != null ? p50.finMs + " ms" : "—") + ' · p95 ' + esc(p95.finMs != null ? p95.finMs + " ms" : "—") + '</li>'
      + '<li>Barge-in (coupure) : p50 <b>' + esc(p50.interruptionMs != null ? p50.interruptionMs + " ms" : "—") + '</b> · p95 ' + esc(p95.interruptionMs != null ? p95.interruptionMs + " ms" : "—") + ' · ' + esc(d.bargeIn || 0) + ' interruption(s)</li>'
      + '</ul><p class="jr-aide">Réponses locales : ' + esc(d.tauxLocal != null ? Math.round(d.tauxLocal * 100) + " %" : "—") + '</p>';
    var four = d.fournisseurs || {};
    if (Object.keys(four).length) {
      html += '<h3>Par oreille</h3><ul>' + Object.keys(four).map(function (f) {
        var v = four[f] || {};
        return '<li>' + esc(f) + ' : ' + esc(v.nombre || 0) + ' tours · p50 ' + esc(v.oreilleP50 != null ? v.oreilleP50 + " ms" : "—") + ' · p95 ' + esc(v.oreilleP95 != null ? v.oreilleP95 + " ms" : "—") + '</li>';
      }).join("") + '</ul>';
    }
    c.innerHTML = html;
  }

  async function ongletRoutines(c) {
    var r = await lire("/routines");
    var p = await lire("/routines/propositions").catch(function () { return {}; });
    var routines = r.routines || [];
    var props = p.propositions || [];
    var html = '<p id="jr-message" class="jr-ok"></p><h3>Mes routines (' + routines.length + ')</h3>';
    html += routines.length ? '<ul>' + routines.map(function (x) {
      return '<li>' + esc(x.nom || x.declencheur) + ' <span class="jr-aide">' + esc(x.declencheur || "") + ' · ' + ((x.etapes || x.actions || []).length) + ' étape(s)</span> '
        + '<button type="button" data-routine-exec="' + esc(x.id) + '">Exécuter</button> '
        + '<button type="button" data-routine-sup="' + esc(x.id) + '">Supprimer</button></li>';
    }).join("") + '</ul>' : '<p class="jr-aide">Aucune routine enregistrée.</p>';
    html += '<h3>Propositions</h3>';
    html += props.length ? '<ul>' + props.map(function (x) {
      return '<li>' + esc(x.nom || x.declencheur) + ' <span class="jr-aide">' + esc(x.raison || (x.occurrences ? x.occurrences + " fois" : "")) + '</span> '
        + '<button type="button" data-prop-ok="' + esc(x.id) + '">Accepter</button> '
        + '<button type="button" data-prop-non="' + esc(x.id) + '">Refuser</button></li>';
    }).join("") + '</ul>' : '<p class="jr-aide">Aucune proposition pour l\'instant.</p>';
    c.innerHTML = html;
    c.querySelectorAll("[data-routine-exec]").forEach(function (b) {
      b.addEventListener("click", async function () {
        try { var res = await poster("/routines/executer", { id: b.dataset.routineExec }); message(res.ok === false ? "Échec : " + (res.erreur || "") : "Routine exécutée."); } catch (e) { surErreur(e); }
      });
    });
    c.querySelectorAll("[data-routine-sup]").forEach(function (b) {
      b.addEventListener("click", async function () {
        try { await poster("/routines/supprimer", { id: b.dataset.routineSup }); toast("routine supprimée"); await ouvrirOnglet("routines"); } catch (e) { surErreur(e); }
      });
    });
    c.querySelectorAll("[data-prop-ok]").forEach(function (b) {
      b.addEventListener("click", async function () {
        try { await poster("/routines/propositions", { id: b.dataset.propOk, decision: "accepter" }); toast("routine créée"); await ouvrirOnglet("routines"); } catch (e) { surErreur(e); }
      });
    });
    c.querySelectorAll("[data-prop-non]").forEach(function (b) {
      b.addEventListener("click", async function () {
        try { await poster("/routines/propositions", { id: b.dataset.propNon, decision: "refuser" }); toast("proposition refusée"); await ouvrirOnglet("routines"); } catch (e) { surErreur(e); }
      });
    });
  }

  async function ongletContexte(c) {
    var d = await lire("/contexte");
    c.innerHTML = '<p id="jr-message" class="jr-ok"></p><h3>Contexte ambiant</h3>'
      + '<p class="jr-aide">Position : ' + esc(d.position ? (d.position.lieu || (d.position.lat + ", " + d.position.lon)) : "non enregistrée") + '</p>'
      + '<div class="jr-ligne"><button type="button" class="jr-btn" id="jr-pos">Utiliser ma position</button></div>'
      + '<pre style="white-space:pre-wrap;font:12px/1.4 system-ui,sans-serif;background:#fff;border:1px solid rgba(28,26,23,.12);border-radius:8px;padding:8px">' + esc(JSON.stringify(d, null, 2)).slice(0, 4000) + '</pre>';
    document.getElementById("jr-pos").addEventListener("click", function () {
      if (!navigator.geolocation) { message("Géolocalisation indisponible.", true); return; }
      navigator.geolocation.getCurrentPosition(async function (p) {
        try { await poster("/contexte/position", { lat: p.coords.latitude, lon: p.coords.longitude }); toast("position enregistrée"); await ouvrirOnglet("contexte"); } catch (e) { surErreur(e); }
      }, function (e) { message("Position refusée : " + (e.message || ""), true); }, { timeout: 8000 });
    });
  }

  async function ongletMissions(c) {
    var d = await lire("/missions/longues");
    var missions = d.missions || [];
    var html = '<p id="jr-message" class="jr-ok"></p><h3>Missions longues</h3>';
    html += missions.length ? '<ul>' + missions.map(function (m) {
      var etapes = m.etapes || [];
      var faites = etapes.filter(function (e) { return e.statut === "fait" || e.fait; }).length;
      return '<li><b>' + esc(m.but || m.titre || ("mission " + m.id)) + '</b> <span class="jr-aide">' + esc(m.statut || "") + ' · ' + faites + '/' + etapes.length + ' étapes</span> '
        + (m.statut === "en_cours" ? '<button type="button" data-mission-avancer="' + esc(m.id) + '">Avancer</button> ' : '')
        + (m.statut === "attente_validation" ? '<button type="button" data-mission-valider="' + esc(m.id) + '">Valider l\'étape</button> <button type="button" data-mission-refuser="' + esc(m.id) + '">Refuser</button> ' : '')
        + (m.statut === "en_attente_reprise" ? '<button type="button" data-mission-valider="' + esc(m.id) + '">Reprendre</button> ' : '')
        + '<button type="button" data-mission-annuler="' + esc(m.id) + '">Annuler</button></li>';
    }).join("") + '</ul>' : '<p class="jr-aide">Aucune mission longue.</p>';
    html += '<div class="jr-ligne"><input id="jr-mission-but" placeholder="Nouvelle mission (ex. : préparer mon exposé d\'histoire)" /><button type="button" class="jr-btn" id="jr-mission-creer">Créer</button></div>';
    c.innerHTML = html;
    document.getElementById("jr-mission-creer").addEventListener("click", async function () {
      var but = document.getElementById("jr-mission-but").value.trim();
      if (!but) return;
      try { await poster("/missions/longues", { but: but }); toast("mission créée"); await ouvrirOnglet("missions"); } catch (e) { surErreur(e); }
    });
    c.querySelectorAll("[data-mission-avancer]").forEach(function (b) {
      b.addEventListener("click", async function () {
        try { await poster("/missions/longues/avancer", { id: Number(b.dataset.missionAvancer) }); toast("étape avancée"); await ouvrirOnglet("missions"); } catch (e) { surErreur(e); }
      });
    });
    c.querySelectorAll("[data-mission-valider]").forEach(function (b) {
      b.addEventListener("click", async function () {
        try { await poster("/missions/longues/valider", { id: Number(b.dataset.missionValider), ok: true }); toast("étape validée"); await ouvrirOnglet("missions"); } catch (e) { surErreur(e); }
      });
    });
    c.querySelectorAll("[data-mission-refuser]").forEach(function (b) {
      b.addEventListener("click", async function () {
        try { await poster("/missions/longues/valider", { id: Number(b.dataset.missionRefuser), ok: false }); toast("étape refusée"); await ouvrirOnglet("missions"); } catch (e) { surErreur(e); }
      });
    });
    c.querySelectorAll("[data-mission-annuler]").forEach(function (b) {
      b.addEventListener("click", async function () {
        try { await poster("/missions/longues/annuler", { id: Number(b.dataset.missionAnnuler) }); toast("mission annulée"); await ouvrirOnglet("missions"); } catch (e) { surErreur(e); }
      });
    });
  }

  async function ongletVoix(c) {
    var mots = await lire("/stt/mots").catch(function () { return { mots: [] }; });
    var evalD = await lire("/stt/eval").catch(function () { return { dernier: null }; });
    var perso = await lire("/personnalite/etat").catch(function () { return {}; });
    var html = '<p id="jr-message" class="jr-ok"></p><h3>Corriger la transcription (mots appris)</h3><ul>';
    (mots.mots || []).forEach(function (m) {
      html += '<li>' + esc(m.correct) + ' <span class="jr-aide">entendu « ' + esc(m.entendu) + ' »</span> <button type="button" data-mot-sup="' + esc(m.id) + '">Supprimer</button></li>';
    });
    html += '</ul><div class="jr-ligne"><input id="jr-mot-entendu" placeholder="entendu (ex. : charvis)" /><input id="jr-mot-correct" placeholder="correct (ex. : JARVIS)" /><button type="button" class="jr-btn" id="jr-mot-ajouter">Corriger la transcription</button></div>';
    html += '<h3>Qualité de l\'oreille</h3><p class="jr-aide">Dernier WER : ' + esc(evalD.dernier && evalD.dernier.moyenne ? JSON.stringify(evalD.dernier.moyenne) : "aucune évaluation (ajoute des extraits dans Mon espace puis lance /stt/eval)") + '</p>';
    html += '<h3>Personnalité</h3><p class="jr-aide">Voix : ' + esc(perso.voix || "—") + ' · tons : ' + esc((perso.tons || []).join(", ")) + '</p>';
    html += '<h3>Jeu d\'évaluation (WER)</h3><p class="jr-aide">Ajoute des extraits réels avec leur texte attendu, puis lance l\'évaluation pour comparer Deepgram, Groq et Gemini.</p>'
      + '<div class="jr-ligne"><input id="jr-corpus-texte" placeholder="texte attendu (ex. : ouvre YouTube)" /><input id="jr-corpus-fichier" type="file" accept="audio/*" /></div>'
      + '<div class="jr-ligne"><button type="button" class="jr-btn" id="jr-corpus-ajouter">Ajouter au corpus</button><button type="button" class="jr-btn" id="jr-corpus-eval">Lancer l\'évaluation</button></div>'
      + '<div id="jr-corpus-etat" class="jr-aide"></div>';
    html += '<h3>Veille locale</h3><p class="jr-aide">« Hey Jarvis » reconnu sur l\'appareil quand le navigateur le permet ; sinon la veille utilise l\'oreille JARVIS et aucun son ne part avant le réveil.</p><div class="jr-ligne"><button type="button" class="jr-btn" id="jr-veille-locale">Activer la veille locale</button></div><div id="jr-veille-etat" class="jr-aide"></div>';
    c.innerHTML = html;
    var vl = null;
    document.getElementById("jr-veille-locale").addEventListener("click", function () {
      var zone = document.getElementById("jr-veille-etat");
      if (!window.JarvisFlux || !JarvisFlux.veilleLocalePossible()) {
        zone.textContent = "Reconnaissance locale indisponible sur ce navigateur : la veille utilise l'oreille JARVIS.";
        return;
      }
      if (vl) { vl.arreter(); vl = null; zone.textContent = "Veille locale arrêtée."; return; }
      vl = JarvisFlux.demarrerVeilleLocale({
        surEtat: function (etat, err) {
          if (etat !== "erreur") return;
          vl = null;
          zone.textContent = "Veille locale interrompue (" + err + "), repli sur l'oreille JARVIS.";
        },
        surReveil: function (apres) {
          vl = null;
          zone.textContent = "Réveillé.";
          try { if (apres) window.parler(apres); else window.ecouter(true); } catch (e) {}
        },
      });
      if (vl.actif && !vl.local) { try { vl.arreter(); } catch (e) {} vl = null; }
      if (vl && vl.actif && vl.local) zone.textContent = "Veille locale active sur l'appareil (aucun son envoyé avant le réveil).";
      else if (vl.actif) zone.textContent = "Veille locale arrêtée : la reconnaissance n'est pas locale, repli sur l'oreille JARVIS.";
      else zone.textContent = "Veille locale indisponible : " + (vl.erreur || "repli sur l'oreille JARVIS (bouton 👂).") + "";
    });
    document.getElementById("jr-mot-ajouter").addEventListener("click", async function () {
      var entendu = document.getElementById("jr-mot-entendu").value.trim();
      var correct = document.getElementById("jr-mot-correct").value.trim();
      if (!correct) { message("Mot correct vide.", true); return; }
      try { await poster("/stt/mots", { entendu: entendu || correct, correct: correct }); toast("mot appris"); await ouvrirOnglet("voix"); } catch (e) { surErreur(e); }
    });
    c.querySelectorAll("[data-mot-sup]").forEach(function (b) {
      b.addEventListener("click", async function () {
        try { await fetch("/stt/mots?id=" + encodeURIComponent(b.dataset.motSup), { method: "DELETE" }); toast("mot supprimé"); await ouvrirOnglet("voix"); } catch (e) { surErreur(e); }
      });
    });
    document.getElementById("jr-corpus-ajouter").addEventListener("click", function () {
      var zone = document.getElementById("jr-corpus-etat");
      var fichier = document.getElementById("jr-corpus-fichier").files[0];
      var texte = document.getElementById("jr-corpus-texte").value.trim();
      if (!fichier || !texte) { zone.textContent = "Choisis un fichier audio et écris le texte attendu."; return; }
      if (fichier.size > 2000000) { zone.textContent = "Fichier trop gros (2 Mo max)."; return; }
      var lecteur = new FileReader();
      lecteur.onload = async function () {
        try {
          var b64 = String(lecteur.result || "").split(",")[1] || "";
          await poster("/stt/corpus", { texte: texte, audio: b64, mime: fichier.type || "audio/wav", categorie: "panneau" });
          zone.textContent = "Extrait ajouté au corpus.";
        } catch (e) { zone.textContent = String(e.message || e); }
      };
      lecteur.readAsDataURL(fichier);
    });
    document.getElementById("jr-corpus-eval").addEventListener("click", async function () {
      var zone = document.getElementById("jr-corpus-etat");
      zone.textContent = "Évaluation en cours…";
      try {
        var r = await poster("/stt/eval", { limite: 100 });
        zone.textContent = "WER moyen : " + JSON.stringify(r.moyenne || {}) + " sur " + (r.nombre || 0) + " extrait(s).";
      } catch (e) { zone.textContent = String(e.message || e); }
    });
  }

  async function ongletDirect(c) {
    var live = await lire("/live/etat").catch(function () { return {}; });
    var local = await lire("/local/etat").catch(function () { return {}; });
    c.innerHTML = '<p id="jr-message" class="jr-ok"></p><h3>Mode Live (Gemini Live / OpenAI Realtime)</h3>'
      + '<p class="jr-aide">' + (live.disponible ? "Disponible : " + esc(live.fournisseur || "") + " · " + esc(live.modele || "") : "Aucune clé Live configurée. Le mode direct utilise la cascade Flux → JARVIS → voix.") + '</p>'
      + '<div class="jr-ligne"><button type="button" class="jr-btn" id="jr-direct-live">Démarrer le mode Live</button>'
      + '<button type="button" class="jr-btn" id="jr-direct-cascade">Démarrer le vocal direct</button>'
      + '<button type="button" id="jr-direct-stop">Arrêter</button></div>'
      + '<p id="jr-direct-vive" class="jr-vive" aria-live="polite"></p>'
      + '<h3>Mode local (Ollama sur le PC)</h3>'
      + '<p class="jr-aide">' + (local.joignable ? "Serveur local joignable : " + esc(local.modele || local.adresse || "") : "Serveur local non joignable" + (local.adresse ? " (" + esc(local.adresse) + ")" : "") + ". Dis « en local » pour rester chez toi.") + '</p>'
      + '<h3>Présence et reprise</h3><p class="jr-aide">Le téléphone et le PC se signalent. Reprends la conversation ici :</p>'
      + '<div class="jr-ligne"><button type="button" class="jr-btn" id="jr-reprendre">Reprendre sur cet appareil</button></div><div id="jr-reprendre-zone" class="jr-aide"></div>';
    document.getElementById("jr-reprendre").addEventListener("click", async function () {
      try {
        var canal = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? "app" : "pc";
        var r = await poster("/presence/reprendre", { canal: canal });
        document.getElementById("jr-reprendre-zone").textContent = r.resume || "Aucun échange récent à reprendre.";
      } catch (e) { surErreur(e); }
    });
    document.getElementById("jr-direct-live").addEventListener("click", function () { demarrerDirect("live"); });
    document.getElementById("jr-direct-cascade").addEventListener("click", function () { demarrerDirect("cascade"); });
    document.getElementById("jr-direct-stop").addEventListener("click", function () { arreterDirect(); toast("vocal direct arrêté"); });
    majBoutonDirect();
  }

  async function ongletDonnees(c) {
    var etat = await lire("/produit/etat").catch(function () { return {}; });
    var secu = await lire("/audit-securite").catch(function () { return {}; });
    var onboarding = await lire("/onboarding").catch(function () { return { etapes: [], faits: 0, total: 5, pourcentage: 0 }; });
    var etapes = onboarding.etapes || [];
    var suivante = etapes.filter(function (e) { return !e.fait; })[0] || null;
    var html = '<p id="jr-message" class="jr-ok"></p><h3>Mes données</h3>'
      + '<div class="jr-ligne"><button type="button" class="jr-btn" id="jr-export">Télécharger tout (JSON)</button>'
      + '<button type="button" class="jr-btn" id="jr-savoir-liste">Ce que JARVIS sait</button></div>'
      + '<h3>Sécurité</h3><pre style="white-space:pre-wrap;font:12px/1.4 system-ui,sans-serif;background:#fff;border:1px solid rgba(28,26,23,.12);border-radius:8px;padding:8px">' + esc(JSON.stringify(secu, null, 2)).slice(0, 3500) + '</pre>'
      + '<h3>Premiers pas — ' + esc(onboarding.faits || 0) + '/' + esc(onboarding.total || 5) + ' (' + esc(onboarding.pourcentage || 0) + ' %)</h3><ul>'
      + etapes.map(function (e) { return '<li>' + (e.fait ? '✓ ' : '○ ') + '<b>' + esc(e.titre || e.id) + '</b> <span class="jr-aide">' + esc(e.detail || "") + '</span></li>'; }).join("") + '</ul>'
      + (suivante ? '<div class="jr-ligne"><button type="button" class="jr-btn" id="jr-onboarding">Marquer « ' + esc(suivante.titre || suivante.id) + ' » comme fait</button></div>' : '<p class="jr-aide">Toutes les étapes sont faites.</p>')
      + '<div id="jr-savoir-zone" class="jr-aide"></div>';
    c.innerHTML = html;
    document.getElementById("jr-export").addEventListener("click", function () {
      fetch("/export", { cache: "no-store" }).then(function (r) { return r.blob(); }).then(function (b) {
        var a = document.createElement("a");
        a.href = URL.createObjectURL(b);
        a.download = "jarvis-donnees.json";
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
        message("Export téléchargé.");
      }).catch(surErreur);
    });
    document.getElementById("jr-savoir-liste").addEventListener("click", async function () {
      try { var s = await lire("/savoir"); document.getElementById("jr-savoir-zone").textContent = JSON.stringify(s, null, 2).slice(0, 4000); } catch (e) { surErreur(e); }
    });
    if (suivante) document.getElementById("jr-onboarding").addEventListener("click", async function () {
      try { await poster("/onboarding", { etape: suivante.id }); toast("étape enregistrée"); await ouvrirOnglet("donnees"); } catch (e) { surErreur(e); }
    });
  }

  function init() {
    dessiner();
    window.JarvisRefonte = {
      ouvrir: function (onglet) {
        var v = document.getElementById("jr-refonte");
        if (v) { v.hidden = false; ouvrirOnglet(onglet || ongletActif); }
      },
      fermer: function () { var v = document.getElementById("jr-refonte"); if (v) v.hidden = true; },
      demarrerDirect: demarrerDirect,
      arreterDirect: arreterDirect,
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
