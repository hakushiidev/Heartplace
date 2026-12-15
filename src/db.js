'use strict';

const { Pool, types } = require('pg');

// DATE-Spalten als 'YYYY-MM-DD'-Text liefern statt als JS-Date (keine
// Zeitzonen-Verschiebung). Termine werden durchgehend in Ortszeit geführt.
types.setTypeParser(1082, (value) => value);

function createPool(dbConfig) {
  const pool = new Pool({ ...dbConfig, max: 10 });
  pool.on('error', (err) => {
    console.error('Unerwarteter Datenbankfehler:', err.message);
  });
  return pool;
}

module.exports = { createPool };
