'use strict';

const express = require('express');
const { requireAuth } = require('../middleware');
const { requireCouple } = require('../couple');
const live = require('../live');
const { splitQuantity } = require('../resources/fields');

const SHOPPING_CATEGORIES = [
  { value: 'obst_gemuese', label: 'Obst & Gemüse' },
  { value: 'backwaren', label: 'Brot & Backwaren' },
  { value: 'kuehlregal', label: 'Milch & Kühlregal' },
  { value: 'fleisch_fisch', label: 'Fleisch & Fisch' },
  { value: 'vorrat', label: 'Vorrat & Konserven' },
  { value: 'tiefkuehl', label: 'Tiefkühl' },
  { value: 'getraenke', label: 'Getränke' },
  { value: 'suesses', label: 'Süßes & Snacks' },
  { value: 'drogerie', label: 'Drogerie' },
  { value: 'haushalt', label: 'Haushalt' },
];
const categoryOk = (v) => SHOPPING_CATEGORIES.some((c) => c.value === v);

function parseItem(body) {
  let name = String(body.name || '').trim().slice(0, 120);
  let quantity = String(body.quantity || '').trim().slice(0, 40);
  if (!quantity) {
    // "2 Liter Milch" → Menge 2 Liter, Name Milch
    const parts = splitQuantity(name);
    if (parts.qty) { quantity = parts.qty; name = parts.name; }
  }
  return { name, quantity, category: categoryOk(body.category) ? body.category : null };
}

function shoppingRouter(pool) {
  const router = express.Router();
  router.use('/shopping', requireAuth, requireCouple(pool));
  router.param('id', (req, res, next, id) => (/^\d+$/.test(id) ? next() : next('route')));

  async function loadItems(coupleId) {
    const { rows } = await pool.query(
      `SELECT s.*, u.display_name AS creator_name FROM shopping_items s JOIN users u ON u.id = s.created_by
        WHERE s.couple_id = $1 ORDER BY s.done, s.done_at DESC NULLS LAST, s.created_at`,
      [coupleId],
    );
    const open = rows.filter((r) => !r.done);
    const groups = [];
    for (const c of [...SHOPPING_CATEGORIES, { value: null, label: 'Sonstiges' }]) {
      const items = open.filter((r) => r.category === c.value);
      if (items.length) groups.push({ ...c, items });
    }
    return { groups, done: rows.filter((r) => r.done), openCount: open.length };
  }

  /** Nach einer Änderung: Partner live benachrichtigen, dann antworten. */
  function changed(req, res, anchor = '') {
    live.publish(req.couple.id, 'shopping', { by: req.user.id });
    if (req.get('x-live')) return res.status(204).end();
    res.redirect(`/shopping${req.body.show_done === '1' ? '?done=1' : ''}${anchor}`);
  }

  router.get('/shopping', async (req, res, next) => {
    try {
      const data = await loadItems(req.couple.id);
      const view = req.query.partial === '1' ? 'shopping/list' : 'shopping/index';
      res.render(view, {
        title: 'Einkaufsliste', ...data, categories: SHOPPING_CATEGORIES, showDone: req.query.done === '1',
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/shopping/events', (req, res) => {
    live.subscribe(req, res, req.couple.id, 'shopping');
  });

  router.post('/shopping', async (req, res, next) => {
    try {
      const item = parseItem(req.body);
      if (!item.name) {
        if (req.get('x-live')) return res.status(400).end();
        req.flash('error', 'Bitte gib an, was ihr braucht.');
        return res.redirect('/shopping');
      }
      await pool.query(
        'INSERT INTO shopping_items (couple_id, created_by, name, quantity, category) VALUES ($1, $2, $3, $4, $5)',
        [req.couple.id, req.user.id, item.name, item.quantity, item.category],
      );
      changed(req, res);
    } catch (err) {
      next(err);
    }
  });

  router.post('/shopping/clear-done', async (req, res, next) => {
    try {
      await pool.query('DELETE FROM shopping_items WHERE couple_id = $1 AND done', [req.couple.id]);
      changed(req, res);
    } catch (err) {
      next(err);
    }
  });

  router.post('/shopping/:id/toggle', async (req, res, next) => {
    try {
      const { rowCount } = await pool.query(
        `UPDATE shopping_items SET done = NOT done, done_at = CASE WHEN done THEN NULL ELSE now() END, updated_at = now()
          WHERE id = $1 AND couple_id = $2`,
        [req.params.id, req.couple.id],
      );
      if (!rowCount) return next();
      changed(req, res);
    } catch (err) {
      next(err);
    }
  });

  router.get('/shopping/:id/edit', async (req, res, next) => {
    try {
      const { rows } = await pool.query('SELECT * FROM shopping_items WHERE id = $1 AND couple_id = $2', [req.params.id, req.couple.id]);
      if (!rows[0]) return next();
      res.render('shopping/edit', { title: 'Eintrag bearbeiten', item: rows[0], categories: SHOPPING_CATEGORIES });
    } catch (err) {
      next(err);
    }
  });

  router.post('/shopping/:id', async (req, res, next) => {
    try {
      const item = parseItem({ ...req.body, quantity: req.body.quantity ?? '' });
      if (!item.name) {
        req.flash('error', 'Der Name darf nicht leer sein.');
        return res.redirect(`/shopping/${req.params.id}/edit`);
      }
      const { rowCount } = await pool.query(
        'UPDATE shopping_items SET name = $3, quantity = $4, category = $5, updated_at = now() WHERE id = $1 AND couple_id = $2',
        [req.params.id, req.couple.id, item.name, item.quantity, item.category],
      );
      if (!rowCount) return next();
      changed(req, res);
    } catch (err) {
      next(err);
    }
  });

  router.post('/shopping/:id/delete', async (req, res, next) => {
    try {
      await pool.query('DELETE FROM shopping_items WHERE id = $1 AND couple_id = $2', [req.params.id, req.couple.id]);
      changed(req, res);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { SHOPPING_CATEGORIES, shoppingRouter };
