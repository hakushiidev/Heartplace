'use strict';

// Gemeinsames Setup für Integrationstests gegen eine echte PostgreSQL-Datenbank.
// Das Schema wird wie in Produktion mit einem Admin-Benutzer aus db/*.sql
// angelegt; die App selbst verbindet sich als webuser (nur Lese-/Schreibrechte).
//
//   TEST_DB_HOST=localhost TEST_DB_NAME=heartplace_test \
//   TEST_DB_ADMIN_USER=postgres TEST_DB_ADMIN_PASSWORD=... \
//   TEST_DB_USER=webuser TEST_DB_PASSWORD=... npm test
//
// ACHTUNG: Die Tabellen der Test-Datenbank werden dabei gelöscht.

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createPool } = require('../src/db');
const { createApp } = require('../src/app');

const TABLES = [
  'intimacy_entries', 'intimacy_libido', 'cycle_days', 'cycle_periods', 'notifications', 'milestones', 'places', 'songs', 'puzzles', 'pet_notes', 'pets', 'wheels', 'bingo_boards',
  'bingo_templates', 'choice_answers', 'jar_messages', 'love_note_flags', 'mood_entries', 'quiz_answers', 'quiz_rounds',
  'custom_questions', 'daily_questions', 'item_tags',
  'daily_answers', 'love_notes', 'moods', 'dashboard_layouts',
  'recipes', 'notes', 'trip_packing', 'trip_entries', 'trips',
  'gifts', 'tasks', 'shopping_items', 'wishlist_items', 'bucket_items', 'date_ideas', 'events',
  'time_capsules', 'memories', 'photos', 'albums', 'comments', 'attachments',
  'media', 'couple_invites', 'couples', 'user_sessions', 'users',
].join(', ');

const base = {
  host: process.env.TEST_DB_HOST || 'localhost',
  port: Number(process.env.TEST_DB_PORT || 5432),
  database: process.env.TEST_DB_NAME || 'heartplace_test',
};

function createPools() {
  return {
    adminPool: createPool({
      ...base,
      user: process.env.TEST_DB_ADMIN_USER || 'postgres',
      password: process.env.TEST_DB_ADMIN_PASSWORD || '',
    }),
    pool: createPool({
      ...base,
      user: process.env.TEST_DB_USER || 'webuser',
      password: process.env.TEST_DB_PASSWORD || '',
    }),
  };
}

async function dropSchema(adminPool) {
  await adminPool.query(`DROP TABLE IF EXISTS ${TABLES} CASCADE`);
  await adminPool.query('DROP TYPE IF EXISTS visibility');
}

async function applySchema(adminPool) {
  const dbDir = path.join(__dirname, '..', 'db');
  for (const file of fs.readdirSync(dbDir).filter((f) => f.endsWith('.sql')).sort()) {
    await adminPool.query(fs.readFileSync(path.join(dbDir, file), 'utf8'));
  }
}

async function truncate(adminPool) {
  await adminPool.query(`TRUNCATE ${TABLES} RESTART IDENTITY CASCADE`);
}

const os = require('node:os');

function buildApp(pool, { uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'heartplace-uploads-')) } = {}) {
  return createApp({
    pool,
    config: { sessionSecret: 'test-secret', cookieSecure: false, trustProxy: 0, uploadDir },
    rateLimitMax: 1000,
  });
}

async function csrfFrom(agent, url) {
  const res = await agent.get(url).expect(200);
  const match = res.text.match(/name="_csrf" value="([a-f0-9]+)"/);
  assert.ok(match, `CSRF-Token auf ${url} erwartet`);
  return match[1];
}

/** Registriert einen Benutzer über das Formular und gibt den angemeldeten Agent zurück. */
async function registerUser(app, { name, email, password = 'sehr-geheim-123', completeProfile = true }) {
  const agent = request.agent(app);
  const _csrf = await csrfFrom(agent, '/register');
  await agent
    .post('/register')
    .type('form')
    .send({ _csrf, displayName: name, email, password, passwordConfirm: password })
    .expect(302);
  if (completeProfile) await fillWelcome(agent, name);
  return agent;
}

/** Füllt den Pflicht-Steckbrief nach der Registrierung aus. */
async function fillWelcome(agent, name, extra = {}) {
  const _csrf = await csrfFrom(agent, '/welcome');
  return agent.post('/welcome').type('form')
    .send({ _csrf, displayName: name, gender: 'none', sexuality: 'none', hobbies: 'Lesen', ...extra });
}

async function postForm(agent, url, fields = {}, csrfPage = '/') {
  const _csrf = await csrfFrom(agent, csrfPage);
  return agent.post(url).type('form').send({ _csrf, ...fields });
}

/** Zwei verbundene Personen (Mia und Ben). */
async function connectedPair(app) {
  const mia = await registerUser(app, { name: 'Mia', email: 'mia@example.com' });
  const ben = await registerUser(app, { name: 'Ben', email: 'ben@example.com' });
  await postForm(mia, '/partner/invite');
  const page = await mia.get('/').expect(200);
  const code = page.text.match(/\/connect\/([A-Z0-9]{8})/)[1];
  const res = await postForm(ben, `/connect/${code}`, {}, `/connect/${code}`);
  assert.equal(res.status, 302);
  return { mia, ben };
}

module.exports = { fillWelcome, postForm, connectedPair, applySchema, buildApp, createPools, csrfFrom, dropSchema, registerUser, truncate };
