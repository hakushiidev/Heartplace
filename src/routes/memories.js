'use strict';

const express = require('express');
const { allowMultipart, requireAuth, verifyCsrf } = require('../middleware');
const { requireCouple } = require('../couple');
const media = require('../media');
const time = require('../time');
const { CATEGORIES } = require('../resources/definitions');

const VISIBLE = (a) => `${a}.couple_id = $1 AND (${a}.created_by = $2 OR ${a}.visibility = 'shared')`;
const MAX_IMAGES = 10;

/** Erstes Bild je Erinnerung. */
async function firstImages(pool, ids) {
  if (!ids.length) return new Map();
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (item_id) item_id, media_id FROM attachments
      WHERE resource = 'memories' AND item_id = ANY($1::bigint[]) ORDER BY item_id, position, id`,
    [ids],
  );
  return new Map(rows.map((r) => [String(r.item_id), r.media_id]));
}

function memoriesRouter(pool, { uploadDir }) {
  const router = express.Router();
  allowMultipart(/^\/capsules$/);
  router.use(['/timeline', '/on-this-day', '/capsules'], requireAuth, requireCouple(pool));

  // ---------- Timeline ----------
  router.get('/timeline', async (req, res, next) => {
    try {
      const params = [req.couple.id, req.user.id];
      const where = [VISIBLE('m')];
      const filters = {};
      if (CATEGORIES.memories.some((c) => c.value === req.query.category)) {
        params.push(req.query.category);
        where.push(`m.category = $${params.length}`);
        filters.category = req.query.category;
      }
      for (const [key, op] of [['from', '>='], ['to', '<=']]) {
        if (time.isDate(String(req.query[key] || ''))) {
          params.push(req.query[key]);
          where.push(`m.happened_on ${op} $${params.length}`);
          filters[key] = req.query[key];
        }
      }
      if (req.query.highlights === '1') {
        where.push('m.is_highlight');
        filters.highlights = '1';
      }
      const order = req.query.order === 'asc' ? 'asc' : 'desc';
      if (order === 'asc') filters.order = 'asc';

      const { rows: years } = await pool.query(
        `SELECT DISTINCT extract(year FROM m.happened_on)::int AS y FROM memories m WHERE ${where.join(' AND ')} ORDER BY y DESC`,
        params,
      );
      // Ohne Zeitraum-Filter: ein Jahr pro Seite (bei vielen Einträgen übersichtlicher)
      let year = null;
      if (!filters.from && !filters.to && years.length > 1) {
        year = years.some((r) => String(r.y) === req.query.year) ? Number(req.query.year) : years[0].y;
        params.push(year);
        where.push(`extract(year FROM m.happened_on) = $${params.length}`);
      }

      const { rows: items } = await pool.query(
        `SELECT m.id, m.title, m.description, m.happened_on, m.happened_time, m.location, m.category, m.is_highlight,
                m.is_favorite, m.visibility
           FROM memories m WHERE ${where.join(' AND ')}
          ORDER BY m.happened_on ${order}, m.happened_time ${order} NULLS LAST, m.id ${order}
          LIMIT 1000`,
        params,
      );
      const thumbs = await firstImages(pool, items.map((i) => i.id));

      // Nach Monaten gruppieren
      const groups = [];
      for (const item of items) {
        const key = item.happened_on.slice(0, 7);
        if (!groups.length || groups.at(-1).key !== key) groups.push({ key, label: time.monthLabel(item.happened_on), items: [] });
        groups.at(-1).items.push(item);
      }
      res.render('memories/timeline', {
        title: 'Timeline', groups, thumbs, filters, years: years.map((r) => r.y), year, categories: CATEGORIES.memories,
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------- An diesem Tag ----------
  router.get('/on-this-day', async (req, res, next) => {
    try {
      const today = time.today();
      const date = time.isDate(String(req.query.date || '')) ? req.query.date : today;
      const md = date.slice(5);
      const year = Number(date.slice(0, 4));
      const [{ rows: memories }, { rows: photos }] = await Promise.all([
        pool.query(
          `SELECT m.id, m.title, m.description, m.happened_on, m.location, m.is_highlight
             FROM memories m WHERE ${VISIBLE('m')} AND to_char(m.happened_on, 'MM-DD') = $3
              AND extract(year FROM m.happened_on) < $4
            ORDER BY m.happened_on DESC`,
          [req.couple.id, req.user.id, md, year],
        ),
        pool.query(
          `SELECT p.id, p.media_id, p.caption, (p.taken_at AT TIME ZONE $5)::date::text AS day
             FROM photos p WHERE ${VISIBLE('p')} AND to_char(p.taken_at AT TIME ZONE $5, 'MM-DD') = $3
              AND extract(year FROM p.taken_at AT TIME ZONE $5) < $4
            ORDER BY p.taken_at DESC LIMIT 200`,
          [req.couple.id, req.user.id, md, year, time.TZ],
        ),
      ]);
      const thumbs = await firstImages(pool, memories.map((m) => m.id));
      const byYear = new Map();
      const bucket = (y) => {
        if (!byYear.has(y)) byYear.set(y, { year: y, ago: year - y, memories: [], photos: [] });
        return byYear.get(y);
      };
      for (const m of memories) bucket(Number(m.happened_on.slice(0, 4))).memories.push(m);
      for (const p of photos) bucket(Number(p.day.slice(0, 4))).photos.push(p);
      res.render('memories/on-this-day', {
        title: 'An diesem Tag',
        date,
        isToday: date === today,
        prevDay: time.addDays(date, -1),
        nextDay: time.addDays(date, 1),
        years: [...byYear.values()].sort((a, b) => b.year - a.year),
        thumbs,
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------- Zeitkapseln ----------
  // Sichtbar für die erstellende Person und die Empfänger (NULL = beide).
  const CAPSULE_VISIBLE = 'c.couple_id = $1 AND (c.created_by = $2 OR c.recipient_id IS NULL OR c.recipient_id = $2)';

  async function loadCapsule(req, id) {
    if (!/^\d+$/.test(String(id))) return null;
    const { rows } = await pool.query(
      `SELECT c.*, u.display_name AS creator_name FROM time_capsules c JOIN users u ON u.id = c.created_by
        WHERE c.id = $3 AND ${CAPSULE_VISIBLE}`,
      [req.couple.id, req.user.id, id],
    );
    return rows[0] || null;
  }

  function recipientOptions(res) {
    const partner = res.locals.partner;
    return [
      { value: 'both', label: 'Für uns beide' },
      ...(partner ? [{ value: 'partner', label: `Für ${partner.display_name}` }] : []),
      { value: 'me', label: 'Für mich selbst' },
    ];
  }

  router.get('/capsules', async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT c.id, c.title, c.open_on, c.created_by, c.recipient_id, c.created_at, u.display_name AS creator_name,
                (SELECT count(*)::int FROM attachments a WHERE a.resource = 'capsules' AND a.item_id = c.id) AS image_count
           FROM time_capsules c JOIN users u ON u.id = c.created_by
          WHERE ${CAPSULE_VISIBLE} ORDER BY c.open_on`,
        [req.couple.id, req.user.id],
      );
      const today = time.today();
      const sealed = rows.filter((c) => c.open_on > today).map((c) => ({ ...c, days: time.diffDays(today, c.open_on) }));
      const opened = rows.filter((c) => c.open_on <= today).reverse();
      res.render('memories/capsules', { title: 'Zeitkapseln', sealed, opened });
    } catch (err) {
      next(err);
    }
  });

  function capsuleForm(res, status, { values, errors = {} }) {
    res.status(status).render('memories/capsule-form', {
      title: 'Neue Zeitkapsel', values, errors, recipients: recipientOptions(res), minDate: time.addDays(time.today(), 1),
    });
  }

  router.get('/capsules/new', (req, res) => {
    capsuleForm(res, 200, { values: { title: '', message: '', open_on: time.addMonths(time.today(), 12), recipient: 'both' } });
  });

  router.post('/capsules', media.imageUpload([{ name: 'images', maxCount: MAX_IMAGES }]), verifyCsrf, async (req, res, next) => {
    const values = {
      title: String(req.body.title || '').trim(),
      message: String(req.body.message || '').trim().replace(/\r\n/g, '\n'),
      open_on: String(req.body.open_on || ''),
      recipient: ['both', 'partner', 'me'].includes(req.body.recipient) ? req.body.recipient : 'both',
    };
    const errors = {};
    if (!values.title) errors.title = 'Bitte gib der Zeitkapsel einen Titel.';
    else if (values.title.length > 120) errors.title = 'Höchstens 120 Zeichen.';
    if (!values.message && media.filesOf(req, 'images').length === 0) errors.message = 'Schreib eine Nachricht oder füge Bilder hinzu.';
    else if (values.message.length > 20000) errors.message = 'Höchstens 20 000 Zeichen.';
    if (!time.isDate(values.open_on)) errors.open_on = 'Bitte wähle ein Datum.';
    else if (values.open_on <= time.today()) errors.open_on = 'Das Öffnungsdatum muss in der Zukunft liegen.';
    if (req.uploadError) errors._form = req.uploadError;
    if (values.recipient === 'partner' && !res.locals.partner) values.recipient = 'both';
    if (Object.keys(errors).length) return capsuleForm(res, 400, { values, errors });

    const stored = [];
    try {
      try {
        for (const file of media.filesOf(req, 'images')) {
          // Bilder bleiben privat; nach dem Öffnen gibt findAccessibleMedia sie frei
          stored.push(await media.storeImage(pool, uploadDir, {
            input: file.path, ownerId: req.user.id, purpose: 'capsule', sizes: [400, 1600], visibility: 'private',
          }));
        }
      } catch (err) {
        await media.deleteMediaByIds(pool, uploadDir, stored);
        if (!(err instanceof media.MediaError)) throw err;
        return capsuleForm(res, 400, { values, errors: { _form: err.message } });
      }
      const recipientId = values.recipient === 'both' ? null
        : values.recipient === 'me' ? req.user.id : res.locals.partner.id;
      const { rows } = await pool.query(
        `INSERT INTO time_capsules (couple_id, created_by, recipient_id, title, message, open_on)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [req.couple.id, req.user.id, recipientId, values.title, values.message, values.open_on],
      );
      for (const [i, mediaId] of stored.entries()) {
        await pool.query(
          "INSERT INTO attachments (couple_id, resource, item_id, media_id, position) VALUES ($1, 'capsules', $2, $3, $4)",
          [req.couple.id, rows[0].id, mediaId, i],
        );
      }
      req.flash('success', `Zeitkapsel versiegelt. Sie öffnet sich am ${time.formatDate(values.open_on)}.`);
      res.redirect('/capsules');
    } catch (err) {
      next(err);
    }
  });

  router.get('/capsules/:id', async (req, res, next) => {
    try {
      const capsule = await loadCapsule(req, req.params.id);
      if (!capsule) return next();
      const today = time.today();
      const open = capsule.open_on <= today;
      const { rows: images } = open
        ? await pool.query(
          "SELECT media_id FROM attachments WHERE resource = 'capsules' AND item_id = $1 ORDER BY position, id",
          [capsule.id],
        )
        : { rows: [] };
      res.render('memories/capsule', {
        title: capsule.title,
        capsule,
        open,
        days: time.diffDays(today, capsule.open_on),
        images: images.map((r) => r.media_id),
        own: String(capsule.created_by) === String(req.user.id),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/capsules/:id/delete', async (req, res, next) => {
    try {
      const capsule = await loadCapsule(req, req.params.id);
      if (!capsule || String(capsule.created_by) !== String(req.user.id)) return next();
      const { rows } = await pool.query(
        "DELETE FROM attachments WHERE resource = 'capsules' AND item_id = $1 RETURNING media_id",
        [capsule.id],
      );
      await pool.query('DELETE FROM time_capsules WHERE id = $1', [capsule.id]);
      await media.deleteMediaByIds(pool, uploadDir, rows.map((r) => r.media_id));
      req.flash('info', 'Zeitkapsel gelöscht.');
      res.redirect('/capsules');
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { memoriesRouter };
