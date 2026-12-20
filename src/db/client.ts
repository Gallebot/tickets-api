import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

export function createPool(connectionString: string) {
  return new pg.Pool({ connectionString, connectionTimeoutMillis: 3000, query_timeout: 5000 });
}

export function createDb(pool: pg.Pool) {
  return drizzle(pool);
}

export type Database = ReturnType<typeof createDb>;

export function migrateDb(db: Database) {
  return migrate(db, {
    migrationsFolder: fileURLToPath(new URL('../../drizzle/', import.meta.url)),
  });
}
