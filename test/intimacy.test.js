'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const time = require('../src/time');
const intim = require('../src/intimacy');
const data = require('../public/libido/questions');
const score = require('../public/libido/score');

const { adminPool, pool } = h.createPools();
let app;

before(async () => {
  await h.dropSchema(adminPool);
  await h.applySchema(adminPool);
  app = h.buildApp(pool);
});
after(async () => { await pool.end(); await adminPool.end(); });
beforeEach(() => h.truncate(adminPool));

const ago = (n) => time.addDays(time.today(), -n);
const count = async (table) => (await adminPool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;

// ---------------- Libido-Selbsttest: Berechnung ----------------

const all = (v) => Object.fromEntries(data.QUESTIONS.map((q) => [q.id, v]));

test('Fragebogen: 14 gewertete Fragen, vier Teilbereiche, Erregung getrennt', () => {
  const scored = data.QUESTIONS.filter((q) => q.scored !== false);
  assert.equal(data.QUESTIONS.length, 15);
  assert.equal(scored.length, 14);
  const per = (d) => scored.filter((q) => q.domain === d).length;
  assert.deepEqual([per('thoughts'), per('spontaneous'), per('responsive'), per('desire')], [3, 3, 3, 5]);
  assert.equal(new Set(data.QUESTIONS.map((q) => q.id)).size, 15);
  for (const q of data.QUESTIONS) assert.ok(data.SCALES[q.scale], q.id);
  assert.ok(data.QUESTIONS.every((q) => q.domain !== 'arousal' || q.scored === false));
});

test('Extreme: alles niedrigste = 0, alles höchste = 100', () => {
  const low = score.evaluate(data, all(1));
  assert.equal(low.percent, 0);
  assert.equal(low.points, 0);
  assert.equal(low.maxPoints, 56);
  assert.equal(low.category.key, 'very-low');
  const high = score.evaluate(data, all(5));
  assert.equal(high.percent, 100);
  assert.equal(high.points, 56);
  assert.equal(high.category.key, 'very-high');
  for (const k of Object.keys(data.DOMAINS)) assert.equal(high.domains[k].percent, 100);
  assert.equal(high.profile.key, 'balanced');
});

test('Jede Antwortstufe ergibt den erwarteten Wert und die Kategorie', () => {
  const expected = { 1: [0, 'very-low'], 2: [25, 'low'], 3: [50, 'medium'], 4: [75, 'high'], 5: [100, 'very-high'] };
  for (const [v, [pct, cat]] of Object.entries(expected)) {
    const r = score.evaluate(data, all(Number(v)));
    assert.equal(r.percent, pct, `Stufe ${v}`);
    assert.equal(r.category.key, cat, `Stufe ${v}`);
    assert.equal(r.points, (Number(v) - 1) * 14);
  }
});

test('Kategoriegrenzen liegen bei 20/40/60/80', () => {
  assert.equal(score.category(19).key, 'very-low');
  assert.equal(score.category(20).key, 'low');
  assert.equal(score.category(39).key, 'low');
  assert.equal(score.category(40).key, 'medium');
  assert.equal(score.category(60).key, 'high');
  assert.equal(score.category(79).key, 'high');
  assert.equal(score.category(80).key, 'very-high');
});

test('„Kam nicht vor“ zählt weder Punkte noch Maximum', () => {
  const a = all(5);
  a.q13 = 0; a.q14 = 0; // zwei responsive Fragen ohne Gelegenheit
  const r = score.evaluate(data, a);
  assert.equal(r.maxPoints, 48);
  assert.equal(r.percent, 100);
  assert.equal(r.domains.responsive.answered, 1);
  assert.ok(r.complete);
  // Nicht erlaubtes „kam nicht vor“ gilt als unbeantwortet
  assert.equal(score.isComplete(data.QUESTIONS, { ...all(3), q1: 0 }), false);
});

test('Spontan vs. responsiv: Schwerpunkt ab 15 Punkten Abstand', () => {
  const resp = all(3);
  for (const q of data.QUESTIONS.filter((x) => x.domain === 'responsive')) resp[q.id] = 5;
  for (const q of data.QUESTIONS.filter((x) => x.domain === 'spontaneous')) resp[q.id] = 2;
  const r = score.evaluate(data, resp);
  assert.equal(r.domains.responsive.percent, 100);
  assert.equal(r.domains.spontaneous.percent, 25);
  assert.equal(r.profile.key, 'responsive');
  assert.equal(score.profile(70, 56).key, 'balanced');
  assert.equal(score.profile(71, 56).key, 'spontaneous');
});

test('Erregbarkeit fließt nicht in den Libido-Wert ein', () => {
  const a = all(3);
  const b = { ...a, q15: 5 };
  assert.equal(score.evaluate(data, a).percent, score.evaluate(data, b).percent);
  assert.equal(score.evaluate(data, b).arousal, 100);
});

test('Unvollständig: kein fertiges Ergebnis', () => {
  const a = all(4);
  delete a.q7;
  assert.equal(score.evaluate(data, a).complete, false);
});

// ---------------- Tagebuch: Berechnung ----------------

test('Zusammenfassung und Wochenreihe', () => {
  const today = '2026-12-16';
  const entries = [
    { day: '2026-12-16', kind: 'solo' }, { day: '2026-12-15', kind: 'sex', rating: 4 },
    { day: '2026-12-10', kind: 'sex', rating: 2 }, { day: '2026-10-01', kind: 'solo' },
  ];
  const libido = new Map([['2026-12-16', 4], ['2026-12-14', 2]]);
  const s = intim.summarize(entries, libido, '2026-11-17', today);
  assert.deepEqual([s.solo, s.sex, s.total, s.days], [1, 2, 3, 30]);
  assert.equal(s.libidoAvg, 3);
  assert.equal(s.sexRating, 3);
  const w = intim.weekly(entries, libido, today, 2);
  assert.equal(w.length, 2);
  assert.deepEqual([w[1].solo, w[1].sex], [1, 1]);
  assert.equal(w[0].sex, 1);
  const grid = intim.monthGrid('2026-12', entries, libido, today);
  const d = grid.flat().find((x) => x.day === '2026-12-16');
  assert.deepEqual(d.counts, { solo: 1, sex: 0 });
  assert.equal(d.level, 4);
  assert.equal(grid[0][0].day, '2026-11-30');
});

test('Lust-Wert: Formel, Mindestdaten, Start ab erstem Eintrag, Trend', () => {
  const to = '2026-12-16';
  const from = time.addDays(to, -29);
  const days = (n, start = from) => Array.from({ length: n }, (_, i) => time.addDays(start, i));

  // Keine Daten / zu kurz / zu wenig
  assert.equal(intim.lustIndex([], new Map(), from, to, null).status, 'none');
  assert.equal(intim.lustIndex([], new Map([[to, 3]]), from, to, time.addDays(to, -2)).status, 'short');
  assert.equal(intim.lustIndex([{ day: to, kind: 'sex' }], new Map(), from, to, from).status, 'few');

  // Voll: Lust Ø 4 → 75; 30 Einträge in 30 Tagen = 7/Woche → 100; 0,6·75 + 0,4·100 = 85
  const lib = new Map(days(30).map((d) => [d, 4]));
  const ent = days(30).map((d, i) => ({ day: d, kind: i % 2 ? 'sex' : 'solo' }));
  const full = intim.lustIndex(ent, lib, from, to, from);
  assert.deepEqual([full.status, full.mode, full.lust, full.activity, full.score, full.category.key], ['ok', 'full', 75, 100, 85, 'very-high']);

  // Nur Aktivität: 30 Tage, 13 Einträge ≈ 3,03/Woche → √(3,03/7)·100 ≈ 66
  const act = intim.lustIndex(ent.slice(0, 13), new Map(), from, to, from);
  assert.equal(act.mode, 'activity');
  assert.equal(act.lust, null);
  assert.equal(act.score, Math.round(Math.sqrt((13 / 30 * 7) / 7) * 100));

  // Start erst vor 10 Tagen: es zählen nur diese 10 Tage
  const start = time.addDays(to, -9);
  const recent = intim.lustIndex(days(10, start).map((d) => ({ day: d, kind: 'solo' })), new Map(days(10, start).map((d) => [d, 1])), from, to, start);
  assert.equal(recent.days, 10);
  assert.equal(recent.partial, true);
  assert.equal(recent.activity, 100);
  assert.equal(recent.lust, 0);
  assert.equal(recent.score, 40);

  // Trend gegenüber den 30 Tagen davor
  const prevFrom = time.addDays(from, -30);
  const lib2 = new Map([...days(30, prevFrom).map((d) => [d, 2]), ...lib]);
  const tr = intim.lustTrend(ent, lib2, from, to, prevFrom);
  const before = intim.lustIndex(ent, lib2, prevFrom, time.addDays(from, -1), prevFrom);
  assert.equal(before.mode, 'full');
  assert.equal(tr.delta, tr.score - before.score);
  assert.ok(tr.delta > 0);
});

test('Formular wird geprüft', () => {
  const t = '2026-12-16';
  assert.ok(intim.parseEntry({ kind: 'nope', day: t }, t).error);
  assert.ok(intim.parseEntry({ kind: 'sex', day: '2026-12-17' }, t).error);
  const { entry } = intim.parseEntry({ kind: 'sex', day: t, at_time: '23:15', rating: '9', note: ' hi ' }, t);
  assert.deepEqual(entry, { kind: 'sex', day: t, atTime: '23:15', rating: null, note: 'hi' });
});

// ---------------- Seiten und Datenschutz ----------------

test('Eintragen, Lust setzen, bearbeiten, löschen', async () => {
  const mia = await h.registerUser(app, { name: 'Mia', email: 'mia@example.com' });
  let page = (await mia.get('/intimacy').expect(200)).text;
  assert.match(page, /nur für dich sichtbar/);
  assert.match(page, /Noch keine Einträge/);

  await h.postForm(mia, '/intimacy/quick', { kind: 'solo' }, '/intimacy').then((r) => assert.equal(r.headers.location, '/intimacy'));
  await h.postForm(mia, '/intimacy/libido', { day: time.today(), level: '4' }, '/intimacy');
  await h.postForm(mia, '/intimacy/entries', { kind: 'sex', day: ago(2), at_time: '22:30', rating: '5', note: 'Schöner Abend' }, '/intimacy/new');
  assert.equal(await count('intimacy_entries'), 2);
  assert.equal((await adminPool.query('SELECT level FROM intimacy_libido')).rows[0].level, 4);

  page = (await mia.get('/intimacy').expect(200)).text;
  assert.match(page, /heute 1×/);
  assert.match(page, /Schöner Abend/);
  assert.match(page, /aria-pressed="true"/);

  // Lust erneut tippen = entfernen
  await h.postForm(mia, '/intimacy/libido', { day: time.today(), level: '' }, '/intimacy');
  assert.equal(await count('intimacy_libido'), 0);

  // Zukunft geht nicht
  await h.postForm(mia, '/intimacy/entries', { kind: 'sex', day: time.addDays(time.today(), 2) }, '/intimacy/new');
  assert.equal(await count('intimacy_entries'), 2);

  const { rows: [sex] } = await adminPool.query("SELECT id FROM intimacy_entries WHERE kind = 'sex'");
  assert.match((await mia.get(`/intimacy/day/${ago(2)}`).expect(200)).text, /22:30 Uhr/);
  await mia.get(`/intimacy/entries/${sex.id}/edit`).expect(200);
  await h.postForm(mia, `/intimacy/entries/${sex.id}`, { kind: 'solo', day: ago(3), rating: '5', note: '' }, `/intimacy/entries/${sex.id}/edit`);
  const row = (await adminPool.query('SELECT kind, day, rating, note FROM intimacy_entries WHERE id = $1', [sex.id])).rows[0];
  assert.deepEqual(row, { kind: 'solo', day: ago(3), rating: null, note: '' });
  await h.postForm(mia, `/intimacy/entries/${sex.id}/delete`, {}, `/intimacy/entries/${sex.id}/edit`);
  assert.equal(await count('intimacy_entries'), 1);

  // Erst nach einer Woche gibt es einen Lust-Wert
  assert.match((await mia.get('/intimacy').expect(200)).text, /seit einer Woche/);
  for (let i = 1; i <= 8; i += 1) await h.postForm(mia, '/intimacy/libido', { day: ago(i), level: '3' }, '/intimacy');
  assert.match((await mia.get('/intimacy').expect(200)).text, /Lust-Wert \d+ von 100/);
  const stats = (await mia.get('/intimacy/stats').expect(200)).text;
  assert.match(stats, /So wird dein Lust-Wert berechnet/);
  assert.match(stats, /12 Wochen/);
  const csv = await mia.get('/intimacy/export.csv').expect(200);
  assert.match(csv.text, /Selbstbefriedigung/);
});

test('Privat: Partner sieht nichts und kann nichts ändern', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await h.postForm(mia, '/intimacy/entries', { kind: 'sex', day: ago(1), note: 'GEHEIME-NOTIZ' }, '/intimacy/new');
  await h.postForm(mia, '/intimacy/libido', { day: ago(1), level: '5' }, '/intimacy');
  const { rows: [e] } = await adminPool.query('SELECT id FROM intimacy_entries');

  assert.doesNotMatch((await ben.get('/intimacy').expect(200)).text, /GEHEIME-NOTIZ/);
  assert.doesNotMatch((await ben.get(`/intimacy/day/${ago(1)}`).expect(200)).text, /GEHEIME-NOTIZ/);
  await ben.get(`/intimacy/entries/${e.id}/edit`).expect(404);
  await h.postForm(ben, `/intimacy/entries/${e.id}/delete`, {}, '/intimacy');
  await h.postForm(ben, `/intimacy/entries/${e.id}`, { kind: 'solo', day: ago(1) }, '/intimacy');
  assert.equal((await adminPool.query('SELECT kind FROM intimacy_entries')).rows[0].kind, 'sex');
  assert.doesNotMatch((await ben.get('/intimacy/export.csv').expect(200)).text, /GEHEIME-NOTIZ/);
  // Ben löscht „alles“ – nur seine eigenen Daten
  await h.postForm(ben, '/intimacy/delete-all', { confirm: 'on' }, '/intimacy/settings');
  assert.equal(await count('intimacy_entries'), 1);
  assert.equal(await count('intimacy_libido'), 1);

  // Nirgends sonst sichtbar
  for (const url of ['/', '/stats', '/search?q=GEHEIME', '/notifications']) {
    assert.doesNotMatch((await ben.get(url)).text, /GEHEIME-NOTIZ/, url);
    assert.doesNotMatch((await mia.get(url)).text, /GEHEIME-NOTIZ/, url);
  }

  // Mia löscht alles – mit Bestätigung
  await h.postForm(mia, '/intimacy/delete-all', {}, '/intimacy/settings');
  assert.equal(await count('intimacy_entries'), 1);
  await h.postForm(mia, '/intimacy/delete-all', { confirm: 'on' }, '/intimacy/settings');
  assert.equal(await count('intimacy_entries'), 0);
  assert.equal(await count('intimacy_libido'), 0);
});

test('Libido-Test-Seite lädt nur lokale Skripte und hat kein Formular zum Server', async () => {
  const mia = await h.registerUser(app, { name: 'Mia', email: 'mia@example.com' });
  const page = (await mia.get('/intimacy/test').expect(200)).text;
  assert.match(page, /nicht klinisch validierter/);
  assert.match(page, /\/libido\/score\.js/);
  const main = page.slice(page.indexOf('<main'), page.indexOf('</main>'));
  assert.doesNotMatch(main, /<form/);
  await mia.get('/libido/questions.js').expect(200);
});

test('Ohne Anmeldung kein Zugriff', async () => {
  const anon = require('supertest').agent(app);
  for (const url of ['/intimacy', '/intimacy/stats', '/intimacy/test', '/intimacy/export.csv']) {
    const r = await anon.get(url);
    assert.equal(r.status, 302, url);
  }
});
