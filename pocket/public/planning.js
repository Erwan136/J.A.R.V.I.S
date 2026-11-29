/* Planification d'une journee : place les taches dans les creneaux libres
   entre les rendez-vous, sans jamais se chevaucher. */
(function () {
  function minutesDe(hhmm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ""));
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  }
  function heureDe(min) {
    return String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
  }
  function jourDe(ev) {
    if (!ev || !ev.debut) return "";
    if (ev.journee) return String(ev.debut).slice(0, 10);
    const d = new Date(ev.debut);
    if (isNaN(d.getTime())) return "";
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function planifierJour(o) {
    const options = o || {};
    const today = String(options.today || "");
    const evenements = (options.evenements || [])
      .filter((ev) => jourDe(ev) === today && !ev.journee)
      .map((ev) => {
        const d = new Date(ev.debut);
        const f = new Date(ev.fin || d.getTime() + 3600000);
        return { debut: d.getHours() * 60 + d.getMinutes(), fin: f.getHours() * 60 + f.getMinutes() };
      })
      .filter((ev) => ev.fin > ev.debut)
      .sort((a, b) => a.debut - b.debut);

    const taches = (options.taches || []).filter((t) => !t.fait && (
      t.jour === today || (t.jour && t.jour < today) || (!t.jour && t.echeance && t.echeance <= today)
    )).sort((a, b) => (Number(b.priorite) || 0) - (Number(a.priorite) || 0));

    const duree = Math.max(10, Number(options.duree) || 30);
    const debutJour = minutesDe(options.debut || "09:00") || 540;
    const finJour = minutesDe(options.fin || "21:00") || 1260;
    const plan = [];
    const restants = [];
    let curseur = debutJour;

    for (const t of taches) {
      let place = false;
      let garde = 0;
      while (curseur + duree <= finJour && garde < 200) {
        garde++;
        const s = curseur;
        const e = curseur + duree;
        const bloque = evenements.find((ev) => s < ev.fin && e > ev.debut);
        if (!bloque) {
          plan.push({
            debut: heureDe(s), fin: heureDe(e), id: t.id, titre: String(t.titre || ""),
            enRetard: !!(t.jour && t.jour < today),
          });
          curseur = e + 10;
          place = true;
          break;
        }
        curseur = Math.max(bloque.fin, s + 5);
      }
      if (!place) restants.push({ id: t.id, titre: String(t.titre || "") });
    }
    return { plan, restants, duree };
  }

  globalThis.planifierJour = planifierJour;
})();
