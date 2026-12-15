'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const h = require('./helpers');
const time = require('../src/time');

const { adminPool, pool } = h.createPools();
let app;

before(async () => {
  await h.dropSchema(adminPool);
  await h.applySchema(adminPool);
  app = h.buildApp(pool);
});
after(async () => { await pool.end(); await adminPool.end(); });
beforeEach(() => h.truncate(adminPool));

const jpeg = () => sharp({ create: { width: 40, height: 30, channels: 3, background: '#cc8844' } }).jpeg().toBuffer();

async function memory(agent, fields) {
  const res = await h.postForm(agent, '/memories/cards', { visibility: 'shared', ...fields }, '/memories/cards/new');
  assert.equal(res.status, 302);
  return Number(res.headers.location.split('/').pop());
}

test('Timeline: nach Monaten gruppiert, Jahre, Filter', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await memory(mia, { title: 'Erstes Date', happened_on: '2024-03-02', category: 'date', is_highlight: 'on' });
  await memory(mia, { title: 'Umzug', happened_on: '2025-08-20', category: 'meilenstein' });
  await memory(ben, { title: 'Geheim', happened_on: '2025-08-21', visibility: 'private' });

  const latest = (await mia.get('/timeline').expect(200)).text;
  assert.match(latest, /August 2025/);
  assert.match(latest, /Umzug/);
  assert.doesNotMatch(latest, /Erstes Date/); // anderes Jahr
  assert.doesNotMatch(latest, /Geheim/);
  assert.match(latest, /href="\/timeline\?year=2024"/);

  assert.match((await mia.get('/timeline?year=2024').expect(200)).text, /März 2024[\s\S]*Erstes Date/);
  const hl = (await mia.get('/timeline?highlights=1&from=2020-01-01').expect(200)).text;
  assert.match(hl, /Erstes Date/);
  assert.doesNotMatch(hl, /Umzug/);
});

test('An diesem Tag: Momente aus früheren Jahren', async () => {
  const { mia } = await h.connectedPair(app);
  const today = time.today();
  const lastYear = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const twoYears = `${Number(today.slice(0, 4)) - 2}${today.slice(4)}`;
  await memory(mia, { title: 'Picknick', happened_on: lastYear });
  await memory(mia, { title: 'Konzert', happened_on: twoYears });
  await memory(mia, { title: 'Heute', happened_on: today });
  const page = (await mia.get('/on-this-day').expect(200)).text;
  assert.match(page, /Vor einem Jahr[\s\S]*Picknick[\s\S]*Vor 2 Jahren[\s\S]*Konzert/);
  assert.doesNotMatch(page, />Heute<\/a>/);
  const other = (await mia.get(`/on-this-day?date=${time.addDays(today, 1)}`).expect(200)).text;
  assert.match(other, /noch nichts aus früheren Jahren/);
});

test('Zeitkapseln: versiegelt bis zum Stichtag, Bilder erst danach sichtbar', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const past = await h.postForm(mia, '/capsules', { title: 'Zu früh', message: 'x', open_on: time.today() }, '/capsules/new');
  assert.equal(past.status, 400);
  assert.match(past.text, /in der Zukunft/);

  const _csrf = await h.csrfFrom(mia, '/capsules/new');
  const openOn = time.addDays(time.today(), 30);
  const res = await mia.post('/capsules').field('_csrf', _csrf).field('title', 'Für später')
    .field('message', 'Ich liebe dich').field('open_on', openOn).field('recipient', 'partner')
    .attach('images', await jpeg(), 'a.jpg');
  assert.equal(res.status, 302);
  const { rows: [cap] } = await adminPool.query('SELECT c.id, a.media_id FROM time_capsules c JOIN attachments a ON a.item_id = c.id');

  for (const agent of [mia, ben]) {
    const page = (await agent.get(`/capsules/${cap.id}`).expect(200)).text;
    assert.match(page, /30<\/strong> Tage/);
    assert.doesNotMatch(page, /Ich liebe dich/);
  }
  await ben.get(`/media/${cap.media_id}/400`).expect(404);

  // Stichtag erreicht
  await adminPool.query('UPDATE time_capsules SET open_on = $1', [time.today()]);
  const opened = (await ben.get(`/capsules/${cap.id}`).expect(200)).text;
  assert.match(opened, /Ich liebe dich/);
  await ben.get(`/media/${cap.media_id}/400`).expect(200);
  // Ben darf sie nicht löschen
  assert.equal((await h.postForm(ben, `/capsules/${cap.id}/delete`, {}, '/capsules')).status, 404);
});

test('Zeitkapsel für sich selbst sieht der Partner nicht', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await h.postForm(mia, '/capsules', { title: 'Nur für mich', message: 'x', open_on: time.addDays(time.today(), 5), recipient: 'me' }, '/capsules/new');
  assert.match((await mia.get('/capsules').expect(200)).text, /Nur für mich/);
  assert.doesNotMatch((await ben.get('/capsules').expect(200)).text, /Nur für mich/);
});
