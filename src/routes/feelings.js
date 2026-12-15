'use strict';

// Stimmung und Love Notes
const express = require('express');
const { allowMultipart, requireAuth, safeReturnTo, verifyCsrf } = require('../middleware');
const { requireCouple } = require('../couple');
const media = require('../media');
const time = require('../time');
const live = require('../live');
const { notifyPartner } = require('../notify');
const { MOODS } = require('../dashboard-content');
const { NOTE_COLORS, STICKERS } = require('../activities-content');

const NOTE_MAX = 2000;
const MOOD_NOTE_MAX = 280;

allowMultipart(/^\/love-notes$/);

/** Bilder fälliger geplanter Nachrichten für den Partner freigeben. */
async function releaseDueNotes(pool, coupleId) {
  await pool.query(
    `UPDATE media m SET visibility = 'shared'
       FROM attachments a JOIN love_notes n ON a.resource = 'love_notes' AND n.id = a.item_id
      WHERE a.media_id = m.id AND n.couple_id = $1 AND n.visibility = 'shared'
        AND n.send_at <= now() AND m.visibility <> 'shared'`,
    [coupleId],
  );
}

function feelingsRouter(pool, { uploadDir }) {
  const router = express.Router();
  router.use(['/mood', '/love-notes'], requireAuth, requireCouple(pool), (req, res, next) => {
    res.locals.nav = 'activities';
    next();
  });

  // ======================= Stimmung =======================
  router.get('/mood', async (req, res, next) => {
    try {
      const range = ['30', '90', '365'].includes(req.query.range) ? Number(req.query.range) : 30;
      const from = time.addDays(time.today(), -(range - 1));
      const partnerId = res.locals.partner?.id || 0;
      const { rows } = await pool.query(
        `SELECT e.id, e.user_id, e.mood, e.note, e.day, e.visibility, e.created_at
           FROM mood_entries e
          WHERE e.couple_id = $1 AND e.day >= $3 AND (e.user_id = $2 OR (e.user_id = $4 AND e.visibility = 'shared'))
          ORDER BY e.day DESC, e.created_at DESC`,
        [req.couple.id, req.user.id, from, partnerId],
      );
      const info = (v) => MOODS.find((m) => m.value === v) || { emoji: '·', label: v };
      const entries = rows.map((r) => ({ ...r, info: info(r.mood), mine: String(r.user_id) === String(req.user.id) }));

      // Verlauf: je Tag der letzte Eintrag je Person
      const days = [];
      for (let i = 0; i < Math.min(range, 30); i++) days.unshift(time.addDays(time.today(), -i));
      const lane = (mine) => days.map((day) => entries.find((e) => e.mine === mine && e.day === day) || null);
      const counts = (mine) => MOODS.map((m) => ({ ...m, n: entries.filter((e) => e.mine === mine && e.mood === m.value).length }))
        .filter((m) => m.n > 0).sort((a, b) => b.n - a.n);

      res.render('activities/mood', {
        title: 'Stimmung', moods: MOODS, entries, range, days,
        laneMine: lane(true), lanePartner: lane(false),
        countsMine: counts(true), countsPartner: counts(false),
        noteMax: MOOD_NOTE_MAX,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/mood', async (req, res, next) => {
    try {
      const mood = MOODS.find((m) => m.value === req.body.mood);
      const back = req.body.back ? safeReturnTo(req.body.back) : '/mood';
      if (!mood) {
        req.flash('error', 'Bitte wähle eine Stimmung.');
        return res.redirect(back === '/' ? '/#w-mood' : back);
      }
      const note = String(req.body.note || '').trim().slice(0, MOOD_NOTE_MAX);
      let day = String(req.body.day || '');
      if (!time.isDate(day) || day > time.today()) day = time.today();
      const visibility = req.body.visibility === 'private' ? 'private' : 'shared';
      await pool.query(
        'INSERT INTO mood_entries (couple_id, user_id, mood, note, day, visibility) VALUES ($1, $2, $3, $4, $5, $6)',
        [req.couple.id, req.user.id, mood.value, note, day, visibility],
      );
      live.sync(req.couple.id, '/mood', req.user.id);
      req.flash('success', 'Stimmung gespeichert.');
      res.redirect(back === '/' ? '/#w-mood' : back);
    } catch (err) {
      next(err);
    }
  });

  router.post('/mood/:id/delete', async (req, res, next) => {
    try {
      if (/^\d+$/.test(req.params.id)) {
        await pool.query('DELETE FROM mood_entries WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
        live.sync(req.couple.id, '/mood', req.user.id);
      }
      res.redirect('/mood');
    } catch (err) {
      next(err);
    }
  });

  router.post('/mood/:id/visibility', async (req, res, next) => {
    try {
      if (/^\d+$/.test(req.params.id)) {
        await pool.query(
          `UPDATE mood_entries SET visibility = CASE visibility WHEN 'shared' THEN 'private'::visibility ELSE 'shared'::visibility END
            WHERE id = $1 AND user_id = $2`,
          [req.params.id, req.user.id],
        );
        live.sync(req.couple.id, '/mood', req.user.id);
      }
      res.redirect('/mood');
    } catch (err) {
      next(err);
    }
  });

  // ======================= Love Notes =======================
  const VIEWS = {
    inbox: 'Empfangen',
    sent: 'Gesendet',
    scheduled: 'Geplant',
    private: 'Privat',
    favorites: 'Favoriten',
    archive: 'Archiv',
  };

  async function loadNotes(req, where, params = []) {
    const { rows } = await pool.query(
      `SELECT n.*, u.display_name AS author_name,
              COALESCE(f.is_favorite, false) AS is_favorite, f.archived_at,
              (SELECT array_agg(a.media_id ORDER BY a.position, a.id) FROM attachments a
                WHERE a.resource = 'love_notes' AND a.item_id = n.id) AS images
         FROM love_notes n JOIN users u ON u.id = n.author_id
         LEFT JOIN love_note_flags f ON f.note_id = n.id AND f.user_id = $2
        WHERE n.couple_id = $1
          AND (n.author_id = $2 OR (n.visibility = 'shared' AND n.send_at <= now()))
          AND ${where}
        ORDER BY n.send_at DESC, n.id DESC LIMIT 200`,
      [req.couple.id, req.user.id, ...params],
    );
    return rows.map((n) => ({ ...n, mine: String(n.author_id) === String(req.user.id), scheduled: new Date(n.send_at) > new Date() }));
  }

  router.get('/love-notes', async (req, res, next) => {
    try {
      await releaseDueNotes(pool, req.couple.id);
      const view = VIEWS[req.query.view] ? req.query.view : 'inbox';
      const where = {
        inbox: "n.author_id <> $2 AND f.archived_at IS NULL",
        sent: "n.author_id = $2 AND n.visibility = 'shared' AND n.send_at <= now() AND f.archived_at IS NULL",
        scheduled: "n.author_id = $2 AND n.visibility = 'shared' AND n.send_at > now()",
        private: "n.author_id = $2 AND n.visibility = 'private' AND f.archived_at IS NULL",
        favorites: 'f.is_favorite',
        archive: 'f.archived_at IS NOT NULL',
      }[view];
      const notes = await loadNotes(req, where);
      res.render('activities/love-notes', {
        title: 'Love Notes', notes, view, views: VIEWS, stickers: STICKERS, colors: NOTE_COLORS, noteMax: NOTE_MAX,
        error: null, values: {},
      });
      // Empfangene als gelesen markieren
      if (view === 'inbox') {
        await pool.query(
          `UPDATE love_notes SET read_at = now()
            WHERE couple_id = $1 AND author_id <> $2 AND read_at IS NULL AND visibility = 'shared' AND send_at <= now()`,
          [req.couple.id, req.user.id],
        );
      }
    } catch (err) {
      next(err);
    }
  });

  router.get('/love-notes/pinboard', async (req, res, next) => {
    try {
      await releaseDueNotes(pool, req.couple.id);
      const notes = await loadNotes(req, 'n.pinned');
      res.render('activities/pinboard', { title: 'Pinboard', notes });
    } catch (err) {
      next(err);
    }
  });

  router.post('/love-notes', media.imageUpload([{ name: 'image', maxCount: 1 }]), verifyCsrf, async (req, res, next) => {
    const back = req.body.back ? safeReturnTo(req.body.back) : '/love-notes?view=sent';
    const fail = (msg) => {
      req.flash('error', msg);
      res.redirect(back === '/' ? '/#w-love_notes' : back);
    };
    try {
      const body = String(req.body.body || '').trim().replace(/\r\n/g, '\n');
      if (req.uploadError) return fail(req.uploadError);
      if (!body) return fail('Die Nachricht ist leer.');
      if (body.length > NOTE_MAX) return fail(`Höchstens ${NOTE_MAX} Zeichen.`);
      const sticker = STICKERS.includes(req.body.sticker) ? req.body.sticker : null;
      const color = NOTE_COLORS.some((c) => c.value === req.body.color) ? req.body.color : 'rose';
      const visibility = req.body.visibility === 'private' ? 'private' : 'shared';
      const pinned = req.body.pinned === 'on';

      // Geplanter Versand (Ortszeit)
      let sendAt = null;
      const date = String(req.body.send_date || '');
      if (visibility === 'shared' && date) {
        const clock = time.isTime(String(req.body.send_time || '')) ? req.body.send_time : '08:00';
        if (!time.isDate(date)) return fail('Bitte gib ein gültiges Datum an.');
        const { rows } = await pool.query('SELECT ($1::timestamp AT TIME ZONE $2) AS at', [`${date} ${clock}`, time.TZ]);
        if (rows[0].at > new Date()) sendAt = rows[0].at;
      }

      let mediaId = null;
      const file = media.filesOf(req, 'image')[0];
      if (file) {
        try {
          mediaId = await media.storeImage(pool, uploadDir, {
            input: file.path, ownerId: req.user.id, purpose: 'love_note', sizes: [400, 1600],
            visibility: visibility === 'shared' && !sendAt ? 'shared' : 'private',
          });
        } catch (err) {
          if (err instanceof media.MediaError) return fail(err.message);
          throw err;
        }
      }

      const { rows } = await pool.query(
        `INSERT INTO love_notes (couple_id, author_id, body, visibility, sticker, color, pinned, send_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::timestamptz, now())) RETURNING id`,
        [req.couple.id, req.user.id, body, visibility, sticker, color, pinned, sendAt],
      );
      if (mediaId) {
        await pool.query(
          "INSERT INTO attachments (couple_id, resource, item_id, media_id) VALUES ($1, 'love_notes', $2, $3)",
          [req.couple.id, rows[0].id, mediaId],
        );
      }
      if (visibility === 'shared') {
        await notifyPartner(pool, req.user, {
          kind: 'love_note', title: `${req.user.display_name} hat dir eine Love Note geschickt ${sticker || '♥'}`,
          body: body.slice(0, 120), url: '/love-notes', dedupeKey: `note:${rows[0].id}`, showAt: sendAt,
        });
        if (!sendAt) live.sync(req.couple.id, '/love-notes', req.user.id);
      }
      req.flash('success', visibility === 'private' ? 'Private Notiz gespeichert.'
        : sendAt ? `Geplant für ${time.formatDate(date)}, ${req.body.send_time || '08:00'} Uhr.` : 'Nachricht gesendet ♥');
      res.redirect(back === '/' ? '/#w-love_notes' : back);
    } catch (err) {
      next(err);
    }
  });

  async function ownOrReceived(req) {
    if (!/^\d+$/.test(req.params.id)) return null;
    const notes = await loadNotes(req, 'n.id = $3', [req.params.id]);
    return notes[0] || null;
  }

  const back = (req, fallback = '/love-notes') => {
    const b = safeReturnTo(req.body.back);
    return b === '/' ? fallback : b;
  };

  router.post('/love-notes/:id/favorite', async (req, res, next) => {
    try {
      const note = await ownOrReceived(req);
      if (!note) return next();
      await pool.query(
        `INSERT INTO love_note_flags (note_id, user_id, is_favorite) VALUES ($1, $2, true)
         ON CONFLICT (note_id, user_id) DO UPDATE SET is_favorite = NOT love_note_flags.is_favorite`,
        [note.id, req.user.id],
      );
      res.redirect(back(req));
    } catch (err) {
      next(err);
    }
  });

  router.post('/love-notes/:id/archive', async (req, res, next) => {
    try {
      const note = await ownOrReceived(req);
      if (!note) return next();
      await pool.query(
        `INSERT INTO love_note_flags (note_id, user_id, archived_at) VALUES ($1, $2, now())
         ON CONFLICT (note_id, user_id) DO UPDATE
           SET archived_at = CASE WHEN love_note_flags.archived_at IS NULL THEN now() END`,
        [note.id, req.user.id],
      );
      req.flash('success', note.archived_at ? 'Wiederhergestellt.' : 'Archiviert.');
      res.redirect(back(req));
    } catch (err) {
      next(err);
    }
  });

  router.post('/love-notes/:id/pin', async (req, res, next) => {
    try {
      const note = await ownOrReceived(req);
      if (!note || (note.visibility !== 'shared' && !note.mine)) return next();
      await pool.query('UPDATE love_notes SET pinned = NOT pinned WHERE id = $1', [note.id]);
      live.sync(req.couple.id, '/love-notes', req.user.id);
      res.redirect(back(req));
    } catch (err) {
      next(err);
    }
  });

  router.post('/love-notes/:id/delete', async (req, res, next) => {
    try {
      if (!/^\d+$/.test(req.params.id)) return next();
      const { rows } = await pool.query(
        'DELETE FROM love_notes WHERE id = $1 AND couple_id = $2 AND author_id = $3 RETURNING id',
        [req.params.id, req.couple.id, req.user.id],
      );
      if (rows[0]) {
        const { rows: att } = await pool.query(
          "DELETE FROM attachments WHERE resource = 'love_notes' AND item_id = $1 RETURNING media_id",
          [rows[0].id],
        );
        await media.deleteMediaByIds(pool, uploadDir, att.map((a) => a.media_id));
        await pool.query("DELETE FROM notifications WHERE dedupe_key = $1", [`note:${rows[0].id}`]);
        live.sync(req.couple.id, '/love-notes', req.user.id);
      }
      const b = safeReturnTo(req.body.back);
      res.redirect(b === '/' ? (req.body.back === '/' ? '/#w-love_notes' : '/love-notes') : b);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { feelingsRouter, releaseDueNotes };
