'use strict';

// Nachrichtenglas, Date-Generator, "Würdest du lieber" und "This or That"
const express = require('express');
const { requireAuth } = require('../middleware');
const { requireCouple } = require('../couple');
const live = require('../live');
const {
  DATE_CATEGORIES, DATE_IDEAS, JAR_CATEGORIES, JAR_MESSAGES, THIS_OR_THAT, WOULD_YOU_RATHER,
} = require('../activities-content');

const GAMES = {
  wyr: {
    title: 'Würdest du lieber …',
    lead: 'Zwei Möglichkeiten, ihr wählt jeweils für euch. Erst wenn ihr beide gewählt habt, seht ihr die Antwort des anderen.',
    questions: WOULD_YOU_RATHER,
  },
  tot: {
    title: 'This or That',
    lead: 'Schnelle Entweder-oder-Fragen. Wählt eure Favoriten und vergleicht danach.',
    questions: THIS_OR_THAT,
  },
};

function gamesRouter(pool) {
  const router = express.Router();
  router.use(['/jar', '/date-generator', '/play'], requireAuth, requireCouple(pool), (req, res, next) => {
    res.locals.nav = 'activities';
    next();
  });

  // ======================= Nachrichtenglas =======================
  const isJarCategory = (v) => JAR_CATEGORIES.some((c) => c.value === v);

  router.get('/jar', async (req, res, next) => {
    try {
      const category = isJarCategory(req.query.category) ? req.query.category : JAR_CATEGORIES[0].value;
      const { rows: own } = await pool.query(
        'SELECT id, category, body, created_at FROM jar_messages WHERE couple_id = $1 AND created_by = $2 ORDER BY created_at DESC',
        [req.couple.id, req.user.id],
      );
      const { rows: fromPartner } = await pool.query(
        `SELECT category, count(*)::int AS n FROM jar_messages
          WHERE couple_id = $1 AND created_by <> $2 GROUP BY category`,
        [req.couple.id, req.user.id],
      );
      const counts = Object.fromEntries(JAR_CATEGORIES.map((c) => [c.value,
        JAR_MESSAGES[c.value].length + (fromPartner.find((r) => r.category === c.value)?.n || 0)]));
      const drawn = req.session.jarDraw && req.session.jarDraw.category === category ? req.session.jarDraw : null;
      delete req.session.jarDraw;
      res.render('activities/jar', {
        title: 'Nachrichtenglas', categories: JAR_CATEGORIES, category, own, counts, drawn,
        partnerCount: fromPartner.reduce((s, r) => s + r.n, 0),
      });
    } catch (err) {
      next(err);
    }
  });

  // Ziehen: eingebaute Nachrichten und die, die der Partner hineingelegt hat
  router.post('/jar/draw', async (req, res, next) => {
    try {
      const category = isJarCategory(req.body.category) ? req.body.category : JAR_CATEGORIES[0].value;
      const { rows } = await pool.query(
        `SELECT j.body, u.display_name AS author FROM jar_messages j JOIN users u ON u.id = j.created_by
          WHERE j.couple_id = $1 AND j.created_by <> $2 AND j.category = $3`,
        [req.couple.id, req.user.id, category],
      );
      const list = [...JAR_MESSAGES[category].map((body) => ({ body, author: null })), ...rows];
      const last = req.session.jarLast;
      let pick = list[Math.floor(Math.random() * list.length)];
      if (list.length > 1 && pick.body === last) pick = list.find((x) => x.body !== last);
      req.session.jarLast = pick.body;
      req.session.jarDraw = { category, body: pick.body, author: pick.author };
      res.redirect(`/jar?category=${category}#drawn`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/jar/messages', async (req, res, next) => {
    try {
      const category = isJarCategory(req.body.category) ? req.body.category : null;
      const body = String(req.body.body || '').trim().replace(/\r\n/g, '\n');
      if (!category) req.flash('error', 'Bitte wähle eine Kategorie.');
      else if (body.length < 2 || body.length > 500) req.flash('error', 'Die Nachricht sollte zwischen 2 und 500 Zeichen lang sein.');
      else {
        await pool.query(
          'INSERT INTO jar_messages (couple_id, created_by, category, body) VALUES ($1, $2, $3, $4)',
          [req.couple.id, req.user.id, category, body],
        );
        req.flash('success', 'Ab ins Glas! Dein Gegenüber kann sie jetzt ziehen.');
      }
      res.redirect(`/jar?category=${category || ''}`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/jar/messages/:id/delete', async (req, res, next) => {
    try {
      if (/^\d+$/.test(req.params.id)) {
        await pool.query('DELETE FROM jar_messages WHERE id = $1 AND couple_id = $2 AND created_by = $3', [req.params.id, req.couple.id, req.user.id]);
      }
      res.redirect('/jar');
    } catch (err) {
      next(err);
    }
  });

  // ======================= Date-Generator =======================
  const isDateCategory = (v) => DATE_CATEGORIES.some((c) => c.value === v);

  router.get('/date-generator', (req, res) => {
    const category = isDateCategory(req.query.category) ? req.query.category : '';
    const list = DATE_IDEAS.map((idea, index) => ({ ...idea, index })).filter((x) => !category || x.category === category);
    if (req.query.shuffle === '1' || req.query.i === undefined) {
      const current = Number(req.query.i);
      let pick = list[Math.floor(Math.random() * list.length)];
      if (list.length > 1 && pick.index === current) pick = list.find((x) => x.index !== current);
      if (req.query.shuffle === '1') return res.redirect(`/date-generator?${category ? `category=${category}&` : ''}i=${pick.index}`);
      return res.render('activities/date-generator', { title: 'Date-Generator', categories: DATE_CATEGORIES, category, idea: pick, list });
    }
    const idea = DATE_IDEAS[Number(req.query.i)];
    res.render('activities/date-generator', {
      title: 'Date-Generator', categories: DATE_CATEGORIES, category,
      idea: idea ? { ...idea, index: Number(req.query.i) } : list[0], list,
    });
  });

  router.post('/date-generator/save', async (req, res, next) => {
    try {
      const index = Number(req.body.i);
      const idea = Number.isInteger(index) ? DATE_IDEAS[index] : null;
      if (!idea) return res.redirect('/date-generator');
      const { rows } = await pool.query(
        `INSERT INTO date_ideas (couple_id, created_by, title, description, status, visibility)
         VALUES ($1, $2, $3, $4, $5, 'shared') RETURNING id`,
        [req.couple.id, req.user.id, idea.title, idea.description, req.body.plan === '1' ? 'planned' : 'idea'],
      );
      live.sync(req.couple.id, '/dates', req.user.id);
      if (req.body.plan === '1') {
        req.flash('success', 'Übernommen – such euch noch Datum und Uhrzeit aus.');
        return res.redirect(`/dates/${rows[0].id}/edit`);
      }
      req.flash('success', `„${idea.title}“ ist in euren Date-Ideen gespeichert.`);
      res.redirect(`/date-generator?i=${index}${isDateCategory(req.body.category) ? `&category=${req.body.category}` : ''}`);
    } catch (err) {
      next(err);
    }
  });

  // ======================= Würdest du lieber / This or That =======================
  router.get('/play/:game', async (req, res, next) => {
    try {
      const game = GAMES[req.params.game];
      if (!game) return next();
      const { rows } = await pool.query(
        'SELECT question_key, user_id, choice FROM choice_answers WHERE couple_id = $1 AND game = $2',
        [req.couple.id, req.params.game],
      );
      const mine = new Map();
      const theirs = new Map();
      for (const r of rows) (String(r.user_id) === String(req.user.id) ? mine : theirs).set(r.question_key, r.choice);

      const skipped = new Set(req.session.skipped?.[req.params.game] || []);
      const open = game.questions.filter((x) => !mine.has(x.key));
      const current = open.find((x) => !skipped.has(x.key)) || open[0] || null;
      const compared = game.questions.filter((x) => mine.has(x.key)).map((x) => ({
        ...x,
        mine: mine.get(x.key),
        theirs: mine.has(x.key) && theirs.has(x.key) ? theirs.get(x.key) : null,
        waiting: !theirs.has(x.key),
      }));
      const both = compared.filter((c) => !c.waiting);
      res.render('activities/choice-game', {
        title: game.title, game, gameKey: req.params.game, current, compared,
        openCount: open.length, total: game.questions.length,
        sameCount: both.filter((c) => c.mine === c.theirs).length, bothCount: both.length,
        partnerWaiting: game.questions.filter((x) => theirs.has(x.key) && !mine.has(x.key)).length,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/play/:game/skip', (req, res, next) => {
    const game = GAMES[req.params.game];
    if (!game) return next();
    const key = String(req.body.key || '');
    req.session.skipped = req.session.skipped || {};
    const list = req.session.skipped[req.params.game] || [];
    if (!list.includes(key)) list.push(key);
    // Wenn alles übersprungen ist, von vorn
    const keys = game.questions.map((x) => x.key);
    req.session.skipped[req.params.game] = list.length >= keys.length ? [] : list;
    res.redirect(`/play/${req.params.game}`);
  });

  router.post('/play/:game/:key', async (req, res, next) => {
    try {
      const game = GAMES[req.params.game];
      const question = game?.questions.find((x) => x.key === req.params.key);
      if (!question) return next();
      const choice = req.body.choice === '1' ? 1 : 0;
      // Ändern nur, solange der Partner noch nicht gewählt hat
      await pool.query(
        `INSERT INTO choice_answers (couple_id, game, question_key, user_id, choice) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (couple_id, game, question_key, user_id) DO UPDATE SET choice = EXCLUDED.choice
          WHERE NOT EXISTS (SELECT 1 FROM choice_answers o WHERE o.couple_id = $1 AND o.game = $2
                             AND o.question_key = $3 AND o.user_id <> $4)`,
        [req.couple.id, req.params.game, question.key, req.user.id, choice],
      );
      live.sync(req.couple.id, `/play/${req.params.game}`, req.user.id);
      res.redirect(`/play/${req.params.game}${req.body.back === 'compare' ? '#compare' : ''}`);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { GAMES, gamesRouter };
