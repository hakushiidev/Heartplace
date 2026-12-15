'use strict';

const time = require('../time');
const { PRIORITY } = require('./definitions');

const URL_RE = /^https?:\/\/[^\s]+$/i;

/** Spalten in der Datenbank (ohne Mehrfachbilder, die liegen in attachments). */
function columnFields(def) {
  return def.fields.filter((f) => f.type !== 'images' && f.type !== 'tags');
}

/** "Urlaub, #Sommer, urlaub" → ['urlaub', 'sommer'] */
function parseTags(str) {
  const tags = [];
  for (const raw of String(str || '').split(/[,\n]/)) {
    const tag = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').toLowerCase().slice(0, 30);
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

function optionsFor(field, ctx) {
  if (field.type === 'priority') return PRIORITY;
  if (field.type === 'user') return ctx.members.map((m) => ({ value: m.id, label: m.label }));
  return field.options || [];
}

/**
 * Liest ein Formular ein. Liefert { values, errors }: values enthält die
 * Werte für die Datenbank (null für leer), errors Meldungen pro Feld.
 */
function parseForm(def, body, ctx) {
  const values = {};
  const errors = {};

  for (const field of def.fields) {
    const raw = body[field.name];
    const str = typeof raw === 'string' ? raw.trim() : '';
    const label = field.label.replace(/\s*\(.*\)$/, '');

    switch (field.type) {
      case 'text':
      case 'textarea': {
        const value = field.type === 'textarea' ? str.replace(/\r\n/g, '\n') : str;
        const max = field.max || (field.type === 'text' ? 200 : 5000);
        if (field.required && !value) errors[field.name] = `Bitte gib ${label === 'Titel' ? 'einen Titel' : `„${label}“`} an.`;
        else if (value.length > max) errors[field.name] = `Höchstens ${max} Zeichen.`;
        values[field.name] = value || (field.type === 'textarea' ? '' : null);
        break;
      }
      case 'date':
        if (!str) {
          if (field.required) errors[field.name] = 'Bitte wähle ein Datum.';
          values[field.name] = null;
        } else if (!time.isDate(str)) {
          errors[field.name] = 'Bitte gib ein gültiges Datum an.';
        } else values[field.name] = str;
        break;
      case 'time':
        if (!str) values[field.name] = null;
        else if (!time.isTime(str)) errors[field.name] = 'Bitte gib eine gültige Uhrzeit an.';
        else values[field.name] = str.slice(0, 5);
        break;
      case 'number': {
        if (!str) { values[field.name] = null; break; }
        const n = Number(str);
        if (!Number.isInteger(n) || n < (field.min ?? 0) || n > (field.max ?? 1e6)) {
          errors[field.name] = 'Bitte gib eine ganze Zahl an.';
        } else values[field.name] = n;
        break;
      }
      case 'money': {
        if (!str) { values[field.name] = null; break; }
        const normalized = str.replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
        const n = Number(normalized);
        if (!Number.isFinite(n) || n < 0 || n > 9999999) errors[field.name] = 'Bitte gib einen Betrag an, z. B. 25 oder 12,50.';
        else values[field.name] = n.toFixed(2);
        break;
      }
      case 'url':
        if (!str) values[field.name] = null;
        else if (!URL_RE.test(str) || str.length > 2000) errors[field.name] = 'Bitte gib einen Link beginnend mit https:// an.';
        else values[field.name] = str;
        break;
      case 'select':
      case 'priority': {
        const options = optionsFor(field, ctx);
        if (str && options.some((o) => o.value === str)) {
          values[field.name] = field.type === 'priority' ? Number(str) : str;
        } else if (field.fallback) {
          values[field.name] = field.fallback;
        } else if (field.statusField) {
          values[field.name] = def.status.options[0].value;
        } else if (field.type === 'priority') {
          values[field.name] = 2;
        } else values[field.name] = null;
        break;
      }
      case 'user':
        values[field.name] = ctx.members.some((m) => m.id === str) ? str : null;
        break;
      case 'bool':
        values[field.name] = raw === 'on' || raw === 'true' || raw === '1';
        break;
      case 'tags': {
        const tags = parseTags(str);
        if (tags.length > 12) errors[field.name] = 'Höchstens 12 Tags.';
        values[field.name] = tags.slice(0, 12);
        break;
      }
      case 'coord': {
        if (!str) { values[field.name] = null; break; }
        const n = Number(str.replace(',', '.'));
        const limit = field.limit || 180;
        if (!Number.isFinite(n) || Math.abs(n) > limit) errors[field.name] = 'Bitte gib eine gültige Koordinate an.';
        else values[field.name] = Math.round(n * 1e6) / 1e6;
        break;
      }
      case 'lines': {
        const lines = str.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
        if (lines.length > (field.max || 100)) errors[field.name] = `Höchstens ${field.max} Zeilen.`;
        else if (lines.some((l) => l.length > 500)) errors[field.name] = 'Eine Zeile ist zu lang.';
        values[field.name] = lines;
        break;
      }
      default:
        break; // image/images: über den Upload
    }
  }

  // Bis-Datum nicht vor Von-Datum
  for (const field of def.fields) {
    if (field.minField && values[field.name] && values[field.minField] && values[field.name] < values[field.minField]) {
      errors[field.name] = field.minMessage || 'Das Enddatum liegt vor dem Startdatum.';
    }
  }

  return { values, errors };
}

/** Werte eines Datensatzes für die Formularfelder (Strings). */
function formValues(def, item) {
  const out = {};
  for (const field of def.fields) {
    const v = item?.[field.name];
    if (v === null || v === undefined) out[field.name] = '';
    else if (field.type === 'lines') out[field.name] = v.join('\n');
    else if (field.type === 'tags') out[field.name] = v.join(', ');
    else if (field.type === 'time') out[field.name] = String(v).slice(0, 5);
    else if (field.type === 'money') out[field.name] = String(v).replace('.', ',');
    else out[field.name] = typeof v === 'boolean' ? v : String(v);
  }
  return out;
}

function formatMoney(v) {
  return `${Number(v).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
}

/** Lesbare Darstellung eines Feldwerts (für Liste und Detailseite). */
function display(field, value, ctx) {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) return '';
  if (field.hideValue !== undefined && String(value) === field.hideValue) return '';
  switch (field.type) {
    case 'date': return time.formatDate(value);
    case 'tags': return value.map((t) => `#${t}`).join(' ');
    case 'coord': return String(value).replace('.', ',');
    case 'time': return time.formatTime(String(value));
    case 'money': return formatMoney(value);
    case 'number': return `${value}${field.suffix ? ` ${field.suffix}` : ''}`;
    case 'priority': return `Priorität: ${PRIORITY.find((p) => p.value === String(value))?.label || value}`;
    case 'select': return (field.options || []).find((o) => o.value === String(value))?.label || String(value);
    case 'user': return ctx.members.find((m) => m.id === String(value))?.label.replace(/^Ich \(.*\)$/, 'Ich') || '';
    case 'url': {
      try { return new URL(value).hostname.replace(/^www\./, ''); } catch { return value; }
    }
    default: return String(value);
  }
}

/** "200 g Mehl" → { qty: '200 g', name: 'Mehl' } */
function splitQuantity(line) {
  const m = line.match(/^([\d.,/½¼¾⅓⅔-]+\s*(?:kg|g|mg|l|ml|cl|dl|Liter|Flasche|Flaschen|Packung|Packungen|Pkg\.?|Glas|Gläser|Beutel|Netz|Kopf|EL|TL|Prise|Prisen|Stk\.?|Stück|Pck\.?|Päckchen|Dose|Dosen|Becher|Bund|Zehe|Zehen|Scheibe|Scheiben|Tasse|Tassen)?\.?)\s+(.+)$/i);
  return m ? { qty: m[1], name: m[2] } : { qty: '', name: line };
}

module.exports = { columnFields, parseTags, display, formValues, formatMoney, optionsFor, parseForm, splitQuantity };
