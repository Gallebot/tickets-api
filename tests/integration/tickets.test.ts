import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../../src/app.js';
import { databaseUrl } from '../../src/config.js';
import { createDb, createPool } from '../../src/db/client.js';
import { users } from '../../src/db/schema.js';
import { hashPassword } from '../../src/users.js';
import { password, testConfig } from '../fixtures.js';

const url = databaseUrl.parse(process.env.TEST_DATABASE_URL);
const schema = `test_${randomUUID().replaceAll('-', '')}`;
const scopedUrl = new URL(url);
scopedUrl.searchParams.set('options', `-c search_path=${schema}`);
const controlPool = createPool(url);
const pool = createPool(scopedUrl.toString());
const app = buildApp(testConfig(scopedUrl.toString()), pool);
let schemaCreated = false;

const userId = z.object({ id: z.uuid() });
const credentials = (email: string) => ({ email, password });
const adminEmail = 'admin@example.test';

async function login(email: string) {
  const response = await app.inject({ method: 'POST', url: '/auth/login', payload: credentials(email) });
  expect(response.statusCode, response.body).toBe(200);
  const { accessToken } = z.object({ accessToken: z.string() }).parse(response.json());
  return { authorization: `Bearer ${accessToken}` };
}

async function createCustomer(email: string) {
  const response = await app.inject({
    method: 'POST', url: '/auth/register', payload: { name: 'Example Customer', ...credentials(email) },
  });
  expect(response.statusCode, response.body).toBe(201);
  expect(response.json()).toMatchObject({ role: 'customer' });
  expect(response.json()).not.toHaveProperty('passwordHash');
  return login(email);
}

async function createAgent(email: string, headers: { authorization: string }) {
  const response = await app.inject({
    method: 'POST', url: '/users', headers, payload: { name: 'Example Agent', role: 'agent', ...credentials(email) },
  });
  expect(response.statusCode, response.body).toBe(201);
  const { id } = userId.parse(response.json());
  return { id, headers: await login(email) };
}

beforeAll(async () => {
  await controlPool.query(`CREATE SCHEMA "${schema}"`);
  schemaCreated = true;
  const db = createDb(pool);
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL('../../drizzle/', import.meta.url)),
    migrationsSchema: schema,
  });
  await db.insert(users).values({
    name: 'Example Admin', email: adminEmail, role: 'admin', passwordHash: await hashPassword(password),
  });
  await app.ready();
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

describe('ticket lifecycle with PostgreSQL', () => {
  it('checks database readiness and rejects invalid login', async () => {
    const health = await app.inject({ url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok' });
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: {
      email: adminEmail, password: 'WrongPassword123!',
    } });
    expect(login.statusCode).toBe(401);
    expect(login.json()).toMatchObject({ error: { code: 'INVALID_CREDENTIALS' } });
  });

  it('enforces ownership and role permissions through assignment, resolution and deletion', async () => {
    const admin = await login(adminEmail);
    const owner = await createCustomer('owner@example.test');
    const other = await createCustomer('other@example.test');
    const agentA = await createAgent('agent-a@example.test', admin);
    const agentB = await createAgent('agent-b@example.test', admin);

    const profile = await app.inject({ url: '/me', headers: owner });
    expect(profile.json()).toMatchObject({ email: 'owner@example.test', role: 'customer' });
    expect((await app.inject({ url: '/users', headers: owner })).statusCode).toBe(403);
    expect((await app.inject({ url: '/users', headers: agentA.headers })).statusCode).toBe(403);
    expect((await app.inject({ url: '/users', headers: admin })).statusCode).toBe(200);
    expect((await app.inject({ url: '/tickets?pageSize=101', headers: owner })).statusCode).toBe(400);

    const duplicate = await app.inject({
      method: 'POST', url: '/auth/register',
      payload: { name: 'Duplicate', ...credentials('OWNER@example.test') },
    });
    expect(duplicate.statusCode).toBe(409);

    const created = await app.inject({
      method: 'POST', url: '/tickets', headers: owner,
      payload: { title: 'Invoice 100% failed', description: 'The exported file is blank.', priority: 'high' },
    });
    expect(created.statusCode, created.body).toBe(201);
    const { id } = userId.parse(created.json());
    expect(created.json()).toMatchObject({ status: 'open', priority: 'high', assigneeId: null });
    const ticketUrl = `/tickets/${id}`;
    for (const url of [ticketUrl, `${ticketUrl}/comments`]) {
      expect((await app.inject({ url, headers: other })).statusCode).toBe(404);
    }
    expect((await app.inject({
      method: 'PATCH', url: ticketUrl, headers: other, payload: { title: 'Unauthorized edit' },
    })).statusCode).toBe(404);
    expect((await app.inject({
      method: 'POST', url: `${ticketUrl}/comments`, headers: other, payload: { body: 'Unauthorized comment' },
    })).statusCode).toBe(404);
    expect((await app.inject({ url: '/tickets', headers: other })).json()).toMatchObject({ data: [] });
    expect((await app.inject({ url: ticketUrl, headers: agentA.headers })).statusCode).toBe(200);

    const filtered = await app.inject({
      url: '/tickets?status=open&priority=high&q=INVOICE%20100%25&pageSize=1', headers: agentA.headers,
    });
    expect(filtered.json()).toEqual({
      data: [expect.objectContaining({ id })],
      pagination: { page: 1, pageSize: 1, hasMore: false },
    });
    const literal = await app.inject({ url: '/tickets?q=Invoice%20%25%20failed', headers: owner });
    expect(literal.json()).toMatchObject({ data: [] });
    const invalid = await app.inject({ method: 'PATCH', url: ticketUrl, headers: owner, payload: {} });
    expect(invalid.statusCode).toBe(400);
    expect((await app.inject({
      method: 'PATCH', url: ticketUrl, headers: owner, payload: { status: 'closed' },
    })).statusCode).toBe(403);
    expect((await app.inject({
      method: 'PATCH', url: ticketUrl, headers: owner, payload: { description: 'I retried the export.' },
    })).statusCode).toBe(200);
    expect((await app.inject({
      method: 'PATCH', url: `${ticketUrl}/assignee`, headers: agentA.headers, payload: { agentId: agentB.id },
    })).statusCode).toBe(403);

    const claims = await Promise.all([agentA, agentB].map((agent) => app.inject({
      method: 'PATCH', url: `${ticketUrl}/assignee`, headers: agent.headers, payload: { agentId: agent.id },
    })));
    expect(claims.map((response) => response.statusCode).sort((a, b) => a - b)).toEqual([200, 409]);
    const assigned = claims[0]?.statusCode === 200 ? agentA : agentB;
    const comment = await app.inject({
      method: 'POST', url: `${ticketUrl}/comments`, headers: assigned.headers, payload: { body: 'Export fixed.' },
    });
    expect(comment.statusCode).toBe(201);
    expect((await app.inject({ url: `${ticketUrl}/comments`, headers: owner })).json())
      .toMatchObject({ data: [{ body: 'Export fixed.', authorId: assigned.id }] });
    const resolved = await app.inject({
      method: 'PATCH', url: ticketUrl, headers: assigned.headers, payload: { status: 'resolved' },
    });
    expect(resolved.json()).toMatchObject({ status: 'resolved' });
    expect((await app.inject({ method: 'DELETE', url: ticketUrl, headers: assigned.headers })).statusCode).toBe(403);

    const disabled = await app.inject({
      method: 'PATCH', url: `/users/${assigned.id}`, headers: admin, payload: { active: false },
    });
    expect(disabled.json()).toMatchObject({ active: false });
    expect((await app.inject({ url: '/me', headers: assigned.headers })).statusCode).toBe(401);
    expect((await app.inject({ url: ticketUrl, headers: owner })).json()).toMatchObject({ assigneeId: null });
    expect((await app.inject({
      method: 'PATCH', url: `${ticketUrl}/assignee`, headers: admin, payload: { agentId: assigned.id },
    })).statusCode).toBe(422);
    expect((await app.inject({ method: 'DELETE', url: ticketUrl, headers: admin })).statusCode).toBe(204);
    expect((await app.inject({ url: ticketUrl, headers: owner })).statusCode).toBe(404);
  }, 15_000);
});
