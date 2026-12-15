'use strict';

const crypto = require('node:crypto');

// Adressen, die Datei-Uploads annehmen. Nur dort ist multipart erlaubt; die
// Route prüft das CSRF-Token dann selbst mit verifyCsrf nach dem Einlesen.
const multipartRoutes = [];

function allowMultipart(pattern) {
  multipartRoutes.push(pattern);
}

function isMultipart(req) {
  return String(req.headers['content-type'] || '').startsWith('multipart/form-data');
}

/** Prüft das CSRF-Token aus dem Formular (req.body._csrf). */
function verifyCsrf(req, res, next) {
  const sent = String(req.body?._csrf ?? req.get('x-csrf-token') ?? '');
  const expected = req.session.csrfToken || '';
  const ok =
    expected.length > 0 &&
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

/**
 * Stellt für jede Sitzung ein CSRF-Token bereit und prüft es bei POST-Requests.
 * Datei-Uploads (multipart) prüfen das Token selbst mit verifyCsrf, nachdem
 * das Formular eingelesen wurde.
 */
function csrf(req, res, next) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  res.locals.csrfToken = req.session.csrfToken;

  if (req.method !== 'POST') return next();
  if (isMultipart(req)) {
    if (multipartRoutes.some((re) => re.test(req.path))) return next();
    return res.status(415).render('error', {
      title: 'Nicht unterstützt',
      message: 'Dieses Formular kann keine Dateien annehmen.',
    });
  }
  verifyCsrf(req, res, next);
}

/** Lädt den angemeldeten Benutzer (falls vorhanden) in res.locals.user. */
function loadUser(pool) {
  return async (req, res, next) => {
    res.locals.user = null;
    res.locals.theme = 'system';
    if (!req.session.userId) return next();
    try {
      const { rows } = await pool.query(
        'SELECT id, email, display_name, couple_id, bio, avatar_media_id, settings, profile, profile_completed_at FROM users WHERE id = $1',
        [req.session.userId],
      );
      if (rows[0]) {
        req.user = rows[0];
        res.locals.user = rows[0];
        res.locals.theme = rows[0].settings?.theme || 'system';
      } else {
        delete req.session.userId;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Neue Konten füllen erst ihren Steckbrief aus, bevor sie sich verbinden.
 * Gesperrt sind nur Startseite, Einladen und Code-Eingabe – Einstellungen,
 * Design und Abmelden bleiben erreichbar.
 */
function requireProfileBeforeConnect(req, res, next) {
  const u = req.user;
  if (!u || u.couple_id || u.profile_completed_at) return next();
  const p = req.path;
  const gated = p === '/' || p === '/partner/invite' || p === '/partner/join' || p.startsWith('/connect/');
  if (!gated) return next();
  if (req.method === 'GET' && p.startsWith('/connect/')) req.session.afterWelcome = req.originalUrl;
  return res.redirect('/welcome');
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

module.exports = {
  requireProfileBeforeConnect,
  allowMultipart,
  csrf,
  flash,
  loadUser,
  requireAuth,
  requireGuest,
  safeReturnTo,
  verifyCsrf,
};
