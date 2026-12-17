'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { allowMultipart, requireAuth, verifyCsrf } = require('../middleware');
const { limiter } = require('../rate-limit');
const media = require('../media');
const partner = require('../partner');
const { safeReturnTo } = require('../middleware');
const { PROFILE_OPTIONS, describe, parseProfile } = require('../profile-fields');
const publicProfile = require('../public-profile');

const BIO_MAX = 300;
const THEMES = ['system', 'light', 'dark'];
const BCRYPT_ROUNDS = 12;

allowMultipart(/^\/profile\/avatar$/);

function profileRouter(pool, { uploadDir, rateLimitMax = 30 } = {}) {
  const router = express.Router();
  const sensitiveLimiter = limiter(rateLimitMax);

  router.use(['/profile', '/settings', '/media', '/welcome'], requireAuth);

  // ---------- Bilder ausliefern (mit Zugriffsprüfung) ----------
  router.get('/media/:id/:variant', async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return res.sendStatus(404);
      const item = await media.findAccessibleMedia(pool, id, req.user);
      if (!item || !item.variants.includes(req.params.variant)) return res.sendStatus(404);

      res.set('Cache-Control', 'private, max-age=31536000, immutable');
      res.type('image/webp');
      res.sendFile(media.fileFor(uploadDir, item.storage_key, req.params.variant), (err) => {
        if (err && !res.headersSent) res.sendStatus(404);
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------- Profil ----------
  const renderProfile = (req, res, { values, errors = {}, details, detailErrors = {}, status = 200 } = {}) => {
    res.status(status).render('profile', {
      title: 'Profil',
      values: values || { displayName: req.user.display_name, bio: req.user.bio },
      errors,
      bioMax: BIO_MAX,
      details: details || req.user.profile || {},
      detailErrors,
      options: PROFILE_OPTIONS,
      summary: describe(req.user.profile || {}),
      pub: publicProfile.settingsOf(req.user.settings || {}),
      pubParts: publicProfile.PARTS,
      origin: `${req.protocol}://${req.get('host')}`,
    });
  };

  router.get('/profile', (req, res) => renderProfile(req, res));

  // Steckbrief speichern
  router.post('/profile/details', async (req, res, next) => {
    const { profile, errors } = parseProfile(req.body);
    if (Object.keys(errors).length) {
      return renderProfile(req, res, { details: profile, detailErrors: errors, status: 400 });
    }
    try {
      await pool.query(
        'UPDATE users SET profile = $2, profile_completed_at = COALESCE(profile_completed_at, now()) WHERE id = $1',
        [req.user.id, JSON.stringify(profile)],
      );
      req.flash('success', 'Dein Steckbrief wurde gespeichert.');
      res.redirect('/profile#steckbrief');
    } catch (err) {
      next(err);
    }
  });

  // ---------- Willkommen: Steckbrief vor dem Verbinden ----------
  const renderWelcome = (req, res, { values, details, errors = {}, status = 200 } = {}) => {
    res.status(status).render('welcome', {
      title: 'Willkommen',
      values: values || { displayName: req.user.display_name, bio: req.user.bio || '' },
      details: details || req.user.profile || {},
      detailErrors: errors,
      options: PROFILE_OPTIONS,
      bioMax: BIO_MAX,
    });
  };

  router.get('/welcome', (req, res) => {
    if (req.user.profile_completed_at || req.user.couple_id) return res.redirect('/profile');
    renderWelcome(req, res);
  });

  router.post('/welcome', async (req, res, next) => {
    if (req.user.profile_completed_at || req.user.couple_id) return res.redirect('/');
    const displayName = String(req.body.displayName ?? '').trim();
    const bio = String(req.body.bio ?? '').trim().replace(/\r\n/g, '\n');
    const { profile, errors } = parseProfile(req.body);
    if (displayName.length < 2 || displayName.length > 40) errors.displayName = 'Dein Name sollte zwischen 2 und 40 Zeichen lang sein.';
    if (bio.length > BIO_MAX) errors.bio = `Die Bio darf höchstens ${BIO_MAX} Zeichen haben.`;
    if (Object.keys(errors).length) {
      return renderWelcome(req, res, { values: { displayName, bio }, details: profile, errors, status: 400 });
    }
    try {
      await pool.query(
        'UPDATE users SET display_name = $2, bio = $3, profile = $4, profile_completed_at = now() WHERE id = $1',
        [req.user.id, displayName, bio, JSON.stringify(profile)],
      );
      const target = req.session.afterWelcome ? safeReturnTo(req.session.afterWelcome) : '/';
      delete req.session.afterWelcome;
      req.flash('success', 'Schön, dass du da bist! Jetzt kannst du dich verbinden ♥');
      res.redirect(target);
    } catch (err) {
      next(err);
    }
  });

  router.post('/profile', async (req, res, next) => {
    const displayName = String(req.body.displayName ?? '').trim();
    const bio = String(req.body.bio ?? '').trim().replace(/\r\n/g, '\n');
    const errors = {};
    if (displayName.length < 2 || displayName.length > 40) {
      errors.displayName = 'Dein Name sollte zwischen 2 und 40 Zeichen lang sein.';
    }
    if (bio.length > BIO_MAX) errors.bio = `Die Bio darf höchstens ${BIO_MAX} Zeichen haben.`;

    if (Object.keys(errors).length > 0) {
      return renderProfile(req, res, { values: { displayName, bio }, errors, status: 400 });
    }
    try {
      await pool.query('UPDATE users SET display_name = $1, bio = $2 WHERE id = $3', [
        displayName,
        bio,
        req.user.id,
      ]);
      req.flash('success', 'Dein Profil wurde gespeichert.');
      res.redirect('/profile');
    } catch (err) {
      next(err);
    }
  });

  router.post('/profile/avatar', sensitiveLimiter, media.imageUpload('avatar'), verifyCsrf, async (req, res, next) => {
    if (req.uploadError || !req.file) {
      req.flash('error', req.uploadError || 'Bitte wähle ein Bild aus.');
      return res.redirect('/profile');
    }
    try {
      const mediaId = await media.storeImage(pool, uploadDir, {
        input: req.file.path,
        ownerId: req.user.id,
        purpose: 'avatar',
        sizes: [256],
        square: true,
      });
      await pool.query('UPDATE users SET avatar_media_id = $1 WHERE id = $2', [mediaId, req.user.id]);
      if (req.user.avatar_media_id) {
        await media.deleteMedia(pool, uploadDir, req.user.avatar_media_id, req.user.id);
      }
      req.flash('success', 'Dein Profilbild wurde aktualisiert.');
      res.redirect('/profile');
    } catch (err) {
      if (err instanceof media.MediaError) {
        req.flash('error', err.message);
        return res.redirect('/profile');
      }
      next(err);
    }
  });

  router.post('/profile/avatar/delete', async (req, res, next) => {
    try {
      if (req.user.avatar_media_id) {
        await pool.query('UPDATE users SET avatar_media_id = NULL WHERE id = $1', [req.user.id]);
        await media.deleteMedia(pool, uploadDir, req.user.avatar_media_id, req.user.id);
      }
      req.flash('info', 'Dein Profilbild wurde entfernt.');
      res.redirect('/profile');
    } catch (err) {
      next(err);
    }
  });

  // ---------- Einstellungen ----------
  function renderSettings(res, status = 200, extra = {}) {
    res.status(status).render('settings', {
      title: 'Einstellungen',
      themes: THEMES,
      passwordErrors: {},
      ...extra,
    });
  }

  router.get('/settings', (req, res) => renderSettings(res));

  router.post('/settings/appearance', async (req, res, next) => {
    const theme = THEMES.includes(req.body.theme) ? req.body.theme : 'system';
    try {
      await pool.query(
        `UPDATE users SET settings = settings || jsonb_build_object('theme', $1::text) WHERE id = $2`,
        [theme, req.user.id],
      );
      req.flash('success', 'Die Darstellung wurde gespeichert.');
      res.redirect('/settings');
    } catch (err) {
      next(err);
    }
  });

  router.post('/settings/password', sensitiveLimiter, async (req, res, next) => {
    const current = String(req.body.currentPassword ?? '');
    const password = String(req.body.newPassword ?? '');
    const confirm = String(req.body.newPasswordConfirm ?? '');
    const errors = {};

    try {
      const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
      if (!(await bcrypt.compare(current, rows[0].password_hash))) {
        errors.currentPassword = 'Das aktuelle Passwort stimmt nicht.';
      }
      if (password.length < 10) errors.newPassword = 'Das neue Passwort muss mindestens 10 Zeichen haben.';
      else if (Buffer.byteLength(password, 'utf8') > 72) errors.newPassword = 'Das Passwort ist zu lang (max. 72 Zeichen).';
      else if (password !== confirm) errors.newPasswordConfirm = 'Die Passwörter stimmen nicht überein.';

      if (Object.keys(errors).length > 0) return renderSettings(res, 400, { passwordErrors: errors });

      const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
      await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, req.user.id]);
      // Andere Sitzungen dieses Kontos abmelden
      await pool.query(
        `DELETE FROM user_sessions WHERE sess->>'userId' = $1 AND sid <> $2`,
        [String(req.user.id), req.sessionID],
      );
      req.flash('success', 'Dein Passwort wurde geändert. Andere Geräte wurden abgemeldet.');
      res.redirect('/settings');
    } catch (err) {
      next(err);
    }
  });

  // ---------- Konto löschen ----------
  router.get('/settings/delete', (req, res) => {
    res.render('account-delete', { title: 'Konto löschen', error: null });
  });

  router.post('/settings/delete', sensitiveLimiter, async (req, res, next) => {
    try {
      const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
      const ok = await bcrypt.compare(String(req.body.password ?? ''), rows[0].password_hash);
      if (!ok || req.body.confirm !== 'on') {
        return res.status(400).render('account-delete', {
          title: 'Konto löschen',
          error: ok ? 'Bitte bestätige, dass du dein Konto endgültig löschen willst.' : 'Das Passwort stimmt nicht.',
        });
      }

      // Ohne db/010 darf webuser keine Benutzer löschen: dann nichts anfassen
      const { rows: [perm] } = await pool.query("SELECT has_table_privilege('users', 'DELETE') AS ok");
      if (!perm.ok) {
        return res.status(503).render('account-delete', {
          title: 'Konto löschen',
          error: 'Das Löschen ist auf diesem Server noch nicht freigeschaltet (db/010_account_delete.sql fehlt). Bitte wende dich an den Admin.',
        });
      }

      // Partner-Verbindung lösen; die Inhalte des Partners bleiben erhalten
      await partner.disconnect(pool, req.user);
      const { rows: files } = await pool.query('SELECT storage_key, variants FROM media WHERE owner_id = $1', [req.user.id]);
      await pool.query("DELETE FROM user_sessions WHERE sess->>'userId' = $1", [String(req.user.id)]);
      // Eigene Inhalte, Bilder, Kommentare usw. werden per ON DELETE CASCADE mitgelöscht
      await pool.query('DELETE FROM users WHERE id = $1', [req.user.id]);
      await media.removeFiles(uploadDir, files);

      req.session.regenerate((err) => {
        if (err) return next(err);
        req.flash('success', 'Dein Konto und alle deine Inhalte wurden gelöscht.');
        res.redirect('/login');
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { profileRouter };
