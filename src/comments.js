'use strict';

const live = require('./live');

const MAX = 2000;

async function loadComments(pool, resource, itemId) {
  const { rows } = await pool.query(
    `SELECT c.id, c.body, c.created_at, c.author_id, u.display_name AS author_name, u.avatar_media_id
       FROM comments c JOIN users u ON u.id = c.author_id
      WHERE c.resource = $1 AND c.item_id = $2
      ORDER BY c.created_at, c.id`,
    [resource, itemId],
  );
  return rows;
}

/**
 * Kommentar-Routen unter `${path}/:id/comments`. loadItem(req, id) muss den
 * Eintrag nur liefern, wenn die Person ihn sehen darf.
 */
function commentRoutes(router, { pool, path, resource, loadItem }) {
  router.post(`${path}/:id/comments`, async (req, res, next) => {
    try {
      const item = await loadItem(req, req.params.id);
      if (!item) return next();
      const body = String(req.body.body || '').trim().replace(/\r\n/g, '\n');
      if (!body) req.flash('error', 'Der Kommentar ist leer.');
      else if (body.length > MAX) req.flash('error', `Höchstens ${MAX} Zeichen.`);
      else {
        await pool.query(
          'INSERT INTO comments (couple_id, resource, item_id, author_id, body) VALUES ($1, $2, $3, $4, $5)',
          [req.user.couple_id, resource, item.id, req.user.id, body],
        );
        live.sync(req.user.couple_id, path, req.user.id);
        // erst hier laden, sonst entsteht ein Kreisbezug notify → calendar → …
        const { notifyPartner } = require('./notify');
        await notifyPartner(pool, req.user, {
          kind: 'comment',
          title: `${req.user.display_name} hat kommentiert${item.title || item.caption ? `: „${item.title || item.caption}“` : ''}`,
          body: body.slice(0, 140),
          url: `${path}/${item.id}#comments`,
        });
      }
      res.redirect(`${path}/${item.id}#comments`);
    } catch (err) {
      next(err);
    }
  });

  router.post(`${path}/:id/comments/:commentId/delete`, async (req, res, next) => {
    try {
      const item = await loadItem(req, req.params.id);
      if (!item) return next();
      await pool.query(
        'DELETE FROM comments WHERE id = $1 AND resource = $2 AND item_id = $3 AND author_id = $4',
        [req.params.commentId, resource, item.id, req.user.id],
      );
      res.redirect(`${path}/${item.id}#comments`);
    } catch (err) {
      next(err);
    }
  });
}

async function deleteComments(pool, resource, itemId) {
  await pool.query('DELETE FROM comments WHERE resource = $1 AND item_id = $2', [resource, itemId]);
}

module.exports = { commentRoutes, deleteComments, loadComments };
