'use strict';

const express = require('express');
const { requireAuth } = require('../middleware');
const { requireCouple } = require('../couple');
const { SECTIONS, SOLO_ITEMS } = require('../sections');

/** Übersichtsseiten /memories und /planner. */
function hubRouter(pool) {
  const router = express.Router();
  for (const [key, section] of Object.entries(SECTIONS)) {
    // Das Profil ist auch ohne Partner-Verbindung erreichbar
    const guard = key === 'profile'
      ? (req, res, next) => (req.user.couple_id ? requireCouple(pool)(req, res, next) : next())
      : requireCouple(pool);
    router.get(section.path, requireAuth, guard, (req, res) => {
      const items = req.user.couple_id ? section.items : section.items.filter((i) => SOLO_ITEMS.has(i.key));
      res.render('hub', { title: section.label, section: { ...section, items }, sectionKey: key, nav: key });
    });
  }
  return router;
}

module.exports = { hubRouter };
