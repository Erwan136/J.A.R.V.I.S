import test from "node:test";
import assert from "node:assert/strict";

import {
  marees, mareesDonnees, texteMarees, resumeMareesJour, demandeMarees,
  slugLieu, viderCachesMarees,
} from "../marees.js";
import { merLancieux } from "../worker.js";

const rep = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status,
  headers: { "Content-Type": "application/json" },
});

const COEF_LANCIEUX = {
  lieu: { slug: "lancieux", nom: "Lancieux", lat: 48.6034, lon: -2.1479 },
  timezone: "Europe/Paris",
  source: "IFREMER / PREVIMER (Pineau-Guillou, 2013, CC-BY), calibré SHOM/REFMAR",
  extremes: [
    { datetime: "2026-12-16T05:15:05+01:00", type: "low", height_m: 4.19 },
    { datetime: "2026-12-16T10:59:21+01:00", type: "high", height_m: 9.71, coefficient: 49 },
    { datetime: "2026-12-16T17:43:57+01:00", type: "low", height_m: 4.09 },
    { datetime: "2026-12-16T23:26:08+01:00", type: "high", height_m: 9.35, coefficient: 47 },
    { datetime: "2026-12-17T06:04:03+01:00", type: "low", height_m: 4.43 },
    { datetime: "2026-12-17T11:48:20+01:00", type: "high", height_m: 9.45, coefficient: 45 },
  ],
};

const MAINTENANT = new Date("2026-12-16T09:00:00Z"); // 10 h à Paris

test("v192 : competence locale des marees, sans pieger les explications", () => {
  assert.equal(slugLieu("Saint-Malo"), "saint-malo");
  assert.deepEqual(demandeMarees("Quelles sont les marées à Lancieux aujourd'hui ?"), { lieu: "lancieux", jours: 1 });
  assert.deepEqual(demandeMarees("À quelle heure est la marée haute à Saint-Malo ?"), { lieu: "saint-malo", jours: 1 });
  assert.deepEqual(demandeMarees("les marées demain"), { lieu: "lancieux", jours: 2 });
  assert.deepEqual(demandeMarees("marées après-demain à Dinard"), { lieu: "dinard", jours: 3 });
  assert.deepEqual(demandeMarees("les marées cette semaine"), { lieu: "lancieux", jours: 7 });
  assert.deepEqual(demandeMarees("pleine mer à Cancale ?"), { lieu: "cancale", jours: 1 });
  for (const phrase of [
    "Pourquoi la marée monte-t-elle ?",
    "Explique-moi les marées",
    "la marée noire en Bretagne",
    "je vais nager à marée haute",
    "Quelle heure est-il ?",
    "Qu'est-ce que la pleine mer ?",
    "J'ai nagé à marée haute ce matin",
    "Je vais à la plage à marée haute cet après-midi",
    "Combien de marées par jour ?",
    "Tu peux me résumer l'article sur la marée haute ?",
  ]) {
    assert.equal(demandeMarees(phrase), null, phrase);
  }
});

test("v192 : marees lues sur coefmaree.fr, en heure locale et avec cache", async () => {
  const original = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes("coefmaree.fr/api/v1/tides.php")) return rep(COEF_LANCIEUX);
    return new Response("{}", { status: 404 });
  };
  try {
    viderCachesMarees();
    const d = await mareesDonnees("Lancieux", 2);
    assert.equal(urls.length, 1);
    assert.match(urls[0], /coefmaree\.fr\/api\/v1\/tides\.php\?lieu=lancieux&jours=2&tz=Europe%2FParis/);
    assert.equal(d.extremes.length, 6);
    const pm = d.extremes[1];
    assert.equal(pm.jour, "2026-12-16");
    assert.equal(pm.heure, "10:59", "l'heure de Paris est gardee, pas UTC");
    assert.equal(pm.type, "haute");
    assert.equal(pm.hauteur, 9.71);
    assert.equal(pm.coefficient, 49);
    assert.equal(d.extremes[0].type, "basse");

    const texte = texteMarees(d, { maintenant: MAINTENANT, jours: 2 });
    assert.match(texte, /^Marées à Lancieux/);
    assert.match(texte, /Aujourd'hui 16\/12 : basse mer 05 h 15 \(4,19 m\), pleine mer 10 h 59 \(9,71 m, coefficient 49\), basse mer 17 h 43 \(4,09 m\), pleine mer 23 h 26 \(9,35 m, coefficient 47\)\./);
    assert.match(texte, /Demain 17\/12 : basse mer 06 h 04 \(4,43 m\), pleine mer 11 h 48 \(9,45 m, coefficient 45\)\./);
    assert.match(texte, /Source : IFREMER \/ PREVIMER \(CC-BY\), calibré SHOM\/REFMAR — coefmaree\.fr\./);
    assert.match(texte, /à ne pas utiliser pour la navigation/);

    const texte3 = texteMarees({
      ...d,
      extremes: [...d.extremes, { iso: "2026-12-18T11:03:40.000Z", jour: "2026-12-18", heure: "12:03", minutes: 723, type: "haute", hauteur: 9.28, coefficient: 44 }],
    }, { maintenant: MAINTENANT, jours: 3 });
    assert.match(texte3, /vendredi 18 décembre : pleine mer 12 h 03 \(9,28 m, coefficient 44\)\./);
    assert.doesNotMatch(texte3, /18 décembre 18\/12/, "la date n'est pas ecrite deux fois");

    const resume = resumeMareesJour(d, MAINTENANT);
    assert.match(resume, /^Marées à Lancieux aujourd'hui : basse mer 05 h 15/);
    assert.match(resume, /pleine mer 23 h 26 \(9,35 m, coefficient 47\)\.$/);

    await mareesDonnees("Lancieux", 2);
    assert.equal(urls.length, 1, "le deuxieme appel est servi par le cache");
  } finally {
    globalThis.fetch = original;
    viderCachesMarees();
  }
});

test("v192 : si coefmaree.fr tombe, openwaters.io prend le relais", async () => {
  const original = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes("coefmaree.fr")) return new Response("panne", { status: 500 });
    if (u.includes("api.openwaters.io/tides/extremes")) {
      return rep({
        station: { name: "Saint Malo" },
        extremes: [
          { time: "2026-12-16T04:20:40Z", level: 4.1455, high: false, label: "Low" },
          { time: "2026-12-16T10:02:22Z", level: 9.7416, high: true, label: "High" },
        ],
      });
    }
    return new Response("{}", { status: 404 });
  };
  try {
    viderCachesMarees();
    const d = await mareesDonnees("Saint-Malo", 1, MAINTENANT);
    const appelSecours = urls.find((u) => u.includes("api.openwaters.io"));
    assert.ok(appelSecours, "openwaters est appele en secours");
    assert.match(appelSecours, /latitude=48\.6465&longitude=-2\.0066/);
    assert.equal(d.secondaire, true);
    assert.equal(d.lieu.nom, "Saint-Malo", "le port demande reste le nom affiche");
    assert.equal(d.station, "Saint Malo");
    assert.equal(d.extremes[1].heure, "11:02", "UTC converti en heure de Paris");
    assert.equal(d.extremes[1].type, "haute");
    assert.equal(d.extremes[1].coefficient, null);
    const texte = texteMarees(d, { maintenant: MAINTENANT, jours: 1 });
    assert.match(texte, /^Marées à Saint-Malo \(station Saint Malo\)/);
    assert.match(texte, /openwaters\.io \(source de secours\)/);
    assert.match(texte, /pleine mer 11 h 02 \(9,74 m\)/);
  } finally {
    globalThis.fetch = original;
    viderCachesMarees();
  }
});

test("v192 : port inconnu ou hors couverture, message honnete", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("coefmaree.fr/api/v1/tides.php")) {
      return rep({ error: { code: "unknown_place", message: "inconnu" } }, 404);
    }
    if (u.includes("coefmaree.fr/api/v1/lieux.json")) return new Response("{}", { status: 404 });
    if (u.includes("geocoding-api.open-meteo.com")) return rep({ results: [] });
    return new Response("{}", { status: 404 });
  };
  try {
    viderCachesMarees();
    const texte = await marees("Atlantide", 1);
    assert.match(texte, /^Port introuvable pour les marées/);
    assert.match(texte, /Lancieux, Saint-Malo, Brest/);
  } finally {
    globalThis.fetch = original;
    viderCachesMarees();
  }
});

test("v192 : une ville cotiere est rattachee au port le plus proche", async () => {
  const original = globalThis.fetch;
  const urls = [];
  const lieux = {
    lieux: [
      { slug: "lancieux", nom: "Lancieux", lat: 48.6034, lon: -2.1479 },
      { slug: "dinard", nom: "Dinard", lat: 48.629, lon: -2.0602 },
      { slug: "saint-malo", nom: "Saint-Malo", lat: 48.6465, lon: -2.0066 },
    ],
  };
  globalThis.fetch = async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes("coefmaree.fr/api/v1/lieux.json")) return rep(lieux);
    if (u.includes("coefmaree.fr/api/v1/tides.php")) return rep(COEF_LANCIEUX);
    if (u.includes("geocoding-api.open-meteo.com")) {
      return rep({ results: [{ name: "Pleurtuit", latitude: 48.579, longitude: -2.06 }] });
    }
    return new Response("{}", { status: 404 });
  };
  try {
    viderCachesMarees();
    await mareesDonnees("Pleurtuit", 1);
    const appel = urls.find((u) => u.includes("tides.php"));
    assert.match(appel, /lieu=dinard/, "Pleurtuit est plus proche de Dinard");
  } finally {
    globalThis.fetch = original;
    viderCachesMarees();
  }
});

test("v192 : mer_lancieux ajoute les marees du jour sans bloquer", async () => {
  const original = globalThis.fetch;
  const jour = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date());
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("marine-api.open-meteo.com")) {
      return rep({
        current: { wave_height: 0.9, wave_direction: 235, wave_period: 6.3, swell_wave_height: 0.54, swell_wave_period: 8.1, sea_surface_temperature: 12.2 },
        daily: { time: [jour], wave_height_max: [1.2], wave_direction_dominant: [225] },
      });
    }
    if (u.includes("coefmaree.fr/api/v1/tides.php")) {
      return rep({
        lieu: { slug: "lancieux", nom: "Lancieux" },
        extremes: [
          { datetime: jour + "T05:15:00+01:00", type: "low", height_m: 4.19 },
          { datetime: jour + "T10:59:00+01:00", type: "high", height_m: 9.71, coefficient: 49 },
        ],
      });
    }
    return new Response("{}", { status: 404 });
  };
  try {
    viderCachesMarees();
    const mer = await merLancieux(1);
    assert.match(mer, /Mer au large de Lancieux/);
    assert.match(mer, /Marées à Lancieux aujourd'hui : basse mer 05 h 15 \(4,19 m\), pleine mer 10 h 59 \(9,71 m, coefficient 49\)\./);
  } finally {
    globalThis.fetch = original;
    viderCachesMarees();
  }
});
