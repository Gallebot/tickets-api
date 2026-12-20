import { buildApp } from './app.js';
import { readConfig } from './config.js';
import { createDb, createPool } from './db/client.js';
import { configureDemo } from './demo.js';

const config = readConfig();
const pool = createPool(config.DATABASE_URL);
const app = buildApp(config, pool);
if (config.demo) configureDemo(app, createDb(pool), config.demo);

try {
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (error) {
  app.log.error(error, 'Unable to start server');
  process.exitCode = 1;
  await app.close();
}

async function shutdown() {
  try {
    await app.close();
  } catch (error) {
    app.log.error(error, 'Unable to close server');
    process.exitCode = 1;
  }
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
