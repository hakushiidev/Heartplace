'use strict';

// Privates Intim-Tagebuch: Konstanten und reine Rechenfunktionen
// (ohne Datenbank), damit sie sich einfach testen lassen.
const time = require('./time');

const KINDS = [
  { value: 'solo', label: 'Selbstbefriedigung', short: 'Solo', emoji: '✋' },
  { value: 'sex', label: 'Sex', short: 'Sex', emoji: '❤️' },
];
const KIND = Object.fromEntries(KINDS.map((k) => [k.value, k]));

const LIBIDO = [
  { value: 1, label: 'Keine' },
  { value: 2, label: 'Wenig' },
  { value: 3, label: 'Mittel' },
  { value: 4, label: 'Viel' },
  { value: 5, label: 'Sehr viel' },
];
const RATINGS = [
  { value: 1, label: 'Na ja' },
  { value: 2, label: 'Okay' },
  { value: 3, label: 'Gut' },
  { value: 4, label: 'Sehr gut' },
  { value: 5, label: 'Wow' },
];

const NOTE_MAX = 1000;

/** Formular lesen. Gibt { entry } oder { error } zurück. */
function parseEntry(body, today) {
  const kind = KIND[body.kind] ? body.kind : null;
  if (!kind) return { error: 'Bitte wähle aus, was du eintragen möchtest.' };
  const day = time.isDate(body.day || '') ? body.day : null;
  if (!day) return { error: 'Bitte gib ein gültiges Datum an.' };
  if (day > today) return { error: 'Für zukünftige Tage lässt sich noch nichts eintragen.' };
  const atTime = body.at_time && time.isTime(body.at_time) ? body.at_time : null;
  const r = Number(body.rating);
  const rating = Number.isInteger(r) && r >= 1 && r <= 5 ? r : null;
  const note = String(body.note || '').trim().slice(0, NOTE_MAX);
  return { entry: { kind, day, atTime, rating, note } };
}

function parseLevel(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

/** Monatsraster (Mo–So) mit Einträgen und Lust pro Tag. */
function monthGrid(month, entries, libido, today) {
  const first = `${month}-01`;
  const start = time.startOfWeek(first);
  const byDay = new Map();
  for (const e of entries) {
    if (!byDay.has(e.day)) byDay.set(e.day, { solo: 0, sex: 0 });
    byDay.get(e.day)[e.kind] += 1;
  }
  const weeks = [];
  let day = start;
  do {
    const week = [];
    for (let i = 0; i < 7; i += 1) {
      week.push({
        day, num: Number(day.slice(8)), outside: day.slice(0, 7) !== month, today: day === today,
        future: day > today, counts: byDay.get(day) || { solo: 0, sex: 0 }, level: libido.get(day) || null,
      });
      day = time.addDays(day, 1);
    }
    weeks.push(week);
  } while (day.slice(0, 7) === month);
  return weeks;
}

/** Kennzahlen für einen Zeitraum [from, to]. */
function summarize(entries, libido, from, to) {
  const inRange = (d) => d >= from && d <= to;
  const list = entries.filter((e) => inRange(e.day));
  const levels = [...libido.entries()].filter(([d]) => inRange(d)).map(([, v]) => v);
  const days = time.diffDays(from, to) + 1;
  const solo = list.filter((e) => e.kind === 'solo').length;
  const sex = list.filter((e) => e.kind === 'sex').length;
  const avg = levels.length ? levels.reduce((a, b) => a + b, 0) / levels.length : null;
  const rated = list.filter((e) => e.kind === 'sex' && e.rating);
  return {
    days, solo, sex, total: solo + sex,
    perWeek: { solo: (solo / days) * 7, sex: (sex / days) * 7 },
    libidoAvg: avg, libidoDays: levels.length,
    sexRating: rated.length ? rated.reduce((a, e) => a + e.rating, 0) / rated.length : null,
  };
}

/** Wochenreihe (älteste zuerst) für die Verlaufsgrafik. */
function weekly(entries, libido, today, weeks = 12) {
  const end = time.startOfWeek(today);
  const out = [];
  for (let i = weeks - 1; i >= 0; i -= 1) {
    const from = time.addDays(end, -7 * i);
    const to = time.addDays(from, 6);
    const s = summarize(entries, libido, from, to);
    out.push({ from, to, solo: s.solo, sex: s.sex, libido: s.libidoAvg });
  }
  return out;
}

const fmt1 = (n) => (n === null || n === undefined ? '–' : n.toLocaleString('de-DE', { maximumFractionDigits: 1 }));

function levelLabel(n) {
  if (n === null || n === undefined) return '–';
  return LIBIDO[Math.min(4, Math.max(0, Math.round(n) - 1))].label;
}

module.exports = {
  KINDS, KIND, LIBIDO, RATINGS, NOTE_MAX, parseEntry, parseLevel, monthGrid, summarize, weekly, fmt1, levelLabel,
};
