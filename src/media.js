'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const multer = require('multer');

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB pro Bild
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif', 'tiff', 'heif']);

class MediaError extends Error {}

/** Prüft beim Start, ob der Upload-Ordner existiert und beschreibbar ist. */
async function checkUploadDir(uploadDir) {
  try {
    await fs.mkdir(uploadDir, { recursive: true });
    const probe = path.join(uploadDir, `.write-test-${process.pid}`);
    await fs.writeFile(probe, '');
    await fs.unlink(probe);
  } catch (err) {
    throw new Error(
      `Upload-Ordner ${uploadDir} ist nicht beschreibbar (${err.code || err.message}). ` +
        'Siehe README, Abschnitt "Fotos speichern".',
    );
  }
}

/**
 * multer-Middleware: liest Bilder in den Speicher ein (max. 15 MB pro Datei).
 * Bei zu großen oder falschen Dateien landet eine Fehlermeldung in req.uploadError.
 */
function imageUpload(field, { maxFiles = 1 } = {}) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_BYTES, files: maxFiles, fields: 20 },
    fileFilter: (req, file, cb) => cb(null, file.mimetype.startsWith('image/')),
  });
  const handler = maxFiles === 1 ? upload.single(field) : upload.array(field, maxFiles);
  return (req, res, next) =>
    handler(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        req.uploadError =
          err.code === 'LIMIT_FILE_SIZE'
            ? 'Das Bild ist zu groß (maximal 15 MB).'
            : 'Die Datei konnte nicht hochgeladen werden.';
        return next();
      }
      next(err);
    });
}

function fileFor(uploadDir, storageKey, variant) {
  return path.join(uploadDir, `${storageKey}-${variant}.webp`);
}

/**
 * Verkleinert ein Bild in die angegebenen Größen, speichert es als WebP und legt
 * den Datensatz an. Metadaten (z. B. GPS-Standort) werden dabei entfernt,
 * die Ausrichtung aus EXIF wird übernommen.
 *
 * sizes: Kantenlängen in Pixeln. square: true schneidet quadratisch zu.
 */
async function storeImage(pool, uploadDir, { buffer, ownerId, purpose, sizes, square = false, visibility = 'shared' }) {
  let meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    throw new MediaError('Diese Datei ist kein lesbares Bild.');
  }
  if (!ACCEPTED_FORMATS.has(meta.format)) {
    throw new MediaError('Dieses Bildformat wird nicht unterstützt.');
  }

  const now = new Date();
  const storageKey = path.posix.join(
    String(now.getUTCFullYear()),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    crypto.randomBytes(16).toString('hex'),
  );
  await fs.mkdir(path.dirname(fileFor(uploadDir, storageKey, 0)), { recursive: true });

  const written = [];
  let largest = null;
  try {
    for (const size of sizes) {
      const target = fileFor(uploadDir, storageKey, size);
      const info = await sharp(buffer)
        .rotate()
        .resize(size, size, { fit: square ? 'cover' : 'inside', withoutEnlargement: !square })
        .webp({ quality: 82 })
        .toFile(target);
      written.push(target);
      if (!largest || info.width * info.height > largest.width * largest.height) largest = info;
    }

    const { rows } = await pool.query(
      `INSERT INTO media (owner_id, purpose, storage_key, variants, width, height, bytes, visibility)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [ownerId, purpose, storageKey, sizes.map(String), largest.width, largest.height, largest.size, visibility],
    );
    return rows[0].id;
  } catch (err) {
    await Promise.all(written.map((f) => fs.unlink(f).catch(() => {})));
    throw err;
  }
}

/** Löscht Datensatz und Dateien eines Bildes (nur eigene Bilder). */
async function deleteMedia(pool, uploadDir, mediaId, ownerId) {
  const { rows } = await pool.query(
    'DELETE FROM media WHERE id = $1 AND owner_id = $2 RETURNING storage_key, variants',
    [mediaId, ownerId],
  );
  if (!rows[0]) return false;
  await Promise.all(
    rows[0].variants.map((v) => fs.unlink(fileFor(uploadDir, rows[0].storage_key, v)).catch(() => {})),
  );
  return true;
}

/**
 * Liefert ein Bild nur, wenn die anfragende Person es sehen darf:
 * eigene Bilder immer, Bilder des Partners nur mit Sichtbarkeit "shared".
 */
async function findAccessibleMedia(pool, mediaId, viewer) {
  const { rows } = await pool.query(
    `SELECT m.storage_key, m.variants
       FROM media m
       JOIN users o ON o.id = m.owner_id
      WHERE m.id = $1
        AND (m.owner_id = $2
             OR (m.visibility = 'shared' AND o.couple_id IS NOT NULL AND o.couple_id = $3))`,
    [mediaId, viewer.id, viewer.couple_id],
  );
  return rows[0] || null;
}

module.exports = {
  MAX_UPLOAD_BYTES,
  MediaError,
  checkUploadDir,
  deleteMedia,
  fileFor,
  findAccessibleMedia,
  imageUpload,
  storeImage,
};
