'use strict';

const express = require('express');
const { allowMultipart, requireAuth, safeReturnTo, verifyCsrf } = require('../middleware');
const { coupleMembers, requireCouple } = require('../couple');
const media = require('../media');
const time = require('../time');
const { normalizeVisibility, VISIBILITY_LABELS } = require('../visibility');
const fields = require('./fields');
const { commentRoutes, deleteComments, loadComments } = require('../comments');
const live = require('../live');
const { notifyPartner } = require('../notify');

const IMAGE_SIZES = [400, 1600];
const MAX_IMAGES = 20;

// Sortierung der Listen (zusätzlich zur Standardreihenfolge des Bereichs)
const SORTS = [
  { value: 'new', label: 'Neueste zuerst', order: 't.created_at DESC' },
  { value: 'old', label: 'Älteste zuerst', order: 't.created_at ASC' },
  { value: 'title', label: 'Titel A–Z', order: 'lower(t.title), t.id' },
  { value: 'updated', label: 'Zuletzt geändert', order: 't.updated_at DESC' },
];

/**
 * Erzeugt alle Routen für einen Listenbereich (siehe definitions.js):
 * Liste mit Filtern, Detailseite, Anlegen, Bearbeiten (mit Konfliktprüfung),
 * Löschen, Favorit, Status, Überraschung freigeben, Bilder, Zufall.
 */
function resourceRouter(pool, def, { uploadDir, extras = {} }) {
  const router = express.Router();
  const base = def.path;
  const T = def.table;
  const colFields = fields.columnFields(def);
  const imageField = def.fields.find((f) => f.type === 'image');
  const imagesField = def.fields.find((f) => f.type === 'images');
  const tagsField = def.fields.find((f) => f.type === 'tags');
  const searchCols = def.fields.filter((f) => f.type === 'text' || f.type === 'textarea').map((f) => f.name);
  const changed = (req) => live.sync(req.couple.id, base, req.user.id);

  allowMultipart(new RegExp(`^${base.replace(/\//g, '\\/')}(\\/\\d+)?$`));
  const upload = imageField || imagesField
    ? media.imageUpload([{ name: 'image_upload', maxCount: 1 }, { name: 'images', maxCount: MAX_IMAGES }])
    : (req, res, next) => next();

  router.use(base, requireAuth, requireCouple(pool), (req, res, next) => {
    res.locals.def = def;
    res.locals.nav = def.section;
    res.locals.fieldsHelper = fields;
    res.locals.visibilityLabels = VISIBILITY_LABELS;
    req.ctx = { members: coupleMembers(req, res) };
    res.locals.ctx = req.ctx;
    res.locals.sorts = SORTS;
    if (def.fields.some((f) => f.mapPicker)) res.locals.map = true; // Leaflet laden
    next();
  });

  // Sichtbar: eigenes Paar und (eigener Inhalt oder geteilt)
  const visibleWhere = def.visibility
    ? `t.couple_id = $1 AND (t.created_by = $2 OR t.visibility = 'shared')`
    : 't.couple_id = $1 AND $2::bigint IS NOT NULL';

  async function loadItem(req, id) {
    if (!/^\d+$/.test(String(id))) return null;
    const { rows } = await pool.query(
      `SELECT t.*, t.updated_at::text AS version, u.display_name AS creator_name
         FROM ${T} t JOIN users u ON u.id = t.created_by
        WHERE t.id = $3 AND ${visibleWhere}`,
      [req.couple.id, req.user.id, id],
    );
    const item = rows[0] || null;
    if (item && tagsField) item[tagsField.name] = (await loadTags([item.id])).get(String(item.id)) || [];
    return item;
  }

  async function loadTags(ids) {
    const map = new Map();
    if (!tagsField || ids.length === 0) return map;
    const { rows } = await pool.query(
      'SELECT item_id, tag FROM item_tags WHERE resource = $1 AND item_id = ANY($2::bigint[]) ORDER BY tag',
      [def.key, ids],
    );
    for (const r of rows) {
      const key = String(r.item_id);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(r.tag);
    }
    return map;
  }

  async function saveTags(coupleId, itemId, tags) {
    if (!tagsField) return;
    await pool.query('DELETE FROM item_tags WHERE resource = $1 AND item_id = $2', [def.key, itemId]);
    for (const tag of tags || []) {
      await pool.query(
        'INSERT INTO item_tags (couple_id, resource, item_id, tag) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
        [coupleId, def.key, itemId, tag],
      );
    }
  }

  async function loadAttachments(ids) {
    if (!imagesField || ids.length === 0) return new Map();
    const { rows } = await pool.query(
      `SELECT item_id, media_id FROM attachments
        WHERE resource = $1 AND item_id = ANY($2::bigint[]) ORDER BY item_id, position, id`,
      [def.key, ids],
    );
    const map = new Map();
    for (const r of rows) {
      const key = String(r.item_id);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(r.media_id);
    }
    return map;
  }

  /** Bilder speichern; bei ungültigen Bildern alles Gespeicherte wieder löschen. */
  async function storeUploads(req, visibility) {
    const stored = { image: null, images: [] };
    try {
      const single = imageField ? media.filesOf(req, 'image_upload')[0] : null;
      if (single) {
        stored.image = await media.storeImage(pool, uploadDir, {
          input: single.path, ownerId: req.user.id, purpose: def.key, sizes: IMAGE_SIZES, visibility,
        });
      }
      for (const file of imagesField ? media.filesOf(req, 'images') : []) {
        stored.images.push(await media.storeImage(pool, uploadDir, {
          input: file.path, ownerId: req.user.id, purpose: def.key, sizes: IMAGE_SIZES, visibility,
        }));
      }
      return stored;
    } catch (err) {
      await media.deleteMediaByIds(pool, uploadDir, [stored.image, ...stored.images]);
      throw err;
    }
  }

  async function addAttachments(coupleId, itemId, mediaIds) {
    if (mediaIds.length === 0) return;
    const { rows } = await pool.query(
      'SELECT COALESCE(max(position), -1) AS p FROM attachments WHERE resource = $1 AND item_id = $2',
      [def.key, itemId],
    );
    let pos = rows[0].p + 1;
    for (const mediaId of mediaIds) {
      await pool.query(
        'INSERT INTO attachments (couple_id, resource, item_id, media_id, position) VALUES ($1, $2, $3, $4, $5)',
        [coupleId, def.key, itemId, mediaId, pos++],
      );
    }
  }

  function defaults(req, res) {
    const values = {};
    for (const f of def.fields) {
      if (f.defaultToday) values[f.name] = time.today();
      if (f.defaultPartner && res.locals.partner) values[f.name] = String(res.locals.partner.id);
      if (f.statusField) values[f.name] = def.status.options[0].value;
      if (f.type === 'priority') values[f.name] = '2';
      if (f.fallback) values[f.name] = f.fallback;
      if (f.name in req.query && f.type === 'date' && time.isDate(String(req.query[f.name]))) values[f.name] = req.query[f.name];
    }
    return values;
  }

  function renderForm(res, status, { item = null, values, errors = {}, visibility, notice = null, version = null }) {
    res.status(status).render('resource/form', {
      title: item ? `${def.singular} bearbeiten` : def.newLabel,
      item,
      values,
      errors,
      visibility: visibility || def.defaultVisibility || 'shared',
      notice,
      version,
    });
  }

  function backTo(req, fallback) {
    const back = safeReturnTo(req.body?.back || req.query.back);
    return back === '/' ? fallback : back;
  }

  // ---------- Liste ----------
  router.get(base, async (req, res, next) => {
    try {
      const params = [req.couple.id, req.user.id];
      const where = [visibleWhere, 't.archived_at IS NULL'];
      const filters = {};

      const q = String(req.query.q || '').trim().slice(0, 100);
      if (q && searchCols.length) {
        params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
        where.push(`(${searchCols.map((c) => `t.${c} ILIKE $${params.length}`).join(' OR ')})`);
        filters.q = q;
      }
      if (def.favorite && req.query.favorite === '1') {
        where.push('t.is_favorite');
        filters.favorite = '1';
      }
      for (const f of def.fields.filter((x) => x.filter)) {
        const v = String(req.query[f.name] || '');
        if (v && fields.optionsFor(f, req.ctx).some((o) => o.value === v)) {
          params.push(f.type === 'priority' ? Number(v) : v);
          where.push(`t.${f.name} = $${params.length}`);
          filters[f.name] = v;
        }
      }
      const tag = String(req.query.tag || '').trim().toLowerCase().slice(0, 30);
      if (tagsField && tag) {
        params.push(def.key, tag);
        where.push(`EXISTS (SELECT 1 FROM item_tags it WHERE it.resource = $${params.length - 1} AND it.item_id = t.id AND it.tag = $${params.length})`);
        filters.tag = tag;
      }
      const sort = SORTS.find((x) => x.value === req.query.sort);
      if (sort) filters.sort = sort.value;

      let view = 'active';
      if (def.archive && !filters.status) {
        view = req.query.view === 'archive' ? 'archive' : 'active';
        params.push(def.archive.status);
        where.push(`t.status ${view === 'archive' ? '=' : '<>'} $${params.length}`);
      }

      const { rows: items } = await pool.query(
        `SELECT t.*, t.updated_at::text AS version, u.display_name AS creator_name
           FROM ${T} t JOIN users u ON u.id = t.created_by
          WHERE ${where.join(' AND ')}
          ORDER BY ${sort ? sort.order : def.order}
          LIMIT 500`,
        params,
      );
      const attachments = await loadAttachments(items.map((i) => i.id));
      const tagMap = await loadTags(items.map((i) => i.id));
      if (tagsField) for (const i of items) i[tagsField.name] = tagMap.get(String(i.id)) || [];
      const { rows: archived } = await pool.query(
        `SELECT count(*)::int AS n FROM ${T} t WHERE ${visibleWhere} AND t.archived_at IS NOT NULL`,
        [req.couple.id, req.user.id],
      );

      let progress = null;
      if (def.progress) {
        const { rows } = await pool.query(
          `SELECT count(*)::int AS total, count(*) FILTER (WHERE t.status = $3)::int AS done
             FROM ${T} t WHERE ${visibleWhere} AND t.archived_at IS NULL`,
          [req.couple.id, req.user.id, def.status.done],
        );
        progress = rows[0];
      }

      res.render(def.listView || 'resource/list', {
        title: def.title,
        items,
        attachments,
        filters,
        view,
        progress,
        query: req.query,
        archivedCount: archived[0].n,
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------- Zufall ----------
  if (def.random) {
    router.get(`${base}/random`, async (req, res, next) => {
      try {
        const { rows } = await pool.query(
          `SELECT t.id FROM ${T} t WHERE ${visibleWhere} AND t.archived_at IS NULL AND t.status = $3 ORDER BY random() LIMIT 1`,
          [req.couple.id, req.user.id, def.random.status],
        );
        if (!rows[0]) {
          req.flash('info', 'Es gibt noch keine Ideen, aus denen ich wählen könnte.');
          return res.redirect(base);
        }
        req.flash('success', 'Wie wäre es damit?');
        res.redirect(`${base}/${rows[0].id}`);
      } catch (err) {
        next(err);
      }
    });
  }

  // ---------- Neu ----------
  router.get(`${base}/new`, (req, res) => {
    renderForm(res, 200, { values: defaults(req, res) });
  });

  router.post(base, upload, verifyCsrf, async (req, res, next) => {
    const { values, errors } = fields.parseForm(def, req.body, req.ctx);
    const visibility = def.visibility ? normalizeVisibility(req.body.visibility, def.defaultVisibility) : null;
    if (req.uploadError) errors._form = req.uploadError;
    if (Object.keys(errors).length > 0) {
      return renderForm(res, 400, { values: fields.formValues(def, values), errors, visibility });
    }
    try {
      let stored;
      try {
        stored = await storeUploads(req, visibility === 'shared' || !visibility ? 'shared' : 'private');
      } catch (err) {
        if (!(err instanceof media.MediaError)) throw err;
        return renderForm(res, 400, { values: fields.formValues(def, values), errors: { _form: err.message }, visibility });
      }

      const cols = ['couple_id', 'created_by'];
      const vals = [req.couple.id, req.user.id];
      for (const f of colFields) {
        if (f.type === 'image') { cols.push(f.name); vals.push(stored.image); continue; }
        cols.push(f.name);
        vals.push(values[f.name]);
      }
      if (def.visibility) { cols.push('visibility'); vals.push(visibility); }
      if (def.trackEditor) { cols.push('updated_by'); vals.push(req.user.id); }
      if (def.status?.doneAt) {
        cols.push(def.status.doneAt);
        vals.push(values[def.status.field] === def.status.done ? new Date() : null);
      }
      const { rows } = await pool.query(
        `INSERT INTO ${T} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
        vals,
      );
      await addAttachments(req.couple.id, rows[0].id, stored.images);
      if (tagsField) await saveTags(req.couple.id, rows[0].id, values[tagsField.name]);
      changed(req);
      if (def.notify && (!def.visibility || visibility === 'shared')) {
        const titleField = def.fields[0].name;
        await notifyPartner(pool, req.user, {
          kind: def.notify,
          title: `${req.user.display_name}: ${def.notifyLabel || `Neu in ${def.title}`}`,
          body: String(values[titleField] || ''),
          url: `${base}/${rows[0].id}`,
        });
      }
      req.flash('success', `${def.singular} gespeichert.`);
      res.redirect(`${base}/${rows[0].id}`);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Detail ----------
  router.get(`${base}/:id`, async (req, res, next) => {
    try {
      const item = await loadItem(req, req.params.id);
      if (!item) return next();
      const images = (await loadAttachments([item.id])).get(String(item.id)) || [];
      const extra = extras.load ? await extras.load(pool, item, req) : {};
      const comments = def.comments ? await loadComments(pool, def.key, item.id) : null;
      res.render('resource/show', { title: item.title, item, images, extra, comments });
    } catch (err) {
      next(err);
    }
  });

  // ---------- Bearbeiten ----------
  router.get(`${base}/:id/edit`, async (req, res, next) => {
    try {
      const item = await loadItem(req, req.params.id);
      if (!item) return next();
      renderForm(res, 200, { item, values: fields.formValues(def, item), visibility: item.visibility, version: item.version });
    } catch (err) {
      next(err);
    }
  });

  router.post(`${base}/:id`, upload, verifyCsrf, async (req, res, next) => {
    try {
      const item = await loadItem(req, req.params.id);
      if (!item) return next();
      const { values, errors } = fields.parseForm(def, req.body, req.ctx);
      const ownItem = String(item.created_by) === String(req.user.id);
      // Nur die erstellende Person darf die Sichtbarkeit ändern
      const visibility = def.visibility && ownItem
        ? normalizeVisibility(req.body.visibility, item.visibility)
        : item.visibility;
      if (req.uploadError) errors._form = req.uploadError;
      if (Object.keys(errors).length > 0) {
        return renderForm(res, 400, {
          item, values: fields.formValues(def, values), errors, visibility, version: req.body.version,
        });
      }

      let stored;
      try {
        stored = await storeUploads(req, visibility === 'shared' || !visibility ? 'shared' : 'private');
      } catch (err) {
        if (!(err instanceof media.MediaError)) throw err;
        return renderForm(res, 400, {
          item, values: fields.formValues(def, values), errors: { _form: err.message }, visibility, version: req.body.version,
        });
      }

      const sets = [];
      const vals = [req.couple.id, req.user.id, item.id, String(req.body.version || '')];
      const oldImage = imageField ? item[imageField.name] : null;
      let removeOldImage = false;
      for (const f of colFields) {
        if (f.type === 'image') {
          if (stored.image) { vals.push(stored.image); sets.push(`${f.name} = $${vals.length}`); removeOldImage = !!oldImage; }
          else if (req.body[`${f.name}_remove`] === 'on') { sets.push(`${f.name} = NULL`); removeOldImage = !!oldImage; }
          continue;
        }
        vals.push(values[f.name]);
        sets.push(`${f.name} = $${vals.length}`);
      }
      if (def.visibility) { vals.push(visibility); sets.push(`visibility = $${vals.length}`); }
      if (def.trackEditor) sets.push('updated_by = $2');
      if (def.status?.doneAt) {
        const nowDone = values[def.status.field] === def.status.done;
        sets.push(`${def.status.doneAt} = ${nowDone ? `COALESCE(${def.status.doneAt}, now())` : 'NULL'}`);
      }
      sets.push('updated_at = now()');

      const result = await pool.query(
        `UPDATE ${T} t SET ${sets.join(', ')}
          WHERE t.id = $3 AND t.updated_at::text = $4 AND ${visibleWhere}`,
        vals,
      );
      if (result.rowCount === 0) {
        // Inzwischen von der anderen Person geändert
        await media.deleteMediaByIds(pool, uploadDir, [stored.image, ...stored.images]);
        const current = await loadItem(req, item.id);
        if (!current) return next();
        return renderForm(res, 409, {
          item: current,
          values: fields.formValues(def, values),
          visibility,
          version: current.version,
          notice: 'Dieser Eintrag wurde inzwischen von deiner Partnerin oder deinem Partner geändert. Prüfe deine Änderungen und speichere noch einmal, um sie zu übernehmen.',
        });
      }

      if (removeOldImage) await media.deleteMediaByIds(pool, uploadDir, [oldImage]);
      await addAttachments(req.couple.id, item.id, stored.images);
      if (tagsField) await saveTags(req.couple.id, item.id, values[tagsField.name]);
      if (def.visibility && visibility !== item.visibility) await syncMediaVisibility(item.id, visibility);
      changed(req);
      req.flash('success', 'Änderungen gespeichert.');
      res.redirect(`${base}/${item.id}`);
    } catch (err) {
      next(err);
    }
  });

  async function itemMediaIds(itemId) {
    const ids = [];
    if (imageField) {
      const { rows } = await pool.query(`SELECT ${imageField.name} AS m FROM ${T} WHERE id = $1`, [itemId]);
      if (rows[0]?.m) ids.push(rows[0].m);
    }
    if (imagesField) {
      const { rows } = await pool.query('SELECT media_id FROM attachments WHERE resource = $1 AND item_id = $2', [def.key, itemId]);
      ids.push(...rows.map((r) => r.media_id));
    }
    return ids;
  }

  async function syncMediaVisibility(itemId, visibility) {
    await media.setVisibility(pool, await itemMediaIds(itemId), visibility === 'shared' ? 'shared' : 'private');
  }

  // ---------- Löschen ----------
  router.post(`${base}/:id/delete`, async (req, res, next) => {
    try {
      const item = await loadItem(req, req.params.id);
      if (!item) return next();
      const mediaIds = await itemMediaIds(item.id);
      await pool.query(`DELETE FROM ${T} WHERE id = $1`, [item.id]);
      await pool.query('DELETE FROM attachments WHERE resource = $1 AND item_id = $2', [def.key, item.id]);
      await deleteComments(pool, def.key, item.id);
      await pool.query('DELETE FROM item_tags WHERE resource = $1 AND item_id = $2', [def.key, item.id]);
      await media.deleteMediaByIds(pool, uploadDir, mediaIds);
      changed(req);
      req.flash('info', `${def.singular} gelöscht.`);
      res.redirect(base);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Favorit ----------
  if (def.favorite) {
    router.post(`${base}/:id/favorite`, async (req, res, next) => {
      try {
        const item = await loadItem(req, req.params.id);
        if (!item) return next();
        await pool.query(`UPDATE ${T} SET is_favorite = NOT is_favorite WHERE id = $1`, [item.id]);
        changed(req);
        res.redirect(backTo(req, `${base}/${item.id}`));
      } catch (err) {
        next(err);
      }
    });
  }

  // ---------- Status ----------
  if (def.status) {
    router.post(`${base}/:id/status`, async (req, res, next) => {
      try {
        const item = await loadItem(req, req.params.id);
        if (!item) return next();
        const status = String(req.body.status || '');
        if (!def.status.options.some((o) => o.value === status)) return res.redirect(backTo(req, `${base}/${item.id}`));
        const doneAt = def.status.doneAt
          ? `, ${def.status.doneAt} = ${status === def.status.done ? `COALESCE(${def.status.doneAt}, now())` : 'NULL'}`
          : '';
        await pool.query(
          `UPDATE ${T} SET ${def.status.field} = $2${doneAt}, updated_at = now() WHERE id = $1`,
          [item.id, status],
        );
        changed(req);
        res.redirect(backTo(req, `${base}/${item.id}`));
      } catch (err) {
        next(err);
      }
    });
  }

  // ---------- Überraschung freigeben ----------
  if (def.visibility) {
    router.post(`${base}/:id/reveal`, async (req, res, next) => {
      try {
        const item = await loadItem(req, req.params.id);
        if (!item || String(item.created_by) !== String(req.user.id)) return next();
        await pool.query(`UPDATE ${T} SET visibility = 'shared', updated_at = now() WHERE id = $1`, [item.id]);
        await syncMediaVisibility(item.id, 'shared');
        req.flash('success', 'Freigegeben – jetzt seht ihr es beide.');
        res.redirect(`${base}/${item.id}`);
      } catch (err) {
        next(err);
      }
    });
  }

  // ---------- Einzelnes Bild entfernen ----------
  if (imagesField) {
    router.post(`${base}/:id/images/:mediaId/delete`, async (req, res, next) => {
      try {
        const item = await loadItem(req, req.params.id);
        if (!item) return next();
        const { rows } = await pool.query(
          'DELETE FROM attachments WHERE resource = $1 AND item_id = $2 AND media_id = $3 RETURNING media_id',
          [def.key, item.id, req.params.mediaId],
        );
        await media.deleteMediaByIds(pool, uploadDir, rows.map((r) => r.media_id));
        res.redirect(`${base}/${item.id}/edit`);
      } catch (err) {
        next(err);
      }
    });
  }

  // ---------- Archivieren / Wiederherstellen ----------
  router.post(`${base}/:id/archive`, async (req, res, next) => {
    try {
      const item = await loadItem(req, req.params.id);
      if (!item) return next();
      const archive = !item.archived_at;
      await pool.query(`UPDATE ${T} SET archived_at = ${archive ? 'now()' : 'NULL'} WHERE id = $1`, [item.id]);
      changed(req);
      req.flash('success', archive ? `${def.singular} archiviert. Du findest es im Archiv.` : `${def.singular} wiederhergestellt.`);
      res.redirect(backTo(req, archive ? base : `${base}/${item.id}`));
    } catch (err) {
      next(err);
    }
  });

  if (def.comments) commentRoutes(router, { pool, path: base, resource: def.key, loadItem });
  if (extras.routes) extras.routes(router, { pool, def, loadItem, uploadDir });

  return router;
}

module.exports = { resourceRouter };
