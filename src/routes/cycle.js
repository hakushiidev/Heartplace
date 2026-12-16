'use strict';

// Privater Periodenplaner. Jede Abfrage ist auf das eigene Konto
// (req.user.id) beschränkt; der Partner sieht nur, was ausdrücklich in den
// Einstellungen freigegeben ist (/cycle/partner).
const express = require('express');
const { requireAuth } = require('../middleware');
const { requireCouple } = require('../couple');
const time = require('../time');
const cycle = require('../cycle');

const NOTE_MAX = 1000;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

async function loadPeriods(pool, userId) {
  const { rows } = await pool.query(
    'SELECT id, start_date, end_date FROM cycle_periods WHERE user_id = $1 ORDER BY start_date',
    [userId],
  );
  return rows;
}

async function loadLogs(pool, userId, from, to) {
  const { rows } = await pool.query(
    `SELECT day, flow, mood, symptoms, note FROM cycle_days
      WHERE user_id = $1 AND day BETWEEN $2 AND $3 ORDER BY day`,
    [userId, from, to],
  );
  return new Map(rows.map((r) => [r.day, r]));
}

const toAnalysis = (rows, today) => cycle.analyze(rows.map((r) => ({ id: r.id, start: r.start_date, end: r.end_date })), today);

/** Einen Tageseintrag aus dem Formular lesen; leere Angaben bleiben leer. */
function parseDay(body) {
  const flow = cycle.FLOWS.some((f) => f.value === body.flow) ? body.flow : null;
  const mood = cycle.MOODS.some((m) => m.value === body.mood) ? body.mood : null;
  const raw = [].concat(body.symptoms || []);
  const symptoms = cycle.SYMPTOMS.map((s) => s.value).filter((v) => raw.includes(v));
  const note = String(body.note || '').trim().slice(0, NOTE_MAX);
  return { flow, mood, symptoms, note };
}

async function saveDay(pool, userId, day, entry) {
  if (!entry.flow && !entry.mood && !entry.symptoms.length && !entry.note) {
    await pool.query('DELETE FROM cycle_days WHERE user_id = $1 AND day = $2', [userId, day]);
    return;
  }
  await pool.query(
    `INSERT INTO cycle_days (user_id, day, flow, mood, symptoms, note, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (user_id, day) DO UPDATE SET flow = EXCLUDED.flow, mood = EXCLUDED.mood,
       symptoms = EXCLUDED.symptoms, note = EXCLUDED.note, updated_at = now()`,
    [userId, day, entry.flow, entry.mood, entry.symptoms, entry.note],
  );
}

/** Erinnerungen (nur wenn ausdrücklich eingeschaltet, ohne Details im Text). */
async function cycleReminders(pool, user, today, notify) {
  const s = cycle.settingsOf(user.settings);
  if (!s.remind && !s.remindStart) return;
  const a = toAnalysis(await loadPeriods(pool, user.id), today);
  const p = a.prediction;
  if (p.status !== 'ok' || a.ongoing) return;
  const base = { userId: user.id, kind: 'cycle', title: 'Eine private Erinnerung für dich', url: '/cycle' };
  if (s.remind && today >= time.addDays(p.from, -s.remindDays) && today <= p.expected) {
    await notify(pool, { ...base, dedupeKey: `cycle:before:${p.from}` });
  }
  if (s.remindStart && today === p.expected) {
    await notify(pool, { ...base, dedupeKey: `cycle:start:${p.expected}` });
  }
}

function cycleRouter(pool) {
  const router = express.Router();
  router.use('/cycle', requireAuth, (req, res, next) => {
    res.locals.nav = 'profile';
    res.locals.cycleOptions = { FLOWS: cycle.FLOWS, MOODS: cycle.MOODS, SYMPTOMS: cycle.SYMPTOMS };
    res.locals.range = cycle.formatRange;
    // Sensible Daten nicht zwischenspeichern
    res.set('Cache-Control', 'no-store');
    next();
  });

  const back = (req, fallback = '/cycle') => {
    const b = String(req.body?.back || '');
    return /^\/cycle(\/[\w\-/?=&.]*)?$/.test(b) ? b : fallback;
  };

  // ---------- Übersicht mit Kalender ----------
  router.get('/cycle', async (req, res, next) => {
    try {
      const today = time.today();
      const month = MONTH_RE.test(req.query.month || '') ? req.query.month : today.slice(0, 7);
      const rows = await loadPeriods(pool, req.user.id);
      const a = toAnalysis(rows, today);
      const first = `${month}-01`;
      const logs = await loadLogs(pool, req.user.id, time.addDays(first, -7), time.addDays(first, 42));
      const todayLog = (await loadLogs(pool, req.user.id, today, today)).get(today) || null;
      res.render('cycle/index', {
        title: 'Zyklus', a, todayLog, month, monthLabel: time.monthLabel(first),
        prevMonth: time.addMonths(first, -1).slice(0, 7), nextMonth: time.addMonths(first, 1).slice(0, 7),
        weeks: cycle.monthGrid(a, month, logs), confidence: cycle.CONFIDENCE, tab: 'overview',
        partnerShares: cycle.settingsOf(req.user.settings).share,
      });
    } catch (err) { next(err); }
  });

  // ---------- Schnellaktionen: Beginn / Ende ----------
  router.post('/cycle/start', async (req, res, next) => {
    try {
      const date = time.isDate(req.body.date || '') ? req.body.date : time.today();
      const rows = await loadPeriods(pool, req.user.id);
      const error = cycle.validatePeriod(rows, { start: date });
      if (error) { req.flash('error', error); return res.redirect(back(req)); }
      await pool.query('INSERT INTO cycle_periods (user_id, start_date) VALUES ($1, $2)', [req.user.id, date]);
      req.flash('success', `Beginn am ${time.formatDate(date)} eingetragen.`);
      res.redirect(back(req));
    } catch (err) { next(err); }
  });

  router.post('/cycle/end', async (req, res, next) => {
    try {
      const date = time.isDate(req.body.date || '') ? req.body.date : time.today();
      const rows = await loadPeriods(pool, req.user.id);
      const period = [...rows].reverse().find((p) => p.start_date <= date);
      if (!period || time.diffDays(period.start_date, date) >= cycle.MAX_PERIOD_DAYS) {
        req.flash('error', 'Dazu gibt es keinen passenden Periodenbeginn. Trag zuerst den Beginn ein.');
        return res.redirect(back(req));
      }
      const error = cycle.validatePeriod(rows, { start: period.start_date, end: date }, { ignoreId: period.id });
      if (error) { req.flash('error', error); return res.redirect(back(req)); }
      await pool.query('UPDATE cycle_periods SET end_date = $3, updated_at = now() WHERE id = $1 AND user_id = $2',
        [period.id, req.user.id, date]);
      req.flash('success', `Ende am ${time.formatDate(date)} eingetragen.`);
      res.redirect(back(req));
    } catch (err) { next(err); }
  });

  // ---------- Ein Tag ----------
  router.get('/cycle/day/:date', async (req, res, next) => {
    try {
      const day = req.params.date;
      if (!time.isDate(day)) return next();
      const today = time.today();
      const rows = await loadPeriods(pool, req.user.id);
      const a = toAnalysis(rows, today);
      const log = (await loadLogs(pool, req.user.id, day, day)).get(day) || null;
      const period = cycle.periodFor(a, day);
      const before = [...a.periods].reverse().find((p) => p.start < day) || null;
      const canEnd = !period && before && day <= today && time.diffDays(before.start, day) < cycle.MAX_PERIOD_DAYS
        && (!before.end || time.diffDays(before.end, day) <= 3);
      const marks = cycle.dayMarks(a, day, day).get(day) || new Set();
      res.render('cycle/day', {
        title: `Zyklus · ${time.formatDate(day)}`, day, log, period, before, canEnd, a, tab: 'overview',
        isFuture: day > today, flags: [...marks], month: day.slice(0, 7),
      });
    } catch (err) { next(err); }
  });

  router.post('/cycle/day/:date', async (req, res, next) => {
    try {
      const day = req.params.date;
      if (!time.isDate(day)) return next();
      if (day > time.today()) {
        req.flash('error', 'Für zukünftige Tage lässt sich noch nichts eintragen.');
        return res.redirect(`/cycle/day/${day}`);
      }
      await saveDay(pool, req.user.id, day, parseDay(req.body));
      req.flash('success', 'Gespeichert.');
      res.redirect(back(req, `/cycle/day/${day}`));
    } catch (err) { next(err); }
  });

  router.post('/cycle/day/:date/clear', async (req, res, next) => {
    try {
      if (!time.isDate(req.params.date)) return next();
      await pool.query('DELETE FROM cycle_days WHERE user_id = $1 AND day = $2', [req.user.id, req.params.date]);
      req.flash('success', 'Tagesnotizen gelöscht.');
      res.redirect(`/cycle/day/${req.params.date}`);
    } catch (err) { next(err); }
  });

  // Ein Klick: nur die Blutungsstärke setzen, der Rest bleibt
  router.post('/cycle/day/:date/flow', async (req, res, next) => {
    try {
      const day = req.params.date;
      if (!time.isDate(day) || day > time.today()) return next();
      const flow = cycle.FLOWS.some((f) => f.value === req.body.flow) ? req.body.flow : null;
      await pool.query(
        `INSERT INTO cycle_days (user_id, day, flow) VALUES ($1, $2, $3)
         ON CONFLICT (user_id, day) DO UPDATE SET flow = EXCLUDED.flow, updated_at = now()`,
        [req.user.id, day, flow],
      );
      await pool.query(
        `DELETE FROM cycle_days WHERE user_id = $1 AND day = $2 AND flow IS NULL AND mood IS NULL
           AND cardinality(symptoms) = 0 AND note = ''`,
        [req.user.id, day],
      );
      res.redirect(back(req));
    } catch (err) { next(err); }
  });

  // ---------- Alle Perioden ----------
  router.get('/cycle/periods', async (req, res, next) => {
    try {
      const a = toAnalysis(await loadPeriods(pool, req.user.id), time.today());
      const cycleAfter = new Map(a.cycles.map((c) => [c.start, c]));
      const list = [...a.periods].reverse().map((p) => ({
        ...p,
        duration: p.end ? time.diffDays(p.start, p.end) + 1 : null,
        cycle: cycleAfter.get(p.start) || null,
        running: a.ongoing && p === a.last,
      }));
      res.render('cycle/periods', { title: 'Perioden', list, a, tab: 'periods', values: {}, error: null });
    } catch (err) { next(err); }
  });

  router.post('/cycle/periods', async (req, res, next) => {
    try {
      const values = { start: String(req.body.start || ''), end: String(req.body.end || '') };
      const rows = await loadPeriods(pool, req.user.id);
      const error = cycle.validatePeriod(rows, { start: values.start, end: values.end || null });
      if (error) { req.flash('error', error); return res.redirect('/cycle/periods#new'); }
      await pool.query('INSERT INTO cycle_periods (user_id, start_date, end_date) VALUES ($1, $2, $3)',
        [req.user.id, values.start, values.end || null]);
      req.flash('success', 'Periode eingetragen.');
      res.redirect('/cycle/periods');
    } catch (err) { next(err); }
  });

  const findPeriod = async (req) => {
    if (!/^\d{1,18}$/.test(req.params.id)) return null;
    const { rows } = await pool.query('SELECT id, start_date, end_date FROM cycle_periods WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]);
    return rows[0] || null;
  };

  router.get('/cycle/periods/:id/edit', async (req, res, next) => {
    try {
      const p = await findPeriod(req);
      if (!p) return next();
      const backTo = /^\/cycle\/day\/\d{4}-\d{2}-\d{2}$/.test(req.query.back || '') ? req.query.back : '/cycle/periods';
      res.render('cycle/period-edit', { title: 'Periode bearbeiten', p, tab: 'periods', error: null, backTo, values: { start: p.start_date, end: p.end_date || '' } });
    } catch (err) { next(err); }
  });

  router.post('/cycle/periods/:id', async (req, res, next) => {
    try {
      const p = await findPeriod(req);
      if (!p) return next();
      const values = { start: String(req.body.start || ''), end: String(req.body.end || '') };
      const rows = await loadPeriods(pool, req.user.id);
      const error = cycle.validatePeriod(rows, { start: values.start, end: values.end || null }, { ignoreId: p.id });
      if (error) {
        return res.status(422).render('cycle/period-edit', { title: 'Periode bearbeiten', p, tab: 'periods', error, values, backTo: back(req, '/cycle/periods') });
      }
      await pool.query('UPDATE cycle_periods SET start_date = $3, end_date = $4, updated_at = now() WHERE id = $1 AND user_id = $2',
        [p.id, req.user.id, values.start, values.end || null]);
      req.flash('success', 'Periode gespeichert.');
      res.redirect(back(req, '/cycle/periods'));
    } catch (err) { next(err); }
  });

  router.post('/cycle/periods/:id/delete', async (req, res, next) => {
    try {
      await pool.query('DELETE FROM cycle_periods WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
      req.flash('success', 'Periode gelöscht.');
      res.redirect(back(req, '/cycle/periods'));
    } catch (err) { next(err); }
  });

  // ---------- Statistik ----------
  router.get('/cycle/stats', async (req, res, next) => {
    try {
      const a = toAnalysis(await loadPeriods(pool, req.user.id), time.today());
      const { rows: symptomRows } = await pool.query(
        `SELECT s, count(*)::int AS n FROM cycle_days, unnest(symptoms) AS s WHERE user_id = $1 GROUP BY s ORDER BY n DESC`,
        [req.user.id],
      );
      const symptoms = symptomRows.map((r) => ({ ...r, label: cycle.SYMPTOMS.find((s) => s.value === r.s)?.label || r.s }));
      res.render('cycle/stats', { title: 'Zyklus-Statistik', a, symptoms, tab: 'stats', LONG_CYCLE: cycle.LONG_CYCLE });
    } catch (err) { next(err); }
  });

  // ---------- Einstellungen, Export, Löschen ----------
  router.get('/cycle/settings', (req, res) => {
    res.render('cycle/settings', { title: 'Zyklus-Einstellungen', s: cycle.settingsOf(req.user.settings), tab: 'settings',
      hasPartner: !!req.user.couple_id });
  });

  router.post('/cycle/settings', async (req, res, next) => {
    try {
      const on = (k) => req.body[k] === 'on' || req.body[k] === '1';
      const s = cycle.settingsOf({ cycle: {
        remind: on('remind'), remindDays: Number(req.body.remindDays), remindStart: on('remindStart'),
        share: { next: on('share_next'), current: on('share_current') },
      } });
      await pool.query("UPDATE users SET settings = settings || jsonb_build_object('cycle', $2::jsonb) WHERE id = $1",
        [req.user.id, JSON.stringify(s)]);
      req.flash('success', 'Einstellungen gespeichert.');
      res.redirect('/cycle/settings');
    } catch (err) { next(err); }
  });

  router.get('/cycle/export.:format', async (req, res, next) => {
    try {
      const format = req.params.format;
      if (!['csv', 'json'].includes(format)) return next();
      const rows = await loadPeriods(pool, req.user.id);
      const a = toAnalysis(rows, time.today());
      const { rows: days } = await pool.query(
        'SELECT day, flow, mood, symptoms, note FROM cycle_days WHERE user_id = $1 ORDER BY day', [req.user.id]);
      const stamp = time.today();
      if (format === 'json') {
        res.set('Content-Disposition', `attachment; filename="heartplace-zyklus-${stamp}.json"`);
        return res.json({
          exported: stamp,
          hint: 'Dokumentierte Daten. Durchschnittswerte sind aus diesen Einträgen berechnet.',
          periods: a.periods.map((p) => ({ start: p.start, end: p.end })),
          cycles: a.cycles.map((c) => ({ start: c.start, nextStart: c.next, length: c.length })),
          statistics: a.stats,
          days,
        });
      }
      const esc = (v) => {
        const s = v == null ? '' : String(v);
        const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; // keine Formeln in Tabellenprogrammen
        return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
      };
      const label = (list, v) => list.find((x) => x.value === v)?.label || '';
      const lines = ['Art;Datum;Ende;Dauer (Tage);Zykluslänge (Tage);Stärke;Stimmung;Beschwerden;Notiz'];
      const cycleOf = new Map(a.cycles.map((c) => [c.start, c.length]));
      for (const p of a.periods) {
        lines.push(['Periode', p.start, p.end || '', p.end ? time.diffDays(p.start, p.end) + 1 : '', cycleOf.get(p.start) || '', '', '', '', '']
          .map(esc).join(';'));
      }
      for (const d of days) {
        lines.push(['Tag', d.day, '', '', '', label(cycle.FLOWS, d.flow), label(cycle.MOODS, d.mood),
          d.symptoms.map((s) => label(cycle.SYMPTOMS, s)).join(', '), d.note].map(esc).join(';'));
      }
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="heartplace-zyklus-${stamp}.csv"`);
      res.send(`﻿${lines.join('\r\n')}\r\n`);
    } catch (err) { next(err); }
  });

  router.post('/cycle/delete-all', async (req, res, next) => {
    try {
      if (req.body.confirm !== 'on') {
        req.flash('error', 'Bitte bestätige, dass alle Zyklusdaten gelöscht werden sollen.');
        return res.redirect('/cycle/settings#delete');
      }
      await pool.query('DELETE FROM cycle_days WHERE user_id = $1', [req.user.id]);
      await pool.query('DELETE FROM cycle_periods WHERE user_id = $1', [req.user.id]);
      await pool.query("UPDATE users SET settings = settings - 'cycle' WHERE id = $1", [req.user.id]);
      await pool.query("DELETE FROM notifications WHERE user_id = $1 AND kind = 'cycle'", [req.user.id]);
      req.flash('success', 'Alle Zyklusdaten wurden gelöscht.');
      res.redirect('/cycle');
    } catch (err) { next(err); }
  });

  // ---------- Freigabe für den Partner (nur Lesen, nur Freigegebenes) ----------
  router.get('/partner-cycle', requireAuth, requireCouple(pool), async (req, res, next) => {
    try {
      const partner = res.locals.partner;
      if (!partner) return next();
      const { rows } = await pool.query('SELECT settings FROM users WHERE id = $1 AND couple_id = $2', [partner.id, req.user.couple_id]);
      const share = cycle.settingsOf(rows[0]?.settings).share;
      if (!share.next && !share.current) return next();
      const a = toAnalysis(await loadPeriods(pool, partner.id), time.today());
      res.set('Cache-Control', 'no-store');
      res.render('cycle/partner', { range: cycle.formatRange,
        title: `Zyklus von ${partner.display_name}`, nav: 'profile', share, partner,
        current: share.current ? a.ongoing : null,
        prediction: share.next ? a.prediction : null,
        confidence: cycle.CONFIDENCE,
      });
    } catch (err) { next(err); }
  });

  return router;
}

/** Hat der Partner etwas freigegeben? (für den Link im Partnerprofil) */
async function partnerShares(pool, partnerId) {
  const { rows } = await pool.query('SELECT settings FROM users WHERE id = $1', [partnerId]);
  const share = cycle.settingsOf(rows[0]?.settings).share;
  return share.next || share.current;
}

module.exports = { cycleReminders, cycleRouter, partnerShares, parseDay };
