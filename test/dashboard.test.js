'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const time = require('../src/time');
const { normalizeLayout, DEFAULT_ORDER } = require('../src/dashboard');

const { adminPool, pool } = h.createPools();
let app;

before(async () => {
  await h.dropSchema(adminPool);
  await h.applySchema(adminPool);
  app = h.buildApp(pool);
});
after(async () => { await pool.end(); await adminPool.end(); });
beforeEach(() => h.truncate(adminPool));

const order = (html) => [...html.matchAll(/id="w-([a-z_]+)"/g)].map((m) => m[1]);

test('Layout wird bereinigt', () => {
  const out = normalizeLayout([
    { type: 'counter', size: 'xl' }, { type: 'nope' }, { type: 'counter' },
    { type: 'calendar', config: { days: '14', evil: 'x' } }, { type: 'photo', config: { photo_id: '1; DROP' } },
  ]);
  assert.deepEqual(out, [
    { type: 'counter', size: 's', hidden: false, config: {} },
    { type: 'calendar', size: 'm', hidden: false, config: { days: '14' } },
    { type: 'photo', size: 'm', hidden: false, config: {} },
  ]);
});

test('Startseite: ohne Verbindung Einladung, mit Verbindung Dashboard mit allen Widgets', async () => {
  const solo = await h.registerUser(app, { name: 'Solo', email: 'solo@example.com' });
  assert.match((await solo.get('/').expect(200)).text, /Einladungscode erstellen/);

  const { mia } = await h.connectedPair(app);
  const page = (await mia.get('/').expect(200)).text;
  assert.deepEqual(order(page), DEFAULT_ORDER);
  assert.match(page, /Zusammen seit/);
  assert.match(page, /0 <span>Tage<\/span>/);
});

test('Anpassen: verschieben, Größe, ausblenden, entfernen, hinzufügen, konfigurieren, Drag & Drop', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const post = (url, fields = {}) => h.postForm(mia, url, fields, '/?edit=1');

  await post('/dashboard/widgets/question/move', { dir: 'up' });
  assert.deepEqual(order((await mia.get('/').expect(200)).text).slice(0, 2), ['question', 'counter']);

  await post('/dashboard/widgets/counter/size', { size: 'l' });
  assert.match((await mia.get('/').expect(200)).text, /widget-counter size-l/);

  await post('/dashboard/widgets/quote/toggle');
  assert.ok(!order((await mia.get('/').expect(200)).text).includes('quote'));
  assert.match((await mia.get('/?edit=1').expect(200)).text, /id="w-quote"[\s\S]*?Ausgeblendet/);

  await post('/dashboard/widgets/stats/remove');
  const edit = (await mia.get('/?edit=1').expect(200)).text;
  assert.ok(!order(edit).includes('stats'));
  assert.match(edit, /name="type" value="stats"/);
  await post('/dashboard/widgets/add', { type: 'stats' });
  assert.equal(order((await mia.get('/').expect(200)).text).at(-1), 'stats');

  await post('/dashboard/widgets/calendar/config', { days: '30' });
  assert.match((await mia.get('/').expect(200)).text, /In den nächsten 30 Tagen/);

  // Drag & Drop: JSON mit CSRF-Header
  const csrf = await h.csrfFrom(mia, '/?edit=1');
  await mia.post('/dashboard/order').set('x-csrf-token', csrf).send({ order: ['stats', 'mood'] }).expect(204);
  assert.deepEqual(order((await mia.get('/').expect(200)).text).slice(0, 2), ['stats', 'mood']);
  await mia.post('/dashboard/order').send({ order: ['quote'] }).expect(403);

  // Ben hat weiterhin die Standardanordnung
  assert.deepEqual(order((await ben.get('/').expect(200)).text), DEFAULT_ORDER);

  await post('/dashboard/reset');
  assert.deepEqual(order((await mia.get('/').expect(200)).text), DEFAULT_ORDER);
});

test('Frage des Tages: Antworten bleiben verborgen, bis gemeinsam aufgedeckt wird', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await h.postForm(ben, '/daily-question', { answer: 'Unser Picknick', back: '/' });
  const before2 = (await mia.get('/').expect(200)).text;
  assert.doesNotMatch(before2, /Unser Picknick/);
  assert.match(before2, /Ben hat schon geantwortet/);
  await h.postForm(mia, '/daily-question', { answer: 'Der Sonnenuntergang', back: '/' });
  const after2 = (await mia.get('/').expect(200)).text;
  assert.doesNotMatch(after2, /Unser Picknick/, 'noch nicht aufgedeckt');
  assert.match(after2, /Gemeinsam aufdecken/);
  await h.postForm(ben, '/questions/reveal', {});
  const revealed = (await mia.get('/').expect(200)).text;
  assert.match(revealed, /Unser Picknick/);
  assert.match(revealed, /Der Sonnenuntergang/);
  // Nach dem Aufdecken lässt sich nichts mehr ändern
  await h.postForm(ben, '/questions/answer', { answer: 'Doch was anderes' });
  assert.match((await mia.get('/questions').expect(200)).text, /Unser Picknick/);
});

test('Stimmung, Liebesnachrichten (gelesen), Jahrestag', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await h.postForm(ben, '/mood', { mood: 'verliebt', note: 'Wegen dir' });
  await h.postForm(ben, '/love-notes', { body: 'Ich denk an dich' });
  const page = (await mia.get('/').expect(200)).text;
  assert.match(page, /Verliebt/);
  assert.match(page, /„Wegen dir“/);
  assert.match(page, /is-new/);
  await new Promise((r) => setTimeout(r, 100));
  const { rows: [note] } = await adminPool.query('SELECT read_at FROM love_notes');
  assert.ok(note.read_at, 'als gelesen markiert');
  assert.match((await ben.get('/').expect(200)).text, /· gelesen/);

  const future = await h.postForm(mia, '/couple', { together_since: time.addDays(time.today(), 3) }, '/couple');
  assert.equal(future.status, 400);
  const since = `${Number(time.today().slice(0, 4)) - 3}${time.addDays(time.today(), 10).slice(4)}`;
  await h.postForm(mia, '/couple', { together_since: since }, '/couple');
  const dash = (await ben.get('/').expect(200)).text;
  assert.match(dash, /\d\. Jahrestag/);
  assert.match(dash, /10 Tage/);
});

test('Unveränderte alte Anordnung bekommt das neue Raster, eigene bleibt', () => {
  const { upgradeLayout } = require('../src/dashboard');
  const old = ['counter', 'question', 'photo', 'mood', 'next_date', 'anniversary', 'love_notes', 'calendar',
    'memories', 'bucket', 'stats', 'quote'];
  const sizes = { counter: 'm', anniversary: 's', photo: 'm', question: 'm', mood: 's', next_date: 's', memories: 'l',
    love_notes: 'm', bucket: 's', stats: 'm', calendar: 'm', quote: 's' };
  const up = upgradeLayout(old.map((type) => ({ type, size: sizes[type], hidden: false, config: {} })));
  assert.deepEqual(up.map((w) => w.type), DEFAULT_ORDER);
  assert.equal(up[0].size, 's');
  const custom = [{ type: 'counter', size: 'l', hidden: false, config: {} }, { type: 'quote', size: 's', hidden: false, config: {} }];
  assert.deepEqual(upgradeLayout(custom), custom);
});
