import test from "node:test";
import assert from "node:assert/strict";

import {
  analyserSession, texteSession, fenetreSession, construireHeures, evaluerFenetre, secteurVent,
} from "../session.js";
import { viderCachesMarees } from "../marees.js";

const rep = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status,
  headers: { "Content-Type": "application/json" },
});

const MAINTENANT = new Date("2026-12-16T08:00:00Z"); // 9 h à Paris

function heuresSynthetiques() {
  const heures = [];
  const reglages = {
    "2026-12-16": { 10: 12, 11: 12, 13: 18, 14: 18, 15: 6, 16: 6, 22: 22, 23: 22 },
    "2026-12-17": { 11: 22, 12: 22, 13: 25, 14: 25 },
    "2026-12-18": { 12: 7, 13: 7, 14: 8, 15: 8 },
  };
  for (const jour of Object.keys(reglages)) {
    for (let h = 0; h < 24; h++) {
      const estJour = h >= 9 && h <= 17;
      const vent = reglages[jour][h] || (estJour ? 5 : 16);
      heures.push({
        iso: jour + "T" + String(h).padStart(2, "0") + ":00",
        jour, heure: h, estJour,
        vent,
        rafale: vent + 6,
        direction: 225,
        pluie: vent === 18 ? 10 : 5,
        precip: 0,
        temp: 11,
        nuages: 40,
        vague: 1.0,
        periode: 6,
      });
    }
  }
  return heures;
}

const EXTREMES = [
  { jour: "2026-12-16", heure: "05:15", minutes: 315, type: "basse", hauteur: 4.19, coefficient: null },
  { jour: "2026-12-16", heure: "10:59", minutes: 659, type: "haute", hauteur: 9.71, coefficient: 49 },
  { jour: "2026-12-16", heure: "17:43", minutes: 1063, type: "basse", hauteur: 4.09, coefficient: null },
  { jour: "2026-12-17", heure: "06:04", minutes: 364, type: "basse", hauteur: 4.43, coefficient: null },
  { jour: "2026-12-17", heure: "11:48", minutes: 708, type: "haute", hauteur: 9.45, coefficient: 45 },
  { jour: "2026-12-17", heure: "18:37", minutes: 1117, type: "basse", hauteur: 4.28, coefficient: null },
];

test("v192 : une fenetre de session evite la nuit, le vent faible et le passe", () => {
  const heures = heuresSynthetiques();
  const res = analyserSession(heures, { maintenant: MAINTENANT, jours: 3 });
  assert.equal(res.length, 3);

  const jour16 = res[0];
  assert.equal(jour16.jour, "2026-12-16");
  assert.ok(jour16.meilleure, "un creneau existe le 16");
  assert.equal(jour16.meilleure.heureDebut, 13, "le creneau 13 h - 15 h gagne");
  assert.equal(jour16.meilleure.vent, 18);
  assert.equal(jour16.meilleure.rafale, 24);
  assert.equal(secteurVent(jour16.meilleure.direction), "SO");
  assert.equal(jour16.meilleure.vague, 1);

  const jour17 = res[1];
  assert.ok(jour17.meilleure);
  assert.equal(jour17.meilleure.heureDebut, 11, "11 h - 13 h (22 noeuds) bat 13 h - 15 h (pluie)");
  assert.equal(jour17.meilleure.vent, 22);

  const jour18 = res[2];
  assert.equal(jour18.meilleure, null, "vent trop faible le 18");
  assert.equal(jour18.maxVent, 8, "le vent de nuit ne compte pas");

  // A 15 h 30, le creneau 13 h - 15 h n'a plus assez de temps devant lui.
  const tard = analyserSession(heures, { maintenant: new Date("2026-12-16T14:30:00Z"), jours: 1 });
  assert.equal(tard[0].meilleure, null);
});

test("v192 : criteres de fenetre (rafales, pluie, vagues)", () => {
  const base = { iso: "2026-12-16T13:00", vent: 18, rafale: 24, direction: 225, pluie: 10, precip: 0, temp: 11, vague: 1, nuages: 30 };
  const suivant = { ...base, iso: "2026-12-16T14:00" };
  assert.ok(evaluerFenetre(base, suivant));
  assert.ok(evaluerFenetre(base, { ...suivant, vent: 8 }), "un vent moyen de 13 noeuds reste navigable");
  assert.equal(evaluerFenetre({ ...base, vent: 8 }, { ...suivant, vent: 8 }), null, "vent trop faible");
  assert.equal(evaluerFenetre({ ...base, rafale: 50 }, suivant), null, "rafales trop fortes");
  assert.equal(evaluerFenetre({ ...base, pluie: 90 }, suivant), null, "pluie trop probable");
  assert.equal(evaluerFenetre({ ...base, vague: 3.5 }, suivant), null, "vagues trop hautes");
});

test("v192 : texte de session avec meilleur creneau, autres jours et maree", () => {
  const res = analyserSession(heuresSynthetiques(), { maintenant: MAINTENANT, jours: 3 });
  const texte = texteSession(res, EXTREMES, { maintenant: MAINTENANT, sourceMarees: "coefmaree.fr/IFREMER" });
  assert.match(texte, /^Fenêtre de session à Lancieux — vent et pluie Open-Meteo, vagues au large, marée coefmaree\.fr\/IFREMER :/);
  assert.match(texte, /Meilleur créneau : aujourd'hui 16\/12, de 13 h à 15 h : vent 18 nœuds \(rafales 24\), SO ; pluie 10 % ; air 11 °C ; vagues 1,0 m ; marée descendante, entre pleine mer 10 h 59 \(9,71 m, coefficient 49\) et basse mer 17 h 43 \(4,09 m\)\./);
  assert.match(texte, /Autre créneau : demain 17\/12, de 11 h à 13 h : vent 22 nœuds \(rafales 28\), SO ; pluie 5 %/);
  assert.match(texte, /Pas de créneau vendredi 18 décembre \(vent max 8 nœuds\)\./);
  assert.match(texte, /Créneaux de 2 h de jour : vent établi 11 à 34 nœuds, rafales max 45, pluie max 75 %, vagues max 3 m\./);

  const secours = texteSession(res, EXTREMES, { maintenant: MAINTENANT, sourceMarees: "openwaters.io (secours)" });
  assert.match(secours, /marée openwaters\.io \(secours\) :/);
  assert.doesNotMatch(secours, /coefmaree/);
});

test("v192 : le soir, la journee finie n'affiche pas un faux 0 noeud", () => {
  const soir = new Date("2026-12-16T22:30:00Z"); // 23 h 30 a Paris
  const res = analyserSession(heuresSynthetiques(), { maintenant: soir, jours: 3 });
  assert.equal(res[0].maxVent, null, "plus d'heure de jour restante aujourd'hui");
  assert.equal(res[1].maxVent, 25);
  const texte = texteSession(res, EXTREMES, { maintenant: soir });
  assert.doesNotMatch(texte, /0 nœuds/);
  assert.doesNotMatch(texte, /Pas de créneau aujourd'hui/);
  assert.match(texte, /Meilleur créneau : demain 17\/12/);
  assert.match(texte, /Pas de créneau vendredi 18 décembre \(vent max 8 nœuds\)\./);
});

test("v192 : aucun creneau navigable, le texte le dit clairement", () => {
  const heures = heuresSynthetiques().map((h) => ({ ...h, vent: h.estJour ? 6 : 15, rafale: h.estJour ? 10 : 20 }));
  const res = analyserSession(heures, { maintenant: MAINTENANT, jours: 1 });
  assert.equal(res[0].meilleure, null);
  const texte = texteSession(res, [], { maintenant: MAINTENANT });
  assert.match(texte, /Aucun créneau navigable sur la période/);
  assert.match(texte, /Vent max de jour : aujourd'hui 16\/12 6 nœuds\./);
});

test("v192 : fenetreSession croise Open-Meteo, la mer et les marees", async () => {
  const original = globalThis.fetch;
  const urls = [];
  const temps = [];
  for (const jour of ["2026-12-16", "2026-12-17"]) {
    for (let h = 0; h < 24; h++) temps.push(jour + "T" + String(h).padStart(2, "0") + ":00");
  }
  const isDay = temps.map((t) => {
    const h = Number(t.slice(11, 13));
    return h >= 9 && h <= 17 ? 1 : 0;
  });
  const vent = temps.map((t) => {
    const jour = t.slice(0, 10);
    const h = Number(t.slice(11, 13));
    if (jour === "2026-12-16") return h === 13 || h === 14 ? 18 : (h >= 9 && h <= 17 ? 6 : 15);
    return h === 13 || h === 14 ? 21 : (h >= 9 && h <= 17 ? 6 : 15);
  });
  globalThis.fetch = async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes("api.open-meteo.com/v1/forecast")) {
      return rep({
        hourly: {
          time: temps,
          wind_speed_10m: vent,
          wind_gusts_10m: vent.map((v) => v + 6),
          wind_direction_10m: vent.map(() => 225),
          precipitation_probability: vent.map(() => 10),
          precipitation: vent.map(() => 0),
          temperature_2m: vent.map(() => 11),
          cloud_cover: vent.map(() => 30),
          is_day: isDay,
        },
      });
    }
    if (u.includes("marine-api.open-meteo.com")) {
      return rep({ hourly: { time: temps, wave_height: temps.map(() => 1.0), wave_period: temps.map(() => 7) } });
    }
    if (u.includes("coefmaree.fr/api/v1/tides.php")) {
      return rep({
        lieu: { slug: "lancieux", nom: "Lancieux" },
        extremes: [
          { datetime: "2026-12-16T05:15:00+01:00", type: "low", height_m: 4.19 },
          { datetime: "2026-12-16T10:59:00+01:00", type: "high", height_m: 9.71, coefficient: 49 },
          { datetime: "2026-12-16T17:43:00+01:00", type: "low", height_m: 4.09 },
          { datetime: "2026-12-17T06:04:00+01:00", type: "low", height_m: 4.43 },
          { datetime: "2026-12-17T11:48:00+01:00", type: "high", height_m: 9.45, coefficient: 45 },
          { datetime: "2026-12-17T18:37:00+01:00", type: "low", height_m: 4.28 },
        ],
      });
    }
    return new Response("{}", { status: 404 });
  };
  try {
    viderCachesMarees();
    const texte = await fenetreSession(2, MAINTENANT);
    const urlVent = urls.find((u) => u.includes("/v1/forecast"));
    assert.match(urlVent, /hourly=wind_speed_10m,wind_gusts_10m,wind_direction_10m,precipitation_probability,precipitation,temperature_2m,cloud_cover,is_day/);
    assert.match(urlVent, /wind_speed_unit=kn/);
    assert.match(urlVent, /timezone=Europe%2FParis/);
    assert.match(urlVent, /forecast_days=2/);
    assert.match(urls.find((u) => u.includes("marine-api")), /hourly=wave_height,wave_period/);
    assert.match(urls.find((u) => u.includes("tides.php")), /lieu=lancieux&jours=2/);
    assert.match(texte, /^Fenêtre de session à Lancieux — vent et pluie Open-Meteo, vagues au large, marée coefmaree\.fr\/IFREMER :/);
    assert.match(texte, /Meilleur créneau : aujourd'hui 16\/12, de 13 h à 15 h : vent 18 nœuds \(rafales 24\), SO ; pluie 10 % ; air 11 °C ; vagues 1,0 m ; marée descendante/);
    assert.match(texte, /Autre créneau : demain 17\/12, de 13 h à 15 h : vent 21 nœuds/);
  } finally {
    globalThis.fetch = original;
    viderCachesMarees();
  }
});

test("v192 : fenetreSession dit la verite si les previsions manquent", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response("panne", { status: 503 });
    assert.equal(await fenetreSession(2, MAINTENANT), "Prévisions de vent indisponibles (503) pour le moment.");
    globalThis.fetch = async () => { throw new Error("reseau coupe"); };
    assert.equal(await fenetreSession(2, MAINTENANT), "Prévisions de vent indisponibles pour le moment.");
    globalThis.fetch = async () => rep({ current: { temperature_2m: 12 } });
    viderCachesMarees();
    assert.equal(await fenetreSession(2, MAINTENANT), "Prévisions horaires indisponibles pour le moment.");
  } finally {
    globalThis.fetch = original;
    viderCachesMarees();
  }
});

test("v192 : construireHeures deduit le jour depuis le lever et le coucher du soleil", () => {
  const meteo = {
    hourly: {
      time: ["2026-12-16T07:00", "2026-12-16T12:00", "2026-12-16T20:00"],
      wind_speed_10m: [10, 18, 12],
    },
    daily: { time: ["2026-12-16"], sunrise: ["2026-12-16T08:55"], sunset: ["2026-12-16T17:13"] },
  };
  const heures = construireHeures(meteo, null);
  assert.deepEqual(heures.map((h) => h.estJour), [false, true, false]);
  assert.equal(heures[1].vent, 18);
  assert.equal(heures[1].vague, null);
});
