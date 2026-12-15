'use strict';

// Globale Funktionen: Live-Kanal, Benachrichtigungen, Suche, Favoriten, Archiv
const express = require('express');
const { requireAuth, safeReturnTo } = require('../middleware');
const { requireCouple } = require('../couple');
const live = require('../live');
const time = require('../time');
const { KINDS, inQuietHours, prefs } = require('../notify');
const { definitions } = require('../resources/definitions');

const escapeLike = (s) => s.replace(/[\\%_]/g, '\\$&');

function globalRouter(pool) {
  const router = express.Router();

  // ---------- Live: ein Kanal pro Tab für Abgleich und Benachrichtigungen ----------
  router.get('/live', requireAuth, (req, res) => {
    const keys = [`u:${req.user.id}`];
    if (req.user.couple_id) keys.push(live.key(req.user.couple_id, 'sync'));
    live.subscribeKeys(req, res, keys);
  });

  // ---------- Benachrichtigungen ----------
  router.use('/notifications', requireAuth, (req, res, next) => {
    res.locals.nav = 'profile';
    next();
  });

  router.get('/notifications', async (req, res, next) => {
    try {
      const unreadOnly = req.query.filter === 'unread';
      const { rows } = await pool.query(
        `SELECT id, kind, title, body, url, show_at, read_at FROM notifications
          WHERE user_id = $1 AND show_at <= now() AND (NOT $2 OR read_at IS NULL)
          ORDER BY show_at DESC, id DESC LIMIT 200`,
        [req.user.id, unreadOnly],
      );
      res.render('notifications', { title: 'Mitteilungen', items: rows, unreadOnly, kinds: KINDS, prefs: prefs(req.user.settings) });
    } catch (err) {
      next(err);
    }
  });

  // Kleine Liste für das Glocken-Menü (JSON)
  router.get('/notifications/peek', async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT id, kind, title, body, url, show_at, read_at FROM notifications
          WHERE user_id = $1 AND show_at <= now() ORDER BY show_at DESC, id DESC LIMIT 8`,
        [req.user.id],
      );
      const unread = (await pool.query(
        'SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL AND show_at <= now()',
        [req.user.id],
      )).rows[0].n;
      res.json({
        unread,
        quiet: inQuietHours(req.user.settings),
        items: rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, unread: !r.read_at, when: time.formatDate(r.show_at) })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/notifications/:id/open', async (req, res, next) => {
    try {
      if (!/^\d+$/.test(req.params.id)) return next();
      const { rows } = await pool.query(
        'UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2 RETURNING url',
        [req.params.id, req.user.id],
      );
      if (!rows[0]) return next();
      res.redirect(safeReturnTo(rows[0].url || '/notifications'));
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/read-all', async (req, res, next) => {
    try {
      await pool.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND show_at <= now()', [req.user.id]);
      live.publishUser(req.user.id, { read: true });
      if (req.get('x-live')) return res.status(204).end();
      res.redirect('/notifications');
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/:id/toggle', async (req, res, next) => {
    try {
      if (!/^\d+$/.test(req.params.id)) return next();
      await pool.query(
        'UPDATE notifications SET read_at = CASE WHEN read_at IS NULL THEN now() END WHERE id = $1 AND user_id = $2',
        [req.params.id, req.user.id],
      );
      res.redirect(`/notifications${req.body.filter === 'unread' ? '?filter=unread' : ''}`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/clear', async (req, res, next) => {
    try {
      await pool.query('DELETE FROM notifications WHERE user_id = $1 AND read_at IS NOT NULL', [req.user.id]);
      req.flash('info', 'Gelesene Mitteilungen gelöscht.');
      res.redirect('/notifications');
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/settings', async (req, res, next) => {
    try {
      const kinds = {};
      for (const k of Object.keys(KINDS)) kinds[k] = req.body[`kind_${k}`] === 'on';
      const value = {
        off: req.body.off === 'on',
        kinds,
        quietFrom: time.isTime(String(req.body.quietFrom || '')) ? req.body.quietFrom : '',
        quietTo: time.isTime(String(req.body.quietTo || '')) ? req.body.quietTo : '',
      };
      await pool.query(
        "UPDATE users SET settings = settings || jsonb_build_object('notify', $2::jsonb) WHERE id = $1",
        [req.user.id, JSON.stringify(value)],
      );
      req.flash('success', 'Einstellungen gespeichert.');
      res.redirect('/notifications#settings');
    } catch (err) {
      next(err);
    }
  });

  // ---------- Ab hier: nur mit Partner-Verbindung ----------
  router.use(['/search', '/favorites', '/archive'], requireAuth, requireCouple(pool), (req, res, next) => {
    res.locals.nav = 'profile';
    next();
  });

  const visible = 't.couple_id = $1 AND (t.created_by = $2 OR t.visibility = \'shared\')';

  router.get('/search', async (req, res, next) => {
    try {
      const raw = String(req.query.q || '').trim().slice(0, 100);
      const groups = [];
      if (raw.length >= 2) {
        const isTag = raw.startsWith('#');
        const term = isTag ? raw.slice(1).toLowerCase() : raw;
        const like = `%${escapeLike(term)}%`;
        for (const def of definitions) {
          const textCols = def.fields.filter((f) => ['text', 'textarea'].includes(f.type)).map((f) => f.name);
          const where = isTag
            ? `EXISTS (SELECT 1 FROM item_tags it WHERE it.resource = '${def.key}' AND it.item_id = t.id AND it.tag = $3)`
            : `(${textCols.map((c) => `t.${c} ILIKE $3`).join(' OR ')}
               OR EXISTS (SELECT 1 FROM item_tags it WHERE it.resource = '${def.key}' AND it.item_id = t.id AND it.tag ILIKE $3))`;
          const { rows } = await pool.query(
            `SELECT t.id, t.title, t.archived_at FROM ${def.table} t WHERE ${visible} AND ${where}
              ORDER BY t.updated_at DESC LIMIT 20`,
            [req.couple.id, req.user.id, isTag ? term : like],
          );
          if (rows.length) {
            groups.push({ label: def.title, items: rows.map((r) => ({ title: r.title, url: `${def.path}/${r.id}`, archived: !!r.archived_at })) });
          }
        }
        if (!isTag) {
          const { rows: photos } = await pool.query(
            `SELECT t.id, t.caption, t.media_id FROM photos t WHERE ${visible} AND t.caption ILIKE $3 ORDER BY t.taken_at DESC LIMIT 20`,
            [req.couple.id, req.user.id, like],
          );
          if (photos.length) groups.unshift({ label: 'Fotos', items: photos.map((p) => ({ title: p.caption, url: `/photos/${p.id}`, img: p.media_id })) });
          const { rows: albums } = await pool.query(
            `SELECT t.id, t.name FROM albums t WHERE ${visible} AND (t.name ILIKE $3 OR t.description ILIKE $3) LIMIT 20`,
            [req.couple.id, req.user.id, like],
          );
          if (albums.length) groups.push({ label: 'Alben', items: albums.map((a) => ({ title: a.name, url: `/albums/${a.id}` })) });
          const { rows: notes } = await pool.query(
            `SELECT n.id, n.body FROM love_notes n WHERE n.couple_id = $1
                AND (n.author_id = $2 OR (n.visibility = 'shared' AND n.send_at <= now())) AND n.body ILIKE $3
              ORDER BY n.send_at DESC LIMIT 20`,
            [req.couple.id, req.user.id, like],
          );
          if (notes.length) groups.push({ label: 'Love Notes', items: notes.map((n) => ({ title: n.body.slice(0, 90), url: '/love-notes?view=inbox' })) });
          const { rows: capsules } = await pool.query(
            `SELECT id, title FROM time_capsules WHERE couple_id = $1 AND title ILIKE $3
                AND (created_by = $2 OR recipient_id IS NULL OR recipient_id = $2) LIMIT 20`,
            [req.couple.id, req.user.id, like],
          );
          if (capsules.length) groups.push({ label: 'Zeitkapseln', items: capsules.map((c) => ({ title: c.title, url: `/capsules/${c.id}` })) });
        }
      }
      const { rows: tags } = await pool.query(
        'SELECT tag, count(*)::int AS n FROM item_tags WHERE couple_id = $1 GROUP BY tag ORDER BY n DESC, tag LIMIT 40',
        [req.couple.id],
      );
      res.render('search', {
        title: 'Suche', q: raw, groups, total: groups.reduce((s, g) => s + g.items.length, 0), tags,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/favorites', async (req, res, next) => {
    try {
      const groups = [];
      const { rows: photos } = await pool.query(
        `SELECT t.id, t.media_id, t.caption FROM photos t WHERE ${visible} AND t.is_favorite ORDER BY t.taken_at DESC LIMIT 60`,
        [req.couple.id, req.user.id],
      );
      for (const def of definitions.filter((d) => d.favorite)) {
        const img = def.fields.find((f) => f.type === 'image');
        const { rows } = await pool.query(
          `SELECT t.id, t.title, ${img ? `t.${img.name}` : `(SELECT a.media_id FROM attachments a WHERE a.resource = '${def.key}'
                    AND a.item_id = t.id ORDER BY a.position, a.id LIMIT 1)`} AS media_id
             FROM ${def.table} t WHERE ${visible} AND t.is_favorite AND t.archived_at IS NULL
            ORDER BY t.updated_at DESC LIMIT 50`,
          [req.couple.id, req.user.id],
        );
        if (rows.length) groups.push({ label: def.title, path: def.path, items: rows.map((r) => ({ ...r, url: `${def.path}/${r.id}` })) });
      }
      const { rows: notes } = await pool.query(
        `SELECT n.id, n.body, n.sticker FROM love_notes n JOIN love_note_flags f ON f.note_id = n.id AND f.user_id = $2
          WHERE n.couple_id = $1 AND f.is_favorite ORDER BY n.send_at DESC LIMIT 30`,
        [req.couple.id, req.user.id],
      );
      res.render('favorites', { title: 'Favoriten', photos, groups, notes });
    } catch (err) {
      next(err);
    }
  });

  router.get('/archive', async (req, res, next) => {
    try {
      const area = String(req.query.area || '');
      const groups = [];
      for (const def of definitions.filter((d) => !area || d.key === area)) {
        const { rows } = await pool.query(
          `SELECT t.id, t.title, t.archived_at FROM ${def.table} t WHERE ${visible} AND t.archived_at IS NOT NULL
            ORDER BY t.archived_at DESC LIMIT 100`,
          [req.couple.id, req.user.id],
        );
        if (rows.length) groups.push({ key: def.key, label: def.title, path: def.path, items: rows });
      }
      let extra = [];
      if (!area) {
        const { rows: quiz } = await pool.query(
          'SELECT id, title, archived_at FROM quiz_rounds WHERE couple_id = $1 AND archived_at IS NOT NULL ORDER BY archived_at DESC',
          [req.couple.id],
        );
        const { rows: bingo } = await pool.query(
          'SELECT id, title, archived_at FROM bingo_boards WHERE couple_id = $1 AND archived_at IS NOT NULL ORDER BY archived_at DESC',
          [req.couple.id],
        );
        const { rows: notes } = await pool.query(
          `SELECT count(*)::int AS n FROM love_note_flags f JOIN love_notes n ON n.id = f.note_id
            WHERE f.user_id = $1 AND n.couple_id = $2 AND f.archived_at IS NOT NULL`,
          [req.user.id, req.couple.id],
        );
        const { rows: questions } = await pool.query(
          'SELECT count(*)::int AS n FROM daily_questions WHERE couple_id = $1 AND archived_at IS NOT NULL',
          [req.couple.id],
        );
        extra = [
          ...quiz.map((r) => ({ label: 'Quizrunde', title: r.title, archived_at: r.archived_at, restore: `/quiz/${r.id}/archive`, url: `/quiz/${r.id}` })),
          ...bingo.map((r) => ({ label: 'Bingo', title: r.title, archived_at: r.archived_at, restore: `/bingo/${r.id}/archive`, url: `/bingo/${r.id}` })),
        ];
        res.locals.archiveLinks = [
          notes[0].n ? { label: `Love Notes (${notes[0].n})`, url: '/love-notes?view=archive' } : null,
          questions[0].n ? { label: `Tagesfragen (${questions[0].n})`, url: '/questions/history?archived=1' } : null,
        ].filter(Boolean);
      }
      res.render('archive', {
        title: 'Archiv', groups, extra, area, areaLabel: definitions.find((d) => d.key === area)?.title || '',
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { globalRouter };
