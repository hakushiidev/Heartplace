'use strict';

const crypto = require('node:crypto');

/** Stellt für jede Sitzung ein CSRF-Token bereit und prüft es bei POST-Requests. */
function csrf(req, res, next) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  res.locals.csrfToken = req.session.csrfToken;

  if (req.method !== 'POST') return next();

  const sent = String(req.body?._csrf ?? '');
  const expected = req.session.csrfToken;
  const ok =
    sent.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected));
  if (!ok) {
    return res.status(403).render('error', {
      title: 'Sitzung abgelaufen',
      message: 'Das Formular war veraltet. Bitte lade die Seite neu und versuche es noch einmal.',
    });
  }
  next();
}

/** Lädt den angemeldeten Benutzer (falls vorhanden) in res.locals.user. */
function loadUser(pool) {
  return async (req, res, next) => {
    res.locals.user = null;
    if (!req.session.userId) return next();
    try {
      const { rows } = await pool.query(
        'SELECT id, email, display_name, couple_id FROM users WHERE id = $1',
        [req.session.userId],
      );
      if (rows[0]) {
        req.user = rows[0];
        res.locals.user = rows[0];
      } else {
        delete req.session.userId;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

function requireAuth(req, res, next) {
  if (!req.user) {
    // Nach dem Login zur ursprünglich aufgerufenen Seite zurück (z. B. Einladungslink)
    if (req.method === 'GET') req.session.returnTo = req.originalUrl;
    return res.redirect('/login');
  }
  next();
}

/** Liefert ein sicheres, internes Weiterleitungsziel (nur relative Pfade). */
function safeReturnTo(value) {
  if (typeof value === 'string' && value.startsWith('/') && !value.startsWith('//')) {
    return value;
  }
  return '/';
}

/** Einmalige Hinweise über eine Weiterleitung hinweg. */
function flash(req, res, next) {
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  req.flash = (type, message) => {
    req.session.flash = { type, message };
  };
  next();
}

function requireGuest(req, res, next) {
  if (req.user) return res.redirect('/');
  next();
}

module.exports = { csrf, flash, loadUser, requireAuth, requireGuest, safeReturnTo };
