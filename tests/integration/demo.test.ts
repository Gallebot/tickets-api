import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../../src/app.js';
import { databaseUrl, readConfig } from '../../src/config.js';
import { createDb, createPool } from '../../src/db/client.js';
import { seedSampleData } from '../../src/db/sample-data.js';
import { roles } from '../../src/db/schema.js';

const url = databaseUrl.parse(process.env.TEST_DATABASE_URL);
const schema = `test_demo_${randomUUID().replaceAll('-', '')}`;
const scopedUrl = new URL(url);
scopedUrl.searchParams.set('options', `-c search_path=${schema}`);
const controlPool = createPool(url);
const pool = createPool(scopedUrl.toString());
const db = createDb(pool);
const config = readConfig({
  DEMO_MODE: '1',
  DEMO_DATABASE_SOCKET: '/tmp/tickets-demo.test/socket',
  DEMO_CUSTOMER_EMAIL: 'visitor@example.test',
  DEMO_PASSWORD: 'ExamplePublicPassword123!',
  LOG_LEVEL: 'silent',
});
if (!config.demo) throw new Error('Demo mode is required for this suite');
const demo = config.demo;
const app = buildApp(config, pool);
let schemaCreated = false;

beforeAll(async () => {
  await controlPool.query(`CREATE SCHEMA "${schema}"`);
  schemaCreated = true;
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL('../../drizzle/', import.meta.url)),
    migrationsSchema: schema,
  });
  await seedSampleData(db, demo);
}, 15_000);

afterAll(async () => {
  try {
    await app.close();
  } finally {
    try {
      if (schemaCreated) await controlPool.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await controlPool.end();
    }
  }
});

async function login(role: (typeof roles)[number]) {
  const response = await app.inject({
    method: 'POST', url: '/auth/login', payload: { email: demo.emails[role], password: demo.password },
  });
  expect(response.statusCode, response.body).toBe(200);
  const { accessToken } = z.object({ accessToken: z.string() }).parse(response.json());
  const headers = { authorization: `Bearer ${accessToken}` };
  const profile = await app.inject({ url: '/me', headers });
  expect(profile.json()).toMatchObject({ email: demo.emails[role], role, active: true });
  return { headers, id: z.object({ id: z.uuid() }).parse(profile.json()).id };
}

it('preserves the demo roles and restores the fictitious dataset on reset', async () => {
  const customer = await login('customer');
  const agent = await login('agent');
  const admin = await login('admin');
  const tickets = await app.inject({ url: '/tickets', headers: customer.headers });
  expect(tickets.json()).toMatchObject({
    data: expect.arrayContaining([
      expect.objectContaining({ title: 'Cannot download invoice', assigneeId: agent.id }),
      expect.objectContaining({ title: 'Update billing contact' }),
    ]),
  });

  for (const payload of [{ role: 'customer' }, { active: false }]) {
    const blocked = await app.inject({
      method: 'PATCH', url: `/users/${agent.id}`, headers: admin.headers, payload,
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ error: { code: 'DEMO_ACTION_DISABLED' } });
  }
  const removal = await app.inject({ method: 'DELETE', url: `/users/${customer.id}`, headers: admin.headers });
  expect(removal.statusCode).toBe(403);

  const created = await app.inject({
    method: 'POST', url: '/tickets', headers: customer.headers,
    payload: { title: 'Temporary example', description: 'Fictitious visitor data' },
  });
  expect(created.statusCode, created.body).toBe(201);
  await seedSampleData(db, demo);
  expect((await app.inject({ url: '/me', headers: customer.headers })).statusCode).toBe(401);

  const newCustomer = await login('customer');
  const restored = await app.inject({ url: '/tickets', headers: newCustomer.headers });
  expect(restored.statusCode).toBe(200);
  expect(restored.json().data).toHaveLength(5);
  expect(restored.json().data).not.toContainEqual(expect.objectContaining({ title: 'Temporary example' }));
}, 15_000);
