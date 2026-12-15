'use strict';

// Tabellen und Spalten, die die App benötigt. Angelegt werden sie vom
// Datenbank-Admin über die Dateien in db/, nicht von der App.
const REQUIRED = {
  users: ['id', 'email', 'display_name', 'password_hash', 'created_at', 'last_login_at', 'couple_id',
    'bio', 'avatar_media_id', 'settings'],
  user_sessions: ['sid', 'sess', 'expire'],
  couples: ['id', 'created_at', 'user_a_id', 'user_b_id', 'dissolved_at', 'together_since'],
  couple_invites: ['code', 'inviter_id', 'created_at', 'expires_at'],
  media: ['id', 'owner_id', 'purpose', 'storage_key', 'variants', 'width', 'height', 'bytes', 'visibility', 'created_at'],
  // 004
  attachments: ['id', 'couple_id', 'resource', 'item_id', 'media_id', 'position'],
  comments: ['id', 'couple_id', 'resource', 'item_id', 'author_id', 'body', 'created_at'],
  // 005
  albums: ['id', 'couple_id', 'created_by', 'name', 'description', 'category', 'cover_photo_id', 'visibility', 'updated_at'],
  photos: ['id', 'couple_id', 'created_by', 'media_id', 'album_id', 'caption', 'category', 'taken_at', 'is_favorite',
    'visibility', 'updated_at'],
  // 006
  memories: ['id', 'couple_id', 'created_by', 'title', 'description', 'happened_on', 'happened_time', 'location',
    'category', 'is_highlight', 'is_favorite', 'visibility', 'updated_at'],
  time_capsules: ['id', 'couple_id', 'created_by', 'recipient_id', 'title', 'message', 'open_on', 'updated_at'],
  // 007
  events: ['id', 'couple_id', 'created_by', 'title', 'description', 'category', 'start_date', 'start_time', 'end_time',
    'recurrence', 'recurrence_until', 'reminder_minutes', 'visibility', 'updated_at'],
  date_ideas: ['id', 'couple_id', 'created_by', 'title', 'description', 'planned_on', 'planned_time', 'location', 'budget',
    'status', 'is_favorite', 'visibility', 'updated_at'],
  bucket_items: ['id', 'couple_id', 'created_by', 'title', 'description', 'category', 'priority', 'image_id', 'status',
    'done_at', 'is_favorite', 'visibility', 'updated_at'],
  wishlist_items: ['id', 'couple_id', 'created_by', 'title', 'description', 'image_id', 'url', 'category', 'priority',
    'is_favorite', 'visibility', 'updated_at'],
  shopping_items: ['id', 'couple_id', 'created_by', 'name', 'quantity', 'category', 'done', 'done_at', 'updated_at'],
  tasks: ['id', 'couple_id', 'created_by', 'title', 'description', 'assignee_id', 'due_on', 'priority', 'status', 'done_at',
    'visibility', 'updated_at'],
  gifts: ['id', 'couple_id', 'created_by', 'title', 'description', 'image_id', 'url', 'occasion', 'budget', 'recipient_id',
    'status', 'is_favorite', 'visibility', 'updated_at'],
  // 008
  trips: ['id', 'couple_id', 'created_by', 'title', 'description', 'starts_on', 'ends_on', 'is_favorite', 'visibility', 'updated_at'],
  trip_entries: ['id', 'trip_id', 'kind', 'title', 'entry_date', 'details', 'url'],
  trip_packing: ['id', 'trip_id', 'label', 'packed'],
  notes: ['id', 'couple_id', 'created_by', 'updated_by', 'title', 'body', 'category', 'is_favorite', 'visibility', 'updated_at'],
  recipes: ['id', 'couple_id', 'created_by', 'title', 'description', 'image_id', 'ingredients', 'steps', 'prep_minutes',
    'category', 'is_favorite', 'visibility', 'updated_at'],
  // 009
  dashboard_layouts: ['user_id', 'layout', 'updated_at'],
  moods: ['user_id', 'mood', 'note', 'updated_at'],
  love_notes: ['id', 'couple_id', 'author_id', 'body', 'read_at', 'created_at'],
  daily_answers: ['couple_id', 'day', 'user_id', 'answer', 'created_at'],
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
