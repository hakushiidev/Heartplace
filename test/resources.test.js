'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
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

const idFrom = (res) => Number(res.headers.location.match(/\/(\d+)$/)[1]);

test('Ohne Verbindung: Planer leitet zur Startseite', async () => {
  const solo = await h.registerUser(app, { name: 'Solo', email: 'solo@example.com' });
  await solo.get('/bucket').expect(302).expect('Location', '/');
  await solo.get('/planner').expect(302);
});

test('Übersichtsseiten und leere Listen', async () => {
  const { mia } = await h.connectedPair(app);
  const hub = await mia.get('/planner').expect(200);
  assert.match(hub.text, /Bucket List/);
  for (const path of ['/memories/cards', '/dates', '/bucket', '/wishlist', '/tasks', '/trips', '/gifts', '/notes', '/recipes']) {
    const res = await mia.get(path);
    assert.equal(res.status, 200, path);
    const form = await mia.get(`${path}/new`);
    assert.equal(form.status, 200, `${path}/new`);
  }
});

test('Anlegen, Validierung, Bearbeiten und Löschen', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const bad = await h.postForm(mia, '/bucket', { title: '', priority: '3' }, '/bucket/new');
  assert.equal(bad.status, 400);
  assert.match(bad.text, /Bitte gib einen Titel an/);

  const res = await h.postForm(mia, '/bucket', {
    title: 'Polarlichter sehen', category: 'reisen', priority: '3', status: 'open', description: 'Norwegen', visibility: 'shared',
  }, '/bucket/new');
  assert.equal(res.status, 302);
  const id = idFrom(res);

  const shown = await ben.get(`/bucket/${id}`).expect(200);
  assert.match(shown.text, /Polarlichter sehen/);
  assert.match(shown.text, /Norwegen/);

  const list = await ben.get('/bucket').expect(200);
  assert.match(list.text, /0 von 1/);

  // Ben markiert als erledigt
  await h.postForm(ben, `/bucket/${id}/status`, { status: 'done' }, `/bucket/${id}`).then((r) => assert.equal(r.status, 302));
  const { rows } = await adminPool.query('SELECT status, done_at FROM bucket_items WHERE id = $1', [id]);
  assert.equal(rows[0].status, 'done');
  assert.ok(rows[0].done_at);
  assert.match((await mia.get('/bucket').expect(200)).text, /1 von 1/);

  await h.postForm(mia, `/bucket/${id}/delete`, {}, `/bucket/${id}`).then((r) => assert.equal(r.status, 302));
  await mia.get(`/bucket/${id}`).expect(404);
});

test('Privat und Überraschung bleiben für den Partner unsichtbar, bis zur Freigabe', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const gift = idFrom(await h.postForm(mia, '/gifts', { title: 'Kamera', occasion: 'geburtstag' }, '/gifts/new'));
  const note = idFrom(await h.postForm(mia, '/notes', { title: 'Geheim', body: 'x', visibility: 'private' }, '/notes/new'));

  const { rows } = await adminPool.query('SELECT visibility FROM gifts WHERE id = $1', [gift]);
  assert.equal(rows[0].visibility, 'surprise'); // Standard bei Geschenken

  await ben.get(`/gifts/${gift}`).expect(404);
  await ben.get(`/notes/${note}`).expect(404);
  assert.doesNotMatch((await ben.get('/gifts').expect(200)).text, /Kamera/);
  assert.doesNotMatch((await ben.get('/notes?q=Geheim').expect(200)).text, /Geheim<\/a>/);
  // Ben kann auch nichts daran ändern
  const del = await h.postForm(ben, `/gifts/${gift}/delete`, {}, '/gifts');
  assert.equal(del.status, 404);

  assert.match((await mia.get(`/gifts/${gift}`).expect(200)).text, /Überraschung freigeben/);
  await h.postForm(mia, `/gifts/${gift}/reveal`, {}, `/gifts/${gift}`).then((r) => assert.equal(r.status, 302));
  assert.match((await ben.get(`/gifts/${gift}`).expect(200)).text, /Kamera/);
});

test('Gleichzeitige Bearbeitung: zweiter Speichervorgang bekommt einen Hinweis', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const id = idFrom(await h.postForm(mia, '/notes', { title: 'Urlaub', body: 'A' }, '/notes/new'));
  const editPage = (await ben.get(`/notes/${id}/edit`).expect(200)).text;
  const version = editPage.match(/name="version" value="([^"]+)"/)[1];

  await h.postForm(mia, `/notes/${id}`, { title: 'Urlaub', body: 'Mia war schneller', version: (await mia.get(`/notes/${id}/edit`)).text.match(/name="version" value="([^"]+)"/)[1] }, `/notes/${id}/edit`)
    .then((r) => assert.equal(r.status, 302));

  const conflict = await h.postForm(ben, `/notes/${id}`, { title: 'Urlaub', body: 'Ben', version }, `/notes/${id}/edit`);
  assert.equal(conflict.status, 409);
  assert.match(conflict.text, /inzwischen/);
  const { rows } = await adminPool.query('SELECT body, updated_by FROM notes WHERE id = $1', [id]);
  assert.equal(rows[0].body, 'Mia war schneller');

  // Mit der neuen Version klappt es
  const newVersion = conflict.text.match(/name="version" value="([^"]+)"/)[1];
  await h.postForm(ben, `/notes/${id}`, { title: 'Urlaub', body: 'Ben', version: newVersion }, `/notes/${id}/edit`)
    .then((r) => assert.equal(r.status, 302));
  const { rows: after2 } = await adminPool.query('SELECT n.body, u.display_name FROM notes n JOIN users u ON u.id = n.updated_by WHERE n.id = $1', [id]);
  assert.deepEqual(after2[0], { body: 'Ben', display_name: 'Ben' });
});

test('Rezepte: Zutaten mit Mengen und Schritte', async () => {
  const { mia } = await h.connectedPair(app);
  const id = idFrom(await h.postForm(mia, '/recipes', {
    title: 'Pfannkuchen', ingredients: '200 g Mehl\n2 Eier\nSalz', steps: 'Verrühren\nBraten', prep_minutes: '20',
  }, '/recipes/new'));
  const page = (await mia.get(`/recipes/${id}`).expect(200)).text;
  assert.match(page, /<span class="qty">200 g<\/span><span>Mehl<\/span>/);
  assert.match(page, /<ol class="steps"><li>Verrühren<\/li><li>Braten<\/li><\/ol>/);
  assert.match(page, /20 Min\./);
});

test('Aufgaben: Verantwortliche nur aus dem Paar, Archiv für Erledigtes', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const { rows: users } = await adminPool.query('SELECT id, display_name FROM users ORDER BY id');
  const benId = String(users[1].id);
  const id = idFrom(await h.postForm(mia, '/tasks', { title: 'Müll rausbringen', assignee_id: benId }, '/tasks/new'));
  const other = idFrom(await h.postForm(mia, '/tasks', { title: 'Fremd', assignee_id: '99999' }, '/tasks/new'));
  const { rows } = await adminPool.query('SELECT id, assignee_id FROM tasks ORDER BY id');
  assert.equal(String(rows[0].assignee_id), benId);
  assert.equal(rows[1].assignee_id, null);

  assert.match((await ben.get(`/tasks?assignee_id=${benId}`).expect(200)).text, /Müll rausbringen/);
  await h.postForm(ben, `/tasks/${id}/status`, { status: 'done' }, '/tasks');
  assert.doesNotMatch((await ben.get('/tasks').expect(200)).text, /Müll rausbringen/);
  assert.match((await ben.get('/tasks?view=archive').expect(200)).text, /Müll rausbringen/);
  assert.ok(other);
});

test('Andere Paare sehen nichts', async () => {
  const { mia } = await h.connectedPair(app);
  const id = idFrom(await h.postForm(mia, '/wishlist', { title: 'Buch' }, '/wishlist/new'));
  const lea = await h.registerUser(app, { name: 'Lea', email: 'lea@example.com' });
  const tom = await h.registerUser(app, { name: 'Tom', email: 'tom@example.com' });
  await h.postForm(lea, '/partner/invite');
  const code = (await lea.get('/').expect(200)).text.match(/\/connect\/([A-Z0-9]{8})/)[1];
  await h.postForm(tom, `/connect/${code}`, {}, `/connect/${code}`);
  await tom.get(`/wishlist/${id}`).expect(404);
  assert.doesNotMatch((await tom.get('/wishlist').expect(200)).text, /Buch/);
});

test('Reisen: Reiseplan und Packliste', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const id = idFrom(await h.postForm(mia, '/trips', { title: 'Lissabon', starts_on: '2027-05-01', ends_on: '2027-04-01' }, '/trips/new').then((r) => {
    assert.equal(r.status, 400);
    assert.match(r.text, /Enddatum liegt vor dem Startdatum/);
    return h.postForm(mia, '/trips', { title: 'Lissabon', starts_on: '2027-05-01', ends_on: '2027-05-08' }, '/trips/new');
  }));
  await h.postForm(ben, `/trips/${id}/entries`, { kind: 'stay', title: 'Hotel Alfama', entry_date: '2027-05-01' }, `/trips/${id}`);
  await h.postForm(ben, `/trips/${id}/packing`, { label: 'Sonnencreme, Ladekabel' }, `/trips/${id}`);
  const { rows } = await adminPool.query('SELECT id FROM trip_packing ORDER BY id');
  assert.equal(rows.length, 2);
  await h.postForm(mia, `/trips/${id}/packing/${rows[0].id}/toggle`, {}, `/trips/${id}`);
  const page = (await mia.get(`/trips/${id}`).expect(200)).text;
  assert.match(page, /Hotel Alfama/);
  assert.match(page, /\(1\/2\)/);
});
