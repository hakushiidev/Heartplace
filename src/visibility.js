'use strict';

/**
 * Sichtbarkeit von Inhalten. Jede Inhaltstabelle bekommt eine Spalte
 * visibility (Typ visibility aus db/003) und eine Spalte für die erstellende
 * Person. Die Partnerin/der Partner sieht nur "shared".
 */
const VISIBILITIES = ['shared', 'private', 'surprise'];

const VISIBILITY_LABELS = {
  shared: { label: 'Gemeinsam', hint: 'Ihr seht es beide.' },
  private: { label: 'Privat', hint: 'Nur du siehst es.' },
  surprise: { label: 'Überraschung', hint: 'Nur du siehst es, bis du es freigibst.' },
};

function normalizeVisibility(value, fallback = 'shared') {
  return VISIBILITIES.includes(value) ? value : fallback;
}

/**
 * SQL-Bedingung "darf die Person den Inhalt sehen?".
 * alias: Tabellenalias, ownerColumn: Spalte der erstellenden Person,
 * userParam: Platzhalter für die Benutzer-ID, z. B. '$2'.
 */
function visibleToSql(alias, ownerColumn, userParam) {
  return `(${alias}.${ownerColumn} = ${userParam} OR ${alias}.visibility = 'shared')`;
}

module.exports = { VISIBILITIES, VISIBILITY_LABELS, normalizeVisibility, visibleToSql };
