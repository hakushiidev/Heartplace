'use strict';

const time = require('./time');
const { calendarItems, nextOccurrence } = require('./calendar');
const { MOODS, quoteFor } = require('./dashboard-content');

const SIZES = ['s', 'm', 'l'];
const SIZE_LABELS = { s: 'Klein', m: 'Mittel', l: 'Breit' };
const VISIBLE = (a) => `${a}.couple_id = $1 AND (${a}.created_by = $2 OR ${a}.visibility = 'shared')`;

/** Zeitraum in Jahren, Monaten, Tagen. */
function duration(from, to) {
  let years = Number(to.slice(0, 4)) - Number(from.slice(0, 4));
  if (time.addMonths(from, years * 12) > to) years--;
  let cursor = time.addMonths(from, years * 12);
  let months = 0;
  while (time.addMonths(from, years * 12 + months + 1) <= to) months++;
  cursor = time.addMonths(from, years * 12 + months);
  return { years, months, days: time.diffDays(cursor, to) };
}

function sinceDate(ctx) {
  return ctx.couple.together_since || time.today(ctx.couple.created_at);
}

/**
 * Widgets: label, description, size (Standard), config (Felder) und load(ctx)
 * für die Daten. ctx: { pool, couple, user, partner, today, config }.
 */
const WIDGETS = {
  counter: {
    label: 'Zusammen seit',
    description: 'Wie lange ihr schon ein Paar seid.',
    size: 's',
    half: true,
    async load(ctx) {
      const since = sinceDate(ctx);
      return { since, total: time.diffDays(since, ctx.today), ...duration(since, ctx.today), exact: !!ctx.couple.together_since };
    },
  },
  anniversary: {
    label: 'Countdown',
    description: 'Tage bis zum nächsten Jahrestag und zu Geburtstagen.',
    size: 's',
    half: true,
    async load(ctx) {
      const list = [];
      const since = ctx.couple.together_since;
      if (since) {
        const date = time.nextAnniversary(since, ctx.today);
        const years = Number(date.slice(0, 4)) - Number(since.slice(0, 4));
        if (years >= 1) list.push({ title: `${years}. Jahrestag`, date, days: time.diffDays(ctx.today, date) });
      }
      const { rows } = await ctx.pool.query(
        `SELECT t.title, t.start_date, t.recurrence, t.recurrence_until FROM events t
          WHERE ${VISIBLE('t')} AND t.category IN ('geburtstag', 'jahrestag')`,
        [ctx.couple.id, ctx.user.id],
      );
      for (const e of rows) {
        const date = nextOccurrence(e, ctx.today);
        if (date) list.push({ title: e.title, date, days: time.diffDays(ctx.today, date) });
      }
      list.sort((a, b) => a.days - b.days);
      return { list: list.slice(0, 3) };
    },
  },
  photo: {
    label: 'Paarfoto',
    description: 'Ein Lieblingsfoto von euch.',
    size: 'm',
    tall: true,
    config: [{ name: 'photo_id', label: 'Foto', type: 'photo' }],
    async load(ctx) {
      const params = [ctx.couple.id, ctx.user.id];
      let sql = `SELECT p.id, p.media_id, p.caption FROM photos p WHERE ${VISIBLE('p')}`;
      if (ctx.config.photo_id) {
        params.push(ctx.config.photo_id);
        sql += ` ORDER BY (p.id = $3) DESC, p.is_favorite DESC, p.taken_at DESC LIMIT 1`;
      } else {
        sql += ' ORDER BY p.is_favorite DESC, p.taken_at DESC LIMIT 1';
      }
      const { rows } = await ctx.pool.query(sql, params);
      return { photo: rows[0] || null };
    },
  },
  question: {
    label: 'Frage des Tages',
    description: 'Jeden Tag eine Frage für euch beide.',
    size: 'm',
    async load(ctx) {
      // erst hier laden, um einen Kreisbezug zu vermeiden
      const { dayState } = require('./routes/questions');
      const state = await dayState(ctx.pool, ctx.couple.id, ctx.user.id, ctx.today);
      return { ...state, question: state.question.question };
    },
  },
  mood: {
    label: 'Stimmung',
    description: 'Wie es euch gerade geht.',
    size: 's',
    half: true,
    async load(ctx) {
      const ids = [ctx.user.id, ctx.partner?.id].filter(Boolean);
      // Neuester Eintrag je Person; vom Partner nur geteilte
      const { rows } = await ctx.pool.query(
        `SELECT DISTINCT ON (user_id) user_id, mood, note, created_at AS updated_at FROM mood_entries
          WHERE couple_id = $1 AND user_id = ANY($2::bigint[]) AND (user_id = $3 OR visibility = 'shared')
          ORDER BY user_id, created_at DESC`,
        [ctx.couple.id, ids, ctx.user.id],
      );
      const find = (id) => {
        const row = rows.find((r) => String(r.user_id) === String(id));
        return row ? { ...row, info: MOODS.find((m) => m.value === row.mood) } : null;
      };
      return { mine: find(ctx.user.id), theirs: ctx.partner ? find(ctx.partner.id) : null, moods: MOODS };
    },
  },
  next_date: {
    label: 'Nächstes Date',
    description: 'Euer nächstes geplantes Date.',
    size: 's',
    half: true,
    async load(ctx) {
      const items = await calendarItems(ctx.pool, { coupleId: ctx.couple.id, userId: ctx.user.id }, ctx.today, time.addDays(ctx.today, 365));
      const next = items.find((i) => i.category === 'date_night') || null;
      return { next, days: next ? time.diffDays(ctx.today, next.date) : null };
    },
  },
  memories: {
    label: 'Letzte Erinnerungen',
    description: 'Eure neuesten Momente.',
    size: 'l',
    config: [{ name: 'count', label: 'Anzahl', type: 'select', options: ['3', '4', '6'], default: '4' }],
    async load(ctx) {
      const count = Number(['3', '4', '6'].includes(ctx.config.count) ? ctx.config.count : 4);
      const { rows } = await ctx.pool.query(
        `SELECT m.id, m.title, m.happened_on, m.location,
                (SELECT a.media_id FROM attachments a WHERE a.resource = 'memories' AND a.item_id = m.id ORDER BY a.position, a.id LIMIT 1) AS media_id
           FROM memories m WHERE ${VISIBLE('m')} AND m.archived_at IS NULL ORDER BY m.happened_on DESC, m.id DESC LIMIT $3`,
        [ctx.couple.id, ctx.user.id, count],
      );
      return { items: rows };
    },
  },
  love_notes: {
    label: 'Liebesnachrichten',
    description: 'Kleine Nachrichten füreinander.',
    size: 's',
    tall: true,
    async load(ctx) {
      const { rows } = await ctx.pool.query(
        `SELECT n.id, n.body, n.author_id, n.read_at, n.send_at AS created_at, n.sticker, n.color, u.display_name AS author_name
           FROM love_notes n JOIN users u ON u.id = n.author_id
           LEFT JOIN love_note_flags f ON f.note_id = n.id AND f.user_id = $2
          WHERE n.couple_id = $1 AND f.archived_at IS NULL
            AND (n.author_id = $2 OR (n.visibility = 'shared' AND n.send_at <= now()))
          ORDER BY n.send_at DESC LIMIT 3`,
        [ctx.couple.id, ctx.user.id],
      );
      return { notes: rows };
    },
    // Nach dem Anzeigen als gelesen markieren
    async after(ctx) {
      await ctx.pool.query(
        `UPDATE love_notes SET read_at = now()
          WHERE couple_id = $1 AND author_id <> $2 AND read_at IS NULL AND visibility = 'shared' AND send_at <= now()`,
        [ctx.couple.id, ctx.user.id],
      );
    },
  },
  bucket: {
    label: 'Bucket List',
    description: 'Wie viel ihr schon erlebt habt.',
    size: 's',
    half: true,
    async load(ctx) {
      const { rows } = await ctx.pool.query(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE t.status = 'done')::int AS done,
                (SELECT t2.title FROM bucket_items t2 WHERE ${VISIBLE('t2')} AND t2.status = 'open'
                  ORDER BY t2.priority DESC, t2.created_at LIMIT 1) AS next_title
           FROM bucket_items t WHERE ${VISIBLE('t')}`,
        [ctx.couple.id, ctx.user.id],
      );
      return rows[0];
    },
  },
  stats: {
    label: 'Unsere Statistik',
    description: 'Fotos, Momente, Dates und mehr in Zahlen.',
    size: 'm',
    async load(ctx) {
      const { rows } = await ctx.pool.query(
        `SELECT
           (SELECT count(*) FROM photos p WHERE ${VISIBLE('p')})::int AS photos,
           (SELECT count(*) FROM memories m WHERE ${VISIBLE('m')})::int AS memories,
           (SELECT count(*) FROM date_ideas d WHERE ${VISIBLE('d')} AND d.status = 'done')::int AS dates,
           (SELECT count(*) FROM bucket_items b WHERE ${VISIBLE('b')} AND b.status = 'done')::int AS bucket,
           (SELECT count(*) FROM trips t WHERE ${VISIBLE('t')})::int AS trips,
           (SELECT count(*) FROM love_notes n WHERE n.couple_id = $1 AND n.visibility = 'shared' AND n.send_at <= now())::int AS notes`,
        [ctx.couple.id, ctx.user.id],
      );
      return { ...rows[0], days: time.diffDays(sinceDate(ctx), ctx.today) };
    },
  },
  calendar: {
    label: 'Kalender',
    description: 'Was in den nächsten Tagen ansteht.',
    size: 'm',
    config: [{ name: 'days', label: 'Zeitraum', type: 'select', options: ['7', '14', '30'], default: '7', suffix: 'Tage' }],
    async load(ctx) {
      const days = Number(['7', '14', '30'].includes(ctx.config.days) ? ctx.config.days : 7);
      const items = await calendarItems(ctx.pool, {
        coupleId: ctx.couple.id, userId: ctx.user.id, togetherSince: ctx.couple.together_since,
      }, ctx.today, time.addDays(ctx.today, days - 1));
      return { items: items.slice(0, 5), more: Math.max(0, items.length - 5), days };
    },
  },
  quote: {
    label: 'Gedanke des Tages',
    description: 'Ein kleiner Gedanke für euren Tag.',
    size: 's',
    half: true,
    async load(ctx) {
      return { quote: quoteFor(ctx.today) };
    },
  },
};

// Ergibt ein Bento-Raster: Klein = 1/3, Mittel = 2/3 Breite
const DEFAULT_ORDER = ['counter', 'question', 'photo', 'mood', 'next_date', 'love_notes', 'calendar', 'anniversary',
  'bucket', 'memories', 'stats', 'quote'];

function defaultLayout() {
  return DEFAULT_ORDER.map((type) => ({ type, size: WIDGETS[type].size, hidden: false, config: {} }));
}

/** Gespeicherte Anordnung prüfen und bereinigen. */
function normalizeLayout(raw) {
  if (!Array.isArray(raw)) return defaultLayout();
  const seen = new Set();
  const out = [];
  for (const w of raw) {
    if (!w || !WIDGETS[w.type] || seen.has(w.type)) continue;
    seen.add(w.type);
    const config = {};
    for (const f of WIDGETS[w.type].config || []) {
      const v = w.config?.[f.name];
      if (f.type === 'select' && f.options.includes(String(v))) config[f.name] = String(v);
      if (f.type === 'photo' && /^\d{1,18}$/.test(String(v ?? ''))) config[f.name] = String(v);
    }
    out.push({ type: w.type, size: SIZES.includes(w.size) ? w.size : WIDGETS[w.type].size, hidden: !!w.hidden, config });
  }
  return out;
}

// Größen und Reihenfolge der früheren Standard-Anordnung. Wer daran nichts
// geändert hat, bekommt automatisch das neue Bento-Raster.
const OLD_SIZES = { counter: 'm', anniversary: 's', photo: 'm', question: 'm', mood: 's', next_date: 's', memories: 'l',
  love_notes: 'm', bucket: 's', stats: 'm', calendar: 'm', quote: 's' };
const OLD_ORDER = ['counter', 'question', 'photo', 'mood', 'next_date', 'anniversary', 'love_notes', 'calendar',
  'memories', 'bucket', 'stats', 'quote'];

function upgradeLayout(layout) {
  if (!layout.every((w) => OLD_SIZES[w.type] === w.size)) return layout;
  const sized = layout.map((w) => ({ ...w, size: WIDGETS[w.type].size }));
  const types = sized.map((w) => w.type);
  const oldOrder = OLD_ORDER.filter((t) => types.includes(t));
  if (types.join() !== oldOrder.join()) return sized;
  const rank = (t) => DEFAULT_ORDER.indexOf(t);
  return sized.sort((a, b) => rank(a.type) - rank(b.type));
}

async function loadLayout(pool, userId) {
  const { rows } = await pool.query('SELECT layout FROM dashboard_layouts WHERE user_id = $1', [userId]);
  return rows[0] ? upgradeLayout(normalizeLayout(rows[0].layout)) : defaultLayout();
}

async function saveLayout(pool, userId, layout) {
  await pool.query(
    `INSERT INTO dashboard_layouts (user_id, layout, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (user_id) DO UPDATE SET layout = EXCLUDED.layout, updated_at = now()`,
    [userId, JSON.stringify(normalizeLayout(layout))],
  );
}

module.exports = { upgradeLayout, DEFAULT_ORDER, SIZES, SIZE_LABELS, WIDGETS, defaultLayout, duration, loadLayout, normalizeLayout, saveLayout };
