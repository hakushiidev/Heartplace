'use strict';

// Privates Intim-Tagebuch. Jede Abfrage ist auf das eigene Konto
// (req.user.id) beschränkt. Es gibt keine Freigabe an den Partner, keine
// Benachrichtigungen, keine Suche und nichts auf dem Dashboard.
// Der Libido-Selbsttest rechnet ausschließlich im Browser.
const express = require('express');
const { requireAuth } = require('../middleware');
const time = require('../time');
const intim = require('../intimacy');

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

async function loadEntries(pool, userId, from, to) {
  const { rows } = await pool.query(
    `SELECT id, day, kind, to_char(at_time, 'HH24:MI') AS at_time, rating, note FROM intimacy_entries
      WHERE user_id = $1 AND day BETWEEN $2 AND $3 ORDER BY day DESC, at_time DESC NULLS LAST, id DESC`,
    [userId, from, to],
  );
  return rows;
}

async function loadLibido(pool, userId, from, to) {
  const { rows } = await pool.query(
    'SELECT day, level FROM intimacy_libido WHERE user_id = $1 AND day BETWEEN $2 AND $3',
    [userId, from, to],
  );
  return new Map(rows.map((r) => [r.day, r.level]));
}

/** Erster Tag, an dem überhaupt etwas eingetragen wurde (oder null). */
async function firstDay(pool, userId) {
  const { rows } = await pool.query(
    `SELECT to_char(LEAST((SELECT min(day) FROM intimacy_entries WHERE user_id = $1),
                          (SELECT min(day) FROM intimacy_libido WHERE user_id = $1)), 'YYYY-MM-DD') AS first`,
    [userId],
  );
  return rows[0].first;
}

async function setLibido(pool, userId, day, level) {
  if (!level) {
    await pool.query('DELETE FROM intimacy_libido WHERE user_id = $1 AND day = $2', [userId, day]);
    return;
  }
  await pool.query(
    `INSERT INTO intimacy_libido (user_id, day, level) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, day) DO UPDATE SET level = EXCLUDED.level, updated_at = now()`,
    [userId, day, level],
  );
}

function intimacyRouter(pool) {
  const router = express.Router();
  router.use('/intimacy', requireAuth, (req, res, next) => {
    res.locals.nav = 'profile';
    res.locals.intim = intim;
    // Sensible Daten nicht zwischenspeichern
    res.set('Cache-Control', 'no-store');
    next();
  });

  const back = (req, fallback = '/intimacy') => {
    const b = String(req.body?.back || '');
    return /^\/intimacy(\/[\w\-/?=&.]*)?$/.test(b) ? b : fallback;
  };

  // ---------- Übersicht: Heute, Kalender, letzte Einträge ----------
  router.get('/intimacy', async (req, res, next) => {
    try {
      const today = time.today();
      const month = MONTH_RE.test(req.query.month || '') ? req.query.month : today.slice(0, 7);
      const first = `${month}-01`;
      const from = time.addDays(first, -7);
      const to = time.addDays(first, 42);
      const [monthEntries, monthLibido, recent, last60, libido60, firstTracked] = await Promise.all([
        loadEntries(pool, req.user.id, from, to),
        loadLibido(pool, req.user.id, from, to),
        pool.query(
          `SELECT id, day, kind, to_char(at_time, 'HH24:MI') AS at_time, rating, note FROM intimacy_entries
            WHERE user_id = $1 ORDER BY day DESC, at_time DESC NULLS LAST, id DESC LIMIT 6`, [req.user.id],
        ).then((r) => r.rows),
        loadEntries(pool, req.user.id, time.addDays(today, -59), today),
        loadLibido(pool, req.user.id, time.addDays(today, -59), today),
        firstDay(pool, req.user.id),
      ]);
      const todayEntries = monthEntries.filter((e) => e.day === today);
      res.render('intimacy/index', {
        title: 'Intim', tab: 'overview', month, monthLabel: time.monthLabel(first),
        prevMonth: time.addMonths(first, -1).slice(0, 7), nextMonth: time.addMonths(first, 1).slice(0, 7),
        weeks: intim.monthGrid(month, monthEntries, monthLibido, today),
        todayLevel: monthLibido.get(today) || (await loadLibido(pool, req.user.id, today, today)).get(today) || null,
        todayEntries, recent,
        sum: intim.summarize(last60, libido60, time.addDays(today, -29), today),
        index: intim.lustTrend(last60, libido60, time.addDays(today, -29), today, firstTracked),
      });
    } catch (err) { next(err); }
  });

  // ---------- Schnell: Ereignis für heute ----------
  router.post('/intimacy/quick', async (req, res, next) => {
    try {
      const today = time.today();
      const { entry, error } = intim.parseEntry({ kind: req.body.kind, day: today, at_time: time.nowParts().time }, today);
      if (error) { req.flash('error', error); return res.redirect(back(req)); }
      await pool.query('INSERT INTO intimacy_entries (user_id, day, kind, at_time) VALUES ($1, $2, $3, $4)',
        [req.user.id, entry.day, entry.kind, entry.atTime]);
      req.flash('success', `${intim.KIND[entry.kind].label} für heute eingetragen.`);
      res.redirect(back(req));
    } catch (err) { next(err); }
  });

  // ---------- Lust an einem Tag ----------
  router.post('/intimacy/libido', async (req, res, next) => {
    try {
      const day = time.isDate(req.body.day || '') ? req.body.day : time.today();
      if (day > time.today()) return next();
      await setLibido(pool, req.user.id, day, intim.parseLevel(req.body.level));
      res.redirect(back(req));
    } catch (err) { next(err); }
  });

  // ---------- Ein Tag ----------
  router.get('/intimacy/day/:date', async (req, res, next) => {
    try {
      const day = req.params.date;
      if (!time.isDate(day)) return next();
      const [entries, libido] = await Promise.all([
        loadEntries(pool, req.user.id, day, day), loadLibido(pool, req.user.id, day, day),
      ]);
      res.render('intimacy/day', {
        title: `Intim · ${time.formatDate(day)}`, tab: 'overview', day, entries,
        level: libido.get(day) || null, isFuture: day > time.today(),
      });
    } catch (err) { next(err); }
  });

  // ---------- Eintrag anlegen / ändern / löschen ----------
  router.get('/intimacy/new', (req, res) => {
    const today = time.today();
    const day = time.isDate(req.query.day || '') && req.query.day <= today ? req.query.day : today;
    const kind = intim.KIND[req.query.kind] ? req.query.kind : 'sex';
    res.render('intimacy/form', {
      title: 'Neuer Eintrag', tab: 'overview',
      item: { kind, day, at_time: '', rating: null, note: '' }, action: '/intimacy/entries',
    });
  });

  router.post('/intimacy/entries', async (req, res, next) => {
    try {
      const today = time.today();
      const { entry, error } = intim.parseEntry(req.body, today);
      if (error) {
        req.flash('error', error);
        return res.redirect(`/intimacy/new?kind=${encodeURIComponent(req.body.kind || '')}`);
      }
      await pool.query(
        'INSERT INTO intimacy_entries (user_id, day, kind, at_time, rating, note) VALUES ($1, $2, $3, $4, $5, $6)',
        [req.user.id, entry.day, entry.kind, entry.atTime, entry.kind === 'sex' ? entry.rating : null, entry.note],
      );
      req.flash('success', 'Gespeichert.');
      res.redirect(`/intimacy/day/${entry.day}`);
    } catch (err) { next(err); }
  });

  const findEntry = async (req) => {
    if (!/^\d+$/.test(req.params.id)) return null;
    const { rows } = await pool.query(
      `SELECT id, day, kind, to_char(at_time, 'HH24:MI') AS at_time, rating, note FROM intimacy_entries
        WHERE id = $1 AND user_id = $2`, [req.params.id, req.user.id],
    );
    return rows[0] || null;
  };

  router.get('/intimacy/entries/:id/edit', async (req, res, next) => {
    try {
      const item = await findEntry(req);
      if (!item) return next();
      res.render('intimacy/form', {
        title: 'Eintrag bearbeiten', tab: 'overview', item, action: `/intimacy/entries/${item.id}`,
      });
    } catch (err) { next(err); }
  });

  router.post('/intimacy/entries/:id', async (req, res, next) => {
    try {
      const item = await findEntry(req);
      if (!item) return next();
      const { entry, error } = intim.parseEntry(req.body, time.today());
      if (error) { req.flash('error', error); return res.redirect(`/intimacy/entries/${item.id}/edit`); }
      await pool.query(
        `UPDATE intimacy_entries SET day = $3, kind = $4, at_time = $5, rating = $6, note = $7, updated_at = now()
          WHERE id = $1 AND user_id = $2`,
        [item.id, req.user.id, entry.day, entry.kind, entry.atTime, entry.kind === 'sex' ? entry.rating : null, entry.note],
      );
      req.flash('success', 'Gespeichert.');
      res.redirect(`/intimacy/day/${entry.day}`);
    } catch (err) { next(err); }
  });

  router.post('/intimacy/entries/:id/delete', async (req, res, next) => {
    try {
      const item = await findEntry(req);
      if (!item) return next();
      await pool.query('DELETE FROM intimacy_entries WHERE id = $1 AND user_id = $2', [item.id, req.user.id]);
      req.flash('success', 'Eintrag gelöscht.');
      res.redirect(back(req, `/intimacy/day/${item.day}`));
    } catch (err) { next(err); }
  });

  // ---------- Verlauf ----------
  router.get('/intimacy/stats', async (req, res, next) => {
    try {
      const today = time.today();
      const from = time.addDays(today, -364);
      // Zwei Jahre laden: für den Vergleich mit dem Zeitraum davor
      const [entries, libido, first] = await Promise.all([
        loadEntries(pool, req.user.id, time.addDays(from, -365), today),
        loadLibido(pool, req.user.id, time.addDays(from, -365), today),
        firstDay(pool, req.user.id),
      ]);
      const periods = [
        { key: '30', label: '30 Tage', from: time.addDays(today, -29) },
        { key: '90', label: '90 Tage', from: time.addDays(today, -89) },
        { key: '365', label: '12 Monate', from },
      ].map((p) => ({
        ...p, sum: intim.summarize(entries, libido, p.from, today), index: intim.lustTrend(entries, libido, p.from, today, first),
      }));
      res.render('intimacy/stats', {
        title: 'Intim · Verlauf', tab: 'stats', periods, weeks: intim.weekly(entries, libido, today, 12),
      });
    } catch (err) { next(err); }
  });

  // ---------- Libido-Selbsttest (rechnet nur im Browser) ----------
  router.get('/intimacy/test', (req, res) => {
    res.render('intimacy/test', { title: 'Libido-Selbsttest', tab: 'test' });
  });

  // ---------- Daten: Export und alles löschen ----------
  router.get('/intimacy/settings', async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT (SELECT count(*) FROM intimacy_entries WHERE user_id = $1)::int AS entries,
                (SELECT count(*) FROM intimacy_libido WHERE user_id = $1)::int AS days`, [req.user.id],
      );
      res.render('intimacy/settings', { title: 'Intim · Daten', tab: 'settings', counts: rows[0] });
    } catch (err) { next(err); }
  });

  router.get('/intimacy/export.csv', async (req, res, next) => {
    try {
      const { rows: entries } = await pool.query(
        `SELECT day, kind, to_char(at_time, 'HH24:MI') AS at_time, rating, note FROM intimacy_entries
          WHERE user_id = $1 ORDER BY day, at_time NULLS FIRST, id`, [req.user.id],
      );
      const { rows: levels } = await pool.query(
        'SELECT day, level FROM intimacy_libido WHERE user_id = $1 ORDER BY day', [req.user.id],
      );
      const esc = (v) => {
        const s = v == null ? '' : String(v);
        const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; // keine Formeln in Tabellenprogrammen
        return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
      };
      const lines = ['Art;Datum;Uhrzeit;Wert;Notiz'];
      for (const e of entries) {
        const rating = e.rating ? intim.RATINGS[e.rating - 1].label : '';
        lines.push([intim.KIND[e.kind].label, e.day, e.at_time || '', rating, e.note].map(esc).join(';'));
      }
      for (const l of levels) lines.push(['Lust', l.day, '', `${l.level} – ${intim.LIBIDO[l.level - 1].label}`, ''].map(esc).join(';'));
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="heartplace-intim-${time.today()}.csv"`);
      res.send(`﻿${lines.join('\r\n')}\r\n`);
    } catch (err) { next(err); }
  });

  router.post('/intimacy/delete-all', async (req, res, next) => {
    try {
      if (req.body.confirm !== 'on') {
        req.flash('error', 'Bitte bestätige, dass alle Einträge gelöscht werden sollen.');
        return res.redirect('/intimacy/settings#delete');
      }
      await pool.query('DELETE FROM intimacy_entries WHERE user_id = $1', [req.user.id]);
      await pool.query('DELETE FROM intimacy_libido WHERE user_id = $1', [req.user.id]);
      req.flash('success', 'Alle Einträge wurden gelöscht.');
      res.redirect('/intimacy');
    } catch (err) { next(err); }
  });

  return router;
}

module.exports = { intimacyRouter };
