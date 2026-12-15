'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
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

test('Einkaufsliste: hinzufügen, Menge erkennen, abhaken, bearbeiten, Erledigte löschen', async () => {
  const { mia, ben } = await h.connectedPair(app);
  await h.postForm(mia, '/shopping', { name: '2 Liter Milch', category: 'kuehlregal' }, '/shopping');
  await h.postForm(mia, '/shopping', { name: 'Äpfel', quantity: '1 kg', category: 'obst_gemuese' }, '/shopping');
  const empty = await h.postForm(mia, '/shopping', { name: '  ' }, '/shopping');
  assert.equal(empty.status, 302);

  const { rows } = await adminPool.query('SELECT id, name, quantity FROM shopping_items ORDER BY id');
  assert.deepEqual(rows.map((r) => [r.name, r.quantity]), [['Milch', '2 Liter'], ['Äpfel', '1 kg']]);

  const list = (await ben.get('/shopping').expect(200)).text;
  assert.match(list, /Obst &amp; Gemüse[\s\S]*Äpfel/);
  assert.match(list, /Milch <span class="shop-qty">2 Liter<\/span>/);

  // Ben hakt per fetch ab (x-live → 204)
  const _csrf = await h.csrfFrom(ben, '/shopping');
  await ben.post(`/shopping/${rows[0].id}/toggle`).set('x-live', '1').type('form').send({ _csrf }).expect(204);
  const partial = (await mia.get('/shopping?partial=1').expect(200)).text;
  assert.doesNotMatch(partial, /<!DOCTYPE/);
  assert.match(partial, /Erledigt <span class="muted">\(1\)/);

  await h.postForm(mia, `/shopping/${rows[1].id}`, { name: 'Birnen', quantity: '3', category: 'obst_gemuese' }, `/shopping/${rows[1].id}/edit`);
  await h.postForm(mia, '/shopping/clear-done', {}, '/shopping');
  const { rows: after2 } = await adminPool.query('SELECT name FROM shopping_items');
  assert.deepEqual(after2, [{ name: 'Birnen' }]);
  await mia.get('/shopping/abc/edit').expect(404);
});

test('Live: Änderung wird an offene Verbindungen gesendet', async () => {
  const { mia, ben } = await h.connectedPair(app);
  const server = http.createServer(app).listen(0);
  const { port } = server.address();
  try {
    const jar = ben.jar.getCookies({ domain: '127.0.0.1', path: '/', secure: false, script: false });
    const cookieHeader = jar.map((c) => `${c.name}=${c.value}`).join('; ');
    const received = new Promise((resolve, reject) => {
      const req = http.get({ port, path: '/shopping/events', headers: { Cookie: cookieHeader, Accept: 'text/event-stream' } }, (res) => {
        assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8');
        assert.equal(res.headers['x-accel-buffering'], 'no');
        let buf = '';
        res.on('data', async (chunk) => {
          buf += chunk;
          if (buf.includes('retry:') && !buf.includes('event: change') && !res.triggered) {
            res.triggered = true;
            await h.postForm(mia, '/shopping', { name: 'Brot' }, '/shopping');
          }
          if (buf.includes('event: change')) { req.destroy(); resolve(buf); }
        });
      });
      req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
      setTimeout(() => reject(new Error('Keine Live-Nachricht')), 5000).unref();
    });
    assert.match(await received, /event: change/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
