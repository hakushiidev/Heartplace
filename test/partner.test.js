'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const h = require('./helpers');
const { normalizeCode, formatCode } = require('../src/partner');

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

const mia = () => h.registerUser(app, { name: 'Mia', email: 'mia@example.com' });
const ben = () => h.registerUser(app, { name: 'Ben', email: 'ben@example.com' });
const lea = () => h.registerUser(app, { name: 'Lea', email: 'lea@example.com' });

async function post(agent, url, fields = {}, csrfPage = '/') {
  const _csrf = await h.csrfFrom(agent, csrfPage);
  return agent.post(url).type('form').send({ _csrf, ...fields });
}

/** Erstellt eine Einladung und liest den Code aus der Startseite. */
async function createInvite(agent) {
  await post(agent, '/partner/invite').then((r) => assert.equal(r.status, 302));
  const home = await agent.get('/').expect(200);
  const match = home.text.match(/\/connect\/([A-Z0-9]{8})/);
  assert.ok(match, 'Einladungslink auf der Startseite erwartet');
  return match[1];
}

async function accept(agent, code) {
  return post(agent, `/connect/${code}`, {}, `/connect/${code}`);
}

async function flashAfter(agent, res) {
  assert.equal(res.status, 302);
  const page = await agent.get(res.headers.location).expect(200);
  return page.text;
}

test('Code-Normalisierung', () => {
  assert.equal(normalizeCode(' k7qm-2xpa '), 'K7QM2XPA');
  assert.equal(normalizeCode('K7QM2XP'), null);
  assert.equal(normalizeCode('O0QM2XPA'), null); // O und 0 kommen nicht vor
  assert.equal(formatCode('K7QM2XPA'), 'K7QM-2XPA');
});

test('Nicht verbunden: Startseite bietet Einladen und Code-Eingabe an', async () => {
  const agent = await mia();
  const home = await agent.get('/').expect(200);
  assert.match(home.text, /Einladungscode erstellen/);
  assert.match(home.text, /Code eingeben/);
});

test('Einladung erstellen, annehmen: beide sind verbunden', async () => {
  const a = await mia();
  const b = await ben();
  const code = await createInvite(a);

  const confirm = await b.get(`/connect/${code}`).expect(200);
  assert.match(confirm.text, /Mit Mia verbinden\?/);

  const text = await flashAfter(b, await accept(b, code));
  assert.match(text, /Ihr seid jetzt verbunden/);
  assert.match(text, /Ben &amp; Mia/);

  const homeA = await a.get('/').expect(200);
  assert.match(homeA.text, /Mia &amp; Ben/);
  assert.match(homeA.text, /Zusammen seit/); // Dashboard

  const { rows } = await adminPool.query(
    'SELECT count(DISTINCT couple_id)::int AS couples, count(*)::int AS users FROM users WHERE couple_id IS NOT NULL',
  );
  assert.deepEqual(rows[0], { couples: 1, users: 2 });
  const invites = await adminPool.query('SELECT count(*)::int AS n FROM couple_invites');
  assert.equal(invites.rows[0].n, 0, 'Einladung wird nach Annahme gelöscht');
});

test('Code-Eingabe über das Formular (mit Bindestrich, klein geschrieben)', async () => {
  const a = await mia();
  const b = await ben();
  const code = await createInvite(a);
  const typed = `${code.slice(0, 4)}-${code.slice(4)}`.toLowerCase();

  const res = await post(b, '/partner/join', { code: typed });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, `/connect/${code}`);
});

test('Ungültiger Code führt zu einer Fehlermeldung', async () => {
  const b = await ben();
  let text = await flashAfter(b, await b.get('/connect/ABCDEFGH'));
  assert.match(text, /ungültig oder abgelaufen/);

  text = await flashAfter(b, await post(b, '/partner/join', { code: '123' }));
  assert.match(text, /8-stelligen Code/);
});

test('Eigener Code kann nicht angenommen werden', async () => {
  const a = await mia();
  const code = await createInvite(a);
  const text = await flashAfter(a, await a.get(`/connect/${code}`));
  assert.match(text, /dein eigener Einladungscode/);

  const res = await post(a, `/connect/${code}`);
  assert.match(await flashAfter(a, res), /dein eigener Einladungscode/);
});

test('Abgelaufener Code wird abgelehnt', async () => {
  const a = await mia();
  const b = await ben();
  const code = await createInvite(a);
  await adminPool.query("UPDATE couple_invites SET expires_at = now() - interval '1 minute'");
  const text = await flashAfter(b, await b.get(`/connect/${code}`));
  assert.match(text, /ungültig oder abgelaufen/);
});

test('Ein Code kann nur einmal verwendet werden', async () => {
  const a = await mia();
  const b = await ben();
  const c = await lea();
  const code = await createInvite(a);
  const confirmPageCsrf = await h.csrfFrom(c, `/connect/${code}`);

  await accept(b, code);

  const res = await c.post(`/connect/${code}`).type('form').send({ _csrf: confirmPageCsrf });
  assert.match(await flashAfter(c, res), /ungültig oder abgelaufen/);
});

test('Verbundene Benutzer können keine weiteren Einladungen nutzen', async () => {
  const a = await mia();
  const b = await ben();
  const c = await lea();
  await accept(b, await createInvite(a));

  const codeLea = await createInvite(c);
  const text = await flashAfter(b, await b.get(`/connect/${codeLea}`));
  assert.match(text, /bereits mit jemandem verbunden/);

  // Startseite der Verbundenen bietet keine Einladung mehr an
  await post(a, '/partner/invite');
  const { rows } = await adminPool.query(
    "SELECT count(*)::int AS n FROM couple_invites i JOIN users u ON u.id = i.inviter_id WHERE u.email = 'mia@example.com'",
  );
  assert.equal(rows[0].n, 0);
});

test('Neuer Code ersetzt den alten, Zurückziehen löscht ihn', async () => {
  const a = await mia();
  const first = await createInvite(a);
  const second = await createInvite(a);
  assert.notEqual(first, second);

  const b = await ben();
  assert.match(await flashAfter(b, await b.get(`/connect/${first}`)), /ungültig oder abgelaufen/);

  await post(a, '/partner/invite/cancel');
  assert.match(await flashAfter(b, await b.get(`/connect/${second}`)), /ungültig oder abgelaufen/);
});

test('Trennen löst die Verbindung für beide', async () => {
  const a = await mia();
  const b = await ben();
  await accept(b, await createInvite(a));

  const confirm = await a.get('/partner/disconnect').expect(200);
  assert.match(confirm.text, /Verbindung mit Ben trennen\?/);

  const text = await flashAfter(a, await post(a, '/partner/disconnect', {}, '/partner/disconnect'));
  assert.match(text, /Verbindung wurde getrennt/);
  assert.match(text, /Einladungscode erstellen/);

  const homeB = await b.get('/').expect(200);
  assert.match(homeB.text, /Einladungscode erstellen/);

  const { rows } = await adminPool.query(
    `SELECT (SELECT count(*) FROM couples WHERE dissolved_at IS NOT NULL)::int AS dissolved,
            (SELECT count(*) FROM couples WHERE dissolved_at IS NULL)::int AS active,
            (SELECT count(*) FROM users WHERE couple_id IS NOT NULL)::int AS linked`,
  );
  assert.deepEqual(rows[0], { dissolved: 1, active: 0, linked: 0 });
});

test('Erneut verbinden: dasselbe Paar ist mit allen Inhalten wieder da', async () => {
  const a = await mia();
  const b = await ben();
  await accept(b, await createInvite(a));
  const { rows: [before] } = await adminPool.query('SELECT couple_id FROM users WHERE email = $1', ['mia@example.com']);
  await post(a, '/partner/disconnect', {}, '/partner/disconnect');

  await accept(a, await createInvite(b));
  const { rows } = await adminPool.query('SELECT couple_id FROM users ORDER BY id');
  assert.deepEqual(rows.map((r) => r.couple_id), [before.couple_id, before.couple_id]);
  const { rows: couples } = await adminPool.query('SELECT count(*)::int AS n, bool_and(dissolved_at IS NULL) AS active FROM couples');
  assert.deepEqual(couples[0], { n: 1, active: true });
});

test('Einladungslink ohne Login: nach der Registrierung zurück zur Bestätigung', async () => {
  const a = await mia();
  const code = await createInvite(a);

  const guest = request.agent(app);
  await guest.get(`/connect/${code}`).expect(302).expect('Location', '/login');
  const login = await guest.get('/login').expect(200);
  assert.match(login.text, /Einladung deiner Partnerin oder deines Partners/);

  const _csrf = await h.csrfFrom(guest, '/register');
  await guest
    .post('/register')
    .type('form')
    .send({
      _csrf,
      displayName: 'Ben',
      email: 'ben@example.com',
      password: 'sehr-geheim-123',
      passwordConfirm: 'sehr-geheim-123',
    })
    .expect(302)
    .expect('Location', `/connect/${code}`);
});

test('Partner-Seiten erfordern Anmeldung', async () => {
  await request(app).get('/partner/disconnect').expect(302).expect('Location', '/login');
});
