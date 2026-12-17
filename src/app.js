'use strict';

const path = require('node:path');
const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const helmet = require('helmet');
const { csrf, flash, loadUser, requireProfileBeforeConnect } = require('./middleware');
const { authRouter } = require('./routes/auth');
const { partnerRouter } = require('./routes/partner');
const { profileRouter } = require('./routes/profile');
const { publicProfileRouter } = require('./routes/public-profile');
const { hubRouter } = require('./routes/hubs');
const { tripExtras } = require('./routes/trips');
const { photosRouter } = require('./routes/photos');
const { memoriesRouter } = require('./routes/memories');
const { calendarRouter, eventExtras, reminders } = require('./routes/calendar');
const { shoppingRouter } = require('./routes/shopping');
const { dashboardRouter } = require('./routes/dashboard');
const { questionsRouter } = require('./routes/questions');
const { feelingsRouter } = require('./routes/feelings');
const { quizRouter } = require('./routes/quiz');
const { gamesRouter } = require('./routes/games');
const { playroomRouter } = require('./routes/playroom');
const { worldRouter } = require('./routes/world');
const { meRouter, designOf } = require('./routes/me');
const { globalRouter } = require('./routes/global');
const { cycleRouter } = require('./routes/cycle');
const { intimacyRouter } = require('./routes/intimacy');
const { notifications } = require('./notify');
const { resourceRouter } = require('./resources/router');
const { definitions } = require('./resources/definitions');
const { SECTIONS, locate } = require('./sections');
const time = require('./time');

function createApp({ pool, config, rateLimitMax }) {
  const app = express();
  const extras = { trips: tripExtras, events: eventExtras };

  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  app.locals.formatDate = (d, opts) => time.formatDate(d, opts);
  app.locals.formatDateTime = (d) =>
    new Date(d).toLocaleString('de-DE', {
      day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: time.TZ,
    }) + ' Uhr';
  app.locals.time = time;
  app.locals.sections = SECTIONS;
  app.locals.icon = require('./icons').icon;

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        // blob: für die Vorschau ausgewählter Bilder vor dem Hochladen,
        // OpenStreetMap für die Kartenkacheln
        'img-src': ["'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org'],
        // Ortssuche auf der Karte
        'connect-src': ["'self'", 'https://nominatim.openstreetmap.org'],
      },
    },
  }));
  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));
  // Bibliotheken aus node_modules (Karte, Schriften) – ohne externe CDNs
  const vendor = (name, dir) => app.use(`/vendor/${name}`, express.static(path.join(__dirname, '..', 'node_modules', dir), { maxAge: '7d' }));
  vendor('leaflet', 'leaflet/dist');
  for (const font of ['nunito', 'fraunces', 'quicksand', 'caveat']) vendor(font, `@fontsource/${font}/files`);
  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use(express.json({ limit: '50kb' }));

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
  app.use((req, res, next) => {
    res.locals.location = locate(req.path);
    res.locals.originalUrl = req.originalUrl;
    res.locals.today = time.today();
    res.locals.partner = res.locals.partner || null;
    res.locals.design = designOf(req.user?.settings || {});
    next();
  });
  app.use(reminders(pool));
  app.use(notifications(pool));
  app.use(requireProfileBeforeConnect);

  app.use(authRouter(pool, { rateLimitMax }));

  app.use(globalRouter(pool));
  app.use(dashboardRouter(pool));
  app.use(partnerRouter(pool, { rateLimitMax }));
  app.use(publicProfileRouter(pool, { uploadDir: config.uploadDir, rateLimitMax }));
  app.use(profileRouter(pool, { uploadDir: config.uploadDir, rateLimitMax }));
  app.use(hubRouter(pool));
  app.use(photosRouter(pool, { uploadDir: config.uploadDir }));
  app.use(memoriesRouter(pool, { uploadDir: config.uploadDir }));
  app.use(calendarRouter(pool));
  app.use(shoppingRouter(pool));
  app.use(questionsRouter(pool));
  app.use(feelingsRouter(pool, { uploadDir: config.uploadDir }));
  app.use(quizRouter(pool));
  app.use(gamesRouter(pool));
  app.use(playroomRouter(pool));
  app.use(worldRouter(pool));
  app.use(meRouter(pool, { uploadDir: config.uploadDir }));
  app.use(cycleRouter(pool));
  app.use(intimacyRouter(pool));
  for (const def of definitions) {
    app.use(resourceRouter(pool, def, { uploadDir: config.uploadDir, extras: extras[def.key] }));
  }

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
