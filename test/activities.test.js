'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { inQuietHours, wants } = require('../src/notify');

const { adminPool, pool } = h.createPools();
let app;

before(async () => {
  await h.dropSchema(adminPool);
  await h.applySchema(adminPool);
  app = h.buildApp(pool);
});
after(async () => { await pool.end(); await adminPool.end(); });
beforeEach(() => h.truncate(adminPool));

const one = async (sql, params = []) => (await adminPool.query(sql, params)).rows[0];

test('Tagesfrage: verborgen bis beide geantwortet haben, eigene Fragen zuerst', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await h.postForm(mia, '/questions/custom', { body: 'Was war heute schön?', category: 'alltag' }, '/questions/catalog');
  assert.match((await mia.get('/questions').expect(200)).text, /Was war heute schön\?/);

  await h.postForm(mia, '/questions/answer', { answer: 'Geheime Antwort von Mia' }, '/questions');
  const benView = (await ben.get('/questions').expect(200)).text;
  assert.doesNotMatch(benView, /Geheime Antwort von Mia/);
  assert.match(benView, /noch verborgen/);

  // Aufdecken geht erst, wenn beide geantwortet haben
  await h.postForm(mia, '/questions/reveal', {}, '/questions');
  assert.doesNotMatch((await ben.get('/questions').expect(200)).text, /Geheime Antwort von Mia/);

  await h.postForm(ben, '/questions/answer', { answer: 'Bens Antwort' }, '/questions');
  await h.postForm(ben, '/questions/reveal', {}, '/questions');
  const after = (await ben.get('/questions').expect(200)).text;
  assert.match(after, /Geheime Antwort von Mia/);
  assert.match(after, /Bens Antwort/);
});

test('Love Notes: privat, geplant, Favorit und Archiv', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await h.postForm(mia, '/love-notes', { body: 'Streng geheimer Zettel', visibility: 'private' }, '/love-notes');
  await h.postForm(mia, '/love-notes', { body: 'Später für dich', send_date: '2099-01-01', send_time: '09:00' }, '/love-notes');
  await h.postForm(mia, '/love-notes', { body: 'Jetzt für dich', sticker: '💖', color: 'mint' }, '/love-notes');

  const inbox = (await ben.get('/love-notes').expect(200)).text;
  assert.match(inbox, /Jetzt für dich/);
  assert.doesNotMatch(inbox, /Streng geheimer Zettel/);
  assert.doesNotMatch(inbox, /Später für dich/);
  assert.match((await mia.get('/love-notes?view=scheduled').expect(200)).text, /Später für dich/);
  assert.match((await mia.get('/love-notes?view=private').expect(200)).text, /Streng geheimer Zettel/);

  const note = await one("SELECT id FROM love_notes WHERE body = 'Jetzt für dich'");
  await h.postForm(ben, `/love-notes/${note.id}/favorite`, {}, '/love-notes');
  assert.match((await ben.get('/love-notes?view=favorites').expect(200)).text, /Jetzt für dich/);
  await h.postForm(ben, `/love-notes/${note.id}/archive`, {}, '/love-notes');
  assert.doesNotMatch((await ben.get('/love-notes').expect(200)).text, /Jetzt für dich/);
  assert.match((await ben.get('/love-notes?view=archive').expect(200)).text, /Jetzt für dich/);
  // Ben hat eine Mitteilung bekommen
  assert.ok(await one("SELECT 1 FROM notifications WHERE kind = 'love_note'"));
});

test('Stimmung: private Einträge sieht nur die eigene Person', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await h.postForm(mia, '/mood', { mood: 'gluecklich', note: 'Sonnenschein', visibility: 'shared' }, '/mood');
  await h.postForm(mia, '/mood', { mood: 'muede', note: 'Geheim müde', visibility: 'private' }, '/mood');
  const benView = (await ben.get('/mood').expect(200)).text;
  assert.match(benView, /Sonnenschein/);
  assert.doesNotMatch(benView, /Geheim müde/);
  assert.match((await mia.get('/mood').expect(200)).text, /Geheim müde/);
});

test('Quiz: Antworten erst sichtbar, wenn beide fertig sind', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const res = await h.postForm(mia, '/quiz', { count: '5' }, '/quiz');
  const id = res.headers.location.split('/').pop();
  const answers = Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`a${i}`, `MiaAntwort${i}`]));
  await h.postForm(mia, `/quiz/${id}/answers`, answers, `/quiz/${id}`);
  assert.doesNotMatch((await ben.get(`/quiz/${id}`).expect(200)).text, /MiaAntwort0/);
  await h.postForm(ben, `/quiz/${id}/answers`, Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`a${i}`, `MiaAntwort${i}`])), `/quiz/${id}`);
  const result = (await ben.get(`/quiz/${id}`).expect(200)).text;
  assert.match(result, /MiaAntwort0/);
});

test('Spiele: Glas, Würdest du eher, Bingo, Rad, Haustier, Puzzle', async () => {
  const { mia, ben } = await h.connectedPair(app);

  await h.postForm(mia, '/jar/messages', { category: 'cute', body: 'Du bist mein Lieblingsmensch' }, '/jar');
  // Eigene Nachrichten zieht man nicht selbst
  const msgs = await adminPool.query('SELECT 1 FROM jar_messages');
  assert.equal(msgs.rowCount, 1);
  await h.postForm(ben, '/jar/draw', { category: 'cute' }, '/jar');
  assert.match((await ben.get('/jar?category=cute').expect(200)).text, /drawn-note/);

  await h.postForm(mia, '/play/wyr/w1', { choice: '1' }, '/play/wyr');
  await h.postForm(ben, '/play/wyr/w1', { choice: '0' }, '/play/wyr');
  // Nach der Antwort des Partners lässt sich nichts mehr ändern
  await h.postForm(mia, '/play/wyr/w1', { choice: '0' }, '/play/wyr');
  const mine = await one("SELECT choice FROM choice_answers c JOIN users u ON u.id = c.user_id WHERE u.email = 'mia@example.com'");
  assert.equal(mine.choice, 1);

  const board = await h.postForm(mia, '/bingo/boards', { template: 'b:date', size: '3' }, '/bingo');
  const boardId = board.headers.location.split('/').pop();
  await h.postForm(ben, `/bingo/${boardId}/toggle`, { cell: '4' }, `/bingo/${boardId}`);
  assert.match((await mia.get(`/bingo/${boardId}`).expect(200)).text, /1 von 9 markiert/);

  const wheel = await h.postForm(mia, '/wheel', { title: 'Abendessen', options: 'Pizza\nSushi\nPasta' }, '/wheel');
  const wheelId = wheel.headers.location.split('/').pop();
  const csrf = await h.csrfFrom(mia, `/wheel/${wheelId}`);
  const spin = await mia.post(`/wheel/${wheelId}/spin`).set('x-live', '1').type('form').send({ _csrf: csrf }).expect(200);
  assert.ok(['Pizza', 'Sushi', 'Pasta'].includes(spin.body.result));

  await h.postForm(mia, '/pet', { name: 'Mochi', species: 'bunny', color: 'cream' }, '/pet');
  await h.postForm(ben, '/pet', { name: 'Mochi', species: 'bunny', color: 'cream', accessory: 'crown', background: 'night' }, '/pet');
  const pet = (await mia.get('/pet').expect(200)).text;
  assert.match(pet, /pet-bg-night/);
  assert.doesNotMatch(pet, /\bXP\b|Level \d|Streak/);

  const puzzle = await h.postForm(mia, '/puzzle', { source: 'motif:hearts', size: '3' }, '/puzzle');
  const puzzleId = puzzle.headers.location.split('/').pop();
  await adminPool.query('UPDATE puzzles SET state = $2 WHERE id = $1', [puzzleId, [1, 0, 2, 3, 4, 5, 6, 7, 8]]);
  await h.postForm(ben, `/puzzle/${puzzleId}/swap`, { a: '0', b: '1' }, `/puzzle/${puzzleId}`);
  assert.ok((await one('SELECT finished_at FROM puzzles WHERE id = $1', [puzzleId])).finished_at);
});

test('Unsere Welt: Orte auf der Karte, Meilensteine, Statistik', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await h.postForm(mia, '/places', {
    title: 'Erstes Date Café', category: 'cafe', latitude: '52.52', longitude: '13.405', visibility: 'shared', tags: 'date, berlin',
  }, '/places/new');
  await h.postForm(mia, '/places', { title: 'Geheimer Ort', latitude: '48.1', longitude: '11.5', visibility: 'private' }, '/places/new');
  const map = (await ben.get('/map').expect(200)).text;
  assert.match(map, /Erstes Date Café/);
  assert.doesNotMatch(map, /Geheimer Ort/);

  await h.postForm(ben, '/milestones', { title: 'Zusammengezogen', happened_on: '2024-05-01', visibility: 'shared' }, '/milestones/new');
  assert.match((await mia.get('/milestones').expect(200)).text, /Zusammengezogen/);
  const stats = (await mia.get('/stats').expect(200)).text;
  assert.doesNotMatch(stats, /Punkte|Rangliste|Level/);
});

test('Suche, Tags, Favoriten und Archiv respektieren Sichtbarkeit', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await h.postForm(mia, '/notes', { title: 'Urlaubsideen Italien', body: 'Toskana', visibility: 'shared', tags: 'urlaub' }, '/notes/new');
  await h.postForm(mia, '/notes', { title: 'Geheime Überraschung Italien', body: 'psst', visibility: 'private', tags: 'urlaub' }, '/notes/new');

  const search = (await ben.get('/search?q=Italien').expect(200)).text;
  assert.match(search, /Urlaubsideen Italien/);
  assert.doesNotMatch(search, /Geheime Überraschung/);
  const byTag = (await ben.get('/search?q=%23urlaub').expect(200)).text;
  assert.match(byTag, /Urlaubsideen Italien/);
  assert.doesNotMatch(byTag, /Geheime Überraschung/);

  const note = await one("SELECT id FROM notes WHERE title = 'Urlaubsideen Italien'");
  await h.postForm(ben, `/notes/${note.id}/archive`, {}, `/notes/${note.id}`);
  assert.doesNotMatch((await mia.get('/notes').expect(200)).text, /Urlaubsideen Italien/);
  assert.match((await mia.get('/archive').expect(200)).text, /Urlaubsideen Italien/);
  await h.postForm(ben, `/notes/${note.id}/archive`, {}, `/notes/${note.id}`);
  assert.match((await mia.get('/notes').expect(200)).text, /Urlaubsideen Italien/);
});

test('Mitteilungen: Zentrale, gelesen, Arten abschalten, Ruhezeiten', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await h.postForm(mia, '/love-notes', { body: 'Hallo du' }, '/love-notes');
  const peek = (await ben.get('/notifications/peek').expect(200)).body;
  assert.ok(peek.unread >= 1);
  await h.postForm(ben, '/notifications/read-all', {}, '/notifications');
  assert.equal((await ben.get('/notifications/peek').expect(200)).body.unread, 0);

  // Love Notes abschalten: keine neue Mitteilung
  await h.postForm(ben, '/notifications/settings', { kind_memory: 'on' }, '/notifications');
  const before = (await one('SELECT count(*)::int AS n FROM notifications')).n;
  await h.postForm(mia, '/love-notes', { body: 'Noch eine' }, '/love-notes');
  assert.equal((await one('SELECT count(*)::int AS n FROM notifications')).n, before);

  const settings = { notify: { quietFrom: '22:00', quietTo: '07:00' } };
  assert.equal(inQuietHours(settings, { time: '23:30' }), true);
  assert.equal(inQuietHours(settings, { time: '12:00' }), false);
  assert.equal(wants({ notify: { off: true } }, 'love_note'), false);
});

test('Design und Paarprofil: pro Person bzw. für beide', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await h.postForm(mia, '/design', { palette: 'matcha', font: 'handwritten', background: 'stars', accent: '#3366aa', accent_on: 'on' }, '/design');
  const miaPage = (await mia.get('/design').expect(200)).text;
  assert.match(miaPage, /data-palette="matcha"/);
  assert.match(miaPage, /--accent-user: #3366aa/);
  assert.match((await ben.get('/design').expect(200)).text, /data-palette="strawberry"/);

  await h.postForm(mia, '/design', { palette: 'midnight' }, '/design');
  assert.match((await mia.get('/').expect(200)).text, /data-theme="dark"/);

  await h.postForm(mia, '/couple', { name: 'Mia & Ben', description: 'Wir zwei', song_title: 'Unser Lied', nick_mine: 'Maus', nick_partner: 'Bär' }, '/couple?edit=1');
  const couple = (await ben.get('/couple').expect(200)).text;
  assert.match(couple, /Mia &amp; Ben/);
  assert.match(couple, /Unser Lied/);
  assert.match(couple, /Bär/);

  const future = await h.postForm(mia, '/couple', { together_since: '2999-01-01' }, '/couple?edit=1');
  assert.equal(future.status, 400);
});

test('Andere Paare sehen keine Aktivitäten', async () => {
  const { mia } = await h.connectedPair(app);
  const lea = await h.registerUser(app, { name: 'Lea', email: 'lea@example.com' });
  const tom = await h.registerUser(app, { name: 'Tom', email: 'tom@example.com' });
  await h.postForm(lea, '/partner/invite');
  const code = (await lea.get('/').expect(200)).text.match(/\/connect\/([A-Z0-9]{8})/)[1];
  await h.postForm(tom, `/connect/${code}`, {}, `/connect/${code}`);

  const wheel = await h.postForm(mia, '/wheel', { title: 'Privatrad', options: 'A\nB' }, '/wheel');
  const wheelId = wheel.headers.location.split('/').pop();
  await lea.get(`/wheel/${wheelId}`).expect(404);
  await h.postForm(mia, '/places', { title: 'Unser Ort', latitude: '50', longitude: '8', visibility: 'shared' }, '/places/new');
  assert.doesNotMatch((await lea.get('/map').expect(200)).text, /Unser Ort/);
  assert.doesNotMatch((await lea.get('/search?q=Unser').expect(200)).text, /Unser Ort/);
});
