'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const h = require('./helpers');

const { adminPool, pool } = h.createPools();
let app;

before(async () => {
  await h.dropSchema(adminPool);
  await h.applySchema(adminPool);
  app = h.buildApp(pool);
});
after(async () => { await pool.end(); await adminPool.end(); });
beforeEach(() => h.truncate(adminPool));

function jpeg({ color = '#b23a48', exifDate } = {}) {
  let img = sharp({ create: { width: 64, height: 48, channels: 3, background: color } }).jpeg();
  if (exifDate) img = img.withExif({ IFD2: { DateTimeOriginal: exifDate } });
  return img.toBuffer();
}

async function upload(agent, files, fields = {}) {
  const _csrf = await h.csrfFrom(agent, '/photos/upload');
  let req = agent.post('/photos').field('_csrf', _csrf);
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  for (const [i, buf] of files.entries()) req = req.attach('photos', buf, `bild${i}.jpg`);
  return req;
}

test('Mehrere Fotos hochladen, Aufnahmedatum aus EXIF, Galerie für beide', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const res = await upload(mia, [await jpeg({ exifDate: '2021:07:14 18:30:00' }), await jpeg({ color: '#3366aa' })], {
    caption: 'Strand', category: 'urlaub', visibility: 'shared',
  });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/photos');

  const { rows } = await adminPool.query(
    "SELECT id, media_id, caption, category, to_char(taken_at AT TIME ZONE 'Europe/Berlin', 'YYYY-MM-DD HH24:MI') AS taken FROM photos ORDER BY taken_at",
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].taken, '2021-07-14 18:30');
  assert.equal(rows[0].caption, 'Strand');

  const grid = (await ben.get('/photos').expect(200)).text;
  assert.match(grid, /2 Fotos/);
  await ben.get(`/media/${rows[0].media_id}/400`).expect(200).expect('Content-Type', /webp/);
  const detail = (await ben.get(`/photos/${rows[0].id}`).expect(200)).text;
  assert.match(detail, /14\. Juli 2021/);
  assert.match(detail, /rel="prev"/); // neueres Foto davor
  assert.match((await ben.get('/photos?category=urlaub&q=Stra').expect(200)).text, /2 Fotos/);
  assert.match((await ben.get('/photos?category=natur').expect(200)).text, /Keine Fotos für diese Filter/);
});

test('Kein Bild / ungültige Datei', async () => {
  const { mia } = await h.connectedPair(app);
  const none = await upload(mia, []);
  assert.equal(none.status, 400);
  assert.match(none.text, /mindestens ein Bild/);
  const _csrf = await h.csrfFrom(mia, '/photos/upload');
  const bad = await mia.post('/photos').field('_csrf', _csrf).attach('photos', Buffer.from('kein bild'), { filename: 'x.jpg', contentType: 'image/jpeg' });
  assert.equal(bad.status, 400);
  assert.match(bad.text, /Keine der Dateien ist ein lesbares Bild/);
});

test('Private Fotos: weder in der Galerie noch als Datei für den Partner', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await upload(mia, [await jpeg()], { visibility: 'surprise' });
  const { rows: [p] } = await adminPool.query('SELECT id, media_id FROM photos');
  assert.match((await ben.get('/photos').expect(200)).text, /0 Fotos/);
  await ben.get(`/photos/${p.id}`).expect(404);
  await ben.get(`/media/${p.media_id}/400`).expect(404);

  await h.postForm(mia, `/photos/${p.id}/reveal`, {}, `/photos/${p.id}`);
  await ben.get(`/media/${p.media_id}/400`).expect(200);
  await ben.get(`/photos/${p.id}`).expect(200);
});

test('Alben: anlegen, Fotos hinein, Cover, Kommentare, löschen', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const created = await h.postForm(mia, '/albums', { name: 'Italien 2026', category: 'urlaub' }, '/albums/new');
  assert.equal(created.status, 302);
  const albumId = Number(created.headers.location.split('/').pop());

  const up = await upload(ben, [await jpeg(), await jpeg({ color: '#00aa00' })], { album_id: String(albumId) });
  assert.equal(up.headers.location, `/albums/${albumId}`);
  const { rows: photos } = await adminPool.query('SELECT id, media_id FROM photos ORDER BY id');

  const list = (await mia.get('/albums').expect(200)).text;
  assert.match(list, /Italien 2026/);
  assert.match(list, /2 Fotos/);

  await h.postForm(mia, `/photos/${photos[1].id}/cover`, {}, `/photos/${photos[1].id}`);
  assert.match((await mia.get('/albums').expect(200)).text, new RegExp(`/media/${photos[1].media_id}/400`));

  await h.postForm(mia, `/photos/${photos[0].id}/comments`, { body: 'Was für ein Tag!' }, `/photos/${photos[0].id}`);
  const page = (await ben.get(`/photos/${photos[0].id}`).expect(200)).text;
  assert.match(page, /Was für ein Tag!/);

  // Bearbeiten: Bildunterschrift und Album entfernen
  await h.postForm(ben, `/photos/${photos[0].id}`, { caption: 'Pisa', album_id: '', visibility: 'shared' }, `/photos/${photos[0].id}`);
  const { rows: [edited] } = await adminPool.query('SELECT caption, album_id FROM photos WHERE id = $1', [photos[0].id]);
  assert.deepEqual(edited, { caption: 'Pisa', album_id: null });

  await h.postForm(mia, `/albums/${albumId}/delete`, {}, `/albums/${albumId}/edit`);
  const { rows: [{ n }] } = await adminPool.query('SELECT count(*)::int AS n FROM photos');
  assert.equal(n, 2);

  await h.postForm(mia, `/photos/${photos[0].id}/delete`, {}, `/photos/${photos[0].id}`);
  const { rows: rest } = await adminPool.query('SELECT (SELECT count(*) FROM photos)::int AS p, (SELECT count(*) FROM comments)::int AS c, (SELECT count(*) FROM media)::int AS m');
  assert.deepEqual(rest[0], { p: 1, c: 0, m: 1 });
});
