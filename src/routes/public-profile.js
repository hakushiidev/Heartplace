'use strict';

const express = require('express');
const { requireAuth } = require('../middleware');
const { limiter } = require('../rate-limit');
const media = require('../media');
const time = require('../time');
const { designOf } = require('./me');
const pub = require('../public-profile');

const FIND_SQL = `SELECT id, display_name, bio, avatar_media_id, settings, profile, couple_id
                    FROM users
                   WHERE settings->'publicProfile'->>'token' = $1
                     AND settings->'publicProfile'->>'enabled' = 'true'`;

function publicProfileRouter(pool, { uploadDir, rateLimitMax = 30 } = {}) {
  const router = express.Router();
  const viewLimiter = limiter(rateLimitMax * 4);

  async function findByToken(token) {
    if (!pub.TOKEN_RE.test(token)) return null;
    const { rows } = await pool.query(FIND_SQL, [token]);
    return rows[0] || null;
  }

  /** Beziehungsstatus: Partnername nur, wenn die Person selbst ein öffentliches Profil hat. */
  async function coupleInfo(owner) {
    if (!owner.couple_id) return { single: true };
    const { rows } = await pool.query(
      `SELECT u.display_name, u.settings, c.together_since
         FROM couples c LEFT JOIN users u ON u.couple_id = c.id AND u.id <> $2
        WHERE c.id = $1`,
      [owner.couple_id, owner.id],
    );
    const row = rows[0] || {};
    const partner = row.settings ? pub.settingsOf(row.settings) : null;
    return {
      single: false,
      since: row.together_since || null,
      days: row.together_since ? time.diffDays(row.together_since, time.today()) : null,
      partner: partner && partner.enabled ? { name: row.display_name, token: partner.token } : null,
    };
  }

  // ---------- Öffentliche Seite ----------
  router.get('/u/:token', viewLimiter, async (req, res, next) => {
    try {
      const owner = await findByToken(req.params.token);
      res.set('X-Robots-Tag', 'noindex, nofollow');
      res.set('Cache-Control', 'private, no-cache');
      if (!owner) {
        return res.status(404).render('error', { title: 'Nicht gefunden', status: 404, message: 'Dieses Profil gibt es nicht oder es ist nicht mehr öffentlich.' });
      }
      const { show } = pub.settingsOf(owner.settings);
      // Gestaltung der Person übernehmen – ohne eigenes Hintergrundbild (das ist privat)
      const design = designOf(owner.settings || {});
      if (design.background === 'custom') design.background = 'hearts';
      design.backgroundMedia = null;
      res.render('public-profile', {
        title: owner.display_name,
        noindex: true,
        owner,
        show,
        design,
        isOwn: req.user?.id === owner.id,
        token: req.params.token,
        summary: pub.publicSummary(owner, show),
        couple: show.couple ? await coupleInfo(owner) : null,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/u/:token/avatar', viewLimiter, async (req, res, next) => {
    try {
      const owner = await findByToken(req.params.token);
      if (!owner || !owner.avatar_media_id || !pub.settingsOf(owner.settings).show.avatar) return res.sendStatus(404);
      const { rows } = await pool.query('SELECT storage_key, variants FROM media WHERE id = $1 AND owner_id = $2', [owner.avatar_media_id, owner.id]);
      const item = rows[0];
      if (!item || !item.variants.includes('256')) return res.sendStatus(404);
      res.set('Cache-Control', 'private, no-cache');
      res.set('X-Robots-Tag', 'noindex');
      res.type('image/webp');
      res.sendFile(media.fileFor(uploadDir, item.storage_key, '256'), (err) => {
        if (err && !res.headersSent) res.sendStatus(404);
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------- Einstellungen ----------
  router.use('/profile/public', requireAuth);

  async function save(userId, value) {
    await pool.query(
      `UPDATE users SET settings = settings || jsonb_build_object('publicProfile', $2::jsonb) WHERE id = $1`,
      [userId, JSON.stringify(value)],
    );
  }

  router.post('/profile/public', async (req, res, next) => {
    try {
      const current = pub.settingsOf(req.user.settings);
      const next_ = pub.parseSettings(req.body, current);
      await save(req.user.id, next_);
      req.flash('success', next_.enabled
        ? 'Dein öffentliches Profil ist sichtbar für alle mit dem Link.'
        : 'Dein öffentliches Profil ist ausgeschaltet.');
      res.redirect('/profile#oeffentlich');
    } catch (err) {
      next(err);
    }
  });

  router.post('/profile/public/new-link', async (req, res, next) => {
    try {
      const current = pub.settingsOf(req.user.settings);
      await save(req.user.id, { ...current, token: pub.newToken() });
      req.flash('success', 'Neuer Link erstellt – der alte funktioniert nicht mehr.');
      res.redirect('/profile#oeffentlich');
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { publicProfileRouter };
