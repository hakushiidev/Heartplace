'use strict';

const express = require('express');
const { requireAuth } = require('../middleware');
const { requireCouple } = require('../couple');
const time = require('../time');
const live = require('../live');
const { notifyPartner } = require('../notify');
const { QUIZ_CATEGORIES, QUIZ_QUESTIONS } = require('../activities-content');

const ANSWER_MAX = 300;
const isCategory = (v) => QUIZ_CATEGORIES.some((c) => c.value === v);
const categoryLabel = (v) => QUIZ_CATEGORIES.find((c) => c.value === v)?.label || 'Gemischt';

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const norm = (s) => String(s || '').trim().toLowerCase().replace(/[.!?,;:"'„“]/g, '').replace(/\s+/g, ' ');

/**
 * "Ich"/"Du" in Antwortmöglichkeiten durch Namen ersetzen, damit beide
 * Antworten vergleichbar sind (mein "Ich" ist das "Du" des anderen).
 */
function personalOptions(options, me, other) {
  return (options || []).map((o) => (o === 'Ich' ? me : o === 'Du' ? other : o));
}

function quizRouter(pool) {
  const router = express.Router();
  router.use('/quiz', requireAuth, requireCouple(pool), (req, res, next) => {
    res.locals.nav = 'activities';
    next();
  });

  const loadRound = async (req, id) => {
    if (!/^\d+$/.test(String(id))) return null;
    const { rows } = await pool.query(
      `SELECT r.*, u.display_name AS creator_name FROM quiz_rounds r JOIN users u ON u.id = r.created_by
        WHERE r.id = $1 AND r.couple_id = $2`,
      [id, req.couple.id],
    );
    if (!rows[0]) return null;
    const { rows: answers } = await pool.query('SELECT user_id, answers, created_at FROM quiz_answers WHERE round_id = $1', [id]);
    const round = rows[0];
    round.mine = answers.find((a) => String(a.user_id) === String(req.user.id)) || null;
    round.theirs = answers.find((a) => String(a.user_id) !== String(req.user.id)) || null;
    return round;
  };

  router.get('/quiz', async (req, res, next) => {
    try {
      const archived = req.query.archived === '1';
      const { rows } = await pool.query(
        `SELECT r.id, r.title, r.category, r.created_at, r.archived_at, jsonb_array_length(r.questions) AS count,
                EXISTS (SELECT 1 FROM quiz_answers a WHERE a.round_id = r.id AND a.user_id = $2) AS me_done,
                EXISTS (SELECT 1 FROM quiz_answers a WHERE a.round_id = r.id AND a.user_id <> $2) AS partner_done
           FROM quiz_rounds r WHERE r.couple_id = $1 AND (r.archived_at IS NOT NULL) = $3
          ORDER BY r.created_at DESC LIMIT 100`,
        [req.couple.id, req.user.id, archived],
      );
      const { rows: own } = await pool.query(
        "SELECT count(*)::int AS n FROM custom_questions WHERE couple_id = $1 AND kind = 'quiz'",
        [req.couple.id],
      );
      res.render('activities/quiz', {
        title: 'Paar-Quiz', rounds: rows, archived, categories: QUIZ_CATEGORIES, categoryLabel, ownCount: own[0].n,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/quiz', async (req, res, next) => {
    try {
      const category = isCategory(req.body.category) ? req.body.category : null;
      const count = [5, 8, 10].includes(Number(req.body.count)) ? Number(req.body.count) : 5;
      const { rows: custom } = await pool.query(
        `SELECT body AS question, category, options FROM custom_questions
          WHERE couple_id = $1 AND kind = 'quiz' AND ($2::text IS NULL OR category = $2)`,
        [req.couple.id, category],
      );
      const own = custom.map((c) => ({ question: c.question, kind: c.options.length ? 'choice' : 'text', options: c.options }));
      const builtIn = QUIZ_QUESTIONS.filter((x) => !category || x.category === category)
        .map((x) => ({ question: x.question, kind: x.kind, options: x.options || [] }));
      // Eigene Fragen bevorzugt, dann eingebaute
      const picked = [...shuffle(own), ...shuffle(builtIn)].slice(0, count);
      if (picked.length === 0) {
        req.flash('info', 'In dieser Kategorie gibt es noch keine Fragen.');
        return res.redirect('/quiz');
      }
      const title = `${categoryLabel(category)} · ${time.formatDate(time.today())}`;
      const { rows } = await pool.query(
        'INSERT INTO quiz_rounds (couple_id, created_by, title, category, questions) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [req.couple.id, req.user.id, title, category, JSON.stringify(picked)],
      );
      live.sync(req.couple.id, '/quiz', req.user.id);
      await notifyPartner(pool, req.user, {
        kind: 'activity', title: `${req.user.display_name} hat eine neue Quizrunde gestartet`, url: `/quiz/${rows[0].id}`,
      });
      res.redirect(`/quiz/${rows[0].id}`);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Eigene Quizfragen ----------
  router.get('/quiz/questions', async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT c.id, c.body, c.category, c.options, c.created_by, u.display_name AS author
           FROM custom_questions c JOIN users u ON u.id = c.created_by
          WHERE c.couple_id = $1 AND c.kind = 'quiz' ORDER BY c.category, c.created_at DESC`,
        [req.couple.id],
      );
      res.render('activities/quiz-questions', {
        title: 'Eigene Quizfragen', questions: rows, categories: QUIZ_CATEGORIES, categoryLabel, builtIn: QUIZ_QUESTIONS,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/quiz/questions', async (req, res, next) => {
    try {
      const body = String(req.body.body || '').trim();
      const category = isCategory(req.body.category) ? req.body.category : 'uns';
      const options = req.body.kind === 'choice'
        ? String(req.body.options || '').split(/\r?\n/).map((o) => o.trim().slice(0, 80)).filter(Boolean).slice(0, 6)
        : [];
      if (body.length < 5 || body.length > 300) req.flash('error', 'Die Frage sollte zwischen 5 und 300 Zeichen lang sein.');
      else if (req.body.kind === 'choice' && options.length < 2) req.flash('error', 'Für Multiple Choice braucht es mindestens zwei Antworten.');
      else {
        await pool.query(
          "INSERT INTO custom_questions (couple_id, created_by, kind, body, category, options) VALUES ($1, $2, 'quiz', $3, $4, $5)",
          [req.couple.id, req.user.id, body, category, options],
        );
        req.flash('success', 'Quizfrage gespeichert.');
      }
      res.redirect('/quiz/questions');
    } catch (err) {
      next(err);
    }
  });

  router.post('/quiz/questions/:id/delete', async (req, res, next) => {
    try {
      if (/^\d+$/.test(req.params.id)) {
        await pool.query("DELETE FROM custom_questions WHERE id = $1 AND couple_id = $2 AND kind = 'quiz'", [req.params.id, req.couple.id]);
      }
      res.redirect('/quiz/questions');
    } catch (err) {
      next(err);
    }
  });

  // ---------- Eine Runde ----------
  router.get('/quiz/:id', async (req, res, next) => {
    try {
      const round = await loadRound(req, req.params.id);
      if (!round) return next();
      const me = req.user.display_name;
      const other = res.locals.partner?.display_name || 'Partner';
      const questions = round.questions.map((qq) => ({ ...qq, options: personalOptions(qq.options, me, other) }));
      const both = !!(round.mine && round.theirs);
      const results = both ? questions.map((qq, i) => {
        const a = round.mine.answers[i] ?? '';
        const b = round.theirs.answers[i] ?? '';
        return { ...qq, mine: a, theirs: b, same: a !== '' && norm(a) === norm(b) };
      }) : null;
      const editing = req.query.edit === '1' && round.mine && !round.theirs;
      res.render('activities/quiz-round', {
        title: round.title, round, questions, results, editing, answerMax: ANSWER_MAX,
        sameCount: results ? results.filter((r) => r.same).length : 0,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/quiz/:id/answers', async (req, res, next) => {
    try {
      const round = await loadRound(req, req.params.id);
      if (!round) return next();
      if (round.mine && round.theirs) {
        req.flash('info', 'Ihr habt beide geantwortet – die Antworten stehen fest.');
        return res.redirect(`/quiz/${round.id}`);
      }
      const answers = round.questions.map((_, i) => String(req.body[`a${i}`] || '').trim().slice(0, ANSWER_MAX));
      if (answers.some((a) => !a)) {
        req.flash('error', 'Bitte beantworte alle Fragen.');
        return res.redirect(`/quiz/${round.id}${round.mine ? '?edit=1' : ''}`);
      }
      await pool.query(
        `INSERT INTO quiz_answers (round_id, user_id, answers) VALUES ($1, $2, $3)
         ON CONFLICT (round_id, user_id) DO UPDATE SET answers = EXCLUDED.answers`,
        [round.id, req.user.id, JSON.stringify(answers)],
      );
      live.sync(req.couple.id, '/quiz', req.user.id);
      if (!round.mine) {
        await notifyPartner(pool, req.user, {
          kind: 'activity',
          title: round.theirs ? `Ergebnisse da: ${round.title}` : `${req.user.display_name} hat die Quizrunde beantwortet`,
          url: `/quiz/${round.id}`, dedupeKey: `quiz:${round.id}:${req.user.id}`,
        });
      }
      res.redirect(`/quiz/${round.id}`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/quiz/:id/archive', async (req, res, next) => {
    try {
      const round = await loadRound(req, req.params.id);
      if (!round) return next();
      await pool.query('UPDATE quiz_rounds SET archived_at = CASE WHEN archived_at IS NULL THEN now() END WHERE id = $1', [round.id]);
      live.sync(req.couple.id, '/quiz', req.user.id);
      req.flash('success', round.archived_at ? 'Runde wiederhergestellt.' : 'Runde archiviert.');
      res.redirect('/quiz');
    } catch (err) {
      next(err);
    }
  });

  router.post('/quiz/:id/delete', async (req, res, next) => {
    try {
      const round = await loadRound(req, req.params.id);
      if (!round || String(round.created_by) !== String(req.user.id)) return next();
      await pool.query('DELETE FROM quiz_rounds WHERE id = $1', [round.id]);
      live.sync(req.couple.id, '/quiz', req.user.id);
      req.flash('info', 'Runde gelöscht.');
      res.redirect('/quiz');
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { personalOptions, quizRouter };
