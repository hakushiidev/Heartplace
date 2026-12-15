'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { checkSchema } = require('../src/schema-check');
const h = require('./helpers');

let adminPool;
let pool;
let app;

before(async () => {
  ({ adminPool, pool } = h.createPools());
  await h.dropSchema(adminPool);

  // App startet nicht ohne Schema
  await assert.rejects(checkSchema(pool), /Tabelle "users" fehlt/);

  await h.applySchema(adminPool);
  await checkSchema(pool);
  app = h.buildApp(pool);
});

after(async () => {
  await pool.end();
  await adminPool.end();
});

beforeEach(() => h.truncate(adminPool));

const csrfFrom = h.csrfFrom;

async function register(agent, status, overrides = {}) {
  const _csrf = await csrfFrom(agent, '/register');
  return agent
    .post('/register')
    .type('form')
    .send({
      _csrf,
      displayName: 'Alex',
      email: 'Alex@Example.com',
      password: 'sehr-geheim-123',
      passwordConfirm: 'sehr-geheim-123',
      ...overrides,
    })
    .expect(status);
}

test('Startseite leitet ohne Anmeldung zum Login um', async () => {
  await request(app).get('/').expect(302).expect('Location', '/login');
});

test('Registrierung legt Konto an und meldet direkt an', async () => {
  const agent = request.agent(app);
  const reg = await register(agent, 302);
  assert.equal(reg.headers.location, '/');

  // Neue Konten füllen zuerst ihren Steckbrief aus
  await agent.get('/').expect(302).expect('Location', '/welcome');
  assert.match((await agent.get('/welcome').expect(200)).text, /Schön, dass du da bist, Alex!/);

  const { rows } = await pool.query('SELECT email, password_hash FROM users');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, 'alex@example.com');
  assert.notEqual(rows[0].password_hash, 'sehr-geheim-123');
  assert.match(rows[0].password_hash, /^\$2[aby]\$12\$/);
});

test('Registrierung lehnt ungültige Eingaben ab', async () => {
  const agent = request.agent(app);
  const res = await register(agent, 400, {
    email: 'kein-email',
    password: 'kurz',
    passwordConfirm: 'kurz',
  });
  assert.match(res.text, /gültige E-Mail-Adresse/);
  assert.match(res.text, /mindestens 10 Zeichen/);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM users');
  assert.equal(rows[0].n, 0);
});

test('Registrierung erkennt abweichende Passwortwiederholung', async () => {
  const res = await register(request.agent(app), 400, { passwordConfirm: 'etwas-anderes-1' });
  assert.match(res.text, /stimmen nicht überein/);
});

test('Doppelte E-Mail (unabhängig von Groß-/Kleinschreibung) wird abgelehnt', async () => {
  await register(request.agent(app), 302);
  const res = await register(request.agent(app), 409, { email: 'ALEX@example.COM' });
  assert.match(res.text, /bereits ein Konto/);
});

test('Login mit korrekten Daten, danach Logout', async () => {
  await register(request.agent(app), 302);

  const agent = request.agent(app);
  let _csrf = await csrfFrom(agent, '/login');
  await agent
    .post('/login')
    .type('form')
    .send({ _csrf, email: 'alex@example.com', password: 'sehr-geheim-123' })
    .expect(302)
    .expect('Location', '/');
  await agent.get('/').expect(302).expect('Location', '/welcome');

  // Nach dem Login ist eine neue Sitzung aktiv → neues Token holen
  _csrf = await csrfFrom(agent, '/welcome');
  await agent.post('/logout').type('form').send({ _csrf }).expect(302).expect('Location', '/login');
  await agent.get('/').expect(302).expect('Location', '/login');
});

test('Login mit falschem Passwort oder unbekannter E-Mail schlägt fehl', async () => {
  await register(request.agent(app), 302);
  const agent = request.agent(app);

  let _csrf = await csrfFrom(agent, '/login');
  let res = await agent
    .post('/login')
    .type('form')
    .send({ _csrf, email: 'alex@example.com', password: 'falsch-falsch' })
    .expect(401);
  assert.match(res.text, /E-Mail oder Passwort ist falsch/);

  _csrf = await csrfFrom(agent, '/login');
  res = await agent
    .post('/login')
    .type('form')
    .send({ _csrf, email: 'niemand@example.com', password: 'sehr-geheim-123' })
    .expect(401);
  assert.match(res.text, /E-Mail oder Passwort ist falsch/);
});

test('POST ohne gültiges CSRF-Token wird abgewiesen', async () => {
  await request(app)
    .post('/login')
    .type('form')
    .send({ email: 'alex@example.com', password: 'sehr-geheim-123' })
    .expect(403);
});

test('Healthcheck meldet ok', async () => {
  const res = await request(app).get('/healthz').expect(200);
  assert.deepEqual(res.body, { status: 'ok' });
});
