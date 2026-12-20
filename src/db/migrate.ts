import { databaseUrl } from '../config.js';
import { createDb, createPool, migrateDb } from './client.js';

const pool = createPool(databaseUrl.parse(process.env.DATABASE_URL));

try {
  await migrateDb(createDb(pool));
  console.log('Migrations applied.');
} finally {
  await pool.end();
}
