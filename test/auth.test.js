'use strict';

// Integrationstests gegen eine echte PostgreSQL-Datenbank.
// Das Schema wird wie in Produktion mit einem Admin-Benutzer aus db/*.sql
// angelegt; die App selbst verbindet sich als webuser (nur Lese-/Schreibrechte).
//
//   TEST_DB_HOST=localhost TEST_DB_NAME=heartspace_test \
//   TEST_DB_ADMIN_USER=postgres TEST_DB_ADMIN_PASSWORD=... \
//   TEST_DB_USER=webuser TEST_DB_PASSWORD=... npm test
//
// ACHTUNG: Die Tabellen der Test-Datenbank werden dabei gelöscht.

const fs = require('node:fs');
const path = require('node:path');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createPool } = require('../src/db');
const { checkSchema } = require('../src/schema-check');
const { createApp } = require('../src/app');

const base = {
  host: process.env.TEST_DB_HOST || 'localhost',
  port: Number(process.env.TEST_DB_PORT || 5432),
  database: process.env.TEST_DB_NAME || 'heartspace_test',
};
const adminConfig = {
  ...base,
  user: process.env.TEST_DB_ADMIN_USER || 'postgres',
  password: process.env.TEST_DB_ADMIN_PASSWORD || '',
};
const appConfig = {
  ...base,
  user: process.env.TEST_DB_USER || 'webuser',
  password: process.env.TEST_DB_PASSWORD || '',
};

let adminPool;
let pool;
let app;

before(async () => {
  adminPool = createPool(adminConfig);
  await adminPool.query('DROP TABLE IF EXISTS users, user_sessions CASCADE');

  // App startet nicht ohne Schema
  pool = createPool(appConfig);
  await assert.rejects(checkSchema(pool), /Tabelle "users" fehlt/);

  const dbDir = path.join(__dirname, '..', 'db');
  for (const file of fs.readdirSync(dbDir).filter((f) => f.endsWith('.sql')).sort()) {
    await adminPool.query(fs.readFileSync(path.join(dbDir, file), 'utf8'));
  }
  await checkSchema(pool);

  app = createApp({
    pool,
    config: { sessionSecret: 'test-secret', cookieSecure: false, trustProxy: 0 },
    rateLimitMax: 1000,
  });
});

after(async () => {
  await pool.end();
  await adminPool.end();
});

beforeEach(async () => {
  await adminPool.query('TRUNCATE users, user_sessions');
});

async function csrfFrom(agent, path) {
  const res = await agent.get(path).expect(200);
  const match = res.text.match(/name="_csrf" value="([a-f0-9]+)"/);
  assert.ok(match, 'CSRF-Token im Formular erwartet');
  return match[1];
}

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

  const home = await agent.get('/').expect(200);
  assert.match(home.text, /Hallo, Alex\./);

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
  await agent.get('/').expect(200);

  // Nach dem Login ist eine neue Sitzung aktiv → neues Token von der Startseite holen
  _csrf = await csrfFrom(agent, '/');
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
