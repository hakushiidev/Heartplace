'use strict';

const crypto = require('node:crypto');

// Ohne leicht verwechselbare Zeichen (0/O, 1/I/L)
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const INVITE_TTL_HOURS = 48;

function generateCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

/** "k7qm-2xpa " → "K7QM2XPA"; ungültige Eingaben → null */
function normalizeCode(input) {
  const code = String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** "K7QM2XPA" → "K7QM-2XPA" */
function formatCode(code) {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

class PartnerError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

async function getPartnerInfo(pool, user) {
  if (!user.couple_id) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.display_name, u.bio, u.avatar_media_id, c.created_at AS connected_at
       FROM couples c
       JOIN users u ON u.couple_id = c.id AND u.id <> $2
      WHERE c.id = $1`,
    [user.couple_id, user.id],
  );
  return rows[0] || null;
}

async function getActiveInvite(pool, userId) {
  const { rows } = await pool.query(
    'SELECT code, expires_at FROM couple_invites WHERE inviter_id = $1 AND expires_at > now()',
    [userId],
  );
  return rows[0] || null;
}

/** Erstellt einen neuen Code und ersetzt einen eventuell vorhandenen. */
async function createInvite(pool, userId) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const { rows } = await pool.query(
        `INSERT INTO couple_invites (code, inviter_id, expires_at)
         VALUES ($1, $2, now() + make_interval(hours => $3))
         ON CONFLICT (inviter_id) DO UPDATE
           SET code = EXCLUDED.code, created_at = now(), expires_at = EXCLUDED.expires_at
         RETURNING code, expires_at`,
        [generateCode(), userId, INVITE_TTL_HOURS],
      );
      return rows[0];
    } catch (err) {
      // Kollision mit dem Code eines anderen Benutzers → neuer Versuch
      if (err.code !== '23505') throw err;
    }
  }
  throw new Error('Konnte keinen eindeutigen Einladungscode erzeugen');
}

async function cancelInvite(pool, userId) {
  await pool.query('DELETE FROM couple_invites WHERE inviter_id = $1', [userId]);
}

/** Einladung zum Anzeigen vor dem Bestätigen (ohne Änderungen). */
async function findInvite(pool, code) {
  const { rows } = await pool.query(
    `SELECT i.code, i.inviter_id, u.display_name AS inviter_name, u.couple_id AS inviter_couple_id
       FROM couple_invites i
       JOIN users u ON u.id = i.inviter_id
      WHERE i.code = $1 AND i.expires_at > now()`,
    [code],
  );
  return rows[0] || null;
}

/**
 * Nimmt eine Einladung an und verbindet beide Benutzer.
 * Wirft PartnerError mit reason: invalid | self | already_connected | inviter_connected
 */
async function acceptInvite(pool, code, userId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: invites } = await client.query(
      'SELECT inviter_id FROM couple_invites WHERE code = $1 AND expires_at > now() FOR UPDATE',
      [code],
    );
    const invite = invites[0];
    if (!invite) throw new PartnerError('invalid');
    if (String(invite.inviter_id) === String(userId)) throw new PartnerError('self');

    // Beide Benutzer sperren (feste Reihenfolge verhindert Deadlocks)
    const { rows: users } = await client.query(
      'SELECT id, couple_id FROM users WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE',
      [[invite.inviter_id, userId]],
    );
    const me = users.find((u) => String(u.id) === String(userId));
    const inviter = users.find((u) => String(u.id) === String(invite.inviter_id));
    if (!me || !inviter) throw new PartnerError('invalid');
    if (me.couple_id) throw new PartnerError('already_connected');
    if (inviter.couple_id) throw new PartnerError('inviter_connected');

    const { rows: couples } = await client.query(
      'INSERT INTO couples DEFAULT VALUES RETURNING id',
    );
    await client.query('UPDATE users SET couple_id = $1 WHERE id = ANY($2::bigint[])', [
      couples[0].id,
      [inviter.id, me.id],
    ]);
    await client.query('DELETE FROM couple_invites WHERE inviter_id = ANY($1::bigint[])', [
      [inviter.id, me.id],
    ]);

    await client.query('COMMIT');
    return couples[0].id;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Trennt die Verbindung für beide Partner. */
async function disconnect(pool, user) {
  if (!user.couple_id) return;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE users SET couple_id = NULL WHERE couple_id = $1', [user.couple_id]);
    await client.query('DELETE FROM couples WHERE id = $1', [user.couple_id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  INVITE_TTL_HOURS,
  PartnerError,
  acceptInvite,
  cancelInvite,
  createInvite,
  disconnect,
  findInvite,
  formatCode,
  getActiveInvite,
  getPartnerInfo,
  normalizeCode,
};
