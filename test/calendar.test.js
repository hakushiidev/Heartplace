'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const time = require('../src/time');
const { occurrences, dueReminders } = require('../src/calendar');

const { adminPool, pool } = h.createPools();
let app;

before(async () => {
  await h.dropSchema(adminPool);
  await h.applySchema(adminPool);
  app = h.buildApp(pool);
});
after(async () => { await pool.end(); await adminPool.end(); });
beforeEach(() => h.truncate(adminPool));

test('Wiederholungen', () => {
  assert.deepEqual(occurrences({ start_date: '2026-01-31', recurrence: 'monthly' }, '2026-02-01', '2026-04-30'),
    ['2026-02-28', '2026-03-31', '2026-04-30']);
  assert.deepEqual(occurrences({ start_date: '2020-02-29', recurrence: 'yearly' }, '2027-01-01', '2028-12-31'),
    ['2027-02-28', '2028-02-29']);
  assert.deepEqual(occurrences({ start_date: '2026-12-01', recurrence: 'weekly', recurrence_until: '2026-12-20' }, '2026-12-01', '2026-12-31'),
    ['2026-12-01', '2026-12-08', '2026-12-15']);
  assert.deepEqual(occurrences({ start_date: '2026-12-30', recurrence: 'daily' }, '2026-12-01', '2027-01-02'),
    ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.deepEqual(occurrences({ start_date: '2026-05-05', recurrence: 'none' }, '2026-06-01', '2026-06-30'), []);
});

async function event(agent, fields) {
  const res = await h.postForm(agent, '/calendar/events', { visibility: 'shared', ...fields }, '/calendar/events/new');
  assert.equal(res.status, 302, res.text);
  return Number(res.headers.location.split('/').pop());
}

test('Termine in Monats-, Wochen- und Tagesansicht, mit Dates und Jahrestag', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await event(mia, { title: 'Zahnarzt', start_date: '2027-03-10', start_time: '09:30', category: 'termin' });
  await event(ben, { title: 'Mias Geburtstag', start_date: '1995-03-12', recurrence: 'yearly', category: 'geburtstag' });
  await event(ben, { title: 'Überraschung', start_date: '2027-03-11', visibility: 'surprise' });
  await h.postForm(mia, '/dates', { title: 'Kino', status: 'planned', planned_on: '2027-03-13', planned_time: '20:00' }, '/dates/new');
  await adminPool.query("UPDATE couples SET together_since = '2020-03-14'");

  const month = (await mia.get('/calendar?date=2027-03-01').expect(200)).text;
  assert.match(month, /März 2027/);
  assert.match(month, /09:30<\/span>\s*<span class="cal-title">Zahnarzt/);
  assert.match(month, /Mias Geburtstag/);
  assert.match(month, /Kino/);
  assert.match(month, /7\. Jahrestag/);
  assert.doesNotMatch(month, /Überraschung<\/span>/);

  const week = (await mia.get('/calendar?view=week&date=2027-03-10').expect(200)).text;
  assert.match(week, /8\. März – 14\. März 2027/);
  assert.match(week, /Zahnarzt/);
  const day = (await mia.get('/calendar?view=day&date=2027-03-11').expect(200)).text;
  assert.match(day, /Nichts geplant/);
});

test('Termin-Validierung und Detailseite mit Kommentaren', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const bad = await h.postForm(mia, '/calendar/events', { title: 'X', start_date: '2027-01-01', start_time: '18:00', end_time: '17:00' }, '/calendar/events/new');
  assert.equal(bad.status, 400);
  assert.match(bad.text, /Das Ende liegt vor dem Beginn/);

  const id = await event(mia, { title: 'Yoga', start_date: time.today(), recurrence: 'weekly', reminder_minutes: '60' });
  const { rows: [e] } = await adminPool.query('SELECT category, recurrence, reminder_minutes FROM events');
  assert.deepEqual(e, { category: 'termin', recurrence: 'weekly', reminder_minutes: 60 });
  await h.postForm(ben, `/calendar/events/${id}/comments`, { body: 'Ich komme mit!' }, `/calendar/events/${id}`);
  const page = (await mia.get(`/calendar/events/${id}`).expect(200)).text;
  assert.match(page, /Ich komme mit!/);
  assert.match(page, /Nächste Termine/);
  assert.match(page, /Wöchentlich/);
});

test('Erinnerungen erscheinen oben und lassen sich ausblenden', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const now = new Date();
  const later = time.nowParts(new Date(now.getTime() + 30 * 60000));
  // Nicht über Mitternacht testen
  if (later.date !== time.today()) return;
  await event(mia, { title: 'Tisch reserviert', start_date: later.date, start_time: later.time, reminder_minutes: '60' });
  await event(mia, { title: 'Noch weit weg', start_date: time.addDays(time.today(), 20), reminder_minutes: '1440' });

  const home = (await ben.get('/planner').expect(200)).text;
  assert.match(home, /class="reminders"/);
  // Nur der Erinnerungsbereich zählt (die Übersicht zeigt auch kommende Termine)
  const reminders = (html) => { const i = html.indexOf('class="reminders"'); return i < 0 ? '' : html.slice(i, html.indexOf('toast-region', i)); };
  assert.match(reminders(home), /Tisch reserviert/);
  assert.doesNotMatch(reminders(home), /Noch weit weg/);

  const key = home.match(/name="key" value="([^"]+)"/)[1];
  await h.postForm(ben, '/calendar/reminders/dismiss', { key, back: '/planner' }, '/planner').then((r) => assert.equal(r.headers.location, '/planner'));
  assert.doesNotMatch(reminders((await ben.get('/planner').expect(200)).text), /Tisch reserviert/);
  // Mia sieht ihre weiterhin
  assert.match(reminders((await mia.get('/planner').expect(200)).text), /Tisch reserviert/);

  const { rows: [{ couple_id: coupleId, id: userId }] } = await adminPool.query("SELECT id, couple_id FROM users WHERE email = 'mia@example.com'");
  const due = await dueReminders(pool, { coupleId, userId }, [], new Date(now.getTime() + 2 * 3600000));
  assert.equal(due.filter((r) => r.title === 'Tisch reserviert').length, 0); // Beginn vorbei
});
