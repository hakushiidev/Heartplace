'use strict';

const { Pool } = require('pg');

function createPool(dbConfig) {
  const pool = new Pool({ ...dbConfig, max: 10 });
  pool.on('error', (err) => {
    console.error('Unerwarteter Datenbankfehler:', err.message);
  });
  return pool;
}

module.exports = { createPool };
