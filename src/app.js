'use strict';

const path = require('node:path');
const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const helmet = require('helmet');
const { csrf, flash, loadUser } = require('./middleware');
const { authRouter } = require('./routes/auth');
const { partnerRouter } = require('./routes/partner');
const { profileRouter } = require('./routes/profile');

function createApp({ pool, config, rateLimitMax }) {
  const app = express();

  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  const TZ = 'Europe/Berlin';
  app.locals.formatDate = (d) =>
    new Date(d).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: TZ });
  app.locals.formatDateTime = (d) =>
    new Date(d).toLocaleString('de-DE', {
      day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: TZ,
    }) + ' Uhr';

  app.use(helmet());
  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));

  app.get('/healthz', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'db_unavailable' });
    }
  });

  app.use(
    session({
      name: 'heartplace.sid',
      store: new PgSession({ pool, tableName: 'user_sessions', pruneSessionInterval: 60 * 15 }),
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      rolling: true,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.cookieSecure,
        maxAge: 30 * 24 * 60 * 60 * 1000, // 30 Tage
      },
    }),
  );

  app.use(csrf);
  app.use(flash);
  app.use(loadUser(pool));

  app.use(authRouter(pool, { rateLimitMax }));

  app.use(partnerRouter(pool, { rateLimitMax }));
  app.use(profileRouter(pool, { uploadDir: config.uploadDir, rateLimitMax }));

  app.use((req, res) => {
    res.status(404).render('error', {
      title: 'Nicht gefunden',
      message: 'Diese Seite gibt es leider nicht.',
    });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).render('error', {
      title: 'Etwas ist schiefgelaufen',
      message: 'Bitte versuche es gleich noch einmal.',
    });
  });

  return app;
}

module.exports = { createApp };
