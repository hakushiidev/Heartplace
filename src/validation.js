'use strict';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase();
}

function validateRegistration(body) {
  const email = normalizeEmail(body.email);
  const displayName = String(body.displayName ?? '').trim();
  const password = String(body.password ?? '');
  const passwordConfirm = String(body.passwordConfirm ?? '');
  const errors = {};

  if (!EMAIL_RE.test(email) || email.length > 254) {
    errors.email = 'Bitte gib eine gültige E-Mail-Adresse ein.';
  }
  if (displayName.length < 2 || displayName.length > 40) {
    errors.displayName = 'Dein Name sollte zwischen 2 und 40 Zeichen lang sein.';
  }
  if (password.length < 10) {
    errors.password = 'Das Passwort muss mindestens 10 Zeichen haben.';
  } else if (Buffer.byteLength(password, 'utf8') > 72) {
    // bcrypt verarbeitet nur die ersten 72 Bytes
    errors.password = 'Das Passwort ist zu lang (max. 72 Zeichen).';
  }
  if (!errors.password && password !== passwordConfirm) {
    errors.passwordConfirm = 'Die Passwörter stimmen nicht überein.';
  }

  return { values: { email, displayName }, password, errors };
}

module.exports = { normalizeEmail, validateRegistration };
