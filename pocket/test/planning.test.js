import test from "node:test";
import assert from "node:assert/strict";
import "../public/planning.js";

const planifier = globalThis.planifierJour;

test("les taches se placent apres les rendez-vous, sans chevauchement", () => {
  const r = planifier({
    today: "2026-12-01",
    evenements: [{ titre: "dentiste", debut: "2026-12-01T10:00:00", fin: "2026-12-01T11:00:00", journee: false }],
    taches: [
      { id: 1, titre: "maths", jour: "2026-12-01" },
      { id: 2, titre: "anglais", jour: "2026-12-01" },
      { id: 3, titre: "sport", jour: "2026-12-01" },
    ],
  });
  assert.equal(r.plan.length, 3);
  assert.deepEqual(r.plan.map((p) => p.debut), ["09:00", "11:00", "11:40"]);
  assert.equal(r.restants.length, 0);
});

test("les taches en retard passent avant, et la journee peut deborder", () => {
  const taches = [];
  for (let i = 0; i < 30; i++) taches.push({ id: i + 1, titre: "t" + i, jour: "2026-12-01" });
  const r = planifier({
    today: "2026-12-01",
    debut: "09:00", fin: "12:00",
    evenements: [],
    taches,
  });
  assert.equal(r.plan.length, 4, "4 creneaux de 30 min tiennent entre 9h et 12h, avec 10 min d'ecart");
  assert.equal(r.restants.length, 26);
  assert.equal(r.plan[0].debut, "09:00");
});

test("une journee pleine de rendez-vous ne propose rien", () => {
  const r = planifier({
    today: "2026-12-01",
    evenements: [{ titre: "bloque", debut: "2026-12-01T08:00:00", fin: "2026-12-01T23:00:00", journee: false }],
    taches: [{ id: 1, titre: "reviser", jour: "2026-12-01" }],
  });
  assert.equal(r.plan.length, 0);
  assert.equal(r.restants.length, 1);
});

test("les rendez-vous toute la journee et d'autres jours sont ignores", () => {
  const r = planifier({
    today: "2026-12-01",
    evenements: [
      { titre: "ferie", debut: "2026-12-01", fin: "2026-12-02", journee: true },
      { titre: "demain", debut: "2026-12-02T09:00:00", fin: "2026-12-02T18:00:00" },
    ],
    taches: [{ id: 1, titre: "lire", jour: "2026-12-01" }],
  });
  assert.equal(r.plan.length, 1);
  assert.equal(r.plan[0].debut, "09:00");
});
