/* JARVIS — oreille en flux (P0.1 / P0.2 / P0.7 / P2.2).
 *
 * Le micro est lu par un AudioWorklet qui descend le son en PCM 16 kHz mono,
 * puis envoye directement au WebSocket Deepgram Flux avec un jeton ephemere
 * demande au Worker (POST /stt/jeton). Le texte intermediaire s'affiche
 * pendant la phrase ; a la fin du tour (EndOfTurn) le texte final part tout
 * de suite vers JARVIS. Si le flux echoue, la page garde l'enregistrement
 * MediaRecorder et retombe sur /stt sans que Monsieur s'en apercoive.
 *
 * Le fichier ne depend d'aucun cadre : fonctions pures testables dans Node
 * et API `window.JarvisFlux` pour la page.
 */
(function (racine) {
  "use strict";

  var FLUX_URL_DEFAUT = "wss://api.deepgram.com/v2/listen?model=flux-general-multi&encoding=linear16&sample_rate=16000&eot_threshold=0.7&eot_timeout_ms=3000&language_hint=fr";

  /* ---------- fonctions pures ---------- */

  // Descend un bloc audio flottant (mono) vers 16 kHz en entiers signes 16 bits.
  function downsampleVers16k(echantillons, tauxSource) {
    var src = echantillons || [];
    var taux = Number(tauxSource) || 48000;
    if (taux === 16000) {
      var direct = new Int16Array(src.length);
      for (var d = 0; d < src.length; d++) {
        var vd = Math.max(-1, Math.min(1, src[d]));
        direct[d] = vd < 0 ? Math.round(vd * 32768) : Math.round(vd * 32767);
      }
      return direct;
    }
    var ratio = taux / 16000;
    var n = Math.max(0, Math.floor(src.length / ratio));
    var sortie = new Int16Array(n);
    for (var i = 0; i < n; i++) {
      var debut = Math.floor(i * ratio);
      var fin = Math.min(src.length, Math.max(debut + 1, Math.floor((i + 1) * ratio)));
      var somme = 0;
      for (var j = debut; j < fin; j++) somme += src[j];
      var v = Math.max(-1, Math.min(1, somme / (fin - debut)));
      sortie[i] = v < 0 ? Math.round(v * 32768) : Math.round(v * 32767);
    }
    return sortie;
  }

  // Construit un WAV mono 16 bits a partir de PCM Int16 (repli si le flux tombe).
  function pcm16VersWav(pcm, taux) {
    var tauxE = Number(taux) || 16000;
    var donnees = pcm instanceof Int16Array ? pcm : new Int16Array(pcm || 0);
    var octets = new Uint8Array(44 + donnees.length * 2);
    var vue = new DataView(octets.buffer);
    function mot(pos, txt) { for (var i = 0; i < txt.length; i++) octets[pos + i] = txt.charCodeAt(i); }
    mot(0, "RIFF"); vue.setUint32(4, 36 + donnees.length * 2, true); mot(8, "WAVEfmt ");
    vue.setUint32(16, 16, true); vue.setUint16(20, 1, true); vue.setUint16(22, 1, true);
    vue.setUint32(24, tauxE, true); vue.setUint32(28, tauxE * 2, true); vue.setUint16(32, 2, true);
    vue.setUint16(34, 16, true); mot(36, "data"); vue.setUint32(40, donnees.length * 2, true);
    for (var k = 0; k < donnees.length; k++) vue.setInt16(44 + k * 2, donnees[k], true);
    return octets.buffer;
  }

  // Lit un message texte du WebSocket Flux. Retourne null si ce n'est pas du JSON.
  function decoderFlux(brut) {
    var d = null;
    try { d = typeof brut === "string" ? JSON.parse(brut) : brut; } catch (e) { return null; }
    if (!d || typeof d !== "object") return null;
    var type = String(d.type || "");
    if (type === "TurnInfo") {
      var ev = String(d.event || "");
      var texte = String(d.transcript || "").trim();
      return {
        type: "tour",
        evenement: ev,
        texte: texte,
        interim: ev === "Update" || ev === "EagerEndOfTurn" || ev === "TurnResumed",
        eager: ev === "EagerEndOfTurn",
        fin: ev === "EndOfTurn",
        debut: ev === "StartOfTurn",
      };
    }
    if (type === "Error" || d.error) {
      return { type: "erreur", message: String(d.message || d.error || "erreur Deepgram") };
    }
    if (type === "Connected" || type === "Metadata") return { type: "pret" };
    return { type: "autre", brut: type };
  }

  // Message clair pour chaque panne de micro (P0.7).
  function messageMicro(erreur) {
    var nom = String((erreur && erreur.name) || erreur || "");
    if (nom === "NotAllowedError" || nom === "PermissionDeniedError" || nom === "SecurityError") {
      return "Micro refusé — autorise le micro pour ce site, puis réessaie.";
    }
    if (nom === "NotReadableError" || nom === "TrackStartError") {
      return "Micro occupé par une autre application. Ferme l'application qui l'utilise, puis réessaie.";
    }
    if (nom === "NotFoundError" || nom === "DevicesNotFoundError") {
      return "Aucun micro trouvé sur cet appareil.";
    }
    if (nom === "OverconstrainedError") {
      return "Le micro ne répond pas aux réglages demandés. Réessaie.";
    }
    if (nom === "AbortError") return "Le micro n'a pas démarré. Réessaie.";
    return "Micro indisponible — vérifie l'autorisation et réessaie.";
  }

  // Mot de réveil local (P2.2) : « jarvis », « hey jarvis », « ok jarvis »...
  function motDeReveil(texte) {
    var t = String(texte || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
    var m = /^(?:(?:hey|ok|okay|salut|bonjour|coucou)\s+)?(?:jarvis|jarvie|jervis|jarvis)\b(.*)$/.exec(t);
    if (!m) return null;
    return m[1] ? m[1].trim() : "";
  }

  // Le flux direct n'est possible que sur une page securisee avec AudioWorklet.
  function fluxPossible() {
    if (typeof WebSocket === "undefined") return false;
    if (typeof AudioWorkletNode === "undefined") return false;
    if (typeof navigator === "undefined" || !navigator.mediaDevices) return false;
    try {
      if (typeof location !== "undefined" && location.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)/.test(location.hostname || "")) return false;
    } catch (e) {}
    return true;
  }

  // SpeechRecognition local (Chrome processLocally) : veille sans le cloud.
  function veilleLocalePossible() {
    try {
      var SR = racine.SpeechRecognition || racine.webkitSpeechRecognition;
      if (!SR) return false;
      var rec = new SR();
      // Zero audio avant le reveil : seule la reconnaissance sur l'appareil
      // (processLocally) est acceptee, jamais la reconnaissance cloud.
      return ("processLocally" in rec) && typeof SR.available === "function";
    } catch (e) { return false; }
  }

  /* ---------- code AudioWorklet : PCM 16 kHz par blocs de 80 ms ---------- */

  var CODE_PCM = [
    "class FluxJarvis extends AudioWorkletProcessor {",
    "  constructor() { super(); this.ratio = (sampleRate || 48000) / 16000; this.acc = 0; this.n = 0; this.bloc = new Int16Array(1280); this.pos = 0; }",
    "  pousse(v) { if (this.pos < this.bloc.length) this.bloc[this.pos++] = v; if (this.pos >= this.bloc.length) { this.port.postMessage({ type: 'pcm', buffer: this.bloc.buffer }, [this.bloc.buffer]); this.bloc = new Int16Array(1280); this.pos = 0; } }",
    "  process(entrees) {",
    "    const e = entrees[0] && entrees[0][0];",
    "    if (!e) return true;",
    "    for (let i = 0; i < e.length; i++) {",
    "      this.acc += e[i]; this.n += 1;",
    "      if (this.n >= this.ratio) {",
    "        const v = Math.max(-1, Math.min(1, this.acc / this.n));",
    "        this.pousse(v < 0 ? Math.round(v * 32768) : Math.round(v * 32767));",
    "        this.acc = 0; this.n = 0;",
    "      }",
    "    }",
    "    return true;",
    "  }",
    "}",
    "registerProcessor('flux-jarvis', FluxJarvis);",
  ].join("\n");
  var urlPcm = null;

  async function demanderJeton(fetchImpl) {
    var f = fetchImpl || (typeof fetch === "function" ? fetch : null);
    if (!f) return { ok: false, erreur: "fetch absent" };
    try {
      var r = await f("stt/jeton", { method: "POST", headers: { "Content-Type": "application/json" } });
      var d = await r.json().catch(function () { return {}; });
      if (!r.ok || !d.ok || !d.jeton || !d.url) return { ok: false, erreur: (d && d.erreur) || ("jeton " + r.status) };
      return { ok: true, jeton: String(d.jeton), url: String(d.url), modele: d.modele || "" };
    } catch (e) {
      return { ok: false, erreur: String((e && e.message) || e) };
    }
  }

  // Branche un noeud PCM 16 kHz sur une source audio sans l'envoyer aux
  // haut-parleurs. Sert au flux direct (/stt/jeton) et au vocal /voice.
  async function attacherPcm(ctx, src, onBuffer) {
    if (!ctx || !src || typeof ctx.audioWorklet === "undefined") throw new Error("AudioWorklet absent");
    if (!urlPcm) urlPcm = URL.createObjectURL(new Blob([CODE_PCM], { type: "application/javascript" }));
    if (!ctx.__fluxModule) ctx.__fluxModule = ctx.audioWorklet.addModule(urlPcm).catch(function (e) { ctx.__fluxModule = null; throw e; });
    await ctx.__fluxModule;
    var noeud = new AudioWorkletNode(ctx, "flux-jarvis");
    var muet = ctx.createGain();
    muet.gain.value = 0;
    noeud.port.onmessage = function (ev) {
      var d = ev.data || {};
      if (d.type === "pcm" && d.buffer && typeof onBuffer === "function") onBuffer(d.buffer);
    };
    src.connect(noeud);
    noeud.connect(muet);
    muet.connect(ctx.destination);
    return {
      noeud: noeud,
      muet: muet,
      detacher: function () {
        try { noeud.port.onmessage = null; noeud.disconnect(); } catch (e) {}
        try { muet.disconnect(); } catch (e) {}
      },
    };
  }

  /* ---------- session de flux ---------- */

  // Demarre l'ecoute en flux sur une source deja ouverte (ctx + src).
  // Retourne { actif:false } si le jeton ou le WebSocket manque : la page
  // continue alors en mode lot, sans rien changer.
  async function demarrerSession(o) {
    o = o || {};
    var ctx = o.ctx, src = o.src;
    if (!ctx || !src) return { actif: false, erreur: "audio absent" };
    var fetchImpl = o.fetchImpl || null;
    var WS = o.WebSocketImpl || (typeof WebSocket !== "undefined" ? WebSocket : null);
    if (!WS) return { actif: false, erreur: "WebSocket absent" };
    var j = await demanderJeton(fetchImpl);
    if (!j.ok) return { actif: false, erreur: j.erreur };

    var ws = null;
    try { ws = new WS(j.url, ["bearer", j.jeton]); } catch (e) { return { actif: false, erreur: String((e && e.message) || e) }; }
    var wsOuvert = false;
    var fileAudio = [];
    var finalTexte = "";
    var dernierInterim = "";
    var fini = false;
    var erreur = "";
    var noeud = null, muet = null;
    var attenteFin = [];
    var tFinParole = 0;
    var surEtat = typeof o.surEtat === "function" ? o.surEtat : function () {};
    var surErreur = typeof o.surErreur === "function" ? o.surErreur : function () {};
    var ferme = false;

    function envoyerPcm(buffer) {
      if (ferme || !ws) return;
      if (ws.readyState === 1) { try { ws.send(buffer); } catch (e) { erreur = String((e && e.message) || e); } }
      else if (ws.readyState === 0) {
        // Le WebSocket s'ouvre encore : on garde au plus 4 s d'avance.
        fileAudio.push(buffer);
        if (fileAudio.length > 50) fileAudio.shift();
      }
    }

    ws.onopen = function () {
      wsOuvert = true;
      while (fileAudio.length && ws.readyState === 1) {
        try { ws.send(fileAudio.shift()); } catch (e) { break; }
      }
      surEtat("pret", "");
    };
    ws.onerror = function () {
      if (!fini) { erreur = erreur || "flux WebSocket en erreur"; }
    };
    ws.onclose = function () {
      resoudreFin();
    };
    ws.onmessage = function (ev) {
      var m = decoderFlux(ev && ev.data);
      if (!m) return;
      if (m.type === "erreur") { erreur = m.message; if (!finalTexte) surErreur(m.message); return; }
      if (m.type !== "tour") return;
      if (m.debut) { try { surEtat("debut", ""); } catch (e) {} return; }
      if (m.texte) {
        dernierInterim = m.texte;
        try { surEtat(m.fin ? "final" : (m.eager ? "eager" : "interim"), m.texte); } catch (e) {}
      }
      if (m.fin) {
        finalTexte = m.texte || dernierInterim || finalTexte;
        // Deepgram Flux a detecte la fin de tour : on previent la page tout
        // de suite pour couper le micro sans attendre un silence fixe.
        if (typeof o.surFinal === "function" && finalTexte) {
          try { o.surFinal(finalTexte); } catch (e) {}
        }
        resoudreFin();
      }
    };

    function resoudreFin() {
      if (!attenteFin.length) return;
      var liste = attenteFin.splice(0);
      liste.forEach(function (ok) { try { ok(); } catch (e) {} });
    }

    // Branche le noeud PCM sur la source (sans l'envoyer aux haut-parleurs).
    try {
      var attache = await attacherPcm(ctx, src, function (buffer) { envoyerPcm(buffer); });
      noeud = attache.noeud;
      muet = attache.muet;
    } catch (e) {
      erreur = String((e && e.message) || e);
      try { if (ws) ws.close(); } catch (x) {}
      return { actif: false, erreur: erreur };
    }

    function nettoyer() {
      ferme = true;
      try { if (noeud) { noeud.port.onmessage = null; noeud.disconnect(); } } catch (e) {}
      try { if (muet) muet.disconnect(); } catch (e) {}
      try { if (ws && (ws.readyState === 0 || ws.readyState === 1)) ws.close(); } catch (e) {}
      noeud = null; muet = null;
    }

    return {
      actif: true,
      url: j.url,
      modele: j.modele,
      // La page signale chaque debut de parole pour mesurer l'oreille.
      parole: function () { tFinParole = performance.now(); },
      // Appelee a la fin de la phrase. Si EndOfTurn est deja arrive, le texte
      // final part immediatement (aucune attente). Sinon on ferme le flux et
      // on attend le final au plus 600 ms, puis on rend le dernier interimaire.
      terminer: function () {
        if (fini) return Promise.resolve({ ok: !!finalTexte, texte: finalTexte || dernierInterim, oreilleMs: 0, source: "flux" });
        fini = true;
        var t0 = performance.now();
        if (!tFinParole) tFinParole = t0;
        var texteDeja = String(finalTexte || "").trim();
        if (texteDeja) {
          nettoyer();
          return Promise.resolve({ ok: true, texte: texteDeja, oreilleMs: 0, source: "flux", final: true });
        }
        if (ws && ws.readyState === 1) {
          try { ws.send(JSON.stringify({ type: "CloseStream" })); } catch (e) {}
        }
        return new Promise(function (ok) {
          var rendu = false;
          var finir = function () {
            if (rendu) return;
            rendu = true;
            var texte = String(finalTexte || dernierInterim || "").trim();
            var resultat = { ok: !!texte, texte: texte, oreilleMs: Math.max(0, performance.now() - t0), source: "flux", erreur: erreur };
            nettoyer();
            ok(resultat);
          };
          attenteFin.push(finir);
          setTimeout(finir, 600);
        });
      },
      annuler: function () { finalTexte = ""; dernierInterim = ""; erreur = "annule"; nettoyer(); resoudreFin(); },
    };
  }

  /* ---------- veille locale (P2.2) ---------- */

  // Ecoute locale du mot de reveil quand le navigateur sait le faire
  // (SpeechRecognition avec processLocally). Retourne un controleur.
  function demarrerVeilleLocale(o) {
    o = o || {};
    var SR = racine.SpeechRecognition || racine.webkitSpeechRecognition;
    if (!SR) return { actif: false };
    var rec = null;
    var ferme = false;
    try {
      rec = new SR();
      rec.lang = "fr-FR";
      rec.continuous = true;
      rec.interimResults = true;
      if (!("processLocally" in rec)) return { actif: false, erreur: "reconnaissance locale non prise en charge par ce navigateur" };
      rec.processLocally = true;
      if ("mode" in rec) rec.mode = "conversation";
      if (rec.processLocally !== true) return { actif: false, erreur: "reconnaissance locale refusée par le navigateur" };
      var surReveil = typeof o.surReveil === "function" ? o.surReveil : function () {};
      var surEtat = typeof o.surEtat === "function" ? o.surEtat : function () {};
      rec.onresult = function (ev) {
        var res = ev && ev.results;
        if (!res) return;
        for (var i = ev.resultIndex || 0; i < res.length; i++) {
          var txt = String((res[i] && res[i][0] && res[i][0].transcript) || "");
          var apres = motDeReveil(txt);
          if (apres !== null) {
            try { rec.stop(); } catch (e) {}
            surReveil(apres);
            return;
          }
        }
      };
      rec.onerror = function (ev) {
        // Une erreur (permission, modele local absent, reseau) arrete la veille
        // locale au lieu de redemarrer en boucle ; la page affiche le repli.
        ferme = true;
        try { rec.stop(); } catch (e) {}
        surEtat("erreur", (ev && ev.error) || "inconnu");
      };
      rec.onend = function () {
        if (!ferme) { try { rec.start(); } catch (e) { ferme = true; surEtat("erreur", "demarrage impossible"); } }
      };
      rec.start();
      return {
        actif: true,
        local: !!rec.processLocally,
        arreter: function () { ferme = true; try { rec.stop(); } catch (e) {} try { rec.abort(); } catch (e) {} },
      };
    } catch (e) {
      return { actif: false, erreur: String((e && e.message) || e) };
    }
  }

  var api = {
    FLUX_URL_DEFAUT: FLUX_URL_DEFAUT,
    downsampleVers16k: downsampleVers16k,
    pcm16VersWav: pcm16VersWav,
    decoderFlux: decoderFlux,
    messageMicro: messageMicro,
    motDeReveil: motDeReveil,
    fluxPossible: fluxPossible,
    veilleLocalePossible: veilleLocalePossible,
    demanderJeton: demanderJeton,
    attacherPcm: attacherPcm,
    demarrerSession: demarrerSession,
    demarrerVeilleLocale: demarrerVeilleLocale,
    CODE_PCM: CODE_PCM,
  };

  racine.JarvisFlux = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
