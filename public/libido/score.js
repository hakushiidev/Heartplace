// Libido-Selbsttest: Berechnung. Reine Funktionen ohne DOM – läuft im
// Browser und lässt sich in Node testen. Es wird nichts gespeichert.
//
// So wird gerechnet:
//  1. Jede Antwort 1–5 ergibt 0–4 Punkte (Antwort − 1).
//     „Kam nicht vor“ (0) zählt nicht mit – weder Punkte noch Maximum.
//  2. Gesamtwert = Summe der Punkte ÷ maximal mögliche Punkte × 100.
//     Gezählt werden nur Fragen mit scored ≠ false.
//  3. Teilwerte genauso, aber nur über die Fragen des Teilbereichs.
//  4. Kategorie nach Gesamtwert: 0–19, 20–39, 40–59, 60–79, 80–100.
//  5. Profil: Liegen spontane und responsive Libido ≥ 15 Punkte
//     auseinander, gilt die höhere als Schwerpunkt, sonst „ausgewogen“.
(function (root) {
  'use strict';

  const CATEGORIES = [
    { min: 0, key: 'very-low', label: 'Sehr niedriges sexuelles Verlangen',
      text: 'Sexuelles Verlangen spielte in den letzten Wochen kaum eine Rolle für dich.' },
    { min: 20, key: 'low', label: 'Niedriges sexuelles Verlangen',
      text: 'Lust war eher selten oder schwach präsent.' },
    { min: 40, key: 'medium', label: 'Mittleres sexuelles Verlangen',
      text: 'Lust war regelmäßig da, aber nicht dauerhaft im Vordergrund.' },
    { min: 60, key: 'high', label: 'Hohes sexuelles Verlangen',
      text: 'Lust war häufig und deutlich spürbar.' },
    { min: 80, key: 'very-high', label: 'Sehr hohes sexuelles Verlangen',
      text: 'Lust war sehr häufig und intensiv präsent.' },
  ];

  const PROFILE_GAP = 15;

  const points = (answer) => (answer >= 1 && answer <= 5 ? answer - 1 : null);
  const round = (n) => Math.round(n);

  function aggregate(questions, answers) {
    let sum = 0; let max = 0; let answered = 0;
    for (const q of questions) {
      const p = points(answers[q.id]);
      if (p === null) continue;
      sum += p; max += 4; answered += 1;
    }
    return { sum, max, answered, percent: max ? (sum / max) * 100 : null };
  }

  function category(percent) {
    let found = CATEGORIES[0];
    for (const c of CATEGORIES) if (percent >= c.min) found = c;
    return found;
  }

  function domainText(percent) {
    if (percent === null) return 'Keine Angaben.';
    if (percent < 20) return 'kaum ausgeprägt';
    if (percent < 40) return 'eher schwach ausgeprägt';
    if (percent < 60) return 'mittel ausgeprägt';
    if (percent < 80) return 'deutlich ausgeprägt';
    return 'sehr stark ausgeprägt';
  }

  function profile(spontaneous, responsive) {
    if (spontaneous === null || responsive === null) return { key: 'unknown', label: 'Nicht bestimmbar' };
    const diff = spontaneous - responsive;
    if (diff >= PROFILE_GAP) {
      return { key: 'spontaneous', label: 'Eher spontan',
        text: 'Deine Lust entsteht häufiger von selbst, bevor etwas passiert.' };
    }
    if (diff <= -PROFILE_GAP) {
      return { key: 'responsive', label: 'Eher responsiv',
        text: 'Deine Lust entsteht häufiger als Reaktion – auf Nähe, Berührung oder Reize. Das ist genauso normal wie spontane Lust.' };
    }
    return { key: 'balanced', label: 'Ausgewogen',
      text: 'Spontane und responsive Lust sind bei dir ähnlich stark.' };
  }

  /** Sind alle Pflichtfragen beantwortet? (0 = „kam nicht vor“ nur, wo erlaubt) */
  function isComplete(questions, answers) {
    return questions.every((q) => {
      const a = answers[q.id];
      return (a >= 1 && a <= 5) || (q.allowNA && a === 0);
    });
  }

  function evaluate(data, answers) {
    const scored = data.QUESTIONS.filter((q) => q.scored !== false);
    const total = aggregate(scored, answers);
    const domains = {};
    for (const key of Object.keys(data.DOMAINS)) {
      const r = aggregate(scored.filter((q) => q.domain === key), answers);
      domains[key] = { ...r, percent: r.percent === null ? null : round(r.percent), text: domainText(r.percent) };
    }
    const arousal = aggregate(data.QUESTIONS.filter((q) => q.domain === 'arousal'), answers);
    const percent = total.percent === null ? 0 : round(total.percent);
    return {
      complete: isComplete(data.QUESTIONS, answers),
      points: total.sum, maxPoints: total.max, percent,
      category: category(percent),
      domains,
      profile: profile(domains.spontaneous.percent, domains.responsive.percent),
      arousal: arousal.percent === null ? null : round(arousal.percent),
    };
  }

  const api = { CATEGORIES, PROFILE_GAP, points, aggregate, category, profile, isComplete, evaluate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LibidoScore = api;
}(this));
