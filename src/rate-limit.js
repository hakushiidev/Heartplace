'use strict';

const { rateLimit } = require('express-rate-limit');

/** Begrenzung pro IP mit freundlicher Fehlerseite. */
function limiter(max, windowMinutes = 15) {
  return rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).render('error', {
        title: 'Zu viele Versuche',
        message: 'Bitte warte ein paar Minuten und versuche es dann erneut.',
      }),
  });
}

module.exports = { limiter };
