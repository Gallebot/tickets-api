import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { roles } from './db/schema.js';

const exampleSecret = 'local-example-only-replace-with-a-random-secret';

export const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ });

const httpOrigin = z.url({ protocol: /^https?$/ }).refine(
  (value) => value === URL.parse(value)?.origin,
  'Use an HTTP(S) origin without a path or trailing slash',
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: databaseUrl,
  JWT_SECRET: z.string().min(32),
  CORS_ORIGINS: z.string().default('').transform((value) =>
    value.split(',').map((origin) => origin.trim()).filter(Boolean),
  ).pipe(z.array(httpOrigin)),
}).refine((env) => env.NODE_ENV !== 'production' || env.JWT_SECRET !== exampleSecret, {
  path: ['JWT_SECRET'],
  message: 'Replace the example secret in production',
});

export const sampleEmails = {
  customer: 'customer@example.test',
  agent: 'agent@example.test',
  admin: 'admin@example.test',
} as const;

export const samplePassword = 'DemoTickets123!';

const demoSchema = z.object({
  DEMO_DATABASE_SOCKET: z.string().regex(/^\/tmp\/tickets-demo\.[a-zA-Z0-9]+\/socket$/),
  DEMO_CUSTOMER_EMAIL: z.string().trim().toLowerCase().max(254).pipe(z.email()).default(sampleEmails.customer),
  DEMO_AGENT_EMAIL: z.string().trim().toLowerCase().max(254).pipe(z.email()).default(sampleEmails.agent),
  DEMO_ADMIN_EMAIL: z.string().trim().toLowerCase().max(254).pipe(z.email()).default(sampleEmails.admin),
  DEMO_PASSWORD: z.string().min(12).max(128).default(samplePassword),
}).refine((env) => new Set([env.DEMO_CUSTOMER_EMAIL, env.DEMO_AGENT_EMAIL, env.DEMO_ADMIN_EMAIL]).size === 3, {
  path: ['DEMO_CUSTOMER_EMAIL'],
  message: 'Demo accounts must have distinct emails',
});

export type DemoConfig = { emails: Record<(typeof roles)[number], string>; password: string };
export type Config = z.output<typeof envSchema> & { demo: DemoConfig | null };

function parseEnv<T extends z.ZodType>(schema: T, env: NodeJS.ProcessEnv): z.output<T> {
  const result = schema.safeParse(env);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => issue.path.join('.'));
    throw new Error(`Invalid environment variables: ${[...new Set(fields)].join(', ')}`);
  }
  return result.data;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  if (env.DEMO_MODE !== '1') return { ...parseEnv(envSchema, env), demo: null };

  const demo = parseEnv(demoSchema, env);
  const url = new URL('postgresql://node@localhost:5432/tickets_demo');
  url.searchParams.set('host', demo.DEMO_DATABASE_SOCKET);
  const config = parseEnv(envSchema, {
    ...env,
    PORT: env.PORT ?? '7860',
    DATABASE_URL: url.toString(),
    JWT_SECRET: env.JWT_SECRET ?? randomBytes(32).toString('hex'),
  });
  return {
    ...config,
    demo: {
      emails: {
        customer: demo.DEMO_CUSTOMER_EMAIL,
        agent: demo.DEMO_AGENT_EMAIL,
        admin: demo.DEMO_ADMIN_EMAIL,
      },
      password: demo.DEMO_PASSWORD,
    },
  };
}
