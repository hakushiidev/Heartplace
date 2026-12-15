'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');
const { normalizeEmail, validateRegistration } = require('../validation');
const { requireGuest } = require('../middleware');

const BCRYPT_ROUNDS = 12;
// Wird verglichen, wenn die E-Mail unbekannt ist, damit die Antwortzeit
// nicht verrät, ob ein Konto existiert.
const DUMMY_HASH = bcrypt.hashSync('heartspace-dummy-password', BCRYPT_ROUNDS);

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => (err ? reject(err) : resolve()));
  });
}

function authRouter(pool, { rateLimitMax = 10 } = {}) {
  const router = express.Router();

  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: rateLimitMax,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).render('error', {
        title: 'Zu viele Versuche',
        message: 'Bitte warte ein paar Minuten und versuche es dann erneut.',
      }),
  });

  router.get('/login', requireGuest, (req, res) => {
    res.render('login', { title: 'Anmelden', values: {}, error: null });
  });

  router.post('/login', requireGuest, limiter, async (req, res, next) => {
    const email = normalizeEmail(req.body.email);
    const password = String(req.body.password ?? '');
    try {
      const { rows } = await pool.query(
        'SELECT id, password_hash FROM users WHERE lower(email) = $1',
        [email],
      );
      const user = rows[0];
      const valid = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);

      if (!user || !valid) {
        return res.status(401).render('login', {
          title: 'Anmelden',
          values: { email },
          error: 'E-Mail oder Passwort ist falsch.',
        });
      }

      await regenerateSession(req);
      req.session.userId = user.id;
      await pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
      res.redirect('/');
    } catch (err) {
      next(err);
    }
  });

  router.get('/register', requireGuest, (req, res) => {
    res.render('register', { title: 'Registrieren', values: {}, errors: {} });
  });

  router.post('/register', requireGuest, limiter, async (req, res, next) => {
    const { values, password, errors } = validateRegistration(req.body);
    if (Object.keys(errors).length > 0) {
      return res.status(400).render('register', { title: 'Registrieren', values, errors });
    }

    try {
      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
      const { rows } = await pool.query(
        `INSERT INTO users (email, display_name, password_hash)
         VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [values.email, values.displayName, passwordHash],
      );

      if (rows.length === 0) {
        return res.status(409).render('register', {
          title: 'Registrieren',
          values,
          errors: { email: 'Für diese E-Mail-Adresse gibt es bereits ein Konto.' },
        });
      }

      await regenerateSession(req);
      req.session.userId = rows[0].id;
      res.redirect('/');
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', (req, res, next) => {
    req.session.destroy((err) => {
      if (err) return next(err);
      res.clearCookie('heartspace.sid');
      res.redirect('/login');
    });
  });

  return router;
}

module.exports = { authRouter };
