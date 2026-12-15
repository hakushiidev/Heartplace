'use strict';

const express = require('express');
const { requireAuth } = require('../middleware');
const { requireCouple } = require('../couple');
const time = require('../time');
const { calendarItems, dueReminders, nextOccurrence, occurrences } = require('../calendar');
const { CATEGORIES } = require('../resources/definitions');

const VIEWS = ['month', 'week', 'day'];

function calendarRouter(pool) {
  const router = express.Router();

  router.get('/calendar', requireAuth, requireCouple(pool), async (req, res, next) => {
    try {
      const today = time.today();
      const view = VIEWS.includes(req.query.view) ? req.query.view : 'month';
      const date = time.isDate(String(req.query.date || '')) ? req.query.date : today;
      let from;
      let to;
      let prev;
      let next;
      let label;
      if (view === 'month') {
        const first = time.startOfMonth(date);
        from = time.startOfWeek(first);
        to = time.addDays(time.startOfWeek(time.addDays(first, time.daysInMonth(first) - 1)), 6);
        prev = time.addMonths(first, -1);
        next = time.addMonths(first, 1);
        label = time.monthLabel(first);
      } else if (view === 'week') {
        from = time.startOfWeek(date);
        to = time.addDays(from, 6);
        prev = time.addDays(from, -7);
        next = time.addDays(from, 7);
        label = `${time.formatDate(from, { year: from.slice(0, 4) !== to.slice(0, 4) })} – ${time.formatDate(to)}`;
      } else {
        from = date;
        to = date;
        prev = time.addDays(date, -1);
        next = time.addDays(date, 1);
        label = time.formatDate(date, { weekday: true });
      }
      const items = await calendarItems(pool, {
        coupleId: req.couple.id, userId: req.user.id, togetherSince: req.couple.together_since,
      }, from, to);

      const days = [];
      for (let d = from; d <= to; d = time.addDays(d, 1)) {
        days.push({ date: d, items: items.filter((i) => i.date === d), inMonth: d.slice(0, 7) === date.slice(0, 7) });
      }
      res.render('calendar/index', {
        title: 'Kalender',
        view, date, today, label, prev, next, days,
        categories: CATEGORIES.events,
        weekdays: time.WEEKDAYS_SHORT,
      });
    } catch (err) {
      next(err);
    }
  });

  // Erinnerung wegklicken (gilt für diese Sitzung bzw. dieses Gerät)
  router.post('/calendar/reminders/dismiss', requireAuth, (req, res) => {
    const key = String(req.body.key || '');
    if (/^\d+:\d{4}-\d{2}-\d{2}$/.test(key)) {
      const list = req.session.dismissedReminders || [];
      if (!list.includes(key)) list.push(key);
      req.session.dismissedReminders = list.slice(-200);
    }
    const back = String(req.body.back || '/');
    res.redirect(back.startsWith('/') && !back.startsWith('//') ? back : '/');
  });

  return router;
}

/** Lädt fällige Erinnerungen für die Leiste oben (nur bei Seitenaufrufen). */
function reminders(pool) {
  return async (req, res, next) => {
    res.locals.reminders = [];
    if (req.method !== 'GET' || !req.user?.couple_id || !req.accepts('html')) return next();
    try {
      res.locals.reminders = await dueReminders(pool, {
        coupleId: req.user.couple_id, userId: req.user.id,
      }, req.session.dismissedReminders || []);
    } catch (err) {
      // Erinnerungen dürfen nie eine Seite verhindern
      console.error('Erinnerungen:', err.message);
    }
    next();
  };
}

/** Zusatz für die Termin-Detailseite: die nächsten Termine einer Serie. */
const eventExtras = {
  async load(pool, item) {
    const today = time.today();
    const upcoming = item.recurrence === 'none'
      ? []
      : occurrences(item, today, time.addDays(today, item.recurrence === 'yearly' ? 365 * 5 : 400)).slice(0, 5);
    return { upcoming, next: nextOccurrence(item, today) };
  },
};

module.exports = { calendarRouter, eventExtras, reminders };
