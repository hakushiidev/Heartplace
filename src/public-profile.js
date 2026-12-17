'use strict';

/**
 * Öffentliches Profil: eine Seite unter /u/<link>, die man selbst freischaltet.
 * Gespeichert in users.settings.publicProfile – dafür ist kein neues SQL nötig.
 * Standard: aus. Heikle Angaben (Geschlecht, Sexualität, Geburtstag, Wohnort)
 * sind erst sichtbar, wenn man sie ausdrücklich anhakt.
 */

const crypto = require('node:crypto');
const { describe } = require('./profile-fields');

// Was man zeigen kann – in der Reihenfolge der Einstellungen
const PARTS = [
  { key: 'avatar', label: 'Profilbild', on: true },
  { key: 'bio', label: 'Über-mich-Text', on: true },
  { key: 'pronouns', label: 'Pronomen', on: true },
  { key: 'hobbies', label: 'Hobbys', on: true },
  { key: 'favorites', label: 'Lieblingsdinge', on: true },
  { key: 'traits', label: 'Wie ich so bin', on: true },
  { key: 'loveLanguages', label: 'Liebessprachen', on: false },
  { key: 'heart', label: 'Freude, Abneigungen und Traum', on: false },
  { key: 'occupation', label: 'Beruf oder Studium', on: false },
  { key: 'hometown', label: 'Wohnort', on: false, sensitive: true },
  { key: 'gender', label: 'Geschlecht', on: false, sensitive: true },
  { key: 'sexuality', label: 'Sexualität', on: false, sensitive: true },
  { key: 'age', label: 'Alter und Sternzeichen', on: false, sensitive: true },
  { key: 'couple', label: 'Beziehungsstatus', on: false },
];

const TOKEN_RE = /^[A-Za-z0-9_-]{16}$/;
const newToken = () => crypto.randomBytes(12).toString('base64url');

/** Einstellungen mit Standardwerten. */
function settingsOf(settings = {}) {
  const raw = settings.publicProfile || {};
  const show = {};
  for (const p of PARTS) show[p.key] = typeof raw.show?.[p.key] === 'boolean' ? raw.show[p.key] : p.on;
  return {
    enabled: raw.enabled === true && TOKEN_RE.test(raw.token || ''),
    token: TOKEN_RE.test(raw.token || '') ? raw.token : null,
    show,
  };
}

/** Formular → neue Einstellungen (Link bleibt, wird bei Bedarf erzeugt). */
function parseSettings(body, current) {
  const show = {};
  for (const p of PARTS) show[p.key] = body[`show_${p.key}`] === 'on';
  const enabled = body.enabled === 'on';
  return { enabled, token: current.token || (enabled ? newToken() : null), show };
}

/** Steckbrief für die öffentliche Seite – nur, was angehakt ist. */
function publicSummary(user, show) {
  const p = user.profile || {};
  const base = describe({ ...p, hidden: [] });
  const factShown = {
    Pronomen: show.pronouns,
    Geschlecht: show.gender,
    Sexualität: show.sexuality,
    Sternzeichen: show.age,
    Wohnort: show.hometown,
    'Beruf oder Studium': show.occupation,
  };
  const facts = base.facts
    .map(([k, v]) => {
      if (k === 'Geburtstag') return show.age ? ['Alter', v.split(' · ')[1]] : null;
      return factShown[k] ? [k, v] : null;
    })
    .filter(Boolean);
  return {
    facts,
    hobbies: show.hobbies ? base.hobbies : [],
    loveLanguages: show.loveLanguages ? base.loveLanguages : [],
    favorites: show.favorites ? base.favorites : [],
    traits: show.traits ? base.traits : [],
    heart: show.heart ? base.heart : [],
  };
}

module.exports = { PARTS, TOKEN_RE, newToken, parseSettings, publicSummary, settingsOf };
