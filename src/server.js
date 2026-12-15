'use strict';

const { loadConfig } = require('./config');
const { createPool } = require('./db');
const { checkSchema } = require('./schema-check');
const { checkUploadDir } = require('./media');
const { createApp } = require('./app');

async function main() {
  const config = loadConfig();
  const pool = createPool(config.db);

  await checkSchema(pool);
  await checkUploadDir(config.uploadDir);

  const app = createApp({ pool, config });
  const server = app.listen(config.port, () => {
    console.log(`Heartplace läuft auf Port ${config.port}`);
  });

  const shutdown = () => {
    server.close(() => pool.end().then(() => process.exit(0)));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('Start fehlgeschlagen:', err.message);
  process.exit(1);
});
