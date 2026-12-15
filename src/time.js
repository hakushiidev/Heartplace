'use strict';

// Datums- und Zeitfunktionen in der Zeitzone des Paares (APP_TIMEZONE).
// Kalendertage werden als 'YYYY-MM-DD' gehandhabt, Uhrzeiten als 'HH:MM'.

const TZ = process.env.APP_TIMEZONE || 'Europe/Berlin';
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const WEEKDAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

function isDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function isTime(value) {
  return typeof value === 'string' && TIME_RE.test(value);
}

/** Aktuelles Datum und Uhrzeit in der App-Zeitzone. */
function nowParts(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

function today(now) {
  return nowParts(now).date;
}

function toUtc(date) {
  return new Date(`${date}T00:00:00Z`);
}

function fromUtc(d) {
  return d.toISOString().slice(0, 10);
}

function addDays(date, n) {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + n);
  return fromUtc(d);
}

function addMonths(date, n) {
  const d = toUtc(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return fromUtc(d);
}

function diffDays(a, b) {
  return Math.round((toUtc(b) - toUtc(a)) / 86400000);
}

/** 0 = Montag … 6 = Sonntag */
function weekday(date) {
  return (toUtc(date).getUTCDay() + 6) % 7;
}

function startOfWeek(date) {
  return addDays(date, -weekday(date));
}

function startOfMonth(date) {
  return `${date.slice(0, 8)}01`;
}

function daysInMonth(date) {
  const [y, m] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** Minuten seit Epoche für eine Ortszeit (für Vergleiche, nicht für Zeitzonen). */
function wallMinutes(date, time = '00:00') {
  const [h, m] = time.split(':').map(Number);
  return toUtc(date).getTime() / 60000 + h * 60 + m;
}

function formatDate(date, { weekday: withWeekday = false, year = true } = {}) {
  if (!date) return '';
  const d = typeof date === 'string' ? date.slice(0, 10) : today(date);
  const [y, m, day] = d.split('-').map(Number);
  let out = `${day}. ${MONTHS[m - 1]}${year ? ` ${y}` : ''}`;
  if (withWeekday) out = `${WEEKDAYS[weekday(d)]}, ${out}`;
  return out;
}

/** Kurz: "Do, 17.12." */
function formatShort(date) {
  const [, m, d] = date.split('-').map(Number);
  return `${WEEKDAYS_SHORT[weekday(date)]}, ${d}.${m}.`;
}

function formatTime(time) {
  return time ? `${time.slice(0, 5)} Uhr` : '';
}

function monthLabel(date) {
  const [y, m] = date.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/** Nächstes Datum mit gleichem Monat/Tag ab heute (für Jahrestage). */
function nextAnniversary(date, from = today()) {
  const [, m, d] = date.split('-');
  let year = Number(from.slice(0, 4));
  for (let i = 0; i < 9; i++, year++) {
    if (m === '02' && d === '29' && !isLeapYear(year)) continue;
    const candidate = `${year}-${m}-${d}`;
    if (candidate >= from) return candidate;
  }
  return null;
}

module.exports = {
  formatShort,
  MONTHS, TZ, WEEKDAYS, WEEKDAYS_SHORT,
  addDays, addMonths, daysInMonth, diffDays, formatDate, formatTime, isDate, isLeapYear,
  isTime, monthLabel, nextAnniversary, nowParts, startOfMonth, startOfWeek, today,
  wallMinutes, weekday,
};
