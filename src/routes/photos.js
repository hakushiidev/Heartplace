'use strict';

const express = require('express');
const { allowMultipart, requireAuth, verifyCsrf } = require('../middleware');
const { requireCouple } = require('../couple');
const media = require('../media');
const time = require('../time');
const { commentRoutes, deleteComments, loadComments } = require('../comments');
const { normalizeVisibility, VISIBILITY_LABELS } = require('../visibility');

const SIZES = [400, 1600];
const MAX_FILES = 20;
const PAGE = 60;

const PHOTO_CATEGORIES = [
  { value: 'alltag', label: 'Alltag' },
  { value: 'date', label: 'Date Nights' },
  { value: 'urlaub', label: 'Urlaub' },
  { value: 'feier', label: 'Feiern' },
  { value: 'familie', label: 'Familie & Freunde' },
  { value: 'natur', label: 'Natur' },
  { value: 'sonstiges', label: 'Sonstiges' },
];
const SORTS = {
  new: { label: 'Neueste zuerst', sql: 'p.taken_at DESC, p.id DESC' },
  old: { label: 'Älteste zuerst', sql: 'p.taken_at ASC, p.id ASC' },
  added: { label: 'Zuletzt hochgeladen', sql: 'p.created_at DESC, p.id DESC' },
};

const VISIBLE = (a) => `${a}.couple_id = $1 AND (${a}.created_by = $2 OR ${a}.visibility = 'shared')`;
const categoryOk = (v) => PHOTO_CATEGORIES.some((c) => c.value === v);

function photosRouter(pool, { uploadDir }) {
  const router = express.Router();
  allowMultipart(/^\/photos$/);

  router.use(['/photos', '/albums'], requireAuth, requireCouple(pool), (req, res, next) => {
    res.locals.categories = PHOTO_CATEGORIES;
    res.locals.visibilityLabels = VISIBILITY_LABELS;
    next();
  });

  async function visibleAlbums(req) {
    const { rows } = await pool.query(
      `SELECT a.id, a.name, a.visibility FROM albums a WHERE ${VISIBLE('a')} ORDER BY a.name`,
      [req.couple.id, req.user.id],
    );
    return rows;
  }

  async function loadAlbum(req, id) {
    if (!/^\d+$/.test(String(id))) return null;
    const { rows } = await pool.query(
      `SELECT a.*, a.updated_at::text AS version, u.display_name AS creator_name
         FROM albums a JOIN users u ON u.id = a.created_by WHERE a.id = $3 AND ${VISIBLE('a')}`,
      [req.couple.id, req.user.id, id],
    );
    return rows[0] || null;
  }

  async function loadPhoto(req, id) {
    if (!/^\d+$/.test(String(id))) return null;
    const { rows } = await pool.query(
      `SELECT p.*, u.display_name AS creator_name, a.name AS album_name
         FROM photos p JOIN users u ON u.id = p.created_by
         LEFT JOIN albums a ON a.id = p.album_id AND (a.created_by = $2 OR a.visibility = 'shared')
        WHERE p.id = $3 AND ${VISIBLE('p')}`,
      [req.couple.id, req.user.id, id],
    );
    return rows[0] || null;
  }

  /** Album-ID aus dem Formular, nur wenn die Person das Album sieht. */
  async function albumParam(req, value) {
    if (!value) return null;
    const album = await loadAlbum(req, value);
    return album ? album.id : null;
  }

  /** Filter aus der Adresse → SQL. */
  function photoFilter(req, query, album) {
    const params = [req.couple.id, req.user.id];
    const where = [VISIBLE('p')];
    const filters = {};
    if (album) {
      params.push(album.id);
      where.push(`p.album_id = $${params.length}`);
    }
    if (categoryOk(query.category)) {
      params.push(query.category);
      where.push(`p.category = $${params.length}`);
      filters.category = query.category;
    }
    if (query.favorite === '1') {
      where.push('p.is_favorite');
      filters.favorite = '1';
    }
    const q = String(query.q || '').trim().slice(0, 100);
    if (q) {
      params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`p.caption ILIKE $${params.length}`);
      filters.q = q;
    }
    const sort = SORTS[query.sort] ? query.sort : 'new';
    if (sort !== 'new') filters.sort = sort;
    return { params, where, filters, sort };
  }

  async function renderGrid(req, res, album) {
    const { params, where, filters, sort } = photoFilter(req, req.query, album);
    const page = Math.max(1, Math.min(1000, Number.parseInt(req.query.page, 10) || 1));
    const { rows } = await pool.query(
      `SELECT p.id, p.media_id, p.caption, p.taken_at, p.is_favorite, p.visibility, p.created_by
         FROM photos p WHERE ${where.join(' AND ')}
        ORDER BY ${SORTS[sort].sql} LIMIT ${PAGE + 1} OFFSET ${(page - 1) * PAGE}`,
      params,
    );
    const hasMore = rows.length > PAGE;
    const photos = rows.slice(0, PAGE);
    const { rows: [{ n }] } = await pool.query(
      `SELECT count(*)::int AS n FROM photos p WHERE ${where.join(' AND ')}`,
      params,
    );
    const query = new URLSearchParams();
    if (album) query.set('album', album.id);
    for (const [k, v] of Object.entries(filters)) query.set(k, v);

    res.render('photos/index', {
      title: album ? album.name : 'Fotos',
      album,
      photos,
      total: n,
      filters,
      sorts: SORTS,
      page,
      hasMore,
      basePath: album ? `/albums/${album.id}` : '/photos',
      detailQuery: query.toString(),
      albums: await visibleAlbums(req),
    });
  }

  // ---------- Galerie ----------
  router.get('/photos', async (req, res, next) => {
    try {
      await renderGrid(req, res, null);
    } catch (err) {
      next(err);
    }
  });

  router.get('/photos/upload', async (req, res, next) => {
    try {
      res.render('photos/upload', {
        title: 'Fotos hochladen',
        albums: await visibleAlbums(req),
        values: { album_id: String(req.query.album || ''), category: '', caption: '' },
        visibility: 'shared',
        error: null,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/photos', media.imageUpload([{ name: 'photos', maxCount: MAX_FILES }]), verifyCsrf, async (req, res, next) => {
    const files = media.filesOf(req, 'photos');
    const visibility = normalizeVisibility(req.body.visibility);
    const values = {
      album_id: String(req.body.album_id || ''),
      category: categoryOk(req.body.category) ? req.body.category : '',
      caption: String(req.body.caption || '').trim().slice(0, 500),
    };
    const fail = async (msg) => res.status(400).render('photos/upload', {
      title: 'Fotos hochladen', albums: await visibleAlbums(req), values, visibility, error: msg,
    });
    try {
      if (req.uploadError) return await fail(req.uploadError);
      if (files.length === 0) return await fail('Bitte wähle mindestens ein Bild aus.');
      const albumId = await albumParam(req, values.album_id);

      let saved = 0;
      const skipped = [];
      for (const file of files) {
        try {
          const taken = await media.takenAt(file.path);
          const mediaId = await media.storeImage(pool, uploadDir, {
            input: file.path, ownerId: req.user.id, purpose: 'photo', sizes: SIZES,
            visibility: visibility === 'shared' ? 'shared' : 'private',
          });
          await pool.query(
            `INSERT INTO photos (couple_id, created_by, media_id, album_id, caption, category, taken_at, visibility)
             VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamp AT TIME ZONE $9, now()), $8)`,
            // EXIF-Zeiten haben keine Zeitzone: als Ortszeit lesen
            [req.couple.id, req.user.id, mediaId, albumId, values.caption, values.category || null,
              taken ? taken.toISOString().slice(0, 19).replace('T', ' ') : null, visibility, time.TZ],
          );
          saved++;
        } catch (err) {
          if (!(err instanceof media.MediaError)) throw err;
          skipped.push(file.originalname);
        }
      }
      if (saved === 0) return await fail('Keine der Dateien ist ein lesbares Bild.');
      req.flash(skipped.length ? 'info' : 'success',
        `${saved === 1 ? '1 Foto' : `${saved} Fotos`} hochgeladen.` +
        (skipped.length ? ` Übersprungen (kein lesbares Bild): ${skipped.join(', ')}.` : ''));
      res.redirect(albumId ? `/albums/${albumId}` : '/photos');
    } catch (err) {
      next(err);
    }
  });

  // ---------- Detail ----------
  router.get('/photos/:id', async (req, res, next) => {
    try {
      const photo = await loadPhoto(req, req.params.id);
      if (!photo) return next();
      const album = req.query.album ? await loadAlbum(req, req.query.album) : null;
      const { params, where, filters, sort } = photoFilter(req, req.query, album);
      const asc = sort === 'old';
      const key = sort === 'added' ? 'created_at' : 'taken_at';
      const neighbour = async (forward) => {
        // forward = in der aktuellen Sortierung weiter
        const greater = forward === asc;
        const p = [...params, photo[key], photo.id];
        const { rows } = await pool.query(
          `SELECT p.id FROM photos p WHERE ${where.join(' AND ')}
             AND (p.${key}, p.id) ${greater ? '>' : '<'} ($${p.length - 1}, $${p.length})
           ORDER BY p.${key} ${greater ? 'ASC' : 'DESC'}, p.id ${greater ? 'ASC' : 'DESC'} LIMIT 1`,
          p,
        );
        return rows[0]?.id || null;
      };
      const query = new URLSearchParams();
      if (album) query.set('album', album.id);
      for (const [k, v] of Object.entries(filters)) query.set(k, v);
      const isAlbumCover = photo.album_id
        ? (await pool.query('SELECT cover_photo_id FROM albums WHERE id = $1', [photo.album_id])).rows[0]?.cover_photo_id === photo.id
        : false;

      res.render('photos/show', {
        title: photo.caption || 'Foto',
        photo,
        prev: await neighbour(false),
        next: await neighbour(true),
        query: query.toString(),
        backPath: album ? `/albums/${album.id}` : '/photos',
        albums: await visibleAlbums(req),
        comments: await loadComments(pool, 'photos', photo.id),
        takenDate: time.nowParts(new Date(photo.taken_at)).date,
        isAlbumCover,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/photos/:id', async (req, res, next) => {
    try {
      const photo = await loadPhoto(req, req.params.id);
      if (!photo) return next();
      const own = String(photo.created_by) === String(req.user.id);
      const visibility = own ? normalizeVisibility(req.body.visibility, photo.visibility) : photo.visibility;
      const albumId = await albumParam(req, req.body.album_id);
      const caption = String(req.body.caption || '').trim().slice(0, 500);
      const category = categoryOk(req.body.category) ? req.body.category : null;
      const date = String(req.body.taken_on || '');
      const vals = [photo.id, caption, category, albumId, visibility];
      let dateSql = '';
      if (time.isDate(date) && date !== time.nowParts(new Date(photo.taken_at)).date) {
        vals.push(`${date} 12:00`, time.TZ);
        dateSql = ', taken_at = ($6::timestamp AT TIME ZONE $7)';
      }
      await pool.query(
        `UPDATE photos SET caption = $2, category = $3, album_id = $4, visibility = $5${dateSql}, updated_at = now()
          WHERE id = $1`,
        vals,
      );
      if (visibility !== photo.visibility) {
        await media.setVisibility(pool, [photo.media_id], visibility === 'shared' ? 'shared' : 'private');
      }
      req.flash('success', 'Foto gespeichert.');
      res.redirect(`/photos/${photo.id}`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/photos/:id/favorite', async (req, res, next) => {
    try {
      const photo = await loadPhoto(req, req.params.id);
      if (!photo) return next();
      await pool.query('UPDATE photos SET is_favorite = NOT is_favorite WHERE id = $1', [photo.id]);
      const back = String(req.body.back || '');
      res.redirect(back.startsWith('/photos') || back.startsWith('/albums') ? back : `/photos/${photo.id}`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/photos/:id/reveal', async (req, res, next) => {
    try {
      const photo = await loadPhoto(req, req.params.id);
      if (!photo || String(photo.created_by) !== String(req.user.id)) return next();
      await pool.query("UPDATE photos SET visibility = 'shared', updated_at = now() WHERE id = $1", [photo.id]);
      await media.setVisibility(pool, [photo.media_id], 'shared');
      req.flash('success', 'Freigegeben – jetzt seht ihr es beide.');
      res.redirect(`/photos/${photo.id}`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/photos/:id/cover', async (req, res, next) => {
    try {
      const photo = await loadPhoto(req, req.params.id);
      if (!photo || !photo.album_id) return next();
      await pool.query('UPDATE albums SET cover_photo_id = $1, updated_at = now() WHERE id = $2 AND couple_id = $3',
        [photo.id, photo.album_id, req.couple.id]);
      req.flash('success', 'Als Albumcover gesetzt.');
      res.redirect(`/photos/${photo.id}`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/photos/:id/delete', async (req, res, next) => {
    try {
      const photo = await loadPhoto(req, req.params.id);
      if (!photo) return next();
      await pool.query('DELETE FROM photos WHERE id = $1', [photo.id]);
      await deleteComments(pool, 'photos', photo.id);
      await media.deleteMediaByIds(pool, uploadDir, [photo.media_id]);
      req.flash('info', 'Foto gelöscht.');
      res.redirect(photo.album_id ? `/albums/${photo.album_id}` : '/photos');
    } catch (err) {
      next(err);
    }
  });

  commentRoutes(router, { pool, path: '/photos', resource: 'photos', loadItem: loadPhoto });

  // ---------- Alben ----------
  router.get('/albums', async (req, res, next) => {
    try {
      const { rows: albums } = await pool.query(
        `SELECT a.*,
                (SELECT count(*)::int FROM photos p WHERE p.album_id = a.id AND ${VISIBLE('p')}) AS photo_count,
                COALESCE(
                  (SELECT p.media_id FROM photos p WHERE p.id = a.cover_photo_id AND ${VISIBLE('p')}),
                  (SELECT p.media_id FROM photos p WHERE p.album_id = a.id AND ${VISIBLE('p')}
                    ORDER BY p.taken_at DESC LIMIT 1)) AS cover_media_id
           FROM albums a WHERE ${VISIBLE('a')}
          ORDER BY a.created_at DESC`,
        [req.couple.id, req.user.id],
      );
      res.render('photos/albums', { title: 'Alben', albums });
    } catch (err) {
      next(err);
    }
  });

  function albumForm(res, status, { album = null, values, errors = {}, visibility }) {
    res.status(status).render('photos/album-form', {
      title: album ? 'Album bearbeiten' : 'Neues Album', album, values, errors, visibility,
    });
  }

  function parseAlbum(body) {
    const values = {
      name: String(body.name || '').trim(),
      description: String(body.description || '').trim().replace(/\r\n/g, '\n'),
      category: categoryOk(body.category) ? body.category : '',
    };
    const errors = {};
    if (!values.name) errors.name = 'Bitte gib dem Album einen Namen.';
    else if (values.name.length > 100) errors.name = 'Höchstens 100 Zeichen.';
    if (values.description.length > 2000) errors.description = 'Höchstens 2000 Zeichen.';
    return { values, errors };
  }

  router.get('/albums/new', (req, res) => {
    albumForm(res, 200, { values: { name: '', description: '', category: '' }, visibility: 'shared' });
  });

  router.post('/albums', async (req, res, next) => {
    try {
      const { values, errors } = parseAlbum(req.body);
      const visibility = normalizeVisibility(req.body.visibility);
      if (Object.keys(errors).length) return albumForm(res, 400, { values, errors, visibility });
      const { rows } = await pool.query(
        `INSERT INTO albums (couple_id, created_by, name, description, category, visibility)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [req.couple.id, req.user.id, values.name, values.description, values.category || null, visibility],
      );
      req.flash('success', 'Album angelegt. Lade jetzt Fotos hinein.');
      res.redirect(`/albums/${rows[0].id}`);
    } catch (err) {
      next(err);
    }
  });

  router.get('/albums/:id', async (req, res, next) => {
    try {
      const album = await loadAlbum(req, req.params.id);
      if (!album) return next();
      await renderGrid(req, res, album);
    } catch (err) {
      next(err);
    }
  });

  router.get('/albums/:id/edit', async (req, res, next) => {
    try {
      const album = await loadAlbum(req, req.params.id);
      if (!album) return next();
      albumForm(res, 200, {
        album, values: { name: album.name, description: album.description, category: album.category || '' }, visibility: album.visibility,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/albums/:id', async (req, res, next) => {
    try {
      const album = await loadAlbum(req, req.params.id);
      if (!album) return next();
      const { values, errors } = parseAlbum(req.body);
      const own = String(album.created_by) === String(req.user.id);
      const visibility = own ? normalizeVisibility(req.body.visibility, album.visibility) : album.visibility;
      if (Object.keys(errors).length) return albumForm(res, 400, { album, values, errors, visibility });
      await pool.query(
        'UPDATE albums SET name = $2, description = $3, category = $4, visibility = $5, updated_at = now() WHERE id = $1',
        [album.id, values.name, values.description, values.category || null, visibility],
      );
      req.flash('success', 'Album gespeichert.');
      res.redirect(`/albums/${album.id}`);
    } catch (err) {
      next(err);
    }
  });

  router.post('/albums/:id/delete', async (req, res, next) => {
    try {
      const album = await loadAlbum(req, req.params.id);
      if (!album) return next();
      await pool.query('DELETE FROM albums WHERE id = $1', [album.id]);
      req.flash('info', 'Album gelöscht. Die Fotos sind weiterhin in der Galerie.');
      res.redirect('/albums');
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { PHOTO_CATEGORIES, photosRouter };
