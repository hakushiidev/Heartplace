'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const sharp = require('sharp');
const h = require('./helpers');
const media = require('../src/media');
const { visibleToSql, normalizeVisibility } = require('../src/visibility');

let adminPool;
let pool;
let app;
let uploadDir;

before(async () => {
  ({ adminPool, pool } = h.createPools());
  await h.dropSchema(adminPool);
  await h.applySchema(adminPool);
  uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'heartplace-test-'));
  app = h.buildApp(pool, { uploadDir });
});

after(async () => {
  await pool.end();
  await adminPool.end();
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

beforeEach(() => h.truncate(adminPool));

const mia = () => h.registerUser(app, { name: 'Mia', email: 'mia@example.com' });
const ben = () => h.registerUser(app, { name: 'Ben', email: 'ben@example.com' });
const lea = () => h.registerUser(app, { name: 'Lea', email: 'lea@example.com' });

async function post(agent, url, fields = {}, csrfPage = '/') {
  const _csrf = await h.csrfFrom(agent, csrfPage);
  return agent.post(url).type('form').send({ _csrf, ...fields });
}

async function connect(a, b) {
  await post(a, '/partner/invite');
  const code = (await a.get('/').expect(200)).text.match(/\/connect\/([A-Z0-9]{8})/)[1];
  await post(b, `/connect/${code}`, {}, `/connect/${code}`);
}

/** JPEG mit GPS-Daten in den EXIF-Metadaten */
function testJpeg(width = 800, height = 600) {
  return sharp({ create: { width, height, channels: 3, background: '#b23a48' } })
    .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '52/1 31/1 0/1' } })
    .jpeg()
    .toBuffer();
}

async function uploadAvatar(agent, buffer, filename = 'foto.jpg') {
  const _csrf = await h.csrfFrom(agent, '/profile');
  return agent.post('/profile/avatar').field('_csrf', _csrf).attach('avatar', buffer, filename);
}

async function avatarId(email) {
  const { rows } = await adminPool.query('SELECT avatar_media_id FROM users WHERE email = $1', [email]);
  return rows[0].avatar_media_id;
}

function countFiles(dir) {
  if (!fs.existsSync(dir)) return 0;
  return fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.webp')).length;
}

test('Profil- und Einstellungsseiten erfordern Anmeldung', async () => {
  for (const url of ['/profile', '/settings', '/media/1/256']) {
    await request(app).get(url).expect(302).expect('Location', '/login');
  }
});

test('Name und Bio ändern', async () => {
  const a = await mia();
  const res = await post(a, '/profile', { displayName: 'Mia Sophie', bio: 'Kaffee & Bücher' }, '/profile');
  assert.equal(res.status, 302);
  const page = await a.get('/profile').expect(200);
  assert.match(page.text, /Dein Profil wurde gespeichert/);
  assert.match(page.text, /Kaffee &amp; Bücher/);
  assert.match(page.text, /value="Mia Sophie"/);
});

test('Zu lange Bio wird abgelehnt', async () => {
  const a = await mia();
  const res = await post(a, '/profile', { displayName: 'Mia', bio: 'x'.repeat(301) }, '/profile');
  assert.equal(res.status, 400);
  assert.match(res.text, /höchstens 300 Zeichen/);
});

test('Profilbild hochladen: quadratisch, WebP, ohne Metadaten', async () => {
  const a = await mia();
  const res = await uploadAvatar(a, await testJpeg());
  assert.equal(res.status, 302);

  const id = await avatarId('mia@example.com');
  assert.ok(id);
  const img = await a.get(`/media/${id}/256`).expect(200).expect('Content-Type', /image\/webp/);
  const meta = await sharp(img.body).metadata();
  assert.equal(meta.width, 256);
  assert.equal(meta.height, 256);
  assert.equal(meta.exif, undefined, 'EXIF/GPS muss entfernt sein');

  const home = await a.get('/').expect(200);
  assert.match(home.text, new RegExp(`src="/media/${id}/256"`));
});

test('Partner sieht das Profilbild, Fremde nicht', async () => {
  const a = await mia();
  const b = await ben();
  const c = await lea();
  await uploadAvatar(a, await testJpeg());
  const id = await avatarId('mia@example.com');

  await c.get(`/media/${id}/256`).expect(404);
  await b.get(`/media/${id}/256`).expect(404); // noch nicht verbunden
  await connect(a, b);
  await b.get(`/media/${id}/256`).expect(200);
  await b.get(`/media/${id}/9999`).expect(404); // unbekannte Größe
  await b.get('/media/abc/256').expect(404);
});

test('Private Bilder sieht nur die besitzende Person', async () => {
  const a = await mia();
  const b = await ben();
  await connect(a, b);
  const { rows } = await adminPool.query("SELECT id FROM users WHERE email = 'mia@example.com'");
  const id = await media.storeImage(pool, uploadDir, {
    buffer: await testJpeg(),
    ownerId: rows[0].id,
    purpose: 'photo',
    sizes: [400],
    visibility: 'private',
  });
  await a.get(`/media/${id}/400`).expect(200);
  await b.get(`/media/${id}/400`).expect(404);
});

test('Neues Profilbild ersetzt das alte, Entfernen löscht es', async () => {
  const a = await mia();
  const before = countFiles(uploadDir);
  await uploadAvatar(a, await testJpeg());
  const first = await avatarId('mia@example.com');
  await uploadAvatar(a, await testJpeg(400, 900));
  const second = await avatarId('mia@example.com');
  assert.notEqual(first, second);
  assert.equal(countFiles(uploadDir), before + 1, 'altes Bild wurde gelöscht');
  await a.get(`/media/${first}/256`).expect(404);

  await post(a, '/profile/avatar/delete', {}, '/profile');
  assert.equal(await avatarId('mia@example.com'), null);
  assert.equal(countFiles(uploadDir), before);
  const { rows } = await adminPool.query('SELECT count(*)::int AS n FROM media');
  assert.equal(rows[0].n, 0);
});

test('Upload ohne CSRF-Token wird abgewiesen, keine Datei gespeichert', async () => {
  const a = await mia();
  const before = countFiles(uploadDir);
  await a.post('/profile/avatar').attach('avatar', await testJpeg(), 'foto.jpg').expect(403);
  assert.equal(countFiles(uploadDir), before);
});

test('Keine Bilddatei: freundliche Fehlermeldung', async () => {
  const a = await mia();
  const res = await uploadAvatar(a, Buffer.from('kein bild'), 'text.png');
  assert.equal(res.status, 302);
  const page = await a.get('/profile').expect(200);
  assert.match(page.text, /kein lesbares Bild|Bitte wähle ein Bild aus/);
});

test('Datei-Uploads an andere Adressen werden abgelehnt', async () => {
  const a = await mia();
  const _csrf = await h.csrfFrom(a, '/');
  await a.post('/partner/invite').field('_csrf', _csrf).attach('x', Buffer.from('x'), 'x.txt').expect(415);
});

test('Darstellung wird pro Person gespeichert', async () => {
  const a = await mia();
  const b = await ben();
  await post(a, '/settings/appearance', { theme: 'dark' }, '/settings');
  assert.match((await a.get('/').expect(200)).text, /data-theme="dark"/);
  assert.match((await b.get('/').expect(200)).text, /data-theme="system"/);

  await post(a, '/settings/appearance', { theme: 'quatsch' }, '/settings');
  assert.match((await a.get('/').expect(200)).text, /data-theme="system"/);
});

test('Passwort ändern: altes Passwort nötig, andere Sitzungen werden abgemeldet', async () => {
  const a = await mia();
  // zweites Gerät
  const other = request.agent(app);
  const _csrf = await h.csrfFrom(other, '/login');
  await other.post('/login').type('form')
    .send({ _csrf, email: 'mia@example.com', password: 'sehr-geheim-123' }).expect(302);
  await other.get('/').expect(200);

  let res = await post(a, '/settings/password', {
    currentPassword: 'falsch-falsch', newPassword: 'ganz-neues-pw-1', newPasswordConfirm: 'ganz-neues-pw-1',
  }, '/settings');
  assert.equal(res.status, 400);
  assert.match(res.text, /aktuelle Passwort stimmt nicht/);

  res = await post(a, '/settings/password', {
    currentPassword: 'sehr-geheim-123', newPassword: 'ganz-neues-pw-1', newPasswordConfirm: 'ganz-neues-pw-1',
  }, '/settings');
  assert.equal(res.status, 302);

  await a.get('/').expect(200); // aktuelle Sitzung bleibt
  await other.get('/').expect(302).expect('Location', '/login');

  const fresh = request.agent(app);
  const t = await h.csrfFrom(fresh, '/login');
  await fresh.post('/login').type('form')
    .send({ _csrf: t, email: 'mia@example.com', password: 'ganz-neues-pw-1' })
    .expect(302).expect('Location', '/');
});

test('Sichtbarkeits-Hilfen', () => {
  assert.equal(normalizeVisibility('private'), 'private');
  assert.equal(normalizeVisibility('egal'), 'shared');
  assert.equal(visibleToSql('m', 'owner_id', '$2'), "(m.owner_id = $2 OR m.visibility = 'shared')");
});
