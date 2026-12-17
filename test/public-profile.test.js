'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const h = require('./helpers');
const pub = require('../src/public-profile');

let adminPool;
let pool;
let app;

before(async () => {
  ({ adminPool, pool } = h.createPools());
  await h.dropSchema(adminPool);
  await h.applySchema(adminPool);
  app = h.buildApp(pool);
});

after(async () => {
  await pool.end();
  await adminPool.end();
});

beforeEach(() => h.truncate(adminPool));

const linkOf = (html) => html.match(/\/u\/([A-Za-z0-9_-]{16})"/)?.[1];

async function enable(agent, extra = {}) {
  const res = await h.postForm(agent, '/profile/public', { enabled: 'on', show_bio: 'on', show_hobbies: 'on', ...extra }, '/profile');
  assert.equal(res.status, 302);
  const page = await agent.get('/profile').expect(200);
  return linkOf(page.text);
}

test('öffentliches Profil ist standardmäßig aus', async () => {
  const mia = await h.registerUser(app, { name: 'Mia', email: 'mia@example.com' });
  const page = await mia.get('/profile').expect(200);
  assert.match(page.text, /Öffentliches Profil/);
  assert.equal(linkOf(page.text), undefined);
  const s = pub.settingsOf({});
  assert.equal(s.enabled, false);
  assert.equal(s.show.sexuality, false);
  assert.equal(s.show.hometown, false);
});

test('Fremde sehen nur, was freigegeben ist – ohne Anmeldung', async () => {
  const mia = await h.registerUser(app, { name: 'Mia', email: 'mia@example.com', completeProfile: false });
  await h.fillWelcome(mia, 'Mia', { hobbies: 'Klettern, Malen', sexuality: 'bi', hometown: 'Hamburg', birthday: '1995-05-01', bio: 'Hallo Welt' });
  const token = await enable(mia);
  assert.ok(token);

  const res = await request(app).get(`/u/${token}`).expect(200);
  assert.match(res.text, /Mia/);
  assert.match(res.text, /Hallo Welt/);
  assert.match(res.text, /Klettern/);
  assert.doesNotMatch(res.text, /Bisexuell/);
  assert.doesNotMatch(res.text, /Hamburg/);
  assert.doesNotMatch(res.text, /1995/);
  assert.match(res.text, /noindex/);
  assert.equal(res.headers['x-robots-tag'], 'noindex, nofollow');

  // Persönliches erst nach ausdrücklicher Freigabe; Geburtstag nur als Alter
  await enable(mia, { show_sexuality: 'on', show_age: 'on' });
  const res2 = await request(app).get(`/u/${token}`).expect(200);
  assert.match(res2.text, /Bisexuell/);
  assert.match(res2.text, /Alter/);
  assert.doesNotMatch(res2.text, /01\.05\.1995/);
});

test('ausschalten und neuer Link sperren alte Aufrufe', async () => {
  const mia = await h.registerUser(app, { name: 'Mia', email: 'mia@example.com' });
  const token = await enable(mia);
  await h.postForm(mia, '/profile/public', {}, '/profile');
  await request(app).get(`/u/${token}`).expect(404);

  const again = await enable(mia);
  assert.equal(again, token, 'Link bleibt beim Wiedereinschalten gleich');
  await h.postForm(mia, '/profile/public/new-link', {}, '/profile');
  await request(app).get(`/u/${token}`).expect(404);
  const page = await mia.get('/profile').expect(200);
  const fresh = linkOf(page.text);
  assert.notEqual(fresh, token);
  await request(app).get(`/u/${fresh}`).expect(200);
  await request(app).get('/u/kurz').expect(404);
});

test('Beziehungsstatus nennt den Partner nur mit dessen eigenem öffentlichen Profil', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const token = await enable(mia, { show_couple: 'on' });
  let res = await request(app).get(`/u/${token}`).expect(200);
  assert.match(res.text, /In einer Beziehung/);
  assert.doesNotMatch(res.text, /Ben/);

  const benToken = await enable(ben);
  res = await request(app).get(`/u/${token}`).expect(200);
  assert.match(res.text, new RegExp(`mit <a href="/u/${benToken}">Ben</a>`));
});

test('Profilbild ist nur über den Link und nur bei Freigabe abrufbar', async () => {
  const mia = await h.registerUser(app, { name: 'Mia', email: 'mia@example.com' });
  const token = await enable(mia);
  await request(app).get(`/u/${token}/avatar`).expect(404); // kein Bild hochgeladen
  await request(app).get('/u/AAAAAAAAAAAAAAAA/avatar').expect(404);
});

test('Einstellungen nur angemeldet', async () => {
  const agent = request.agent(app);
  const res = await agent.post('/profile/public').type('form').send({});
  assert.notEqual(res.status, 200);
});
