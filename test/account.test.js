'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const h = require('./helpers');

const { adminPool, pool } = h.createPools();
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'heartplace-del-'));
let app;

before(async () => {
  await h.dropSchema(adminPool);
  await h.applySchema(adminPool);
  app = h.buildApp(pool, { uploadDir });
});
after(async () => { await pool.end(); await adminPool.end(); });
beforeEach(() => h.truncate(adminPool));

const count = async (table) => (await adminPool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
const files = (dir) => fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.webp'));

test('Konto löschen: falsches Passwort / ohne Bestätigung abgelehnt', async () => {
  const solo = await h.registerUser(app, { name: 'Solo', email: 'solo@example.com' });
  const wrong = await h.postForm(solo, '/settings/delete', { password: 'falsch', confirm: 'on' }, '/settings/delete');
  assert.equal(wrong.status, 400);
  assert.match(wrong.text, /Passwort stimmt nicht/);
  const noConfirm = await h.postForm(solo, '/settings/delete', { password: 'sehr-geheim-123' }, '/settings/delete');
  assert.equal(noConfirm.status, 400);
  assert.equal(await count('users'), 1);
});

test('Konto löschen: eigene Inhalte und Dateien weg, Partner bleibt mit seinen Inhalten', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const _csrf = await h.csrfFrom(mia, '/photos/upload');
  const img = await sharp({ create: { width: 30, height: 30, channels: 3, background: '#f00' } }).jpeg().toBuffer();
  await mia.post('/photos').field('_csrf', _csrf).attach('photos', img, 'a.jpg').expect(302);
  await h.postForm(mia, '/notes', { title: 'Von Mia', body: 'x' }, '/notes/new');
  await h.postForm(ben, '/notes', { title: 'Von Ben', body: 'y' }, '/notes/new');
  await h.postForm(mia, '/love-notes', { body: 'Hallo' });
  assert.equal(files(uploadDir).length, 2);

  const res = await h.postForm(mia, '/settings/delete', { password: 'sehr-geheim-123', confirm: 'on' }, '/settings/delete');
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/login');
  assert.match((await mia.get('/login').expect(200)).text, /Konto und alle deine Inhalte wurden gelöscht/);
  await mia.get('/settings').expect(302);

  const { rows } = await adminPool.query('SELECT display_name, couple_id FROM users');
  assert.deepEqual(rows, [{ display_name: 'Ben', couple_id: null }]);
  assert.equal(await count('photos'), 0);
  assert.equal(await count('media'), 0);
  assert.equal(await count('love_notes'), 0);
  assert.deepEqual((await adminPool.query('SELECT title FROM notes')).rows, [{ title: 'Von Ben' }]);
  assert.equal(files(uploadDir).length, 0);

  // Ben sieht wieder die Einladungsseite
  assert.match((await ben.get('/').expect(200)).text, /Einladungscode erstellen/);
  // Mias Anmeldung funktioniert nicht mehr
  const _c = await h.csrfFrom(mia, '/login');
  const login = await mia.post('/login').type('form').send({ _csrf: _c, email: 'mia@example.com', password: 'sehr-geheim-123' });
  assert.equal(login.status, 401);
});
