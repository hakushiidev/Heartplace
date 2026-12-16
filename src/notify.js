'use strict';

const live = require('./live');
const time = require('./time');
const { nextOccurrence } = require('./calendar');

// Arten von Benachrichtigungen (für Einstellungen und Symbole)
const KINDS = {
  love_note: { label: 'Neue Love Notes', icon: 'mail' },
  memory: { label: 'Neue Erinnerungen und Fotos', icon: 'camera' },
  comment: { label: 'Neue Kommentare', icon: 'chat' },
  event: { label: 'Neue Termine', icon: 'calendar' },
  question: { label: 'Neue Tagesfrage und Antworten', icon: 'chat' },
  bucket: { label: 'Neue Bucket-List-Einträge', icon: 'star' },
  anniversary: { label: 'Anstehende Jahrestage und Geburtstage', icon: 'hearts' },
  capsule: { label: 'Zeitkapsel kann geöffnet werden', icon: 'capsule' },
  invite: { label: 'Einladungen und Verbindung', icon: 'user' },
  activity: { label: 'Aktivitäten (Quiz, Bingo, Puzzle …)', icon: 'sparkle' },
};

function prefs(settings) {
  const n = settings?.notify || {};
  return {
    off: !!n.off,
    kinds: n.kinds || {},
    quietFrom: time.isTime(n.quietFrom || '') ? n.quietFrom : '',
    quietTo: time.isTime(n.quietTo || '') ? n.quietTo : '',
  };
}

function wants(settings, kind) {
  const p = prefs(settings);
  return !p.off && p.kinds[kind] !== false;
}

/** Liegt die aktuelle Uhrzeit in den Ruhezeiten der Person? */
function inQuietHours(settings, now = time.nowParts()) {
  const p = prefs(settings);
  if (!p.quietFrom || !p.quietTo || p.quietFrom === p.quietTo) return false;
  const t = now.time;
  return p.quietFrom < p.quietTo ? t >= p.quietFrom && t < p.quietTo : t >= p.quietFrom || t < p.quietTo;
}

/**
 * Legt eine Benachrichtigung an, sofern die Person diese Art nicht
 * abgeschaltet hat. dedupeKey verhindert doppelte Einträge.
 */
async function notify(pool, { userId, kind, title, body = '', url = null, dedupeKey = null, showAt = null }) {
  if (!userId) return false;
  const { rows: users } = await pool.query('SELECT settings FROM users WHERE id = $1', [userId]);
  if (!users[0] || !wants(users[0].settings, kind)) return false;
  const { rowCount } = await pool.query(
    `INSERT INTO notifications (user_id, kind, title, body, url, dedupe_key, show_at)
     VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, now()))
     ON CONFLICT (user_id, dedupe_key) DO NOTHING`,
    [userId, kind, title.slice(0, 200), body.slice(0, 300), url, dedupeKey, showAt],
  );
  if (rowCount && !showAt) live.publishUser(userId, { kind });
  return rowCount > 0;
}

/** Partner-ID des angemeldeten Paars (oder null). */
async function partnerId(pool, user) {
  if (!user.couple_id) return null;
  const { rows } = await pool.query(
    'SELECT id FROM users WHERE couple_id = $1 AND id <> $2 LIMIT 1',
    [user.couple_id, user.id],
  );
  return rows[0]?.id || null;
}

/** Benachrichtigt die Partnerin/den Partner der handelnden Person. */
async function notifyPartner(pool, user, data) {
  try {
    const id = await partnerId(pool, user);
    if (id) await notify(pool, { ...data, userId: id });
  } catch (err) {
    console.error('Benachrichtigung:', err.message);
  }
}

/**
 * Tägliche Benachrichtigungen (Tagesfrage, Jahrestage, Zeitkapseln). Werden
 * beim ersten Seitenaufruf des Tages erzeugt; dedupeKey verhindert Doppelte.
 */
async function daily(pool, user, today = time.today()) {
  // Private Zyklus-Erinnerungen (nur wenn eingeschaltet, ohne Details)
  try {
    await require('./routes/cycle').cycleReminders(pool, user, today, notify);
  } catch (err) {
    console.error('Zyklus-Erinnerung:', err.message);
  }
  if (!user.couple_id) return;
  const jobs = [];
  jobs.push(notify(pool, {
    userId: user.id, kind: 'question', title: 'Eine neue Tagesfrage wartet auf euch',
    url: '/questions', dedupeKey: `question:${today}`,
  }));

  const horizon = time.addDays(today, 7);
  const { rows: couples } = await pool.query('SELECT together_since FROM couples WHERE id = $1', [user.couple_id]);
  const since = couples[0]?.together_since;
  if (since) {
    const date = time.nextAnniversary(since, today);
    const years = Number(date.slice(0, 4)) - Number(since.slice(0, 4));
    if (years >= 1 && date <= horizon) {
      const days = time.diffDays(today, date);
      jobs.push(notify(pool, {
        userId: user.id, kind: 'anniversary', title: `${years}. Jahrestag ${days === 0 ? 'ist heute' : `in ${days} ${days === 1 ? 'Tag' : 'Tagen'}`} ♥`,
        url: '/couple', dedupeKey: `anniv:${date}`,
      }));
    }
  }
  const { rows: events } = await pool.query(
    `SELECT id, title, start_date, recurrence, recurrence_until FROM events
      WHERE couple_id = $1 AND (created_by = $2 OR visibility = 'shared') AND archived_at IS NULL
        AND category IN ('geburtstag', 'jahrestag')`,
    [user.couple_id, user.id],
  );
  for (const e of events) {
    const date = nextOccurrence(e, today);
    if (date && date <= horizon) {
      const days = time.diffDays(today, date);
      jobs.push(notify(pool, {
        userId: user.id, kind: 'anniversary', title: `${e.title} ${days === 0 ? 'ist heute' : `in ${days} ${days === 1 ? 'Tag' : 'Tagen'}`}`,
        url: `/calendar/events/${e.id}`, dedupeKey: `event:${e.id}:${date}`,
      }));
    }
  }
  const { rows: capsules } = await pool.query(
    `SELECT id, title FROM time_capsules
      WHERE couple_id = $1 AND open_on <= $3 AND open_on > $3::date - 30
        AND (recipient_id IS NULL OR recipient_id = $2)`,
    [user.couple_id, user.id, today],
  );
  for (const c of capsules) {
    jobs.push(notify(pool, {
      userId: user.id, kind: 'capsule', title: `Die Zeitkapsel „${c.title}“ lässt sich öffnen`,
      url: `/capsules/${c.id}`, dedupeKey: `capsule:${c.id}`,
    }));
  }
  await Promise.all(jobs);
}

/** Middleware: ungelesene Benachrichtigungen zählen, einmal am Tag erzeugen. */
function notifications(pool) {
  return async (req, res, next) => {
    res.locals.unread = 0;
    res.locals.quiet = false;
    if (!req.user || req.method !== 'GET' || req.get('accept') === 'text/event-stream') return next();
    try {
      const today = time.today();
      if (req.session.notifyDay !== today) {
        req.session.notifyDay = today;
        await daily(pool, req.user, today);
      }
      const { rows } = await pool.query(
        'SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL AND show_at <= now()',
        [req.user.id],
      );
      res.locals.quiet = inQuietHours(req.user.settings);
      res.locals.unread = rows[0].n;
      next();
    } catch (err) {
      next(err);
    }
  };
}

module.exports = { KINDS, daily, inQuietHours, notifications, notify, notifyPartner, partnerId, prefs, wants };
