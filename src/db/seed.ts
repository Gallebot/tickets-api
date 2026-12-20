import { databaseUrl } from '../config.js';
import { createDb, createPool } from './client.js';
import { seedSampleData } from './sample-data.js';

if (process.env.NODE_ENV === 'production') throw new Error('The demo seed is for local development');

const pool = createPool(databaseUrl.parse(process.env.DATABASE_URL));
try {
  const seeded = await seedSampleData(createDb(pool));
  console.log(seeded ? 'Demo data seeded.' : 'Demo data was already seeded.');
} finally {
  await pool.end();
}
