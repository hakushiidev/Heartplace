'use strict';

const { describe } = require('../profile-fields');

// Paarprofil, Partnerprofil und persönliches Design
const express = require('express');
const { allowMultipart, requireAuth, verifyCsrf } = require('../middleware');
const { requireCouple } = require('../couple');
const media = require('../media');
const time = require('../time');
const live = require('../live');

allowMultipart(/^\/couple\/image$/);
allowMultipart(/^\/design\/background$/);

const URL_RE = /^https?:\/\/[^\s]+$/i;
const HEX_RE = /^#[0-9a-f]{6}$/i;

// Gestaltung – alles pro Person in users.settings
const DESIGN = {
  palette: [
    { value: 'strawberry', label: 'Strawberry Milk', swatch: ['#fbe3e8', '#e8798f', '#fff7f8'] },
    { value: 'lavender', label: 'Dreamy Lavender', swatch: ['#ece6fb', '#9a7fd8', '#fbf9ff'] },
    { value: 'matcha', label: 'Matcha Garden', swatch: ['#e4efdc', '#6f9a5c', '#fbfdf8'] },
    { value: 'cloud', label: 'Cloud Nine', swatch: ['#e3eef9', '#6b9bd1', '#f9fcff'] },
    { value: 'peach', label: 'Peach Blossom', swatch: ['#fde6d8', '#e88a5e', '#fffaf6'] },
    { value: 'midnight', label: 'Midnight Love', swatch: ['#1d1a33', '#e48fb4', '#2a2547'] },
  ],
  theme: [
    { value: 'system', label: 'Wie Gerät' }, { value: 'light', label: 'Hell' }, { value: 'dark', label: 'Dunkel' },
  ],
  font: [
    { value: 'classic', label: 'Klassisch', sample: 'Fraunces & Nunito' },
    { value: 'soft', label: 'Weich', sample: 'Nunito' },
    { value: 'playful', label: 'Verspielt', sample: 'Quicksand' },
    { value: 'handwritten', label: 'Handgeschrieben', sample: 'Caveat & Nunito' },
  ],
  background: [
    { value: 'none', label: 'Schlicht' }, { value: 'hearts', label: 'Herzchen' }, { value: 'stars', label: 'Sterne' },
    { value: 'clouds', label: 'Wolken' }, { value: 'dots', label: 'Pünktchen' }, { value: 'gradient', label: 'Farbverlauf' },
    { value: 'custom', label: 'Eigenes Bild' },
  ],
  decor: [
    { value: 'hearts', label: 'Herzen', preview: '♥ ♡ ♥' }, { value: 'stars', label: 'Sterne', preview: '✦ ✧ ✦' },
    { value: 'flowers', label: 'Blumen', preview: '✿ ❀ ✿' }, { value: 'none', label: 'Keine', preview: '–' },
  ],
  icons: [
    { value: 'line', label: 'Linien' }, { value: 'filled', label: 'Gefüllt' }, { value: 'emoji', label: 'Emoji' },
  ],
  widgets: [
    { value: 'soft', label: 'Weich' }, { value: 'outline', label: 'Kontur' }, { value: 'glass', label: 'Glas' }, { value: 'paper', label: 'Papier' },
  ],
  banner: [
    { value: 'sunrise', label: 'Morgenrot' }, { value: 'meadow', label: 'Wiese' }, { value: 'sky', label: 'Himmel' },
    { value: 'dusk', label: 'Dämmerung' }, { value: 'candy', label: 'Zuckerwatte' },
  ],
};

const DEFAULTS = {
  palette: 'strawberry', theme: 'system', font: 'classic', background: 'hearts', decor: 'hearts',
  icons: 'line', widgets: 'soft', banner: 'sunrise', accent: '',
};

/** Gestaltung einer Person mit Standardwerten. */
function designOf(settings = {}) {
  const out = {};
  for (const [key, fallback] of Object.entries(DEFAULTS)) {
    const v = settings[key];
    if (key === 'accent') out.accent = HEX_RE.test(v || '') ? v : '';
    else out[key] = DESIGN[key].some((o) => o.value === v) ? v : fallback;
  }
  out.backgroundMedia = Number.isSafeInteger(settings.backgroundMedia) ? settings.backgroundMedia : null;
  if (out.background === 'custom' && !out.backgroundMedia) out.background = 'hearts';
  return out;
}

async function updateSettings(pool, userId, patch) {
  await pool.query('UPDATE users SET settings = settings || $2::jsonb WHERE id = $1', [userId, JSON.stringify(patch)]);
}

function meRouter(pool, { uploadDir }) {
  const router = express.Router();

  // ======================= Design =======================
  router.use('/design', requireAuth);

  router.get('/design', (req, res) => {
    res.render('design', { title: 'Design', design: designOf(req.user.settings), options: DESIGN, nav: 'profile' });
  });

  router.post('/design', async (req, res, next) => {
    try {
      const patch = {};
      for (const key of Object.keys(DEFAULTS)) {
        if (!(key in req.body)) continue;
        const v = String(req.body[key]);
        if (key === 'accent') patch.accent = HEX_RE.test(v) && req.body.accent_on === 'on' ? v.toLowerCase() : '';
        else if (DESIGN[key].some((o) => o.value === v)) patch[key] = v;
      }
      if (patch.background === 'custom' && !designOf(req.user.settings).backgroundMedia) patch.background = 'hearts';
      await updateSettings(pool, req.user.id, patch);
      req.flash('success', 'Dein Design wurde gespeichert.');
      res.redirect(req.body.back === 'profile' ? '/profile' : '/design');
    } catch (err) {
      next(err);
    }
  });

  router.post('/design/reset', async (req, res, next) => {
    try {
      await updateSettings(pool, req.user.id, { ...DEFAULTS });
      req.flash('success', 'Design zurückgesetzt.');
      res.redirect('/design');
    } catch (err) {
      next(err);
    }
  });

  router.post('/design/background', media.imageUpload('background'), verifyCsrf, async (req, res, next) => {
    if (req.uploadError || !req.file) {
      req.flash('error', req.uploadError || 'Bitte wähle ein Bild aus.');
      return res.redirect('/design#background');
    }
    try {
      const old = designOf(req.user.settings).backgroundMedia;
      const id = await media.storeImage(pool, uploadDir, {
        input: req.file.path, ownerId: req.user.id, purpose: 'background', sizes: [1600], visibility: 'private',
      });
      await updateSettings(pool, req.user.id, { background: 'custom', backgroundMedia: id });
      if (old) await media.deleteMedia(pool, uploadDir, old, req.user.id);
      req.flash('success', 'Hintergrundbild gespeichert.');
      res.redirect('/design#background');
    } catch (err) {
      if (err instanceof media.MediaError) {
        req.flash('error', err.message);
        return res.redirect('/design#background');
      }
      next(err);
    }
  });

  router.post('/design/background/delete', async (req, res, next) => {
    try {
      const old = designOf(req.user.settings).backgroundMedia;
      await updateSettings(pool, req.user.id, { background: 'hearts', backgroundMedia: null });
      if (old) await media.deleteMedia(pool, uploadDir, old, req.user.id);
      res.redirect('/design#background');
    } catch (err) {
      next(err);
    }
  });

  // ======================= Partnerprofil =======================
  router.get('/profile/partner', requireAuth, requireCouple(pool), async (req, res, next) => {
    try {
      const partner = res.locals.partner;
      if (!partner) return next();
      const { partnerShares } = require('./cycle');
      res.render('partner-profile', {
        title: partner.display_name, nav: 'profile', p: partner, nickname: null,
        summary: describe(partner.profile || {}, { forPartner: true }),
        cycleShared: await partnerShares(pool, partner.id),
      });
    } catch (err) { next(err); }
  });

  // ======================= Paarprofil =======================
  router.use('/couple', requireAuth, requireCouple(pool), (req, res, next) => {
    res.locals.nav = 'profile';
    next();
  });

  async function loadCouple(req) {
    const { rows } = await pool.query('SELECT * FROM couples WHERE id = $1', [req.couple.id]);
    return rows[0];
  }

  function nicknamesOf(couple, req, res) {
    const n = couple.nicknames || {};
    return { mine: n[String(req.user.id)] || '', partner: res.locals.partner ? n[String(res.locals.partner.id)] || '' : '' };
  }

  router.get('/couple', async (req, res, next) => {
    try {
      const couple = await loadCouple(req);
      const since = couple.together_since;
      res.render('couple', {
        title: 'Paarprofil', c: couple, nick: nicknamesOf(couple, req, res), error: null,
        days: since ? time.diffDays(since, time.today()) : null,
        editing: req.query.edit === '1',
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/couple', async (req, res, next) => {
    try {
      const couple = await loadCouple(req);
      const name = String(req.body.name || '').trim().slice(0, 80) || null;
      const description = String(req.body.description || '').trim().replace(/\r\n/g, '\n').slice(0, 1000);
      const since = String(req.body.together_since || '');
      const songTitle = String(req.body.song_title || '').trim().slice(0, 160) || null;
      const songUrl = String(req.body.song_url || '').trim();
      const errors = [];
      if (since && (!time.isDate(since) || since > time.today())) errors.push('Bitte wähle ein Datum, das nicht in der Zukunft liegt.');
      if (songUrl && (!URL_RE.test(songUrl) || songUrl.length > 2000)) errors.push('Der Song-Link muss mit https:// beginnen.');
      if (errors.length) {
        return res.status(400).render('couple', {
          title: 'Paarprofil', c: { ...couple, name, description, together_since: since, song_title: songTitle, song_url: songUrl },
          nick: { mine: req.body.nick_mine || '', partner: req.body.nick_partner || '' }, error: errors.join(' '), days: null, editing: true,
        });
      }
      const nicknames = { ...(couple.nicknames || {}) };
      const setNick = (id, v) => {
        const value = String(v || '').trim().slice(0, 40);
        if (value) nicknames[String(id)] = value; else delete nicknames[String(id)];
      };
      setNick(req.user.id, req.body.nick_mine);
      if (res.locals.partner) setNick(res.locals.partner.id, req.body.nick_partner);
      await pool.query(
        `UPDATE couples SET name = $2, description = $3, together_since = $4, song_title = $5, song_url = $6, nicknames = $7
          WHERE id = $1`,
        [req.couple.id, name, description, since || null, songTitle, songUrl || null, JSON.stringify(nicknames)],
      );
      live.sync(req.couple.id, '/couple', req.user.id);
      req.flash('success', 'Paarprofil gespeichert.');
      res.redirect('/couple');
    } catch (err) {
      next(err);
    }
  });

  router.post('/couple/image', media.imageUpload('image'), verifyCsrf, async (req, res, next) => {
    const kind = req.body.kind === 'banner' ? 'banner' : 'avatar';
    if (req.uploadError || !req.file) {
      req.flash('error', req.uploadError || 'Bitte wähle ein Bild aus.');
      return res.redirect('/couple?edit=1');
    }
    try {
      const couple = await loadCouple(req);
      const column = kind === 'banner' ? 'banner_media_id' : 'avatar_media_id';
      const id = await media.storeImage(pool, uploadDir, {
        input: req.file.path, ownerId: req.user.id, purpose: `couple_${kind}`,
        sizes: kind === 'banner' ? [1600] : [256], square: kind === 'avatar', visibility: 'shared',
      });
      await pool.query(`UPDATE couples SET ${column} = $2 WHERE id = $1`, [req.couple.id, id]);
      // Altes Bild nur löschen, wenn es von dieser Person stammt (sonst bleibt es beim Partner)
      if (couple[column]) await media.deleteMedia(pool, uploadDir, couple[column], req.user.id);
      live.sync(req.couple.id, '/couple', req.user.id);
      req.flash('success', kind === 'banner' ? 'Banner gespeichert.' : 'Paarbild gespeichert.');
      res.redirect('/couple');
    } catch (err) {
      if (err instanceof media.MediaError) {
        req.flash('error', err.message);
        return res.redirect('/couple?edit=1');
      }
      next(err);
    }
  });

  router.post('/couple/image/delete', async (req, res, next) => {
    try {
      const couple = await loadCouple(req);
      const column = req.body.kind === 'banner' ? 'banner_media_id' : 'avatar_media_id';
      if (couple[column]) {
        await pool.query(`UPDATE couples SET ${column} = NULL WHERE id = $1`, [req.couple.id]);
        await media.deleteMedia(pool, uploadDir, couple[column], req.user.id);
      }
      res.redirect('/couple?edit=1');
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { DESIGN, DEFAULTS, designOf, meRouter };
