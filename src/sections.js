'use strict';

// Navigation: Hauptbereiche und ihre Unterseiten
const SECTIONS = {
  memories: {
    label: 'Erinnerungen',
    path: '/memories',
    intro: 'Eure Fotos, Momente und Zeitkapseln an einem Ort.',
    items: [
      { key: 'photos', label: 'Fotos', path: '/photos', description: 'Eure gemeinsame Galerie mit Kommentaren, Favoriten und Slideshow.' },
      { key: 'albums', label: 'Alben', path: '/albums', description: 'Fotos in Alben sortieren: Urlaub, Date Nights, Alltag …' },
      { key: 'memories', label: 'Momente', path: '/memories/cards', description: 'Besondere Momente als Karten mit Fotos, Ort und Datum.' },
      { key: 'timeline', label: 'Timeline', path: '/timeline', description: 'Eure Geschichte in zeitlicher Reihenfolge.' },
      { key: 'onthisday', label: 'An diesem Tag', path: '/on-this-day', description: 'Was ihr heute vor einem oder mehreren Jahren erlebt habt.' },
      { key: 'capsules', label: 'Zeitkapseln', path: '/capsules', description: 'Nachrichten an die Zukunft, die sich erst am Stichtag öffnen.' },
    ],
  },
  planner: {
    label: 'Planer',
    path: '/planner',
    intro: 'Alles, was ihr gemeinsam plant und organisiert.',
    items: [
      { key: 'calendar', label: 'Kalender', path: '/calendar', description: 'Termine, Geburtstage, Jahrestage und Date Nights.' },
      { key: 'dates', label: 'Dates', path: '/dates', description: 'Date-Ideen sammeln, Dates planen und Erlebtes archivieren.' },
      { key: 'bucket', label: 'Bucket List', path: '/bucket', description: 'Was ihr irgendwann gemeinsam erleben wollt.' },
      { key: 'wishlist', label: 'Wunschliste', path: '/wishlist', description: 'Wünsche mit Link, Bild und Priorität.' },
      { key: 'shopping', label: 'Einkauf', path: '/shopping', description: 'Die gemeinsame Einkaufsliste, live für euch beide.' },
      { key: 'tasks', label: 'Aufgaben', path: '/tasks', description: 'Gemeinsame To-dos mit Verantwortlichen und Fälligkeit.' },
      { key: 'trips', label: 'Reisen', path: '/trips', description: 'Ziele, Unterkünfte, Aktivitäten und Packlisten.' },
      { key: 'gifts', label: 'Geschenke', path: '/gifts', description: 'Geschenkideen mit Anlass und Budget, auf Wunsch geheim.' },
      { key: 'notes', label: 'Notizen', path: '/notes', description: 'Gemeinsame Notizen, die ihr beide bearbeiten könnt.' },
      { key: 'recipes', label: 'Rezepte', path: '/recipes', description: 'Lieblingsrezepte mit Zutaten und Zubereitung.' },
    ],
  },
};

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

module.exports = { SECTIONS, locate };
