'use strict';

const crypto = require('node:crypto');
const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const multer = require('multer');
const exifReader = require('exif-reader');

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

const tmpStorage = multer.diskStorage({
  destination: os.tmpdir(),
  filename: (req, file, cb) => cb(null, `heartplace-${crypto.randomBytes(12).toString('hex')}`),
});

/** Entfernt temporäre Upload-Dateien nach der Antwort. */
function cleanupTmp(req) {
  const files = [req.file, ...(Array.isArray(req.files) ? req.files : Object.values(req.files || {}).flat())];
  for (const f of files) if (f?.path) fs.unlink(f.path).catch(() => {});
}

/**
 * multer-Middleware für Bilder (max. 15 MB pro Datei, temporär auf der Platte).
 * fields: Feldname (ein Bild) oder [{ name, maxCount }] für mehrere Felder.
 * Fehler landen als Text in req.uploadError; die Route entscheidet.
 */
function imageUpload(fields, { maxFiles = 1 } = {}) {
  const upload = multer({
    storage: tmpStorage,
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 30, fields: 60 },
    fileFilter: (req, file, cb) => cb(null, file.mimetype.startsWith('image/')),
  });
  let handler;
  if (Array.isArray(fields)) handler = upload.fields(fields);
  else handler = maxFiles === 1 ? upload.single(fields) : upload.array(fields, maxFiles);

  return (req, res, next) => {
    res.on('finish', () => cleanupTmp(req));
    res.on('close', () => cleanupTmp(req));
    handler(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        req.uploadError =
          err.code === 'LIMIT_FILE_SIZE'
            ? 'Ein Bild ist zu groß (maximal 15 MB pro Bild).'
            : err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT'
              ? 'Zu viele Bilder auf einmal.'
              : 'Die Datei konnte nicht hochgeladen werden.';
        req.body = req.body || {};
        return next();
      }
      next(err);
    });
  };
}

/** Hochgeladene Dateien eines Feldes (bei upload.fields) */
function filesOf(req, field) {
  if (req.files && !Array.isArray(req.files)) return req.files[field] || [];
  if (Array.isArray(req.files)) return req.files;
  return req.file ? [req.file] : [];
}

/** Aufnahmezeitpunkt aus den EXIF-Daten (falls vorhanden). */
async function takenAt(input) {
  try {
    const meta = await sharp(input).metadata();
    if (!meta.exif) return null;
    const exif = exifReader(meta.exif);
    const d = exif?.Photo?.DateTimeOriginal || exif?.Image?.DateTime;
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
  } catch {
    return null;
  }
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
async function storeImage(pool, uploadDir, { buffer, input, ownerId, purpose, sizes, square = false, visibility = 'shared' }) {
  const source = input || buffer;
  let meta;
  try {
    meta = await sharp(source).metadata();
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
      const info = await sharp(source)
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

async function removeFiles(uploadDir, rows) {
  await Promise.all(
    rows.flatMap((r) => r.variants.map((v) => fs.unlink(fileFor(uploadDir, r.storage_key, v)).catch(() => {}))),
  );
}

/** Löscht Datensatz und Dateien eines Bildes (nur eigene Bilder). */
async function deleteMedia(pool, uploadDir, mediaId, ownerId) {
  const { rows } = await pool.query(
    'DELETE FROM media WHERE id = $1 AND owner_id = $2 RETURNING storage_key, variants',
    [mediaId, ownerId],
  );
  await removeFiles(uploadDir, rows);
  return rows.length > 0;
}

/**
 * Löscht Bilder ohne Besitzprüfung. Nur aufrufen, nachdem die Route geprüft
 * hat, dass die Person den zugehörigen Inhalt bearbeiten darf.
 */
async function deleteMediaByIds(pool, uploadDir, ids) {
  const list = ids.filter(Boolean);
  if (list.length === 0) return;
  const { rows } = await pool.query(
    'DELETE FROM media WHERE id = ANY($1::bigint[]) RETURNING storage_key, variants',
    [list],
  );
  await removeFiles(uploadDir, rows);
}

/** Sichtbarkeit der Bilder an die des Inhalts anpassen. */
async function setVisibility(pool, ids, visibility) {
  const list = ids.filter(Boolean);
  if (list.length === 0) return;
  await pool.query('UPDATE media SET visibility = $2 WHERE id = ANY($1::bigint[])', [list, visibility]);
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
             OR (m.visibility = 'shared' AND o.couple_id IS NOT NULL AND o.couple_id = $3)
             -- Bilder in geöffneten Zeitkapseln für die Empfänger
             OR EXISTS (
               SELECT 1 FROM attachments a
               JOIN time_capsules tc ON a.resource = 'capsules' AND tc.id = a.item_id
              WHERE a.media_id = m.id AND tc.couple_id = $3
                AND (tc.recipient_id IS NULL OR tc.recipient_id = $2)
                AND tc.open_on <= $4::date))`,
    [mediaId, viewer.id, viewer.couple_id, require('./time').today()],
  );
  return rows[0] || null;
}

module.exports = {
  MAX_UPLOAD_BYTES,
  MediaError,
  checkUploadDir,
  deleteMedia,
  deleteMediaByIds,
  removeFiles,
  filesOf,
  setVisibility,
  takenAt,
  fileFor,
  findAccessibleMedia,
  imageUpload,
  storeImage,
};
