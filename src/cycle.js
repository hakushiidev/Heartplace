'use strict';

const time = require('./time');

// Privater Periodenplaner: Auswahllisten, Berechnungen und Einstellungen.
// Alle Werte hier sind Schätzungen zur persönlichen Orientierung – keine
// medizinischen Aussagen und nicht zur Verhütung geeignet.

const FLOWS = [
  { value: 'light', label: 'Leicht', dots: 1 },
  { value: 'medium', label: 'Mittel', dots: 2 },
  { value: 'heavy', label: 'Stark', dots: 3 },
];

const MOODS = [
  { value: 'calm', label: 'Ruhig', emoji: '😌' },
  { value: 'good', label: 'Gut', emoji: '🙂' },
  { value: 'happy', label: 'Fröhlich', emoji: '😊' },
  { value: 'energetic', label: 'Voller Energie', emoji: '✨' },
  { value: 'tired', label: 'Müde', emoji: '😴' },
  { value: 'sensitive', label: 'Empfindlich', emoji: '🥺' },
  { value: 'irritable', label: 'Gereizt', emoji: '😤' },
  { value: 'sad', label: 'Traurig', emoji: '😢' },
];

const SYMPTOMS = [
  { value: 'cramps', label: 'Krämpfe' },
  { value: 'headache', label: 'Kopfschmerzen' },
  { value: 'backache', label: 'Rückenschmerzen' },
  { value: 'tired', label: 'Erschöpfung' },
  { value: 'bloating', label: 'Blähbauch' },
  { value: 'breasts', label: 'Brustspannen' },
  { value: 'skin', label: 'Hautunreinheiten' },
  { value: 'cravings', label: 'Heißhunger' },
  { value: 'nausea', label: 'Übelkeit' },
  { value: 'sleep', label: 'Schlafprobleme' },
];

// Eine Periode ohne eingetragenes Ende gilt so lange als laufend
const ONGOING_DAYS = 14;
// Längste Periode, die sich eintragen lässt (fängt Tippfehler ab)
const MAX_PERIOD_DAYS = 30;
// Ab dieser Zykluslänge weisen wir darauf hin, dass evtl. ein Eintrag fehlt
const LONG_CYCLE = 45;
// Mindestens so viele gemessene Zyklen braucht eine Schätzung
const MIN_CYCLES = 2;

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};
const round1 = (x) => Math.round(x * 10) / 10;

/** Einstellungen aus users.settings.cycle, mit sicheren Standardwerten (alles aus). */
function settingsOf(settings = {}) {
  const c = settings?.cycle || {};
  const days = Number(c.remindDays);
  return {
    remind: c.remind === true,
    remindDays: Number.isInteger(days) && days >= 1 && days <= 7 ? days : 2,
    remindStart: c.remindStart === true,
    share: { next: c.share?.next === true, current: c.share?.current === true },
  };
}

/**
 * Auswertung der dokumentierten Perioden. periods: [{ id, start, end }]
 * (Datumswerte als JJJJ-MM-TT). Geschätzte Daten fließen nie zurück in die
 * Berechnung.
 */
function analyze(rawPeriods, today = time.today()) {
  const periods = rawPeriods
    .map((p) => ({ id: p.id, start: p.start || p.start_date, end: p.end || p.end_date || null }))
    .filter((p) => p.start && p.start <= today)
    .sort((a, b) => (a.start < b.start ? -1 : 1));

  const cycles = [];
  for (let i = 0; i < periods.length - 1; i++) {
    const length = time.diffDays(periods[i].start, periods[i + 1].start);
    cycles.push({ start: periods[i].start, next: periods[i + 1].start, length, long: length > LONG_CYCLE });
  }
  const lengths = cycles.map((c) => c.length);
  const durations = periods.filter((p) => p.end).map((p) => time.diffDays(p.start, p.end) + 1);

  const last = periods[periods.length - 1] || null;
  const ongoing = !!(last && !last.end && time.diffDays(last.start, today) < ONGOING_DAYS);
  const cycleDay = last ? time.diffDays(last.start, today) + 1 : null;

  const stats = {
    periods: periods.length,
    cycles: cycles.length,
    avgCycle: lengths.length ? round1(mean(lengths)) : null,
    minCycle: lengths.length ? Math.min(...lengths) : null,
    maxCycle: lengths.length ? Math.max(...lengths) : null,
    sdCycle: lengths.length > 1 ? round1(sd(lengths)) : null,
    avgDuration: durations.length ? round1(mean(durations)) : null,
    minDuration: durations.length ? Math.min(...durations) : null,
    maxDuration: durations.length ? Math.max(...durations) : null,
    durations: durations.length,
    lastStart: last ? last.start : null,
  };

  // ---------- Schätzung der nächsten Periode ----------
  let prediction;
  if (cycles.length < MIN_CYCLES) {
    prediction = {
      status: 'insufficient',
      missing: MIN_CYCLES + 1 - periods.length,
    };
  } else {
    const avg = mean(lengths);
    const dev = sd(lengths);
    const spreadRange = Math.max(...lengths) - Math.min(...lengths);
    const irregular = dev > 7 || spreadRange > 14;
    const few = cycles.length < 4;
    let spread = few ? Math.max(3, Math.ceil(dev * 1.5)) : Math.max(2, Math.ceil(dev));
    if (irregular) spread = Math.max(spread, Math.ceil(spreadRange / 2), 5);
    spread = Math.min(spread, 14);
    const expected = time.addDays(last.start, Math.round(avg));
    const from = time.addDays(expected, -spread);
    const to = time.addDays(expected, spread);
    const confidence = irregular ? 'low' : few ? 'cautious' : 'moderate';
    prediction = {
      status: today > to ? 'passed' : 'ok',
      expected, from, to, spread, confidence, irregular,
      basis: cycles.length,
      daysUntil: time.diffDays(today, expected),
      inWindow: today >= from && today <= to,
      length: Math.round(avg),
    };
  }

  let phase = null;
  const inDocumented = periods.some((p) => p.end && today >= p.start && today <= p.end);
  if (ongoing || inDocumented) phase = { key: 'period', label: 'Periode' };
  else if (prediction.status === 'ok' && prediction.inWindow) phase = { key: 'window', label: 'Geschätzter Zeitraum der nächsten Periode' };
  else if (cycleDay) phase = { key: 'between', label: 'Zwischen den Perioden' };

  return { periods, cycles, stats, prediction, ongoing, cycleDay, phase, last, today };
}

/**
 * Markierungen für den Kalender: dokumentierte Tage, Beginn/Ende,
 * geschätzte Periodentage und der geschätzte Zeitraum (bis zu 3 Zyklen voraus).
 */
function dayMarks(a, from, to) {
  const marks = new Map();
  const add = (day, flag) => {
    if (day < from || day > to) return;
    if (!marks.has(day)) marks.set(day, new Set());
    marks.get(day).add(flag);
  };
  for (const p of a.periods) {
    const end = p.end || (a.ongoing && p === a.last ? a.today : p.start);
    for (let d = p.start; d <= end; d = time.addDays(d, 1)) add(d, 'period');
    add(p.start, 'start');
    if (p.end) add(p.end, 'end');
    else if (!(a.ongoing && p === a.last)) add(p.start, 'open');
  }
  const pr = a.prediction;
  if (pr.status === 'ok' || pr.status === 'passed') {
    const duration = Math.max(1, Math.round(a.stats.avgDuration || 5));
    const lastDocumented = a.last.end || (a.ongoing ? a.today : a.last.start);
    for (let k = 0; k < 3; k++) {
      const expected = time.addDays(pr.expected, k * pr.length);
      const spread = Math.min(14, Math.round(pr.spread * (1 + k * 0.5)));
      for (let i = -spread; i <= spread; i++) {
        const d = time.addDays(expected, i);
        if (d > lastDocumented && d >= a.today) add(d, 'window');
      }
      for (let i = 0; i < duration; i++) {
        const d = time.addDays(expected, i);
        if (d > lastDocumented && d >= a.today) add(d, 'predicted');
      }
    }
  }
  return marks;
}

/** Monatsraster (Montag zuerst) mit Markierungen und Tagesangaben. */
function monthGrid(a, month, logs = new Map()) {
  const first = `${month}-01`;
  const start = time.startOfWeek(first);
  const last = time.addDays(first, time.daysInMonth(first) - 1);
  const end = time.addDays(time.startOfWeek(last), 6);
  const marks = dayMarks(a, start, end);
  const weeks = [];
  for (let d = start; d <= end; d = time.addDays(d, 7)) {
    const week = [];
    for (let i = 0; i < 7; i++) {
      const day = time.addDays(d, i);
      const m = marks.get(day) || new Set();
      week.push({
        day,
        num: Number(day.slice(8)),
        outside: day.slice(0, 7) !== month,
        today: day === a.today,
        future: day > a.today,
        flags: [...m],
        log: logs.get(day) || null,
      });
    }
    weeks.push(week);
  }
  return weeks;
}

/** Zu welcher dokumentierten Periode gehört ein Tag? */
function periodFor(a, day) {
  return a.periods.find((p) => {
    const end = p.end || (a.ongoing && p === a.last ? a.today : p.start);
    return day >= p.start && day <= end;
  }) || null;
}

/** Prüft einen neuen oder geänderten Zeitraum gegen die übrigen Perioden. */
function validatePeriod(periods, { start, end }, { ignoreId = null, today = time.today() } = {}) {
  if (!time.isDate(start)) return 'Bitte gib ein gültiges Datum für den Beginn an.';
  if (start > today) return 'Der Beginn darf nicht in der Zukunft liegen.';
  if (end) {
    if (!time.isDate(end)) return 'Bitte gib ein gültiges Datum für das Ende an.';
    if (end < start) return 'Das Ende darf nicht vor dem Beginn liegen.';
    if (end > today) return 'Das Ende darf nicht in der Zukunft liegen.';
    if (time.diffDays(start, end) + 1 > MAX_PERIOD_DAYS) return `Bitte prüfe die Daten – eine Periode lässt sich über höchstens ${MAX_PERIOD_DAYS} Tage eintragen.`;
  }
  for (const p of periods) {
    if (ignoreId && String(p.id) === String(ignoreId)) continue;
    const ps = p.start_date || p.start;
    const pe = p.end_date || p.end;
    const a1 = start; const a2 = end || start;
    const b2 = pe || ps;
    if (a1 <= b2 && ps <= a2) return `Das überschneidet sich mit der Periode vom ${time.formatDate(ps)}.`;
    if (!pe && start > ps && time.diffDays(ps, start) < 7) {
      return `Die Periode vom ${time.formatDate(ps)} hat noch kein Ende. Trag stattdessen ihr Ende ein.`;
    }
  }
  return null;
}

/** Kurzer Zeitraum: „21.–25. Dezember 2026“, „28. Nov. – 3. Dez. 2026“. */
function formatRange(from, to) {
  if (!to || from === to) return time.formatDate(from);
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const month = (m) => time.MONTHS[m - 1];
  if (fy === ty && fm === tm) return `${fd}.–${td}. ${month(tm)} ${ty}`;
  if (fy === ty) return `${fd}. ${month(fm)} – ${td}. ${month(tm)} ${ty}`;
  return `${time.formatDate(from)} – ${time.formatDate(to)}`;
}

const CONFIDENCE = {
  moderate: 'Schätzung auf Basis deiner bisherigen Zyklen',
  cautious: 'Vorsichtige Schätzung – bisher nur wenige Zyklen dokumentiert',
  low: 'Sehr unsicher – deine bisherigen Zyklen waren unterschiedlich lang',
};

module.exports = {
  CONFIDENCE, FLOWS, LONG_CYCLE, MAX_PERIOD_DAYS, MIN_CYCLES, MOODS, ONGOING_DAYS, SYMPTOMS,
  analyze, dayMarks, formatRange, monthGrid, periodFor, settingsOf, validatePeriod,
};
