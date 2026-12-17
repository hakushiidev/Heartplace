'use strict';

// Privates Intim-Tagebuch: Konstanten und reine Rechenfunktionen
// (ohne Datenbank), damit sie sich einfach testen lassen.
const time = require('./time');
// Dieselben fünf Kategorien wie im Libido-Selbsttest
const { CATEGORIES } = require('../public/libido/score');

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

// ---------- Lust-Wert aus den eigenen Einträgen ----------
// 1. Lust-Anteil: Durchschnitt der Tages-Lust (1–5) → (Ø − 1) ÷ 4 × 100.
//    Zählt erst ab MIN_LIBIDO_DAYS Tagen mit Angabe.
// 2. Aktivitäts-Anteil: Selbstbefriedigung + Sex pro Woche, höchstens 7:
//    √(pro Woche ÷ 7) × 100 – die Wurzel lässt schon wenige Male zählen
//    (1×/Woche ≈ 38, 3× ≈ 65, 7× = 100), ohne „mehr ist besser“ zu belohnen.
// 3. Lust-Wert = 60 % Lust + 40 % Aktivität. Ohne genug Lust-Angaben nur aus
//    der Aktivität (ab MIN_ENTRIES Einträgen), sonst kein Wert.
// Gezählt wird erst ab dem ersten Tag, an dem überhaupt etwas eingetragen ist,
// damit ein frischer Start nicht als „wenig“ gilt.
const MIN_LIBIDO_DAYS = 5;
const MIN_ENTRIES = 3;
const MIN_DAYS = 7;
const WEIGHT_LUST = 0.6;
const ACTIVITY_CAP = 7;

const activityScore = (perWeek) => Math.sqrt(Math.min(perWeek, ACTIVITY_CAP) / ACTIVITY_CAP) * 100;

function categoryOf(score) {
  let found = CATEGORIES[0];
  for (const c of CATEGORIES) if (score >= c.min) found = c;
  return found;
}

function lustIndex(entries, libido, from, to, firstDay) {
  const start = firstDay && firstDay > from ? firstDay : from;
  if (!firstDay || start > to) return { status: 'none' };
  const s = summarize(entries, libido, start, to);
  if (s.days < MIN_DAYS) return { status: 'short', days: s.days, needDays: MIN_DAYS - s.days };
  const perWeek = s.perWeek.solo + s.perWeek.sex;
  const activity = Math.round(activityScore(perWeek));
  const lust = s.libidoDays >= MIN_LIBIDO_DAYS ? Math.round(((s.libidoAvg - 1) / 4) * 100) : null;
  let score;
  let mode;
  if (lust !== null) { score = Math.round(WEIGHT_LUST * lust + (1 - WEIGHT_LUST) * activity); mode = 'full'; }
  else if (s.total >= MIN_ENTRIES) { score = activity; mode = 'activity'; }
  else return { status: 'few', days: s.days, libidoDays: s.libidoDays, total: s.total };
  return {
    status: 'ok', mode, score, category: categoryOf(score), lust, activity, perWeek,
    days: s.days, partial: start > from, libidoDays: s.libidoDays, libidoAvg: s.libidoAvg, solo: s.solo, sex: s.sex,
  };
}

/** Vergleich mit dem gleich langen Zeitraum davor (nur wenn beide Werte da sind). */
function lustTrend(entries, libido, from, to, firstDay) {
  const now = lustIndex(entries, libido, from, to, firstDay);
  const len = time.diffDays(from, to) + 1;
  const before = lustIndex(entries, libido, time.addDays(from, -len), time.addDays(from, -1), firstDay);
  const delta = now.status === 'ok' && before.status === 'ok' && !before.partial ? now.score - before.score : null;
  return { ...now, delta, previous: before.status === 'ok' ? before.score : null };
}

const fmt1 = (n) => (n === null || n === undefined ? '–' : n.toLocaleString('de-DE', { maximumFractionDigits: 1 }));

function levelLabel(n) {
  if (n === null || n === undefined) return '–';
  return LIBIDO[Math.min(4, Math.max(0, Math.round(n) - 1))].label;
}

module.exports = {
  KINDS, KIND, LIBIDO, RATINGS, NOTE_MAX, parseEntry, parseLevel, monthGrid, summarize, weekly, fmt1, levelLabel,
  lustIndex, lustTrend, activityScore, categoryOf, MIN_LIBIDO_DAYS, MIN_ENTRIES, MIN_DAYS, WEIGHT_LUST, ACTIVITY_CAP,
};
