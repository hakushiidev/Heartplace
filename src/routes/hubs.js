'use strict';

const express = require('express');
const { requireAuth } = require('../middleware');
const { requireCouple } = require('../couple');
const { SECTIONS } = require('../sections');

/** Übersichtsseiten /memories und /planner. */
function hubRouter(pool) {
  const router = express.Router();
  for (const [key, section] of Object.entries(SECTIONS)) {
    router.get(section.path, requireAuth, requireCouple(pool), (req, res) => {
      res.render('hub', { title: section.label, section, sectionKey: key });
    });
  }
  return router;
}

module.exports = { hubRouter };
