import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { readConfig, sampleEmails, samplePassword } from '../../src/config.js';
import { testConfig } from '../fixtures.js';

const demoEnv = { DEMO_MODE: '1', DEMO_DATABASE_SOCKET: '/tmp/tickets-demo.abc123/socket', LOG_LEVEL: 'silent' };

describe('demo environment', () => {
  it('uses a private socket and generates a secret per startup', () => {
    const config = readConfig({ ...demoEnv, DATABASE_URL: testConfig().DATABASE_URL });
    const url = new URL(config.DATABASE_URL);
    expect(url.pathname).toBe('/tickets_demo');
    expect(url.searchParams.get('host')).toBe(demoEnv.DEMO_DATABASE_SOCKET);
    expect(config.demo).toEqual({ emails: sampleEmails, password: samplePassword });
    expect(config.JWT_SECRET).toMatch(/^[a-f0-9]{64}$/);
    expect(readConfig(demoEnv).JWT_SECRET).not.toBe(config.JWT_SECRET);
  });

  it('allows public credential overrides and preserves an explicit JWT secret', () => {
    const config = readConfig({
      ...demoEnv,
      DEMO_AGENT_EMAIL: 'Demo-Agent@example.test',
      DEMO_PASSWORD: 'AnotherPublicPassword123!',
      JWT_SECRET: testConfig().JWT_SECRET,
    });
    expect(config.demo).toEqual({
      emails: { ...sampleEmails, agent: 'demo-agent@example.test' },
      password: 'AnotherPublicPassword123!',
    });
    expect(config.JWT_SECRET).toBe(testConfig().JWT_SECRET);
    expect(() => readConfig({ ...demoEnv, DEMO_AGENT_EMAIL: sampleEmails.admin })).toThrow('DEMO_CUSTOMER_EMAIL');
    expect(() => readConfig({ DEMO_MODE: '1', DATABASE_URL: testConfig().DATABASE_URL })).toThrow('DEMO_DATABASE_SOCKET');
  });

  it('uses port 7860 by default and accepts a port override in demo mode', () => {
    expect(readConfig(demoEnv).PORT).toBe(7860);
    expect(readConfig({ ...demoEnv, PORT: '10000' }).PORT).toBe(10000);
  });

  it('retains the normal configuration when demo mode is off', () => {
    expect(testConfig().demo).toBeNull();
    expect(readConfig({ DATABASE_URL: testConfig().DATABASE_URL, JWT_SECRET: testConfig().JWT_SECRET }).PORT).toBe(3000);
    expect(() => readConfig({ DATABASE_URL: testConfig().DATABASE_URL })).toThrow('JWT_SECRET');
  });
});

describe('demo HTTP', () => {
  const config = readConfig(demoEnv);
  let app: ReturnType<typeof buildApp>;
  beforeEach(() => { app = buildApp(config); });
  afterEach(async () => app.close());

  it('redirects to Swagger, publishes the demo notice and blocks framing', async () => {
    const redirect = await app.inject({ url: '/' });
    expect(redirect.statusCode).toBe(302);
    expect(redirect.headers.location).toBe('/docs');

    const ui = await app.inject({ url: '/docs' });
    expect(ui.statusCode).toBe(200);
    const initializer = await app.inject({ url: '/docs/static/swagger-initializer.js' });
    expect(initializer.statusCode).toBe(200);
    for (const response of [redirect, ui, initializer]) {
      expect(response.headers['content-security-policy']).toMatch(/(?:^|;)\s*frame-ancestors 'none'(?:;|$)/);
      expect(response.headers['x-frame-options']).toBe('DENY');
    }

    const spec = (await app.inject({ url: '/docs/json' })).json();
    expect(spec.info.description).toContain('Demo con datos ficticios; se reinicia periódicamente');
    for (const value of [...Object.values(sampleEmails), samplePassword]) {
      expect(spec.info.description).toContain(value);
    }
    expect(spec.info.description).not.toContain(config.JWT_SECRET);
  });

  it('returns a clear error for unavailable actions only in the demo', async () => {
    const normal = buildApp(testConfig());
    try {
      for (const [method, url] of [
        ['POST', '/auth/change-password'], ['POST', '/auth/tokens'], ['DELETE', '/me'],
        ['DELETE', '/users/a0000000-0000-4000-8000-000000000001'], ['GET', '/backups'], ['POST', '/backups'],
      ] as const) {
        const response = await app.inject({ method, url });
        expect(response.statusCode, url).toBe(403);
        expect(response.json()).toMatchObject({ error: { code: 'DEMO_ACTION_DISABLED' } });
        expect((await normal.inject({ method, url })).statusCode, url).toBe(404);
      }
    } finally {
      await normal.close();
    }
  });
});
