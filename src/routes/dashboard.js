'use strict';

const express = require('express');
const { requireAuth } = require('../middleware');
const { requireCouple } = require('../couple');
const time = require('../time');
const { MOODS } = require('../dashboard-content');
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

  router.use(['/dashboard', '/love-notes', '/mood', '/daily-question', '/couple'], requireAuth, couple);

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
  router.post('/love-notes', async (req, res, next) => {
    try {
      const body = String(req.body.body || '').trim().replace(/\r\n/g, '\n');
      if (!body) req.flash('error', 'Die Nachricht ist leer.');
      else if (body.length > 500) req.flash('error', 'Höchstens 500 Zeichen.');
      else {
        await pool.query('INSERT INTO love_notes (couple_id, author_id, body) VALUES ($1, $2, $3)', [req.couple.id, req.user.id, body]);
        req.flash('success', 'Nachricht gesendet ♥');
      }
      res.redirect('/#w-love_notes');
    } catch (err) {
      next(err);
    }
  });

  router.post('/love-notes/:id/delete', async (req, res, next) => {
    try {
      if (/^\d+$/.test(req.params.id)) {
        await pool.query('DELETE FROM love_notes WHERE id = $1 AND couple_id = $2 AND author_id = $3', [req.params.id, req.couple.id, req.user.id]);
      }
      res.redirect('/#w-love_notes');
    } catch (err) {
      next(err);
    }
  });

  router.post('/mood', async (req, res, next) => {
    try {
      const mood = MOODS.find((m) => m.value === req.body.mood);
      if (!mood) return res.redirect('/#w-mood');
      const note = String(req.body.note || '').trim().slice(0, 140);
      await pool.query(
        `INSERT INTO moods (user_id, mood, note, updated_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (user_id) DO UPDATE SET mood = EXCLUDED.mood, note = EXCLUDED.note, updated_at = now()`,
        [req.user.id, mood.value, note],
      );
      res.redirect('/#w-mood');
    } catch (err) {
      next(err);
    }
  });

  router.post('/daily-question', async (req, res, next) => {
    try {
      const answer = String(req.body.answer || '').trim().replace(/\r\n/g, '\n');
      if (!answer) req.flash('error', 'Schreib eine Antwort.');
      else if (answer.length > 1000) req.flash('error', 'Höchstens 1000 Zeichen.');
      else {
        await pool.query(
          `INSERT INTO daily_answers (couple_id, day, user_id, answer) VALUES ($1, $2, $3, $4)
           ON CONFLICT (couple_id, day, user_id) DO UPDATE SET answer = EXCLUDED.answer`,
          [req.couple.id, time.today(), req.user.id, answer],
        );
      }
      res.redirect('/#w-question');
    } catch (err) {
      next(err);
    }
  });

  // ---------- Unser Paar ----------
  router.get('/couple', (req, res) => {
    res.render('couple', { title: 'Unser Paar', togetherSince: req.couple.together_since || '', error: null });
  });

  router.post('/couple', async (req, res, next) => {
    try {
      const value = String(req.body.together_since || '');
      if (value && (!time.isDate(value) || value > time.today())) {
        return res.status(400).render('couple', {
          title: 'Unser Paar', togetherSince: value, error: 'Bitte wähle ein Datum, das nicht in der Zukunft liegt.',
        });
      }
      await pool.query('UPDATE couples SET together_since = $2 WHERE id = $1', [req.couple.id, value || null]);
      req.flash('success', 'Gespeichert.');
      res.redirect('/couple');
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { dashboardRouter };
