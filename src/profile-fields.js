'use strict';

/**
 * Steckbrief: Felder, Auswahlwerte, Prüfung und Anzeige.
 * Gespeichert als JSON in users.profile. Alles ist nur für die verbundene
 * Person sichtbar; einzelne heikle Angaben lassen sich auch vor ihr verbergen.
 */

const time = require('./time');

const opt = (value, label) => ({ value, label });
const NONE = opt('none', 'Keine Angabe');
const OWN = opt('own', 'Eigene Angabe …');

const GENDERS = [
  opt('woman', 'Frau'), opt('man', 'Mann'), opt('nonbinary', 'Nicht-binär'), opt('genderfluid', 'Genderfluid'),
  opt('agender', 'Agender'), opt('trans_woman', 'Trans Frau'), opt('trans_man', 'Trans Mann'), OWN, NONE,
];

const SEXUALITIES = [
  opt('hetero', 'Heterosexuell'), opt('gay', 'Schwul'), opt('lesbian', 'Lesbisch'), opt('bi', 'Bisexuell'),
  opt('pan', 'Pansexuell'), opt('ace', 'Asexuell'), opt('demi', 'Demisexuell'), opt('queer', 'Queer'),
  opt('questioning', 'Noch am Entdecken'), OWN, NONE,
];

const PRONOUNS = ['sie/ihr', 'er/ihm', 'they/them', 'sie/they', 'er/they', 'keine Pronomen, nur Name'];

const LOVE_LANGUAGES = [
  opt('words', 'Liebe Worte'), opt('time', 'Gemeinsame Zeit'), opt('gifts', 'Kleine Geschenke'),
  opt('service', 'Hilfsbereitschaft'), opt('touch', 'Körperliche Nähe'),
];

// Kleine Entweder-oder-Fragen
const TRAITS = [
  { key: 'rhythm', label: 'Morgens oder abends?', options: [opt('early', 'Frühaufsteher*in 🌅'), opt('night', 'Nachteule 🌙'), opt('both', 'Je nach Tag')] },
  { key: 'drink', label: 'Kaffee oder Tee?', options: [opt('coffee', 'Kaffee ☕'), opt('tea', 'Tee 🍵'), opt('both', 'Beides'), opt('neither', 'Keins von beiden')] },
  { key: 'pets', label: 'Hund oder Katze?', options: [opt('dog', 'Hund 🐶'), opt('cat', 'Katze 🐱'), opt('both', 'Beide'), opt('neither', 'Lieber keins')] },
  { key: 'social', label: 'Eher ruhig oder gesellig?', options: [opt('intro', 'Eher ruhig'), opt('ambi', 'Mal so, mal so'), opt('extro', 'Gern unter Leuten')] },
  { key: 'weekend', label: 'Perfektes Wochenende?', options: [opt('home', 'Zuhause kuscheln 🛋️'), opt('out', 'Raus und was erleben 🏞️'), opt('mix', 'Ein bisschen von beidem')] },
];

// Freitextfelder (Schlüssel, Bezeichnung, Abschnitt, Platzhalter, Länge)
const TEXTS = [
  { key: 'hometown', label: 'Wohnort', section: 'about', placeholder: 'z. B. Hamburg', max: 80 },
  { key: 'occupation', label: 'Beruf oder Studium', section: 'about', placeholder: 'z. B. Grafikdesign', max: 80 },
  { key: 'food', label: 'Lieblingsessen', section: 'favorites', placeholder: 'z. B. Lasagne', max: 80 },
  { key: 'movie', label: 'Lieblingsfilm oder -serie', section: 'favorites', placeholder: '', max: 80 },
  { key: 'music', label: 'Lieblingsmusik', section: 'favorites', placeholder: 'Band, Genre oder Song', max: 80 },
  { key: 'book', label: 'Lieblingsbuch', section: 'favorites', placeholder: '', max: 80 },
  { key: 'place', label: 'Lieblingsort', section: 'favorites', placeholder: '', max: 80 },
  { key: 'color', label: 'Lieblingsfarbe', section: 'favorites', placeholder: '', max: 40 },
  { key: 'joy', label: 'Damit machst du mir eine Freude', section: 'heart', placeholder: 'z. B. Frühstück am Bett, Zettelchen …', max: 300 },
  { key: 'dislike', label: 'Das mag ich gar nicht', section: 'heart', placeholder: 'z. B. Koriander, kalte Füße …', max: 300 },
  { key: 'dream', label: 'Ein Traum von mir', section: 'heart', placeholder: '', max: 300 },
];

// Angaben, die man vor dem Partner verbergen kann
const HIDEABLE = ['gender', 'sexuality', 'birthday'];
const HOBBY_MAX = 20;

const ZODIAC = [
  ['01-20', 'Steinbock ♑'], ['02-19', 'Wassermann ♒'], ['03-21', 'Fische ♓'], ['04-20', 'Widder ♈'],
  ['05-21', 'Stier ♉'], ['06-21', 'Zwillinge ♊'], ['07-23', 'Krebs ♋'], ['08-23', 'Löwe ♌'],
  ['09-23', 'Jungfrau ♍'], ['10-23', 'Waage ♎'], ['11-22', 'Skorpion ♏'], ['12-22', 'Schütze ♐'], ['12-32', 'Steinbock ♑'],
];

function zodiac(date) {
  if (!time.isDate(date || '')) return null;
  const md = date.slice(5);
  return ZODIAC.find(([until]) => md < until)[1];
}

function age(date, today = time.today()) {
  if (!time.isDate(date || '')) return null;
  let years = Number(today.slice(0, 4)) - Number(date.slice(0, 4));
  if (today.slice(5) < date.slice(5)) years -= 1;
  return years;
}

const text = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const pick = (list, v) => (list.some((o) => o.value === v) ? v : '');

function parseHobbies(raw) {
  const list = String(raw ?? '').split(/[,\n]/).map((s) => text(s, 30)).filter(Boolean);
  const seen = new Set();
  return list.filter((h) => { const k = h.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, HOBBY_MAX);
}

/** Formulardaten → bereinigtes Profil und Fehler. */
function parseProfile(body) {
  const p = {
    pronouns: text(body.pronouns, 40),
    gender: pick(GENDERS, body.gender),
    genderOwn: text(body.genderOwn, 40),
    sexuality: pick(SEXUALITIES, body.sexuality),
    sexualityOwn: text(body.sexualityOwn, 40),
    birthday: '',
    hobbies: parseHobbies(body.hobbies),
    loveLanguages: [].concat(body.loveLanguages || []).filter((v) => LOVE_LANGUAGES.some((o) => o.value === v)),
    traits: {},
    hidden: [].concat(body.hidden || []).filter((v) => HIDEABLE.includes(v)),
  };
  for (const t of TEXTS) p[t.key] = text(body[t.key], t.max);
  for (const t of TRAITS) { const v = pick(t.options, body[`trait_${t.key}`]); if (v) p.traits[t.key] = v; }
  if (p.gender !== 'own') p.genderOwn = '';
  if (p.sexuality !== 'own') p.sexualityOwn = '';

  const errors = {};
  const bday = String(body.birthday || '');
  if (bday) {
    if (!time.isDate(bday) || bday > time.today() || bday < '1900-01-01') errors.birthday = 'Bitte gib ein gültiges Geburtsdatum an.';
    else p.birthday = bday;
  }
  if (!p.gender) errors.gender = 'Bitte wähle etwas aus – „Keine Angabe“ ist auch in Ordnung.';
  else if (p.gender === 'own' && !p.genderOwn) errors.gender = 'Bitte trag deine eigene Angabe ein.';
  if (!p.sexuality) errors.sexuality = 'Bitte wähle etwas aus – „Keine Angabe“ ist auch in Ordnung.';
  else if (p.sexuality === 'own' && !p.sexualityOwn) errors.sexuality = 'Bitte trag deine eigene Angabe ein.';
  if (!p.hobbies.length) errors.hobbies = 'Verrate mindestens ein Hobby oder etwas, das du gern machst.';
  return { profile: p, errors };
}

/** Ist der Steckbrief so weit ausgefüllt, dass man sich verbinden kann? */
function isComplete(p = {}) {
  return !Object.keys(parseProfile({ ...p, hobbies: (p.hobbies || []).join(','), birthday: p.birthday || '' }).errors).length;
}

const labelOf = (list, v) => list.find((o) => o.value === v)?.label || '';

/** Profil → Liste für die Anzeige. forPartner blendet Verborgenes aus. */
function describe(p = {}, { forPartner = false } = {}) {
  const hidden = new Set(forPartner ? p.hidden || [] : []);
  const shown = (key, v) => (v && !hidden.has(key) ? v : '');
  const gender = p.gender === 'own' ? p.genderOwn : p.gender === 'none' ? '' : labelOf(GENDERS, p.gender);
  const sexuality = p.sexuality === 'own' ? p.sexualityOwn : p.sexuality === 'none' ? '' : labelOf(SEXUALITIES, p.sexuality);
  const bday = shown('birthday', p.birthday);
  const facts = [
    ['Pronomen', p.pronouns],
    ['Geschlecht', shown('gender', gender)],
    ['Sexualität', shown('sexuality', sexuality)],
    ['Geburtstag', bday ? `${time.formatDate(bday)} · ${age(bday)} Jahre` : ''],
    ['Sternzeichen', bday ? zodiac(bday) : ''],
    ...TEXTS.filter((t) => t.section === 'about').map((t) => [t.label, p[t.key]]),
  ].filter(([, v]) => v);
  return {
    facts,
    hobbies: p.hobbies || [],
    loveLanguages: (p.loveLanguages || []).map((v) => labelOf(LOVE_LANGUAGES, v)).filter(Boolean),
    favorites: TEXTS.filter((t) => t.section === 'favorites' && p[t.key]).map((t) => [t.label, p[t.key]]),
    traits: TRAITS.filter((t) => p.traits?.[t.key]).map((t) => [t.label, labelOf(t.options, p.traits[t.key])]),
    heart: TEXTS.filter((t) => t.section === 'heart' && p[t.key]).map((t) => [t.label, p[t.key]]),
  };
}

const PROFILE_OPTIONS = { GENDERS, SEXUALITIES, PRONOUNS, LOVE_LANGUAGES, TRAITS, TEXTS, HIDEABLE };

module.exports = { PROFILE_OPTIONS, age, describe, isComplete, parseProfile, zodiac };
