'use strict';

// Tabellen und Spalten, die die App benötigt. Angelegt werden sie vom
// Datenbank-Admin über die Dateien in db/, nicht von der App.
const REQUIRED = {
  users: ['id', 'email', 'display_name', 'password_hash', 'created_at', 'last_login_at', 'couple_id',
    'bio', 'avatar_media_id', 'settings'],
  user_sessions: ['sid', 'sess', 'expire'],
  couples: ['id', 'created_at'],
  couple_invites: ['code', 'inviter_id', 'created_at', 'expires_at'],
  media: ['id', 'owner_id', 'purpose', 'storage_key', 'variants', 'width', 'height', 'bytes', 'visibility', 'created_at'],
};

/**
 * Prüft beim Start, ob alle benötigten Tabellen existieren und webuser
 * darauf zugreifen darf. Ändert nichts an der Datenbank.
 */
async function checkSchema(pool) {
  const problems = [];
  for (const [table, columns] of Object.entries(REQUIRED)) {
    try {
      await pool.query(`SELECT ${columns.join(', ')} FROM ${table} LIMIT 0`);
    } catch (err) {
      if (err.code === '42P01') problems.push(`Tabelle "${table}" fehlt`);
      else if (err.code === '42703') problems.push(`Tabelle "${table}": ${err.message}`);
      else if (err.code === '42501') problems.push(`Keine Leserechte auf "${table}"`);
      else throw err;
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `Datenbankschema unvollständig:\n  - ${problems.join('\n  - ')}\n` +
        'Bitte die SQL-Dateien aus db/ als Admin ausführen (siehe README).',
    );
  }
}

module.exports = { checkSchema };
