'use strict';

// Unsere Welt: Karte und Statistik
const express = require('express');
const { requireAuth } = require('../middleware');
const { requireCouple } = require('../couple');
const time = require('../time');
const { CATEGORIES } = require('../resources/definitions');

const V = (a) => `${a}.couple_id = $1 AND (${a}.created_by = $2 OR ${a}.visibility = 'shared')`;

function worldRouter(pool) {
  const router = express.Router();
  router.use(['/map', '/stats'], requireAuth, requireCouple(pool), (req, res, next) => {
    res.locals.nav = 'world';
    next();
  });

  router.get('/map', async (req, res, next) => {
    try {
      const category = CATEGORIES.places.some((c) => c.value === req.query.category) ? req.query.category : '';
      const favorite = req.query.favorite === '1';
      const { rows } = await pool.query(
        `SELECT t.id, t.title, t.category, t.latitude, t.longitude, t.visited_on, t.is_favorite, t.address,
                (SELECT a.media_id FROM attachments a WHERE a.resource = 'places' AND a.item_id = t.id
                  ORDER BY a.position, a.id LIMIT 1) AS media_id
           FROM places t
          WHERE ${V('t')} AND t.archived_at IS NULL
            AND ($3 = '' OR t.category = $3) AND (NOT $4 OR t.is_favorite)
          ORDER BY t.visited_on DESC NULLS LAST, t.created_at DESC`,
        [req.couple.id, req.user.id, category, favorite],
      );
      const label = (v) => CATEGORIES.places.find((c) => c.value === v)?.label || '';
      const points = rows.filter((r) => r.latitude !== null && r.longitude !== null).map((r) => ({
        id: r.id, title: r.title, lat: r.latitude, lng: r.longitude, fav: r.is_favorite,
        sub: [label(r.category), r.visited_on ? time.formatDate(r.visited_on) : ''].filter(Boolean).join(' · '),
        img: r.media_id ? `/media/${r.media_id}/400` : null,
      }));
      res.render('world/map', {
        title: 'Karte', map: true, places: rows, points, categories: CATEGORIES.places, category, favorite, label,
        focus: /^\d+$/.test(String(req.query.focus || '')) ? Number(req.query.focus) : null,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/stats', async (req, res, next) => {
    try {
      const p = [req.couple.id, req.user.id];
      const { rows } = await pool.query(
        `SELECT
           (SELECT count(*) FROM memories t WHERE ${V('t')} AND t.archived_at IS NULL)::int AS memories,
           (SELECT count(*) FROM photos t WHERE ${V('t')})::int AS photos,
           (SELECT count(*) FROM albums t WHERE ${V('t')})::int AS albums,
           (SELECT count(*) FROM date_ideas t WHERE ${V('t')} AND t.status = 'done')::int AS dates_done,
           (SELECT count(*) FROM date_ideas t WHERE ${V('t')} AND t.status = 'planned')::int AS dates_planned,
           (SELECT count(*) FROM places t WHERE ${V('t')} AND t.archived_at IS NULL)::int AS places,
           (SELECT count(*) FROM bucket_items t WHERE ${V('t')} AND t.archived_at IS NULL)::int AS bucket_total,
           (SELECT count(*) FROM bucket_items t WHERE ${V('t')} AND t.archived_at IS NULL AND t.status = 'done')::int AS bucket_done,
           (SELECT count(*) FROM (SELECT day FROM daily_answers WHERE couple_id = $1 GROUP BY day HAVING count(*) >= 2) d)::int AS questions_both,
           (SELECT count(*) FROM daily_answers WHERE couple_id = $1 AND user_id = $2)::int AS questions_mine,
           (SELECT count(*) FROM milestones t WHERE ${V('t')} AND t.archived_at IS NULL)::int AS milestones,
           (SELECT count(*) FROM trips t WHERE ${V('t')} AND t.archived_at IS NULL)::int AS trips,
           (SELECT count(*) FROM love_notes n WHERE n.couple_id = $1 AND n.visibility = 'shared' AND n.send_at <= now())::int AS love_notes,
           (SELECT count(*) FROM songs t WHERE ${V('t')} AND t.archived_at IS NULL)::int AS songs,
           (SELECT count(*) FROM quiz_rounds r WHERE r.couple_id = $1
              AND (SELECT count(*) FROM quiz_answers a WHERE a.round_id = r.id) >= 2)::int AS quiz_rounds,
           (SELECT count(*) FROM time_capsules WHERE couple_id = $1)::int AS capsules`,
        p,
      );
      // Erinnerungen und Fotos pro Jahr
      const { rows: years } = await pool.query(
        `SELECT y, sum(m)::int AS memories, sum(ph)::int AS photos FROM (
           SELECT extract(year FROM t.happened_on)::int AS y, 1 AS m, 0 AS ph FROM memories t WHERE ${V('t')} AND t.archived_at IS NULL
           UNION ALL
           SELECT extract(year FROM (t.taken_at AT TIME ZONE $3))::int, 0, 1 FROM photos t WHERE ${V('t')}
         ) x GROUP BY y ORDER BY y`,
        [...p, time.TZ],
      );
      const since = req.couple.together_since || time.today(req.couple.created_at);
      res.render('world/stats', {
        title: 'Statistik', s: rows[0], years, days: time.diffDays(since, time.today()), since, exact: !!req.couple.together_since,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { worldRouter };
