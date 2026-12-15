'use strict';

const time = require('./time');

const MAX_OCCURRENCES = 1000;

/** Alle Termine eines Ereignisses zwischen from und to (inklusive, 'YYYY-MM-DD'). */
function occurrences(event, from, to) {
  const start = event.start_date;
  const until = event.recurrence_until && event.recurrence_until < to ? event.recurrence_until : to;
  if (event.recurrence === 'none' || !event.recurrence) {
    return start >= from && start <= to ? [start] : [];
  }
  if (start > until) return [];

  const out = [];
  const push = (d) => { if (d >= from && d <= until) out.push(d); };
  switch (event.recurrence) {
    case 'daily':
    case 'weekly': {
      const step = event.recurrence === 'daily' ? 1 : 7;
      const skip = Math.max(0, Math.floor(time.diffDays(start, from) / step));
      for (let i = skip, d = time.addDays(start, skip * step); d <= until && out.length < MAX_OCCURRENCES; i++) {
        push(d);
        d = time.addDays(start, (i + 1) * step);
      }
      break;
    }
    case 'monthly':
    case 'yearly': {
      const step = event.recurrence === 'monthly' ? 1 : 12;
      const months = (Number(from.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + (Number(from.slice(5, 7)) - Number(start.slice(5, 7)));
      const skip = Math.max(0, Math.floor((months - 1) / step));
      for (let i = skip; out.length < MAX_OCCURRENCES; i++) {
        // immer vom Start aus rechnen, damit der 31. nicht dauerhaft zum 28. wird
        const d = time.addMonths(start, i * step);
        if (d > until) break;
        push(d);
      }
      break;
    }
    default:
      break;
  }
  return out;
}

/** Nächster Termin ab einem Datum (oder null). */
function nextOccurrence(event, from) {
  const horizon = time.addDays(from, event.recurrence === 'yearly' ? 400 * 4 : 400);
  return occurrences(event, from, horizon)[0] || null;
}

/**
 * Kalendereinträge für einen Zeitraum: Termine (mit Wiederholungen), geplante
 * Dates und den Jahrestag. Ergebnis sortiert nach Datum und Uhrzeit.
 */
async function calendarItems(pool, { coupleId, userId, togetherSince }, from, to) {
  const [{ rows: events }, { rows: dates }] = await Promise.all([
    pool.query(
      `SELECT id, title, category, start_date, start_time::text, end_time::text, recurrence,
              recurrence_until, reminder_minutes, visibility
         FROM events t
        WHERE t.couple_id = $1 AND (t.created_by = $2 OR t.visibility = 'shared')
          AND t.start_date <= $4 AND (t.recurrence <> 'none' OR t.start_date >= $3)
          AND (t.recurrence_until IS NULL OR t.recurrence_until >= $3)`,
      [coupleId, userId, from, to],
    ),
    pool.query(
      `SELECT id, title, planned_on, planned_time::text, status, visibility FROM date_ideas t
        WHERE t.couple_id = $1 AND (t.created_by = $2 OR t.visibility = 'shared')
          AND t.planned_on BETWEEN $3 AND $4 AND t.status <> 'idea'`,
      [coupleId, userId, from, to],
    ),
  ]);

  const items = [];
  for (const e of events) {
    for (const date of occurrences(e, from, to)) {
      items.push({
        kind: 'event', id: e.id, date, title: e.title, category: e.category,
        start: e.start_time?.slice(0, 5) || null, end: e.end_time?.slice(0, 5) || null,
        url: `/calendar/events/${e.id}`, recurring: e.recurrence !== 'none', visibility: e.visibility,
      });
    }
  }
  for (const d of dates) {
    items.push({
      kind: 'date', id: d.id, date: d.planned_on, title: d.title, category: 'date_night',
      start: d.planned_time?.slice(0, 5) || null, end: null, url: `/dates/${d.id}`, visibility: d.visibility,
    });
  }
  if (togetherSince) {
    for (const date of occurrences({ start_date: togetherSince, recurrence: 'yearly' }, from, to)) {
      const years = Number(date.slice(0, 4)) - Number(togetherSince.slice(0, 4));
      if (years < 1) continue;
      items.push({
        kind: 'anniversary', date, title: `${years}. Jahrestag`, category: 'jahrestag', start: null, end: null, url: null,
      });
    }
  }
  items.sort((a, b) => (a.date + (a.start || '')).localeCompare(b.date + (b.start || '')));
  return items;
}

/**
 * Fällige Erinnerungen: Termine mit Erinnerung, deren Erinnerungszeit
 * erreicht ist und deren Beginn noch nicht vorbei ist (ganztägig: bis
 * Tagesende). Weggeklickte Erinnerungen stehen in dismissed.
 */
async function dueReminders(pool, { coupleId, userId }, dismissed = [], now = new Date()) {
  const { date, time: clock } = time.nowParts(now);
  const nowMin = time.wallMinutes(date, clock);
  const { rows } = await pool.query(
    `SELECT id, title, start_date, start_time::text, recurrence, recurrence_until, reminder_minutes
       FROM events t
      WHERE t.couple_id = $1 AND (t.created_by = $2 OR t.visibility = 'shared')
        AND t.reminder_minutes IS NOT NULL AND t.start_date <= $3
        AND (t.recurrence <> 'none' OR t.start_date >= $4)
        AND (t.recurrence_until IS NULL OR t.recurrence_until >= $4)`,
    // Erinnerungen reichen höchstens eine Woche voraus
    [coupleId, userId, time.addDays(date, 8), date],
  );
  const out = [];
  for (const e of rows) {
    for (const day of occurrences(e, date, time.addDays(date, 8))) {
      const startMin = time.wallMinutes(day, e.start_time || '00:00');
      const endMin = e.start_time ? startMin : time.wallMinutes(day, '23:59');
      const key = `${e.id}:${day}`;
      if (nowMin >= startMin - e.reminder_minutes && nowMin <= endMin && !dismissed.includes(key)) {
        out.push({
          key, id: e.id, title: e.title,
          when: day === date ? `heute${e.start_time ? ` um ${e.start_time.slice(0, 5)} Uhr` : ''}`
            : `${time.formatDate(day, { weekday: true, year: false })}${e.start_time ? `, ${e.start_time.slice(0, 5)} Uhr` : ''}`,
        });
      }
    }
  }
  return out.slice(0, 5);
}

module.exports = { calendarItems, dueReminders, nextOccurrence, occurrences };
