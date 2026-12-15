'use strict';

const { getPartnerInfo } = require('./partner');

/**
 * Für alle gemeinsamen Bereiche: Die Person muss mit jemandem verbunden sein.
 * Stellt req.couple (id, together_since, created_at) und res.locals.partner bereit.
 */
function requireCouple(pool) {
  return async (req, res, next) => {
    if (!req.user) return res.redirect('/login');
    if (!req.user.couple_id) {
      req.flash('info', 'Verbinde dich zuerst mit deiner Partnerin oder deinem Partner.');
      return res.redirect('/');
    }
    try {
      if (!req.couple) {
        const { rows } = await pool.query(
          'SELECT id, together_since, created_at FROM couples WHERE id = $1',
          [req.user.couple_id],
        );
        req.couple = rows[0];
        res.locals.couple = rows[0];
        res.locals.partner = await getPartnerInfo(pool, req.user);
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Auswahl "ich / Partner" für Felder wie Verantwortliche:r oder Empfänger:in. */
function coupleMembers(req, res) {
  const list = [{ id: String(req.user.id), label: `Ich (${req.user.display_name})` }];
  if (res.locals.partner) list.push({ id: String(res.locals.partner.id), label: res.locals.partner.display_name });
  return list;
}

module.exports = { coupleMembers, requireCouple };
