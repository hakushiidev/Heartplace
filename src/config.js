'use strict';

const path = require('node:path');

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Umgebungsvariable ${name} fehlt (siehe .env.example)`);
  }
  return value;
}

function bool(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function loadConfig() {
  const isProduction = process.env.NODE_ENV === 'production';
  const sessionSecret = required('SESSION_SECRET');
  if (isProduction && sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET muss mindestens 32 Zeichen lang sein');
  }

  return {
    isProduction,
    port: Number(process.env.PORT || 8098),
    sessionSecret,
    // Ordner für hochgeladene Bilder (im Container als Volume eingebunden)
    uploadDir: path.resolve(process.env.UPLOAD_DIR || (isProduction ? '/data/uploads' : './data/uploads')),
    // Hinter dem VPS-Reverse-Proxy (HTTPS) auf true setzen
    cookieSecure: bool('COOKIE_SECURE', isProduction),
    // Anzahl der Proxies vor der App (VPS-Proxy = 1)
    trustProxy: Number(process.env.TRUST_PROXY || 0),
    db: {
      host: required('DB_HOST'),
      port: Number(process.env.DB_PORT || 5432),
      database: required('DB_NAME'),
      user: required('DB_USER'),
      password: required('DB_PASSWORD'),
      ssl: bool('DB_SSL', false) ? { rejectUnauthorized: false } : false,
    },
  };
}

module.exports = { loadConfig };
