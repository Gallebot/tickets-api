import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { readConfig } from '../../src/config.js';
import { paginationQuery } from '../../src/http.js';
import { password, testConfig } from '../fixtures.js';

describe('HTTP without PostgreSQL', () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => { app = buildApp(testConfig()); });
  afterEach(async () => app.close());

  it('rejects attempts to register with a privileged role', async () => {
    const response = await app.inject({
      method: 'POST', url: '/auth/register',
      payload: { name: 'Example', email: 'user@example.test', password, role: 'admin' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR', message: expect.any(String) } });
  });

  it('requires an access token for protected routes', async () => {
    for (const url of ['/me', '/tickets', '/users']) {
      const response = await app.inject({ url });
      expect(response.statusCode).toBe(401);
      expect(response.headers['www-authenticate']).toBe('Bearer');
      expect(response.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
    }
  });

  it('returns the same error shape for unknown routes and a rate limit', async () => {
    const missing = await app.inject({ url: '/missing' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
    for (let i = 0; i < 10; i++) {
      const invalid = await app.inject({ method: 'POST', url: '/auth/login', payload: {} });
      expect(invalid.statusCode).toBe(400);
    }
    const limited = await app.inject({ method: 'POST', url: '/auth/login', payload: {} });
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ error: { code: 'RATE_LIMITED', message: expect.any(String) } });
  });

  it('serves OpenAPI with bearer authentication and the ticket filters', async () => {
    const response = await app.inject({ url: '/docs/json' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      openapi: '3.0.3',
      components: { securitySchemes: { bearerAuth: { scheme: 'bearer' } } },
      paths: {
        '/tickets': { get: {
          security: [{ bearerAuth: [] }],
          parameters: expect.arrayContaining([
            expect.objectContaining({ name: 'page' }),
            expect.objectContaining({ name: 'status' }),
            expect.objectContaining({ name: 'priority' }),
            expect.objectContaining({ name: 'q' }),
          ]),
        } },
      },
    });
    expect((await app.inject({ url: '/docs/' })).headers['content-type']).toContain('text/html');
  });
});

describe('configuration and pagination', () => {
  it('rejects invalid database settings and the demo production secret', () => {
    expect(() => readConfig({ DATABASE_URL: 'https://example.test', JWT_SECRET: testConfig().JWT_SECRET }))
      .toThrow('DATABASE_URL');
    expect(() => readConfig({
      DATABASE_URL: testConfig().DATABASE_URL,
      NODE_ENV: 'production',
      JWT_SECRET: 'local-example-only-replace-with-a-random-secret',
    })).toThrow('JWT_SECRET');
  });

  it('defaults and bounds pagination', () => {
    expect(paginationQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(paginationQuery.parse({ page: '2', pageSize: '5' })).toEqual({ page: 2, pageSize: 5 });
    expect(paginationQuery.safeParse({ page: '0' }).success).toBe(false);
    expect(paginationQuery.safeParse({ pageSize: '101' }).success).toBe(false);
  });

  it('rejects malformed CORS origins through environment validation', () => {
    expect(() => readConfig({
      DATABASE_URL: testConfig().DATABASE_URL,
      JWT_SECRET: testConfig().JWT_SECRET,
      CORS_ORIGINS: 'not-a-url',
    })).toThrow('CORS_ORIGINS');
  });
});
