'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const time = require('../src/time');
const cycle = require('../src/cycle');

const { adminPool, pool } = h.createPools();
let app;

before(async () => {
  await h.dropSchema(adminPool);
  await h.applySchema(adminPool);
  app = h.buildApp(pool);
});
after(async () => { await pool.end(); await adminPool.end(); });
beforeEach(() => h.truncate(adminPool));

const P = (start, end = null) => ({ start, end });

// ---------------- Berechnung ----------------

test('Zykluslänge, Durchschnitt und Schätzung aus dokumentierten Perioden', () => {
  const a = cycle.analyze([
    P('2026-08-02', '2026-08-06'), P('2026-08-30', '2026-09-03'), P('2026-09-28', '2026-10-03'),
    P('2026-10-27', '2026-10-31'), P('2026-11-24', '2026-11-28'),
  ], '2026-12-16');
  assert.deepEqual(a.cycles.map((c) => c.length), [28, 29, 29, 28]);
  assert.equal(a.stats.avgCycle, 28.5);
  assert.equal(a.stats.minCycle, 28);
  assert.equal(a.stats.maxCycle, 29);
  assert.equal(a.stats.avgDuration, 5.2);
  assert.equal(a.stats.minDuration, 5);
  assert.equal(a.stats.maxDuration, 6);
  assert.equal(a.cycleDay, 23);
  // letzter Beginn + durchschnittliche Zykluslänge (gerundet)
  assert.equal(a.prediction.status, 'ok');
  assert.equal(a.prediction.expected, '2026-12-23');
  assert.equal(a.prediction.confidence, 'moderate');
  assert.ok(a.prediction.from < a.prediction.expected && a.prediction.to > a.prediction.expected, 'Zeitraum statt exaktem Tag');
  assert.equal(a.phase.key, 'between');
});

test('Zu wenige Daten: keine Schätzung, sondern Hinweis', () => {
  assert.equal(cycle.analyze([], '2026-12-16').prediction.status, 'insufficient');
  const one = cycle.analyze([P('2026-11-24')], '2026-12-16');
  assert.equal(one.prediction.status, 'insufficient');
  assert.equal(one.prediction.missing, 2);
  const two = cycle.analyze([P('2026-10-27'), P('2026-11-24')], '2026-12-16');
  assert.equal(two.prediction.status, 'insufficient');
  assert.equal(two.prediction.missing, 1);
  assert.equal(two.stats.avgCycle, 28);
});

test('Wenige oder schwankende Zyklen werden vorsichtiger und mit breiterem Zeitraum geschätzt', () => {
  const few = cycle.analyze([P('2026-09-28'), P('2026-10-27'), P('2026-11-24')], '2026-12-01');
  assert.equal(few.prediction.confidence, 'cautious');
  assert.ok(few.prediction.spread >= 3);

  const irregular = cycle.analyze([P('2026-06-01'), P('2026-06-24'), P('2026-08-02'), P('2026-08-27'), P('2026-10-01')], '2026-10-05');
  assert.equal(irregular.prediction.confidence, 'low');
  assert.ok(irregular.prediction.irregular);
  assert.ok(irregular.prediction.spread >= 5);
});

test('Laufende Periode, Phase und Kalendermarkierungen trennen Eingetragenes und Geschätztes', () => {
  const a = cycle.analyze([P('2026-10-01', '2026-10-05'), P('2026-10-29', '2026-11-02'), P('2026-11-26', '2026-11-30'), P('2026-12-14')], '2026-12-16');
  assert.ok(a.ongoing);
  assert.equal(a.phase.key, 'period');
  const marks = cycle.dayMarks(a, '2026-12-01', '2027-02-28');
  assert.ok(marks.get('2026-12-14').has('period'));
  assert.ok(marks.get('2026-12-16').has('period'), 'laufende Periode bis heute');
  assert.ok(!marks.get('2026-12-17')?.has('period'), 'keine eingetragenen Tage in der Zukunft');
  const predicted = [...marks].filter(([, f]) => f.has('predicted')).map(([d]) => d);
  assert.ok(predicted.length > 0);
  assert.ok(predicted.every((d) => d > '2026-12-16'), 'Schätzungen nur in der Zukunft');
  assert.ok(predicted.every((d) => !marks.get(d).has('period')), 'Geschätzt ist nie zugleich eingetragen');
});

test('Geschätzte Perioden fließen nicht in die Berechnung ein', () => {
  const a = cycle.analyze([P('2026-09-01', '2026-09-05'), P('2026-09-29', '2026-10-03'), P('2026-10-27', '2026-10-31')], '2027-02-01');
  assert.equal(a.prediction.status, 'passed');
  assert.equal(a.stats.periods, 3);
  assert.equal(a.cycleDay, time.diffDays('2026-10-27', '2027-02-01') + 1);
});

test('Prüfung von Zeiträumen', () => {
  const rows = [{ id: 1, start_date: '2026-11-24', end_date: '2026-11-28' }, { id: 2, start_date: '2026-12-10', end_date: null }];
  const today = '2026-12-16';
  assert.match(cycle.validatePeriod(rows, { start: '2026-11-26' }, { today }), /überschneidet/);
  assert.match(cycle.validatePeriod(rows, { start: '2026-12-12' }, { today }), /noch kein Ende/);
  assert.match(cycle.validatePeriod(rows, { start: '2026-12-20' }, { today }), /Zukunft/);
  assert.match(cycle.validatePeriod(rows, { start: '2026-10-01', end: '2026-09-30' }, { today }), /vor dem Beginn/);
  assert.equal(cycle.validatePeriod(rows, { start: '2026-10-27', end: '2026-10-31' }, { today }), null);
  assert.equal(cycle.validatePeriod(rows, { start: '2026-11-23', end: '2026-11-27' }, { ignoreId: 1, today }), null);
});

test('Zeiträume kurz formatiert', () => {
  assert.equal(cycle.formatRange('2026-12-21', '2026-12-25'), '21.–25. Dezember 2026');
  assert.equal(cycle.formatRange('2026-11-28', '2026-12-03'), '28. November – 3. Dezember 2026');
});

// ---------------- Seiten und Datenschutz ----------------

const ago = (n) => time.addDays(time.today(), -n);

async function seed(agent) {
  for (const [s, e] of [[ago(90), ago(86)], [ago(62), ago(58)], [ago(34), ago(30)], [ago(6), ago(2)]]) {
    await h.postForm(agent, '/cycle/periods', { start: s, end: e }, '/cycle/periods').then((r) => assert.equal(r.headers.location, '/cycle/periods'));
  }
}

test('Perioden eintragen, beenden, bearbeiten und löschen', async () => {
  const mia = await h.registerUser(app, { name: 'Mia', email: 'mia@example.com' });
  let page = (await mia.get('/cycle').expect(200)).text;
  assert.match(page, /Noch keine Periode eingetragen/);
  assert.match(page, /Noch zu wenig Daten/);
  assert.match(page, /keine medizinische Aussage/);

  await seed(mia);
  page = (await mia.get('/cycle').expect(200)).text;
  assert.match(page, /Zyklustag/);
  assert.match(page, /Schätzung/);
  assert.match(page, /28 Tage/);

  // Heute beginnt eine neue Periode … und endet heute
  await h.postForm(mia, '/cycle/start', { date: time.today() }, '/cycle');
  assert.match((await mia.get('/cycle').expect(200)).text, /Periode endet heute/);
  await h.postForm(mia, '/cycle/end', { date: time.today() }, '/cycle');
  assert.match((await mia.get('/cycle').expect(200)).text, /Periode beginnt heute/);

  // Doppelte/überlappende Einträge werden abgelehnt
  await h.postForm(mia, '/cycle/start', { date: ago(4) }, '/cycle');
  assert.match((await mia.get('/cycle').expect(200)).text, /überschneidet/);

  const { rows } = await adminPool.query('SELECT id, start_date FROM cycle_periods ORDER BY start_date');
  assert.equal(rows.length, 5);
  const first = rows[0];
  await h.postForm(mia, `/cycle/periods/${first.id}`, { start: ago(91), end: ago(87) }, '/cycle/periods').then((r) => assert.equal(r.status, 302));
  const res = await h.postForm(mia, `/cycle/periods/${first.id}`, { start: ago(60), end: ago(59) }, '/cycle/periods');
  assert.equal(res.status, 422);
  await h.postForm(mia, `/cycle/periods/${first.id}/delete`, {}, '/cycle/periods');
  assert.equal((await adminPool.query('SELECT count(*)::int AS n FROM cycle_periods')).rows[0].n, 4);
});

test('Tagesangaben sind freiwillig und lassen sich ändern und löschen', async () => {
  const mia = await h.registerUser(app, { name: 'Mia', email: 'mia@example.com' });
  const day = ago(1);
  await h.postForm(mia, `/cycle/day/${day}`, { flow: 'heavy', mood: 'tired', symptoms: ['cramps', 'nope'], note: 'Wärmflasche' }, '/cycle');
  let row = (await adminPool.query('SELECT flow, mood, symptoms, note FROM cycle_days')).rows[0];
  assert.deepEqual(row, { flow: 'heavy', mood: 'tired', symptoms: ['cramps'], note: 'Wärmflasche' });

  // Ein Klick ändert nur die Stärke
  await h.postForm(mia, `/cycle/day/${day}/flow`, { flow: 'light' }, '/cycle');
  row = (await adminPool.query('SELECT flow, note FROM cycle_days')).rows[0];
  assert.deepEqual(row, { flow: 'light', note: 'Wärmflasche' });

  // Alles leer = Eintrag weg; Zukunft geht nicht
  await h.postForm(mia, `/cycle/day/${day}`, { flow: '', mood: '', note: '' }, '/cycle');
  assert.equal((await adminPool.query('SELECT count(*)::int AS n FROM cycle_days')).rows[0].n, 0);
  await h.postForm(mia, `/cycle/day/${time.addDays(time.today(), 3)}`, { flow: 'light' }, '/cycle');
  assert.equal((await adminPool.query('SELECT count(*)::int AS n FROM cycle_days')).rows[0].n, 0);
});

test('Privat: Partner sieht ohne Freigabe nichts, mit Freigabe nur das Freigegebene', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await seed(mia);
  await h.postForm(mia, `/cycle/day/${ago(3)}`, { flow: 'heavy', note: 'GEHEIME-NOTIZ' }, '/cycle');

  // Ben sieht auf /cycle nur seine eigenen (leeren) Daten
  const own = (await ben.get('/cycle').expect(200)).text;
  assert.match(own, /Noch keine Periode eingetragen/);
  assert.doesNotMatch((await ben.get(`/cycle/day/${ago(3)}`).expect(200)).text, /GEHEIME-NOTIZ/);
  const { rows: [{ id: miaPeriod }] } = await adminPool.query('SELECT id FROM cycle_periods LIMIT 1');
  await ben.get(`/cycle/periods/${miaPeriod}/edit`).expect(404);
  await h.postForm(ben, `/cycle/periods/${miaPeriod}/delete`, {}, '/cycle/periods');
  assert.equal((await adminPool.query('SELECT count(*)::int AS n FROM cycle_periods')).rows[0].n, 4);

  // Keine Freigabe: keine Partnerseite, kein Link, nichts auf dem Dashboard
  await ben.get('/partner-cycle').expect(404);
  assert.doesNotMatch((await ben.get('/profile/partner').expect(200)).text, /partner-cycle/);
  // Nur den Seiteninhalt prüfen: das Menü verlinkt jedem seinen eigenen Zyklus
  const mainOf = (html) => html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  const dash = mainOf((await ben.get('/').expect(200)).text);
  assert.doesNotMatch(dash, /Zyklus|Periode/);
  assert.doesNotMatch(mainOf((await mia.get('/').expect(200)).text), /Zyklustag|Periode/);

  // Freigabe nur des geschätzten Zeitraums
  await h.postForm(mia, '/cycle/settings', { share_next: 'on' }, '/cycle/settings');
  assert.match((await ben.get('/profile/partner').expect(200)).text, /partner-cycle/);
  const shared = (await ben.get('/partner-cycle').expect(200)).text;
  assert.match(shared, /Nächste Periode/);
  assert.match(shared, /Schätzung/);
  assert.doesNotMatch(shared, /GEHEIME-NOTIZ|Gerade/);

  // Freigabe zurücknehmen
  await h.postForm(mia, '/cycle/settings', {}, '/cycle/settings');
  await ben.get('/partner-cycle').expect(404);
});

test('Erinnerungen sind aus, bis sie eingeschaltet werden, und verraten keine Details', async () => {
  const mia = await h.registerUser(app, { name: 'Mia', email: 'mia@example.com' });
  // Zyklen so, dass der geschätzte Beginn morgen ist
  const t = time.today();
  for (const n of [84, 56, 28]) {
    await h.postForm(mia, '/cycle/periods', { start: time.addDays(t, -n + 1), end: time.addDays(t, -n + 4) }, '/cycle/periods');
  }
  const { cycleReminders } = require('../src/routes/cycle');
  const { notify } = require('../src/notify');
  const user = async () => (await adminPool.query("SELECT id, settings FROM users WHERE email = 'mia@example.com'")).rows[0];

  await cycleReminders(pool, await user(), t, notify);
  assert.equal((await adminPool.query('SELECT count(*)::int AS n FROM notifications')).rows[0].n, 0, 'standardmäßig aus');

  await h.postForm(mia, '/cycle/settings', { remind: 'on', remindDays: '3' }, '/cycle/settings');
  await cycleReminders(pool, await user(), t, notify);
  await cycleReminders(pool, await user(), t, notify);
  const { rows } = await adminPool.query('SELECT kind, title, body, url FROM notifications');
  assert.equal(rows.length, 1, 'nur einmal');
  assert.deepEqual(rows[0], { kind: 'cycle', title: 'Eine private Erinnerung für dich', body: '', url: '/cycle' });
  assert.doesNotMatch(rows[0].title, /Periode|Zyklus/);
});

test('Export und vollständiges Löschen', async () => {
  const mia = await h.registerUser(app, { name: 'Mia', email: 'mia@example.com' });
  await seed(mia);
  await h.postForm(mia, `/cycle/day/${ago(3)}`, { flow: 'medium', note: '=SUMME(A1)' }, '/cycle');

  const csv = await mia.get('/cycle/export.csv').expect(200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.match(csv.text, /Periode;/);
  assert.match(csv.text, /'=SUMME/); // keine Formeln
  const json = (await mia.get('/cycle/export.json').expect(200)).body;
  assert.equal(json.periods.length, 4);
  assert.equal(json.statistics.avgCycle, 28);

  // Ohne Bestätigung passiert nichts
  await h.postForm(mia, '/cycle/delete-all', {}, '/cycle/settings');
  assert.equal((await adminPool.query('SELECT count(*)::int AS n FROM cycle_periods')).rows[0].n, 4);
  await h.postForm(mia, '/cycle/delete-all', { confirm: 'on' }, '/cycle/settings');
  assert.equal((await adminPool.query('SELECT count(*)::int AS n FROM cycle_periods')).rows[0].n, 0);
  assert.equal((await adminPool.query('SELECT count(*)::int AS n FROM cycle_days')).rows[0].n, 0);
});

test('Ohne Anmeldung kein Zugriff', async () => {
  const anon = require('supertest').agent(app);
  for (const url of ['/cycle', '/cycle/stats', '/cycle/export.csv', '/partner-cycle']) {
    const r = await anon.get(url);
    assert.equal(r.status, 302, url);
  }
});
