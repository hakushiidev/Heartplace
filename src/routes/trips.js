'use strict';

const time = require('../time');

const KINDS = [
  { value: 'destination', label: 'Ziel' },
  { value: 'stay', label: 'Unterkunft' },
  { value: 'activity', label: 'Aktivität' },
];
const URL_RE = /^https?:\/\/[^\s]+$/i;

/** Zusätze für Reisen: Ziele/Unterkünfte/Aktivitäten und Packliste. */
const tripExtras = {
  async load(pool, item) {
    const [{ rows: entries }, { rows: packing }] = await Promise.all([
      pool.query('SELECT * FROM trip_entries WHERE trip_id = $1 ORDER BY entry_date NULLS LAST, id', [item.id]),
      pool.query('SELECT * FROM trip_packing WHERE trip_id = $1 ORDER BY packed, id', [item.id]),
    ]);
    return { entries, packing, kinds: KINDS };
  },

  routes(router, { pool, def, loadItem }) {
    const base = def.path;
    const withTrip = (handler) => async (req, res, next) => {
      try {
        const trip = await loadItem(req, req.params.id);
        if (!trip) return next();
        await handler(req, res, trip);
      } catch (err) {
        next(err);
      }
    };

    router.post(`${base}/:id/entries`, withTrip(async (req, res, trip) => {
      const kind = KINDS.some((k) => k.value === req.body.kind) ? req.body.kind : 'activity';
      const title = String(req.body.title || '').trim().slice(0, 160);
      const date = String(req.body.entry_date || '');
      const url = String(req.body.url || '').trim();
      if (!title) {
        req.flash('error', 'Bitte gib einen Namen an.');
      } else {
        await pool.query(
          'INSERT INTO trip_entries (trip_id, kind, title, entry_date, details, url) VALUES ($1, $2, $3, $4, $5, $6)',
          [trip.id, kind, title, time.isDate(date) ? date : null,
            String(req.body.details || '').trim().slice(0, 2000), URL_RE.test(url) ? url.slice(0, 2000) : null],
        );
      }
      res.redirect(`${base}/${trip.id}#plan`);
    }));

    router.post(`${base}/:id/entries/:entryId/delete`, withTrip(async (req, res, trip) => {
      await pool.query('DELETE FROM trip_entries WHERE id = $1 AND trip_id = $2', [req.params.entryId, trip.id]);
      res.redirect(`${base}/${trip.id}#plan`);
    }));

    router.post(`${base}/:id/packing`, withTrip(async (req, res, trip) => {
      const labels = String(req.body.label || '').split(/\r?\n|,/).map((l) => l.trim()).filter(Boolean).slice(0, 50);
      for (const label of labels) {
        await pool.query('INSERT INTO trip_packing (trip_id, label) VALUES ($1, $2)', [trip.id, label.slice(0, 120)]);
      }
      res.redirect(`${base}/${trip.id}#packing`);
    }));

    router.post(`${base}/:id/packing/:itemId/toggle`, withTrip(async (req, res, trip) => {
      await pool.query('UPDATE trip_packing SET packed = NOT packed WHERE id = $1 AND trip_id = $2', [req.params.itemId, trip.id]);
      res.redirect(`${base}/${trip.id}#packing`);
    }));

    router.post(`${base}/:id/packing/:itemId/delete`, withTrip(async (req, res, trip) => {
      await pool.query('DELETE FROM trip_packing WHERE id = $1 AND trip_id = $2', [req.params.itemId, trip.id]);
      res.redirect(`${base}/${trip.id}#packing`);
    }));
  },
};

module.exports = { tripExtras };
