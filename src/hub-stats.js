'use strict';

const time = require('./time');
const { calendarItems } = require('./calendar');

// Kurze Live-Infos für die Kacheln der Übersichtsseiten. Jede Abfrage ist
// für sich abgesichert: Schlägt eine fehl, fehlt nur diese eine Zeile.
const VISIBLE = (a) => `${a}.couple_id = $1 AND (${a}.created_by = $2 OR ${a}.visibility = 'shared')`;

const n = (count, one, many) => `${count.toLocaleString('de-DE')} ${count === 1 ? one : many}`;

async function count(pool, sql, params) {
  const { rows } = await pool.query(sql, params);
  return rows[0]?.c ?? 0;
}

const LOADERS = {
  async memories({ pool, p }) {
    const { rows: photos } = await pool.query(
      `SELECT p.id, p.media_id FROM photos p WHERE ${VISIBLE('p')}
        ORDER BY p.is_favorite DESC, p.taken_at DESC NULLS LAST LIMIT 4`, p);
    const [nPhotos, nAlbums, nMemories, nSealed] = await Promise.all([
      count(pool, `SELECT count(*)::int AS c FROM photos p WHERE ${VISIBLE('p')}`, p),
      count(pool, `SELECT count(*)::int AS c FROM albums a WHERE ${VISIBLE('a')}`, p),
      count(pool, `SELECT count(*)::int AS c FROM memories m WHERE ${VISIBLE('m')}`, p),
      count(pool, 'SELECT count(*)::int AS c FROM time_capsules t WHERE t.couple_id = $1 AND (t.created_by = $2 OR t.recipient_id = $2 OR t.recipient_id IS NULL) AND t.open_on > current_date', p),
    ]);
    return {
      photos: { stat: nPhotos ? n(nPhotos, 'Foto', 'Fotos') : 'Noch leer', preview: { photos } },
      albums: { stat: nAlbums ? n(nAlbums, 'Album', 'Alben') : null },
      memories: { stat: nMemories ? n(nMemories, 'Moment', 'Momente') : null },
      capsules: { stat: nSealed ? `${n(nSealed, 'Kapsel', 'Kapseln')} versiegelt` : null },
    };
  },

  async planner({ pool, p, couple, user, today }) {
    const upcoming = await calendarItems(pool, { coupleId: couple.id, userId: user.id, togetherSince: couple.together_since },
      today, time.addDays(today, 30));
    const [tasks, shopping, bucket, dates, wishes, gifts, notes, recipes, trip] = await Promise.all([
      count(pool, `SELECT count(*)::int AS c FROM tasks t WHERE ${VISIBLE('t')} AND t.status <> 'done'`, p),
      count(pool, 'SELECT count(*)::int AS c FROM shopping_items s WHERE s.couple_id = $1 AND NOT s.done AND $2::bigint IS NOT NULL', p),
      count(pool, `SELECT count(*)::int AS c FROM bucket_items b WHERE ${VISIBLE('b')} AND b.status <> 'done'`, p),
      count(pool, `SELECT count(*)::int AS c FROM date_ideas d WHERE ${VISIBLE('d')} AND d.status = 'planned'`, p),
      count(pool, `SELECT count(*)::int AS c FROM wishlist_items w WHERE ${VISIBLE('w')}`, p),
      count(pool, `SELECT count(*)::int AS c FROM gifts g WHERE ${VISIBLE('g')} AND g.status <> 'given'`, p),
      count(pool, `SELECT count(*)::int AS c FROM notes t WHERE ${VISIBLE('t')}`, p),
      count(pool, `SELECT count(*)::int AS c FROM recipes r WHERE ${VISIBLE('r')}`, p),
      pool.query(`SELECT t.title, t.starts_on FROM trips t WHERE ${VISIBLE('t')} AND t.starts_on >= current_date
                   ORDER BY t.starts_on LIMIT 1`, p).then((r) => r.rows[0]),
    ]);
    const next = upcoming[0];
    return {
      calendar: {
        stat: next ? `Als Nächstes: ${next.title}` : 'Nichts geplant',
        preview: { items: upcoming.slice(0, 3) },
      },
      tasks: { stat: tasks ? `${tasks} offen` : 'Alles erledigt' },
      shopping: { stat: shopping ? `${n(shopping, 'Artikel', 'Artikel')} auf der Liste` : 'Liste ist leer' },
      bucket: { stat: bucket ? `${bucket} offen` : null },
      dates: { stat: dates ? `${n(dates, 'Date', 'Dates')} geplant` : null },
      wishlist: { stat: wishes ? n(wishes, 'Wunsch', 'Wünsche') : null },
      gifts: { stat: gifts ? n(gifts, 'Idee', 'Ideen') : null },
      notes: { stat: notes ? n(notes, 'Notiz', 'Notizen') : null },
      recipes: { stat: recipes ? n(recipes, 'Rezept', 'Rezepte') : null },
      trips: { stat: trip ? `${trip.title} · ${time.formatShort(trip.starts_on)}` : null },
    };
  },

  async activities({ pool, p, couple, user, today }) {
    const { dayState } = require('./routes/questions');
    const [state, unread, pet, bingo, puzzle, songs] = await Promise.all([
      dayState(pool, couple.id, user.id, today),
      count(pool, `SELECT count(*)::int AS c FROM love_notes WHERE couple_id = $1 AND author_id <> $2 AND read_at IS NULL
                    AND visibility = 'shared' AND send_at <= now()`, p),
      pool.query('SELECT name FROM pets WHERE couple_id = $1 AND $2::bigint IS NOT NULL', p).then((r) => r.rows[0]),
      count(pool, 'SELECT count(*)::int AS c FROM bingo_boards WHERE couple_id = $1 AND archived_at IS NULL AND $2::bigint IS NOT NULL', p),
      count(pool, 'SELECT count(*)::int AS c FROM puzzles WHERE couple_id = $1 AND archived_at IS NULL AND finished_at IS NULL AND $2::bigint IS NOT NULL', p),
      count(pool, `SELECT count(*)::int AS c FROM songs s WHERE ${VISIBLE('s')}`, p),
    ]);
    return {
      questions: {
        stat: state.mine ? (state.theirs ? 'Aufgedeckt' : 'Du hast geantwortet') : 'Noch nicht beantwortet',
        preview: { question: state.question.question },
      },
      lovenotes: { stat: unread ? `${unread} neu` : null, badge: unread > 0 },
      pet: { stat: pet?.name || null },
      bingo: { stat: bingo ? `${bingo} laufend` : null },
      puzzle: { stat: puzzle ? `${puzzle} angefangen` : null },
      music: { stat: songs ? n(songs, 'Song', 'Songs') : null },
    };
  },

  async world({ pool, p }) {
    const [places, mapped, milestones, recent] = await Promise.all([
      count(pool, `SELECT count(*)::int AS c FROM places t WHERE ${VISIBLE('t')}`, p),
      count(pool, `SELECT count(*)::int AS c FROM places t WHERE ${VISIBLE('t')} AND t.latitude IS NOT NULL`, p),
      count(pool, `SELECT count(*)::int AS c FROM milestones t WHERE ${VISIBLE('t')}`, p),
      pool.query(`SELECT t.title FROM places t WHERE ${VISIBLE('t')} ORDER BY t.created_at DESC LIMIT 4`, p).then((r) => r.rows),
    ]);
    return {
      map: { stat: mapped ? `${n(mapped, 'Ort', 'Orte')} auf der Karte` : 'Noch keine Orte', preview: { places: recent } },
      places: { stat: places ? n(places, 'Ort', 'Orte') : null },
      milestones: { stat: milestones ? n(milestones, 'Meilenstein', 'Meilensteine') : null },
    };
  },

  async profile({ pool, user }) {
    const unread = await count(pool, 'SELECT count(*)::int AS c FROM notifications WHERE user_id = $1 AND read_at IS NULL AND show_at <= now()', [user.id]);
    return {
      notifications: { stat: unread ? `${unread} ungelesen` : 'Alles gelesen', badge: unread > 0 },
      profile: { stat: user.profile_completed_at ? 'Steckbrief ausgefüllt' : 'Steckbrief ausfüllen' },
    };
  },
};

/** Live-Infos für einen Bereich; bei Fehlern ein leeres Objekt. */
async function hubStats(key, { pool, couple, user }) {
  const loader = LOADERS[key];
  if (!loader) return {};
  if (key !== 'profile' && !couple) return {};
  try {
    return await loader({ pool, couple, user, today: time.today(), p: [couple?.id, user.id] });
  } catch (err) {
    console.error(`Übersicht ${key}:`, err.message);
    return {};
  }
}

module.exports = { hubStats };
