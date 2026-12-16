// Libido-Selbsttest: Fragen und Antwortskalen.
// Selbst entwickelt, angelehnt an den Aufbau etablierter Fragebögen
// (z. B. Sexual Desire Inventory, IIEF) – aber NICHT klinisch validiert.
// Bezugszeitraum für alle Fragen: die letzten 4 Wochen.
(function (root) {
  'use strict';

  // Antwortskalen. "value" 1–5 wird später in 0–4 Punkte umgerechnet.
  const SCALES = {
    frequency: [
      { value: 1, label: 'Nie' },
      { value: 2, label: 'Selten' },
      { value: 3, label: 'Gelegentlich' },
      { value: 4, label: 'Häufig' },
      { value: 5, label: 'Sehr häufig' },
    ],
    intensity: [
      { value: 1, label: 'Überhaupt nicht' },
      { value: 2, label: 'Schwach' },
      { value: 3, label: 'Mittel' },
      { value: 4, label: 'Stark' },
      { value: 5, label: 'Sehr stark' },
    ],
    thoughts: [
      { value: 1, label: 'Gar nicht' },
      { value: 2, label: 'Seltener als einmal pro Woche' },
      { value: 3, label: 'Ein- bis mehrmals pro Woche' },
      { value: 4, label: 'Etwa einmal am Tag' },
      { value: 5, label: 'Mehrmals am Tag' },
    ],
    ease: [
      { value: 1, label: 'Gar nicht' },
      { value: 2, label: 'Schwer' },
      { value: 3, label: 'Teils, teils' },
      { value: 4, label: 'Leicht' },
      { value: 5, label: 'Sehr leicht' },
    ],
  };

  // Antwort für Situationen, die es im Zeitraum nicht gab. Zählt nicht mit.
  const NOT_APPLICABLE = { value: 0, label: 'Kam in den letzten 4 Wochen nicht vor' };

  // Teilbereiche
  const DOMAINS = {
    thoughts: { label: 'Sexuelle Gedanken und Fantasien',
      text: 'Wie präsent Sexualität in deinem Kopf ist – Gedanken, Fantasien, Anziehung.' },
    spontaneous: { label: 'Spontane Libido',
      text: 'Lust, die „von selbst“ entsteht – ohne äußeren Anlass oder Berührung.' },
    responsive: { label: 'Responsive Libido',
      text: 'Lust, die als Reaktion entsteht – auf Nähe, Berührung oder erotische Reize.' },
    desire: { label: 'Sexuelles Verlangen und Initiative',
      text: 'Wie stark du Sex (allein oder mit jemandem) möchtest und selbst aktiv wirst.' },
  };

  // scored: false = nur zur Einordnung, fließt nicht in den Libido-Wert ein
  const QUESTIONS = [
    { id: 'q1', domain: 'thoughts', scale: 'thoughts',
      text: 'Wie oft hattest du sexuelle Gedanken?' },
    { id: 'q2', domain: 'thoughts', scale: 'frequency',
      text: 'Wie oft hattest du sexuelle Fantasien – zum Beispiel Tagträume oder bewusste Vorstellungen?' },
    { id: 'q3', domain: 'thoughts', scale: 'frequency',
      text: 'Wie oft hast du andere Menschen sexuell anziehend gefunden?' },
    { id: 'q4', domain: 'spontaneous', scale: 'frequency',
      text: 'Wie oft hattest du Lust auf Sex „aus heiterem Himmel“ – ohne dass etwas Bestimmtes sie ausgelöst hat?' },
    { id: 'q5', domain: 'spontaneous', scale: 'intensity',
      text: 'Wenn Lust von selbst aufkam: Wie stark war sie typischerweise?', hint: 'Wenn das nicht vorkam, wähle „Überhaupt nicht“.' },
    { id: 'q6', domain: 'spontaneous', scale: 'frequency',
      text: 'Wie oft hast du von dir aus nach sexueller Aktivität gesucht – allein oder mit jemandem –, weil dir einfach danach war?' },
    { id: 'q7', domain: 'desire', scale: 'frequency',
      text: 'Wie oft hattest du Lust auf Selbstbefriedigung?', hint: 'Gemeint ist das Verlangen – egal, ob du es dann getan hast.' },
    { id: 'q8', domain: 'desire', scale: 'frequency',
      text: 'Wie oft hattest du Lust auf sexuelle Aktivität mit einer anderen Person?', hint: 'Gemeint ist das Verlangen – unabhängig davon, ob du in einer Beziehung bist oder es dazu kam.' },
    { id: 'q9', domain: 'desire', scale: 'frequency',
      text: 'Wie oft hast du den ersten Schritt zu Sex oder Intimität gemacht – oder hättest ihn gern gemacht?' },
    { id: 'q10', domain: 'desire', scale: 'intensity',
      text: 'Wie wichtig war es dir, deine sexuellen Bedürfnisse auszuleben?' },
    { id: 'q11', domain: 'desire', scale: 'intensity',
      text: 'Wie stark war dein sexuelles Verlangen insgesamt?' },
    { id: 'q12', domain: 'responsive', scale: 'intensity',
      text: 'Wie stark reagierst du mit Lust auf erotische Reize – etwa Bilder, Filme, Texte, Stimmen oder Gerüche?' },
    { id: 'q13', domain: 'responsive', scale: 'frequency', allowNA: true,
      text: 'Wie oft ist bei dir Lust entstanden, nachdem Küsse, Zärtlichkeiten oder Berührungen schon begonnen hatten?' },
    { id: 'q14', domain: 'responsive', scale: 'ease', allowNA: true,
      text: 'Wenn du anfangs keine Lust hattest: Wie leicht konnte sie sich entwickeln, sobald es intim oder zärtlich wurde?' },
    { id: 'q15', domain: 'arousal', scale: 'ease', allowNA: true, scored: false,
      text: 'Wenn du Lust hattest: Wie leicht kam dein Körper in Erregung (z. B. Erektion, Feuchtwerden, Kribbeln)?',
      hint: 'Körperliche Erregung ist etwas anderes als Verlangen – diese Frage fließt nicht in den Libido-Wert ein.' },
  ];

  const api = { SCALES, NOT_APPLICABLE, DOMAINS, QUESTIONS, PERIOD: 'in den letzten 4 Wochen' };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LibidoQuestions = api;
}(this));
