'use strict';

// Navigation: Hauptbereiche und ihre Unterseiten. icon verweist auf ein
// Symbol aus views/partials/icon.ejs.
const SECTIONS = {
  memories: {
    label: 'Erinnerungen',
    path: '/memories',
    icon: 'camera',
    intro: 'Eure Fotos, Momente und Zeitkapseln an einem Ort.',
    items: [
      { key: 'photos', label: 'Fotos', path: '/photos', icon: 'image', description: 'Eure gemeinsame Galerie mit Kommentaren, Favoriten und Slideshow.' },
      { key: 'albums', label: 'Alben', path: '/albums', icon: 'album', description: 'Fotos in Alben sortieren: Urlaub, Date Nights, Alltag …' },
      { key: 'memories', label: 'Momente', path: '/memories/cards', icon: 'sparkle', description: 'Besondere Momente als Karten mit Fotos, Ort und Datum.' },
      { key: 'timeline', label: 'Timeline', path: '/timeline', icon: 'timeline', description: 'Eure Geschichte in zeitlicher Reihenfolge.' },
      { key: 'onthisday', label: 'An diesem Tag', path: '/on-this-day', icon: 'calendar', description: 'Was ihr heute vor einem oder mehreren Jahren erlebt habt.' },
      { key: 'capsules', label: 'Zeitkapseln', path: '/capsules', icon: 'capsule', description: 'Nachrichten an die Zukunft, die sich erst am Stichtag öffnen.' },
    ],
  },
  planner: {
    label: 'Planer',
    path: '/planner',
    icon: 'calendar',
    intro: 'Alles, was ihr gemeinsam plant und organisiert.',
    items: [
      { key: 'calendar', label: 'Kalender', path: '/calendar', icon: 'calendar', description: 'Termine, Geburtstage, Jahrestage und Date Nights.' },
      { key: 'dates', label: 'Dates', path: '/dates', icon: 'heart', description: 'Date-Ideen sammeln, Dates planen und Erlebtes archivieren.' },
      { key: 'bucket', label: 'Bucket List', path: '/bucket', icon: 'star', description: 'Was ihr irgendwann gemeinsam erleben wollt.' },
      { key: 'wishlist', label: 'Wunschliste', path: '/wishlist', icon: 'gift', description: 'Wünsche mit Link, Bild und Priorität.' },
      { key: 'shopping', label: 'Einkauf', path: '/shopping', icon: 'basket', description: 'Die gemeinsame Einkaufsliste, live für euch beide.' },
      { key: 'tasks', label: 'Aufgaben', path: '/tasks', icon: 'check', description: 'Gemeinsame To-dos mit Verantwortlichen und Fälligkeit.' },
      { key: 'trips', label: 'Reisen', path: '/trips', icon: 'plane', description: 'Ziele, Unterkünfte, Aktivitäten und Packlisten.' },
      { key: 'gifts', label: 'Geschenke', path: '/gifts', icon: 'gift', description: 'Geschenkideen mit Anlass und Budget, auf Wunsch geheim.' },
      { key: 'notes', label: 'Notizen', path: '/notes', icon: 'note', description: 'Gemeinsame Notizen, die ihr beide bearbeiten könnt.' },
      { key: 'recipes', label: 'Rezepte', path: '/recipes', icon: 'cook', description: 'Lieblingsrezepte mit Zutaten und Zubereitung.' },
    ],
  },
  activities: {
    label: 'Aktivitäten',
    path: '/activities',
    icon: 'sparkle',
    intro: 'Kleine Spiele, Fragen und Rituale für euch zwei – ohne Punkte, ohne Druck.',
    items: [
      { key: 'questions', label: 'Tagesfrage', path: '/questions', icon: 'chat', description: 'Jeden Tag eine neue Frage. Ihr antwortet getrennt und deckt gemeinsam auf.' },
      { key: 'quiz', label: 'Paar-Quiz', path: '/quiz', icon: 'quiz', description: 'Quizrunden über eure Interessen und Erlebnisse – vergleicht eure Antworten.' },
      { key: 'mood', label: 'Stimmung', path: '/mood', icon: 'smile', description: 'Haltet fest, wie es euch geht, und seht eure Stimmungshistorie.' },
      { key: 'lovenotes', label: 'Love Notes', path: '/love-notes', icon: 'mail', description: 'Liebesbriefe mit Bildern und Stickern, geplant oder sofort – und euer Pinboard.' },
      { key: 'jar', label: 'Nachrichtenglas', path: '/jar', icon: 'jar', description: 'Zieht eine zufällige liebe Nachricht aus dem Glas.' },
      { key: 'dategen', label: 'Date-Generator', path: '/date-generator', icon: 'dice', description: 'Zufällige Date-Ideen nach Kategorie – direkt in den Planer übernehmen.' },
      { key: 'wyr', label: 'Würdest du lieber', path: '/play/wyr', icon: 'split', description: 'Zwei Möglichkeiten, ihr wählt getrennt – dann wird verglichen.' },
      { key: 'tot', label: 'This or That', path: '/play/tot', icon: 'swap', description: 'Entweder-oder-Fragen beantworten und eure Antworten vergleichen.' },
      { key: 'bingo', label: 'Paar-Bingo', path: '/bingo', icon: 'grid', description: 'Gemeinsames Bingo mit eigenen Vorlagen.' },
      { key: 'wheel', label: 'Entscheidungsrad', path: '/wheel', icon: 'wheel', description: 'Film, Restaurant oder Date? Das Rad entscheidet.' },
      { key: 'pet', label: 'Haustier', path: '/pet', icon: 'paw', description: 'Euer gemeinsames virtuelles Haustier – gestalten und knuddeln.' },
      { key: 'puzzle', label: 'Puzzle', path: '/puzzle', icon: 'puzzle', description: 'Gemeinsam ein Puzzle legen, mit Motiven oder euren Fotos.' },
      { key: 'music', label: 'Musik', path: '/music', icon: 'music', description: 'Eure gemeinsame Song-Sammlung mit Links und Covern.' },
    ],
  },
  world: {
    label: 'Unsere Welt',
    path: '/world',
    icon: 'globe',
    intro: 'Eure Orte, Meilensteine und alles in Zahlen.',
    items: [
      { key: 'map', label: 'Karte', path: '/map', icon: 'pin', description: 'Alle eure besonderen Orte auf einer Karte.' },
      { key: 'places', label: 'Orte', path: '/places', icon: 'pin', description: 'Orte mit Fotos, Besuchsdatum und Kategorie verwalten.' },
      { key: 'milestones', label: 'Meilensteine', path: '/milestones', icon: 'flag', description: 'Kennengelernt, erster Urlaub, erster Jahrestag und mehr.' },
      { key: 'stats', label: 'Statistik', path: '/stats', icon: 'chart', description: 'Eure gemeinsame Zeit in Zahlen – ganz ohne Wertung.' },
    ],
  },
  profile: {
    label: 'Profil',
    path: '/me',
    icon: 'user',
    intro: 'Dein Profil, euer Paarprofil und wie Heartplace für dich aussieht.',
    items: [
      { key: 'profile', label: 'Mein Profil', path: '/profile', icon: 'user', description: 'Avatar, Name, Bio und deine Akzentfarbe.' },
      { key: 'couple', label: 'Paarprofil', path: '/couple', icon: 'hearts', description: 'Paarname, Bild, Banner, euer Song und Spitznamen.' },
      { key: 'design', label: 'Design', path: '/design', icon: 'palette', description: 'Themes, Schriften, Hintergründe, Sticker und Widget-Stil.' },
      { key: 'notifications', label: 'Mitteilungen', path: '/notifications', icon: 'bell', description: 'Alle Benachrichtigungen und deine Einstellungen dazu.' },
      { key: 'cycle', label: 'Zyklus', path: '/cycle', icon: 'drop', description: 'Dein privater Periodenplaner – nur für dich sichtbar.' },
      { key: 'intimacy', label: 'Intim', path: '/intimacy', icon: 'flame', description: 'Dein privates Tagebuch für Lust, Selbstbefriedigung und Sex – nur für dich.' },
      { key: 'favorites', label: 'Favoriten', path: '/favorites', icon: 'heart', description: 'Alles, was ihr als Favorit markiert habt.' },
      { key: 'archive', label: 'Archiv', path: '/archive', icon: 'archive', description: 'Archivierte Inhalte ansehen und wiederherstellen.' },
      { key: 'settings', label: 'Einstellungen', path: '/settings', icon: 'gear', description: 'Passwort, Partner-Verbindung und Konto.' },
    ],
  },
};

// Anordnung der Übersichtsseiten: Gruppen und Kachelgrößen
// (hero = groß mit Vorschau, wide = doppelt breit, tall = doppelt hoch).
const HUB_LAYOUT = {
  memories: [
    { items: ['photos:hero', 'memories:tall', 'albums', 'onthisday', 'timeline:wide', 'capsules:wide'] },
  ],
  planner: [
    { title: 'Gemeinsam planen', items: ['calendar:hero', 'dates', 'bucket', 'trips:wide'] },
    { title: 'Alltag', items: ['tasks', 'shopping', 'notes', 'recipes'] },
    { title: 'Wünsche & Geschenke', items: ['wishlist:wide', 'gifts:wide'] },
  ],
  activities: [
    { title: 'Jeden Tag', items: ['questions:hero', 'mood', 'lovenotes', 'jar:wide'] },
    { title: 'Spielen', items: ['quiz:wide', 'wyr', 'tot', 'bingo', 'puzzle:wide', 'wheel'] },
    { title: 'Zusammen', items: ['pet:wide', 'dategen', 'music'] },
  ],
  world: [
    { items: ['map:hero', 'places', 'milestones', 'stats:wide'] },
  ],
  profile: [
    { items: ['profile:hero', 'couple', 'design', 'notifications:wide', 'cycle', 'intimacy', 'settings:wide', 'favorites:wide', 'archive:wide'] },
  ],
};

/** Gruppen mit Kacheln für eine Übersicht, nur mit den erlaubten Punkten. */
function hubGroups(key, items) {
  const byKey = new Map(items.map((i) => [i.key, i]));
  const used = new Set();
  const groups = [];
  for (const g of HUB_LAYOUT[key] || []) {
    const tiles = [];
    for (const entry of g.items) {
      const [k, size] = entry.split(':');
      if (!byKey.has(k)) continue;
      used.add(k);
      tiles.push({ ...byKey.get(k), size: size || 'normal' });
    }
    if (tiles.length) groups.push({ title: g.title, tiles });
  }
  const rest = items.filter((i) => !used.has(i.key)).map((i) => ({ ...i, size: 'normal' }));
  if (rest.length) groups.push({ title: groups.length ? 'Mehr' : undefined, tiles: rest });
  return groups;
}

// Bereiche, die auch ohne Partner-Verbindung erreichbar sind
const SOLO_ITEMS = new Set(['profile', 'design', 'notifications', 'settings', 'cycle', 'intimacy']);

/** Abschnitt und Unterpunkt für einen Pfad bestimmen (für die Navigation). */
function locate(path) {
  let best = null;
  for (const [key, section] of Object.entries(SECTIONS)) {
    if (path === section.path) best = { section: key, item: null, len: section.path.length };
    for (const item of section.items) {
      if ((path === item.path || path.startsWith(`${item.path}/`)) && (!best || item.path.length >= best.len)) {
        best = { section: key, item: item.key, len: item.path.length };
      }
    }
  }
  return best;
}

module.exports = { SECTIONS, SOLO_ITEMS, hubGroups, locate };
