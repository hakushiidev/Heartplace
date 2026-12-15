'use strict';

const express = require('express');
const { requireAuth } = require('../middleware');
const { requireCouple } = require('../couple');
const time = require('../time');
const { SIZES, SIZE_LABELS, WIDGETS, defaultLayout, loadLayout, saveLayout } = require('../dashboard');

function dashboardRouter(pool) {
  const router = express.Router();
  const couple = requireCouple(pool);

  // Startseite: mit Verbindung das Dashboard, sonst weiter zur Einladung
  router.get('/', requireAuth, (req, res, next) => {
    if (!req.user.couple_id) return next('route');
    next();
  }, couple, async (req, res, next) => {
    try {
      const layout = await loadLayout(pool, req.user.id);
      const edit = req.query.edit === '1';
      const ctxBase = { pool, couple: req.couple, user: req.user, partner: res.locals.partner, today: time.today() };
      const shown = layout.filter((w) => edit || !w.hidden);
      const data = await Promise.all(shown.map(async (w) => {
        try {
          return await WIDGETS[w.type].load({ ...ctxBase, config: w.config });
        } catch (err) {
          console.error(`Widget ${w.type}:`, err.message);
          return { error: true };
        }
      }));

      let photos = [];
      if (edit) {
        const { rows } = await pool.query(
          `SELECT p.id, p.media_id FROM photos p
            WHERE p.couple_id = $1 AND (p.created_by = $2 OR p.visibility = 'shared')
            ORDER BY p.is_favorite DESC, p.taken_at DESC LIMIT 24`,
          [req.couple.id, req.user.id],
        );
        photos = rows;
      }

      res.render('dashboard', {
        title: 'Start',
        nav: 'home',
        edit,
        widgets: shown.map((w, i) => ({ ...w, def: WIDGETS[w.type], data: data[i] })),
        available: Object.entries(WIDGETS).filter(([type]) => !layout.some((w) => w.type === type))
          .map(([type, def]) => ({ type, ...def })),
        sizes: SIZES,
        sizeLabels: SIZE_LABELS,
        photos,
      });

      // Liebesnachrichten u. Ä. nach dem Anzeigen als gelesen markieren
      for (const w of shown) {
        if (!w.hidden && WIDGETS[w.type].after) {
          WIDGETS[w.type].after({ ...ctxBase, config: w.config }).catch((err) => console.error(err.message));
        }
      }
    } catch (err) {
      next(err);
    }
  });

  router.use(['/dashboard'], requireAuth, couple);

  // ---------- Anordnung ----------
  async function update(req, res, change) {
    const layout = await loadLayout(pool, req.user.id);
    const result = change(layout) || layout;
    await saveLayout(pool, req.user.id, result);
    if (req.is('application/json')) return res.status(204).end();
    res.redirect(`/?edit=1${req.params.type ? `#w-${req.params.type}` : ''}`);
  }

  const withWidget = (fn) => async (req, res, next) => {
    try {
      if (!WIDGETS[req.params.type]) return next();
      await update(req, res, (layout) => {
        const i = layout.findIndex((w) => w.type === req.params.type);
        if (i === -1) return layout;
        return fn(layout, i, req);
      });
    } catch (err) {
      next(err);
    }
  };

  router.post('/dashboard/widgets/:type/move', withWidget((layout, i, req) => {
    const j = req.body.dir === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= layout.length) return layout;
    [layout[i], layout[j]] = [layout[j], layout[i]];
    return layout;
  }));

  router.post('/dashboard/widgets/:type/size', withWidget((layout, i, req) => {
    if (SIZES.includes(req.body.size)) layout[i].size = req.body.size;
    return layout;
  }));

  router.post('/dashboard/widgets/:type/toggle', withWidget((layout, i) => {
    layout[i].hidden = !layout[i].hidden;
    return layout;
  }));

  router.post('/dashboard/widgets/:type/remove', withWidget((layout, i) => {
    layout.splice(i, 1);
    return layout;
  }));

  router.post('/dashboard/widgets/:type/config', withWidget((layout, i, req) => {
    const config = {};
    for (const f of WIDGETS[layout[i].type].config || []) {
      if (req.body[f.name] !== undefined && req.body[f.name] !== '') config[f.name] = String(req.body[f.name]);
    }
    layout[i].config = config; // normalizeLayout prüft die Werte
    return layout;
  }));

  router.post('/dashboard/widgets/add', async (req, res, next) => {
    try {
      const type = String(req.body.type || '');
      if (!WIDGETS[type]) return res.redirect('/?edit=1');
      await update(req, res, (layout) => {
        if (!layout.some((w) => w.type === type)) layout.push({ type, size: WIDGETS[type].size, hidden: false, config: {} });
        return layout;
      });
    } catch (err) {
      next(err);
    }
  });

  // Reihenfolge per Drag & Drop (JSON: { order: ['counter', …] })
  router.post('/dashboard/order', async (req, res, next) => {
    try {
      const order = Array.isArray(req.body.order) ? req.body.order.map(String) : [];
      await update(req, res, (layout) => {
        const rank = (w) => { const r = order.indexOf(w.type); return r === -1 ? order.length : r; };
        return [...layout].sort((a, b) => rank(a) - rank(b));
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/dashboard/reset', async (req, res, next) => {
    try {
      await saveLayout(pool, req.user.id, defaultLayout());
      req.flash('success', 'Das Dashboard ist wieder im Ausgangszustand.');
      res.redirect('/?edit=1');
    } catch (err) {
      next(err);
    }
  });

  // ---------- Inhalte der Widgets ----------
  return router;
}

module.exports = { dashboardRouter };
