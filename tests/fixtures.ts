import { readConfig } from '../src/config.js';

export const password = 'TestPassword123!';

export function testConfig(url = 'postgresql://test:test@127.0.0.1:5432/tickets_test') {
  return readConfig({
    NODE_ENV: 'test',
    DATABASE_URL: url,
    JWT_SECRET: 'test-placeholder-secret-for-local-inject-only',
    LOG_LEVEL: 'silent',
  });
}
