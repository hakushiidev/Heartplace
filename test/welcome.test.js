'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { describe, isComplete, parseProfile, zodiac } = require('../src/profile-fields');

const { adminPool, pool } = h.createPools();
let app;

before(async () => {
  await h.dropSchema(adminPool);
  await h.applySchema(adminPool);
  app = h.buildApp(pool);
});
after(async () => { await pool.end(); await adminPool.end(); });
beforeEach(() => h.truncate(adminPool));

test('Steckbrief: Prüfung, Pflichtfelder, Sternzeichen, Verbergen', () => {
  const { errors } = parseProfile({});
  assert.deepEqual(Object.keys(errors).sort(), ['gender', 'hobbies', 'sexuality']);
  const own = parseProfile({ gender: 'own', sexuality: 'none', hobbies: 'x' });
  assert.ok(own.errors.gender);
  const { profile, errors: ok } = parseProfile({
    gender: 'nonbinary', sexuality: 'own', sexualityOwn: 'Queer & glücklich', hobbies: 'Wandern, backen, wandern',
    birthday: '1995-08-01', loveLanguages: ['time', 'evil'], trait_drink: 'tea', hidden: ['sexuality', 'bio'], evil: 'x',
  });
  assert.deepEqual(ok, {});
  assert.deepEqual(profile.hobbies, ['Wandern', 'backen']);
  assert.deepEqual(profile.loveLanguages, ['time']);
  assert.deepEqual(profile.hidden, ['sexuality']);
  assert.equal(profile.evil, undefined);
  assert.ok(isComplete(profile));
  assert.equal(zodiac('1995-08-01'), 'Löwe ♌');
  assert.equal(zodiac('2000-12-25'), 'Steinbock ♑');
  const mine = describe(profile).facts.map(([k]) => k);
  const theirs = describe(profile, { forPartner: true }).facts.map(([k]) => k);
  assert.ok(mine.includes('Sexualität'));
  assert.ok(!theirs.includes('Sexualität'));
  assert.ok(theirs.includes('Geschlecht'));
  assert.ok(parseProfile({ gender: 'none', sexuality: 'none', hobbies: 'x', birthday: '2999-01-01' }).errors.birthday);
});

test('Neues Konto: erst Steckbrief, dann verbinden', async () => {
  const mia = await h.registerUser(app, { name: 'Mia', email: 'mia@example.com', completeProfile: false });
  assert.equal((await mia.get('/').expect(302)).headers.location, '/welcome');
  assert.match((await mia.get('/welcome').expect(200)).text, /Schritt 1 von 2/);
  // Einladen ist gesperrt, Einstellungen nicht
  const csrf = await h.csrfFrom(mia, '/welcome');
  const blocked = await mia.post('/partner/invite').type('form').send({ _csrf: csrf });
  assert.equal(blocked.headers.location, '/welcome');
  assert.equal((await adminPool.query('SELECT 1 FROM couple_invites')).rowCount, 0);
  await mia.get('/settings').expect(200);

  // Unvollständig → Fehler, nichts gespeichert
  const bad = await h.fillWelcome(mia, 'Mia', { hobbies: '' });
  assert.equal(bad.status, 400);
  assert.match(bad.text, /mindestens ein Hobby/);

  const ok = await h.fillWelcome(mia, 'Mia Sonne', { gender: 'woman', sexuality: 'bi', hobbies: 'Tanzen, Malen', food: 'Ramen' });
  assert.equal(ok.headers.location, '/');
  const row = (await adminPool.query("SELECT display_name, profile, profile_completed_at FROM users WHERE email = 'mia@example.com'")).rows[0];
  assert.equal(row.display_name, 'Mia Sonne');
  assert.deepEqual(row.profile.hobbies, ['Tanzen', 'Malen']);
  assert.ok(row.profile_completed_at);
  assert.match((await mia.get('/').expect(200)).text, /Einladungscode erstellen/);
  assert.equal((await mia.get('/welcome').expect(302)).headers.location, '/profile');
});

test('Einladungslink wird nach dem Steckbrief fortgesetzt', async () => {
  const mia = await h.registerUser(app, { name: 'Mia', email: 'mia@example.com' });
  await h.postForm(mia, '/partner/invite');
  const code = (await mia.get('/').expect(200)).text.match(/\/connect\/([A-Z0-9]{8})/)[1];

  const ben = await h.registerUser(app, { name: 'Ben', email: 'ben@example.com', completeProfile: false });
  assert.equal((await ben.get(`/connect/${code}`).expect(302)).headers.location, '/welcome');
  const done = await h.fillWelcome(ben, 'Ben');
  assert.equal(done.headers.location, `/connect/${code}`);
  const res = await h.postForm(ben, `/connect/${code}`, {}, `/connect/${code}`);
  assert.equal(res.status, 302);
  assert.ok((await adminPool.query("SELECT couple_id FROM users WHERE email = 'ben@example.com'")).rows[0].couple_id);
});

test('Partner sieht den Steckbrief, aber nichts Verborgenes', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await h.postForm(mia, '/profile/details', {
    gender: 'woman', sexuality: 'pan', hobbies: 'Klettern', birthday: '1996-04-02', hidden: 'sexuality', joy: 'Blumen ohne Grund',
  }, '/profile');
  const own = (await mia.get('/profile').expect(200)).text;
  assert.match(own, /Pansexuell/);
  const theirs = (await ben.get('/profile/partner').expect(200)).text;
  assert.match(theirs, /Klettern/);
  assert.match(theirs, /Blumen ohne Grund/);
  assert.match(theirs, /Widder/);
  assert.doesNotMatch(theirs, /Pansexuell/);

  const bad = await h.postForm(mia, '/profile/details', { gender: '', sexuality: 'pan', hobbies: 'x' }, '/profile');
  assert.equal(bad.status, 400);
});
