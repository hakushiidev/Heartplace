'use strict';

// Bingo, Entscheidungsrad, Haustier und Puzzle
const crypto = require('node:crypto');
const express = require('express');
const { requireAuth } = require('../middleware');
const { requireCouple } = require('../couple');
const live = require('../live');
const { notifyPartner } = require('../notify');
const { BINGO_TEMPLATES, PET, PUZZLE_MOTIFS, WHEEL_PRESETS } = require('../activities-content');

const randomInt = (n) => crypto.randomInt(n);

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const lines = (str, max = 200) => String(str || '').split(/\r?\n/).map((l) => l.trim().slice(0, max)).filter(Boolean);
const isId = (v) => /^\d+$/.test(String(v));

/** Vollständige Reihen, Spalten und Diagonalen (für die Hervorhebung). */
function bingoLines(size, marked) {
  const set = new Set(marked);
  const result = [];
  const all = (cells) => cells.every((c) => set.has(c));
  for (let r = 0; r < size; r++) {
    const row = Array.from({ length: size }, (_, c) => r * size + c);
    if (all(row)) result.push(row);
  }
  for (let c = 0; c < size; c++) {
    const col = Array.from({ length: size }, (_, r) => r * size + c);
    if (all(col)) result.push(col);
  }
  const d1 = Array.from({ length: size }, (_, i) => i * size + i);
  const d2 = Array.from({ length: size }, (_, i) => i * size + (size - 1 - i));
  if (all(d1)) result.push(d1);
  if (all(d2)) result.push(d2);
  return result;
}

/** Zufällige Anordnung, die nicht schon gelöst ist. */
function puzzleState(size) {
  const solved = Array.from({ length: size * size }, (_, i) => i);
  let state = shuffle(solved);
  while (state.every((v, i) => v === i)) state = shuffle(solved);
  return state;
}

function playroomRouter(pool) {
  const router = express.Router();
  router.use(['/bingo', '/wheel', '/pet', '/puzzle'], requireAuth, requireCouple(pool), (req, res, next) => {
    res.locals.nav = 'activities';
    next();
  });

  // ======================= Bingo =======================
  router.get('/bingo', async (req, res, next) => {
    try {
      const archived = req.query.archived === '1';
      const { rows: boards } = await pool.query(
        `SELECT id, title, size, cardinality(marked) AS marked_count, created_at, archived_at
           FROM bingo_boards WHERE couple_id = $1 AND (archived_at IS NOT NULL) = $2 ORDER BY created_at DESC`,
        [req.couple.id, archived],
      );
      const { rows: templates } = await pool.query(
        `SELECT t.id, t.title, t.cells, t.created_by, u.display_name AS author
           FROM bingo_templates t JOIN users u ON u.id = t.created_by WHERE t.couple_id = $1 ORDER BY t.created_at DESC`,
        [req.couple.id],
      );
      res.render('activities/bingo', { title: 'Paar-Bingo', boards, templates, builtIn: BINGO_TEMPLATES, archived });
    } catch (err) {
      next(err);
    }
  });

  router.post('/bingo/templates', async (req, res, next) => {
    try {
      const title = String(req.body.title || '').trim().slice(0, 80);
      const cells = [...new Set(lines(req.body.cells, 80))].slice(0, 40);
      if (!title) req.flash('error', 'Bitte gib der Vorlage einen Namen.');
      else if (cells.length < 9) req.flash('error', 'Eine Vorlage braucht mindestens 9 Felder (eins pro Zeile).');
      else {
        await pool.query('INSERT INTO bingo_templates (couple_id, created_by, title, cells) VALUES ($1, $2, $3, $4)',
          [req.couple.id, req.user.id, title, cells]);
        req.flash('success', 'Vorlage gespeichert.');
      }
      res.redirect('/bingo#templates');
    } catch (err) {
      next(err);
    }
  });

  router.post('/bingo/templates/:id/delete', async (req, res, next) => {
    try {
      if (isId(req.params.id)) await pool.query('DELETE FROM bingo_templates WHERE id = $1 AND couple_id = $2', [req.params.id, req.couple.id]);
      res.redirect('/bingo#templates');
    } catch (err) {
      next(err);
    }
  });

  router.post('/bingo/boards', async (req, res, next) => {
    try {
      const source = String(req.body.template || '');
      let template = null;
      if (source.startsWith('b:')) template = BINGO_TEMPLATES.find((t) => t.key === source.slice(2));
      else if (source.startsWith('c:') && isId(source.slice(2))) {
        const { rows } = await pool.query('SELECT title, cells FROM bingo_templates WHERE id = $1 AND couple_id = $2', [source.slice(2), req.couple.id]);
        template = rows[0];
      }
      if (!template) return res.redirect('/bingo');
      const wanted = [3, 4, 5].includes(Number(req.body.size)) ? Number(req.body.size) : 4;
      const size = Math.min(wanted, Math.floor(Math.sqrt(template.cells.length)));
      const cells = shuffle(template.cells).slice(0, size * size);
      const { rows } = await pool.query(
        'INSERT INTO bingo_boards (couple_id, created_by, title, size, cells) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [req.couple.id, req.user.id, template.title, size, cells],
      );
      live.sync(req.couple.id, '/bingo', req.user.id);
      await notifyPartner(pool, req.user, { kind: 'activity', title: `Neues Bingo: ${template.title}`, url: `/bingo/${rows[0].id}` });
      res.redirect(`/bingo/${rows[0].id}`);
    } catch (err) {
      next(err);
    }
  });

  const loadBoard = async (req) => {
    if (!isId(req.params.id)) return null;
    const { rows } = await pool.query('SELECT * FROM bingo_boards WHERE id = $1 AND couple_id = $2', [req.params.id, req.couple.id]);
    return rows[0] || null;
  };

  router.get('/bingo/:id', async (req, res, next) => {
    try {
      const board = await loadBoard(req);
      if (!board) return next();
      const done = bingoLines(board.size, board.marked);
      res.render('activities/bingo-board', {
        title: board.title, board, lineCells: new Set(done.flat()), lineCount: done.length,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/bingo/:id/toggle', async (req, res, next) => {
    try {
      const board = await loadBoard(req);
      const cell = Number(req.body.cell);
      if (!board || !Number.isInteger(cell) || cell < 0 || cell >= board.size * board.size) return next();
      await pool.query(
        `UPDATE bingo_boards SET updated_at = now(),
                marked = CASE WHEN $2::smallint = ANY(marked) THEN array_remove(marked, $2::smallint) ELSE marked || $2::smallint END
          WHERE id = $1`,
        [board.id, cell],
      );
      live.sync(req.couple.id, `/bingo/${board.id}`, req.user.id);
      if (req.get('x-live')) return res.status(204).end();
      res.redirect(`/bingo/${board.id}`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/bingo/:id/archive', async (req, res, next) => {
    try {
      const board = await loadBoard(req);
      if (!board) return next();
      await pool.query('UPDATE bingo_boards SET archived_at = CASE WHEN archived_at IS NULL THEN now() END WHERE id = $1', [board.id]);
      req.flash('success', board.archived_at ? 'Bingo wiederhergestellt.' : 'Bingo archiviert.');
      res.redirect('/bingo');
    } catch (err) {
      next(err);
    }
  });

  router.post('/bingo/:id/delete', async (req, res, next) => {
    try {
      const board = await loadBoard(req);
      if (!board) return next();
      await pool.query('DELETE FROM bingo_boards WHERE id = $1', [board.id]);
      req.flash('info', 'Bingo gelöscht.');
      res.redirect('/bingo');
    } catch (err) {
      next(err);
    }
  });

  // ======================= Entscheidungsrad =======================
  router.get('/wheel', async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        'SELECT id, title, options, last_result, updated_at FROM wheels WHERE couple_id = $1 ORDER BY updated_at DESC',
        [req.couple.id],
      );
      res.render('activities/wheels', { title: 'Entscheidungsrad', wheels: rows, presets: WHEEL_PRESETS });
    } catch (err) {
      next(err);
    }
  });

  async function wheelFromPreset(req, key) {
    if (key === 'dates') {
      const { rows } = await pool.query(
        `SELECT title FROM date_ideas WHERE couple_id = $1 AND (created_by = $2 OR visibility = 'shared')
            AND status = 'idea' AND archived_at IS NULL ORDER BY random() LIMIT 12`,
        [req.couple.id, req.user.id],
      );
      return { title: 'Welches Date machen wir?', options: rows.map((r) => r.title.slice(0, 60)) };
    }
    return WHEEL_PRESETS.find((p) => p.key === key) || null;
  }

  router.post('/wheel', async (req, res, next) => {
    try {
      let title = String(req.body.title || '').trim().slice(0, 80);
      let options = [...new Set(lines(req.body.options, 60))].slice(0, 16);
      if (req.body.preset) {
        const preset = await wheelFromPreset(req, String(req.body.preset));
        if (preset) ({ title, options } = preset);
      }
      if (!title) { req.flash('error', 'Bitte gib dem Rad einen Namen.'); return res.redirect('/wheel'); }
      if (options.length < 2) {
        req.flash('error', req.body.preset === 'dates'
          ? 'Ihr braucht mindestens zwei Date-Ideen im Planer.' : 'Ein Rad braucht mindestens zwei Optionen (eine pro Zeile).');
        return res.redirect('/wheel');
      }
      const { rows } = await pool.query(
        'INSERT INTO wheels (couple_id, created_by, title, options) VALUES ($1, $2, $3, $4) RETURNING id',
        [req.couple.id, req.user.id, title, options],
      );
      live.sync(req.couple.id, '/wheel', req.user.id);
      res.redirect(`/wheel/${rows[0].id}`);
    } catch (err) {
      next(err);
    }
  });

  const loadWheel = async (req) => {
    if (!isId(req.params.id)) return null;
    const { rows } = await pool.query('SELECT * FROM wheels WHERE id = $1 AND couple_id = $2', [req.params.id, req.couple.id]);
    return rows[0] || null;
  };

  router.get('/wheel/:id', async (req, res, next) => {
    try {
      const wheel = await loadWheel(req);
      if (!wheel) return next();
      res.render('activities/wheel', { title: wheel.title, wheel, editing: req.query.edit === '1' });
    } catch (err) {
      next(err);
    }
  });

  router.post('/wheel/:id/spin', async (req, res, next) => {
    try {
      const wheel = await loadWheel(req);
      if (!wheel) return next();
      const index = randomInt(wheel.options.length);
      await pool.query('UPDATE wheels SET last_result = $2, updated_at = now() WHERE id = $1', [wheel.id, wheel.options[index]]);
      live.sync(req.couple.id, `/wheel/${wheel.id}`, req.user.id);
      if (req.get('x-live')) return res.json({ index, result: wheel.options[index] });
      req.flash('success', `Das Rad sagt: ${wheel.options[index]}`);
      res.redirect(`/wheel/${wheel.id}`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/wheel/:id', async (req, res, next) => {
    try {
      const wheel = await loadWheel(req);
      if (!wheel) return next();
      const title = String(req.body.title || '').trim().slice(0, 80);
      const options = [...new Set(lines(req.body.options, 60))].slice(0, 16);
      if (!title || options.length < 2) {
        req.flash('error', 'Name und mindestens zwei Optionen, bitte.');
        return res.redirect(`/wheel/${wheel.id}?edit=1`);
      }
      await pool.query('UPDATE wheels SET title = $2, options = $3, updated_at = now() WHERE id = $1', [wheel.id, title, options]);
      live.sync(req.couple.id, `/wheel/${wheel.id}`, req.user.id);
      req.flash('success', 'Rad gespeichert.');
      res.redirect(`/wheel/${wheel.id}`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/wheel/:id/delete', async (req, res, next) => {
    try {
      const wheel = await loadWheel(req);
      if (!wheel) return next();
      await pool.query('DELETE FROM wheels WHERE id = $1', [wheel.id]);
      live.sync(req.couple.id, '/wheel', req.user.id);
      req.flash('info', 'Rad gelöscht.');
      res.redirect('/wheel');
    } catch (err) {
      next(err);
    }
  });

  // ======================= Haustier =======================
  const valid = (list, v, fallback) => (list.some((x) => x.value === v) ? v : fallback);

  router.get('/pet', async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT p.*, u.display_name AS updated_by_name FROM pets p LEFT JOIN users u ON u.id = p.updated_by WHERE p.couple_id = $1`,
        [req.couple.id],
      );
      const { rows: notes } = await pool.query(
        `SELECT n.id, n.body, n.created_at, n.author_id, u.display_name AS author
           FROM pet_notes n JOIN users u ON u.id = n.author_id WHERE n.couple_id = $1 ORDER BY n.created_at DESC LIMIT 50`,
        [req.couple.id],
      );
      const animation = valid(PET.animations, req.query.anim, 'idle');
      res.render('activities/pet', { title: 'Haustier', pet: rows[0] || null, notes, options: PET, animation });
    } catch (err) {
      next(err);
    }
  });

  router.post('/pet', async (req, res, next) => {
    try {
      const name = String(req.body.name || '').trim().slice(0, 40);
      if (!name) { req.flash('error', 'Wie soll euer Haustier heißen?'); return res.redirect('/pet'); }
      const values = [
        req.couple.id, name,
        valid(PET.species, req.body.species, 'cat'),
        valid(PET.colors, req.body.color, 'cream'),
        valid(PET.accessories, req.body.accessory, 'none'),
        valid(PET.backgrounds, req.body.background, 'meadow'),
        req.user.id,
      ];
      await pool.query(
        `INSERT INTO pets (couple_id, name, species, color, accessory, background, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (couple_id) DO UPDATE SET name = $2, species = $3, color = $4, accessory = $5, background = $6,
                                               updated_by = $7, updated_at = now()`,
        values,
      );
      live.sync(req.couple.id, '/pet', req.user.id);
      req.flash('success', 'Gespeichert ♥');
      res.redirect('/pet');
    } catch (err) {
      next(err);
    }
  });

  router.post('/pet/notes', async (req, res, next) => {
    try {
      const body = String(req.body.body || '').trim().slice(0, 500);
      if (body) {
        await pool.query('INSERT INTO pet_notes (couple_id, author_id, body) VALUES ($1, $2, $3)', [req.couple.id, req.user.id, body]);
        live.sync(req.couple.id, '/pet', req.user.id);
      }
      res.redirect('/pet#notes');
    } catch (err) {
      next(err);
    }
  });

  router.post('/pet/notes/:id/delete', async (req, res, next) => {
    try {
      if (isId(req.params.id)) {
        await pool.query('DELETE FROM pet_notes WHERE id = $1 AND couple_id = $2 AND author_id = $3', [req.params.id, req.couple.id, req.user.id]);
      }
      res.redirect('/pet#notes');
    } catch (err) {
      next(err);
    }
  });

  // ======================= Puzzle =======================
  router.get('/puzzle', async (req, res, next) => {
    try {
      const { rows: puzzles } = await pool.query(
        `SELECT z.id, z.title, z.motif, z.media_id, z.size, z.finished_at, z.created_at, z.archived_at, z.state
           FROM puzzles z WHERE z.couple_id = $1 AND z.archived_at IS NULL ORDER BY z.finished_at NULLS FIRST, z.created_at DESC`,
        [req.couple.id],
      );
      const { rows: photos } = await pool.query(
        `SELECT p.id, p.media_id FROM photos p
          WHERE p.couple_id = $1 AND p.visibility = 'shared' ORDER BY p.is_favorite DESC, p.taken_at DESC LIMIT 24`,
        [req.couple.id],
      );
      const progress = (z) => z.state.filter((v, i) => v === i).length;
      res.render('activities/puzzles', {
        title: 'Puzzle', puzzles: puzzles.map((z) => ({ ...z, placed: progress(z) })), photos, motifs: PUZZLE_MOTIFS,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/puzzle', async (req, res, next) => {
    try {
      const size = [3, 4, 5, 6].includes(Number(req.body.size)) ? Number(req.body.size) : 4;
      let motif = null;
      let mediaId = null;
      let title = '';
      const source = String(req.body.source || '');
      if (source.startsWith('photo:') && isId(source.slice(6))) {
        const { rows } = await pool.query(
          "SELECT media_id, caption FROM photos WHERE id = $1 AND couple_id = $2 AND visibility = 'shared'",
          [source.slice(6), req.couple.id],
        );
        if (rows[0]) { mediaId = rows[0].media_id; title = rows[0].caption || 'Unser Foto'; }
      } else {
        const m = PUZZLE_MOTIFS.find((x) => `motif:${x.value}` === source);
        if (m) { motif = m.value; title = m.label; }
      }
      if (!motif && !mediaId) { req.flash('error', 'Bitte wähle ein Motiv oder Foto.'); return res.redirect('/puzzle'); }
      const { rows } = await pool.query(
        `INSERT INTO puzzles (couple_id, created_by, title, motif, media_id, size, state)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [req.couple.id, req.user.id, title.slice(0, 80), motif, mediaId, size, puzzleState(size)],
      );
      live.sync(req.couple.id, '/puzzle', req.user.id);
      await notifyPartner(pool, req.user, { kind: 'activity', title: `${req.user.display_name} hat ein Puzzle angefangen`, url: `/puzzle/${rows[0].id}` });
      res.redirect(`/puzzle/${rows[0].id}`);
    } catch (err) {
      next(err);
    }
  });

  const loadPuzzle = async (req) => {
    if (!isId(req.params.id)) return null;
    const { rows } = await pool.query(
      `SELECT z.*, m.width, m.height FROM puzzles z LEFT JOIN media m ON m.id = z.media_id
        WHERE z.id = $1 AND z.couple_id = $2`,
      [req.params.id, req.couple.id],
    );
    return rows[0] || null;
  };

  router.get('/puzzle/:id', async (req, res, next) => {
    try {
      const puzzle = await loadPuzzle(req);
      if (!puzzle) return next();
      const image = puzzle.media_id ? `/media/${puzzle.media_id}/1600` : `/puzzles/${puzzle.motif}.svg`;
      const ratio = puzzle.media_id && puzzle.width && puzzle.height ? `${puzzle.width} / ${puzzle.height}` : '1 / 1';
      res.render('activities/puzzle', {
        title: puzzle.title, puzzle, image, ratio, placed: puzzle.state.filter((v, i) => v === i).length,
        selected: Number.isInteger(Number(req.query.sel)) ? Number(req.query.sel) : null,
      });
    } catch (err) {
      next(err);
    }
  });

  // Zwei Teile tauschen. Ohne JavaScript: erst eines wählen (?sel=), dann das zweite.
  router.post('/puzzle/:id/swap', async (req, res, next) => {
    try {
      const puzzle = await loadPuzzle(req);
      if (!puzzle) return next();
      const n = puzzle.size * puzzle.size;
      const a = Number(req.body.a);
      const b = Number(req.body.b);
      const ok = (x) => Number.isInteger(x) && x >= 0 && x < n;
      if (!ok(a)) return res.redirect(`/puzzle/${puzzle.id}`);
      if (!ok(b)) return res.redirect(`/puzzle/${puzzle.id}?sel=${a}`);
      if (!puzzle.finished_at && a !== b) {
        // Atomar tauschen, damit gleichzeitige Züge sich nicht überschreiben
        await pool.query(
          `UPDATE puzzles SET state[$2 + 1] = state[$3 + 1], state[$3 + 1] = state[$2 + 1], updated_at = now() WHERE id = $1`,
          [puzzle.id, a, b],
        );
        const { rows } = await pool.query(
          `UPDATE puzzles SET finished_at = now()
            WHERE id = $1 AND finished_at IS NULL
              AND NOT EXISTS (SELECT 1 FROM unnest(state) WITH ORDINALITY AS s(v, i) WHERE s.v <> s.i - 1)
            RETURNING id`,
          [puzzle.id],
        );
        live.sync(req.couple.id, `/puzzle/${puzzle.id}`, req.user.id);
        if (rows[0]) {
          await notifyPartner(pool, req.user, { kind: 'activity', title: `Puzzle „${puzzle.title}“ ist fertig 🧩`, url: `/puzzle/${puzzle.id}` });
        }
      }
      if (req.get('x-live')) return res.status(204).end();
      res.redirect(`/puzzle/${puzzle.id}`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/puzzle/:id/shuffle', async (req, res, next) => {
    try {
      const puzzle = await loadPuzzle(req);
      if (!puzzle) return next();
      await pool.query('UPDATE puzzles SET state = $2, finished_at = NULL, updated_at = now() WHERE id = $1', [puzzle.id, puzzleState(puzzle.size)]);
      live.sync(req.couple.id, `/puzzle/${puzzle.id}`, req.user.id);
      res.redirect(`/puzzle/${puzzle.id}`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/puzzle/:id/delete', async (req, res, next) => {
    try {
      const puzzle = await loadPuzzle(req);
      if (!puzzle) return next();
      await pool.query('DELETE FROM puzzles WHERE id = $1', [puzzle.id]);
      live.sync(req.couple.id, '/puzzle', req.user.id);
      req.flash('info', 'Puzzle gelöscht.');
      res.redirect('/puzzle');
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { bingoLines, playroomRouter, puzzleState };
