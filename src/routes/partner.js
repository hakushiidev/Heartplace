'use strict';

const { notifyPartner } = require('../notify');

const express = require('express');
const { requireAuth } = require('../middleware');
const { limiter } = require('../rate-limit');
const partner = require('../partner');

const REASON_MESSAGES = {
  invalid: 'Dieser Einladungscode ist ungültig oder abgelaufen.',
  self: 'Das ist dein eigener Einladungscode. Schick ihn deiner Partnerin oder deinem Partner.',
  already_connected: 'Du bist bereits mit jemandem verbunden.',
  inviter_connected: 'Die Person, die dich eingeladen hat, ist inzwischen mit jemand anderem verbunden.',
};

function partnerRouter(pool, { rateLimitMax = 30 } = {}) {
  const router = express.Router();
  const codeLimiter = limiter(rateLimitMax);

  router.use(['/partner', '/connect'], requireAuth);

  // Startseite: Verbindungsstatus bzw. Einladung
  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const partnerInfo = await partner.getPartnerInfo(pool, req.user);
      const invite = partnerInfo ? null : await partner.getActiveInvite(pool, req.user.id);
      res.render('home', {
        title: 'Heartplace',
        nav: 'home',
        partner: partnerInfo,
        invite: invite && {
          code: partner.formatCode(invite.code),
          link: `${req.protocol}://${req.get('host')}/connect/${invite.code}`,
          expiresAt: invite.expires_at,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/partner/invite', async (req, res, next) => {
    try {
      if (req.user.couple_id) return res.redirect('/');
      await partner.createInvite(pool, req.user.id);
      res.redirect('/');
    } catch (err) {
      next(err);
    }
  });

  router.post('/partner/invite/cancel', async (req, res, next) => {
    try {
      await partner.cancelInvite(pool, req.user.id);
      req.flash('info', 'Die Einladung wurde zurückgezogen.');
      res.redirect('/');
    } catch (err) {
      next(err);
    }
  });

  // Formular "Code eingeben" → Bestätigungsseite
  router.post('/partner/join', (req, res) => {
    const code = partner.normalizeCode(req.body.code);
    if (!code) {
      req.flash('error', 'Bitte gib den 8-stelligen Code genau so ein, wie du ihn bekommen hast.');
      return res.redirect('/');
    }
    res.redirect(`/connect/${code}`);
  });

  // Bestätigungsseite (auch Ziel des Einladungslinks)
  router.get('/connect/:code', codeLimiter, async (req, res, next) => {
    try {
      const code = partner.normalizeCode(req.params.code);
      const invite = code && (await partner.findInvite(pool, code));

      let reason = null;
      if (!invite) reason = 'invalid';
      else if (String(invite.inviter_id) === String(req.user.id)) reason = 'self';
      else if (req.user.couple_id) reason = 'already_connected';
      else if (invite.inviter_couple_id) reason = 'inviter_connected';

      if (reason) {
        req.flash('error', REASON_MESSAGES[reason]);
        return res.redirect('/');
      }

      res.render('connect', {
        title: 'Verbinden',
        code,
        inviterName: invite.inviter_name,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/connect/:code', codeLimiter, async (req, res, next) => {
    const code = partner.normalizeCode(req.params.code);
    try {
      if (!code) throw new partner.PartnerError('invalid');
      await partner.acceptInvite(pool, code, req.user.id);
      const { rows } = await pool.query('SELECT couple_id FROM users WHERE id = $1', [req.user.id]);
      await notifyPartner(pool, { ...req.user, couple_id: rows[0].couple_id }, {
        kind: 'invite', title: `${req.user.display_name} hat deine Einladung angenommen ♥`, url: '/',
      });
      req.flash('success', 'Ihr seid jetzt verbunden.');
      res.redirect('/');
    } catch (err) {
      if (err instanceof partner.PartnerError) {
        req.flash('error', REASON_MESSAGES[err.reason]);
        return res.redirect('/');
      }
      next(err);
    }
  });

  router.get('/partner/disconnect', async (req, res, next) => {
    try {
      const partnerInfo = await partner.getPartnerInfo(pool, req.user);
      if (!partnerInfo) return res.redirect('/');
      res.render('disconnect', { title: 'Verbindung trennen', partner: partnerInfo });
    } catch (err) {
      next(err);
    }
  });

  router.post('/partner/disconnect', async (req, res, next) => {
    try {
      await partner.disconnect(pool, req.user);
      req.flash('info', 'Die Verbindung wurde getrennt.');
      res.redirect('/');
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { partnerRouter };
