'use strict';

const express = require('express');
const { requireAuth, safeReturnTo } = require('../middleware');
const { requireCouple } = require('../couple');
const time = require('../time');
const live = require('../live');
const { notifyPartner } = require('../notify');
const { DAILY_QUESTIONS, QUESTION_CATEGORIES } = require('../activities-content');
const { questionFor } = require('../dashboard-content');

const MAX_ANSWER = 1000;
const categoryLabel = (v) => QUESTION_CATEGORIES.find((c) => c.value === v)?.label || 'Allgemein';
const isCategory = (v) => QUESTION_CATEGORIES.some((c) => c.value === v);

/** Zufällige, möglichst noch nicht gestellte Frage (eigene Fragen zuerst). */
async function pickQuestion(pool, coupleId, category = null) {
  const { rows: used } = await pool.query('SELECT question FROM daily_questions WHERE couple_id = $1', [coupleId]);
  const usedSet = new Set(used.map((r) => r.question));
  const { rows: custom } = await pool.query(
    `SELECT body AS question, category FROM custom_questions
      WHERE couple_id = $1 AND kind = 'daily' AND ($2::text IS NULL OR category = $2)`,
    [coupleId, category],
  );
  const builtIn = DAILY_QUESTIONS.filter((x) => !category || x.category === category);
  const fresh = (list) => list.filter((x) => !usedSet.has(x.question));
  const pool1 = fresh(custom).length ? fresh(custom) : fresh(builtIn).length ? fresh(builtIn) : [...custom, ...builtIn];
  const list = pool1.length ? pool1 : DAILY_QUESTIONS;
  return list[Math.floor(Math.random() * list.length)];
}

/** Frage eines Tages (wird beim ersten Aufruf festgelegt). */
async function ensureQuestion(pool, coupleId, day = time.today()) {
  const read = async () => (await pool.query(
    'SELECT day, question, category, revealed_at, archived_at FROM daily_questions WHERE couple_id = $1 AND day = $2',
    [coupleId, day],
  )).rows[0];
  const existing = await read();
  if (existing) return existing;
  const pick = await pickQuestion(pool, coupleId);
  await pool.query(
    `INSERT INTO daily_questions (couple_id, day, question, category) VALUES ($1, $2, $3, $4)
     ON CONFLICT (couple_id, day) DO NOTHING`,
    [coupleId, day, pick.question, pick.category],
  );
  return read();
}

/** Antworten eines Tages aus Sicht der Person. Partner-Antwort erst nach dem Aufdecken. */
async function dayState(pool, coupleId, userId, day) {
  const question = await ensureQuestion(pool, coupleId, day);
  const { rows } = await pool.query(
    'SELECT user_id, answer, created_at FROM daily_answers WHERE couple_id = $1 AND day = $2',
    [coupleId, day],
  );
  const mine = rows.find((r) => String(r.user_id) === String(userId)) || null;
  const theirs = rows.find((r) => String(r.user_id) !== String(userId)) || null;
  const revealed = !!question.revealed_at;
  return {
    question,
    mine,
    theirs: revealed ? theirs : null,
    partnerAnswered: !!theirs,
    bothAnswered: !!(mine && theirs),
    revealed,
  };
}

async function saveAnswer(pool, req, answer) {
  const today = time.today();
  const q = await ensureQuestion(pool, req.couple.id, today);
  if (q.revealed_at) return 'revealed';
  const { rows } = await pool.query(
    `INSERT INTO daily_answers (couple_id, day, user_id, answer) VALUES ($1, $2, $3, $4)
     ON CONFLICT (couple_id, day, user_id) DO UPDATE SET answer = EXCLUDED.answer
     RETURNING (xmax = 0) AS inserted`,
    [req.couple.id, today, req.user.id, answer],
  );
  live.sync(req.couple.id, '/questions', req.user.id);
  if (rows[0].inserted) {
    await notifyPartner(pool, req.user, {
      kind: 'question',
      title: `${req.user.display_name} hat die Tagesfrage beantwortet`,
      body: q.question,
      url: '/questions',
      dedupeKey: `answered:${req.couple.id}:${today}:${req.user.id}`,
    });
  }
  return 'ok';
}

function backFor(req) {
  if (!req.body.back) return '/questions';
  const back = safeReturnTo(req.body.back);
  return back === '/' ? '/#w-question' : back;
}

function questionsRouter(pool) {
  const router = express.Router();
  router.use(['/questions', '/daily-question'], requireAuth, requireCouple(pool), (req, res, next) => {
    res.locals.nav = 'activities';
    next();
  });

  router.get('/questions', async (req, res, next) => {
    try {
      const state = await dayState(pool, req.couple.id, req.user.id, time.today());
      res.render('activities/questions', {
        title: 'Tagesfrage', state, categories: QUESTION_CATEGORIES, categoryLabel, maxAnswer: MAX_ANSWER,
      });
    } catch (err) {
      next(err);
    }
  });

  async function answer(req, res, next) {
    try {
      const text = String(req.body.answer || '').trim().replace(/\r\n/g, '\n');
      if (!text) req.flash('error', 'Schreib eine Antwort.');
      else if (text.length > MAX_ANSWER) req.flash('error', `Höchstens ${MAX_ANSWER} Zeichen.`);
      else if ((await saveAnswer(pool, req, text)) === 'revealed') {
        req.flash('info', 'Die Antworten sind schon aufgedeckt – ändern geht nicht mehr.');
      } else req.flash('success', 'Antwort gespeichert.');
      res.redirect(backFor(req));
    } catch (err) {
      next(err);
    }
  }
  router.post('/questions/answer', answer);
  router.post('/daily-question', (req, res, next) => { req.body.back = req.body.back || '/'; answer(req, res, next); });

  // Gemeinsam aufdecken: erst, wenn beide geantwortet haben
  router.post('/questions/reveal', async (req, res, next) => {
    try {
      const today = time.today();
      const state = await dayState(pool, req.couple.id, req.user.id, today);
      if (!state.bothAnswered) {
        req.flash('info', 'Aufdecken geht erst, wenn ihr beide geantwortet habt.');
      } else if (!state.revealed) {
        await pool.query('UPDATE daily_questions SET revealed_at = now() WHERE couple_id = $1 AND day = $2', [req.couple.id, today]);
        live.sync(req.couple.id, '/questions', req.user.id);
        await notifyPartner(pool, req.user, {
          kind: 'question', title: `${req.user.display_name} hat eure Antworten aufgedeckt`, body: state.question.question,
          url: '/questions', dedupeKey: `revealed:${req.couple.id}:${today}`,
        });
      }
      res.redirect(backFor(req));
    } catch (err) {
      next(err);
    }
  });

  // Andere Frage (aus einer Kategorie), solange noch niemand geantwortet hat
  router.post('/questions/shuffle', async (req, res, next) => {
    try {
      const today = time.today();
      const category = isCategory(req.body.category) ? req.body.category : null;
      const { rows } = await pool.query('SELECT 1 FROM daily_answers WHERE couple_id = $1 AND day = $2 LIMIT 1', [req.couple.id, today]);
      if (rows.length) {
        req.flash('info', 'Für heute wurde schon geantwortet – die Frage bleibt.');
      } else {
        const pick = await pickQuestion(pool, req.couple.id, category);
        await ensureQuestion(pool, req.couple.id, today);
        await pool.query(
          'UPDATE daily_questions SET question = $3, category = $4 WHERE couple_id = $1 AND day = $2',
          [req.couple.id, today, pick.question, pick.category],
        );
        live.sync(req.couple.id, '/questions', req.user.id);
      }
      res.redirect('/questions');
    } catch (err) {
      next(err);
    }
  });

  // ---------- Vergangene Fragen ----------
  router.get('/questions/history', async (req, res, next) => {
    try {
      const archived = req.query.archived === '1';
      const category = isCategory(req.query.category) ? req.query.category : '';
      const { rows } = await pool.query(
        `WITH days AS (
           SELECT day FROM daily_answers WHERE couple_id = $1 AND day < $2
           UNION SELECT day FROM daily_questions WHERE couple_id = $1 AND day < $2)
         SELECT d.day, q.question, q.category, q.revealed_at, q.archived_at,
                (SELECT answer FROM daily_answers a WHERE a.couple_id = $1 AND a.day = d.day AND a.user_id = $3) AS mine,
                (SELECT answer FROM daily_answers a WHERE a.couple_id = $1 AND a.day = d.day AND a.user_id <> $3) AS theirs
           FROM days d LEFT JOIN daily_questions q ON q.couple_id = $1 AND q.day = d.day
          ORDER BY d.day DESC LIMIT 400`,
        [req.couple.id, time.today(), req.user.id],
      );
      const entries = rows
        .map((r) => ({
          ...r,
          question: r.question || questionFor(r.day),
          category: r.question ? r.category : 'alltag',
          // Ältere Tage ohne Aufdecken: nur sichtbar, wenn man selbst geantwortet hat
          open: r.question ? !!r.revealed_at : !!r.mine,
        }))
        .map((r) => ({ ...r, theirs: r.open ? r.theirs : null, hiddenTheirs: !r.open && !!r.theirs }))
        .filter((r) => (archived ? r.archived_at : !r.archived_at))
        .filter((r) => !category || r.category === category);
      res.render('activities/questions-history', {
        title: 'Vergangene Fragen', entries, archived, category, categories: QUESTION_CATEGORIES, categoryLabel,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/questions/history/:day/archive', async (req, res, next) => {
    try {
      const day = req.params.day;
      if (!time.isDate(day) || day >= time.today()) return next();
      const archive = req.body.archive === '1';
      await pool.query(
        `INSERT INTO daily_questions (couple_id, day, question, category, revealed_at, archived_at)
         VALUES ($1, $2, $3, 'alltag', now(), CASE WHEN $4 THEN now() END)
         ON CONFLICT (couple_id, day) DO UPDATE SET archived_at = CASE WHEN $4 THEN now() END`,
        [req.couple.id, day, questionFor(day), archive],
      );
      req.flash('success', archive ? 'Frage archiviert.' : 'Frage wiederhergestellt.');
      res.redirect(`/questions/history${archive ? '' : '?archived=1'}`);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Eigene Fragen und Katalog ----------
  router.get('/questions/catalog', async (req, res, next) => {
    try {
      const { rows: custom } = await pool.query(
        `SELECT c.id, c.body, c.category, c.created_by, u.display_name AS author
           FROM custom_questions c JOIN users u ON u.id = c.created_by
          WHERE c.couple_id = $1 AND c.kind = 'daily' ORDER BY c.created_at DESC`,
        [req.couple.id],
      );
      const category = isCategory(req.query.category) ? req.query.category : '';
      res.render('activities/questions-catalog', {
        title: 'Fragenkatalog', custom, builtIn: DAILY_QUESTIONS, categories: QUESTION_CATEGORIES, category, categoryLabel,
        values: {}, error: null,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/questions/custom', async (req, res, next) => {
    try {
      const body = String(req.body.body || '').trim();
      const category = isCategory(req.body.category) ? req.body.category : 'liebe';
      if (body.length < 5 || body.length > 300) {
        req.flash('error', 'Die Frage sollte zwischen 5 und 300 Zeichen lang sein.');
      } else {
        await pool.query(
          "INSERT INTO custom_questions (couple_id, created_by, kind, body, category) VALUES ($1, $2, 'daily', $3, $4)",
          [req.couple.id, req.user.id, body, category],
        );
        req.flash('success', 'Frage hinzugefügt. Sie kommt bald als Tagesfrage dran.');
      }
      res.redirect('/questions/catalog');
    } catch (err) {
      next(err);
    }
  });

  router.post('/questions/custom/:id/delete', async (req, res, next) => {
    try {
      if (/^\d+$/.test(req.params.id)) {
        await pool.query(
          "DELETE FROM custom_questions WHERE id = $1 AND couple_id = $2 AND kind = 'daily'",
          [req.params.id, req.couple.id],
        );
      }
      res.redirect('/questions/catalog');
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { dayState, ensureQuestion, questionsRouter };
