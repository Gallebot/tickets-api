import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import {
  jsonSchemaTransform, serializerCompiler, validatorCompiler, type ZodTypeProvider,
} from '@fastify/type-provider-zod';
import Fastify, { type FastifyError } from 'fastify';
import { z } from 'zod';
import type { Config } from './config.js';
import { createDb, createPool } from './db/client.js';
import { demoDescription } from './demo.js';
import { ApiError, demoActionDisabled, errorResponse } from './http.js';
import { ticketRoutes } from './tickets.js';
import { createAuthenticate, userRoutes } from './users.js';

const clientErrors: Record<number, { code: string; message: string }> = {
  400: { code: 'INVALID_REQUEST', message: 'Request is invalid' },
  401: { code: 'UNAUTHORIZED', message: 'Authentication required' },
  403: { code: 'FORBIDDEN', message: 'Access denied' },
  404: { code: 'NOT_FOUND', message: 'Resource not found' },
  413: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Content type is unsupported' },
  429: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later' },
};

export function buildApp(config: Config, pool = createPool(config.DATABASE_URL)) {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    },
    bodyLimit: 64 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  const db = createDb(pool);
  pool.on('error', (error) => app.log.error({ code: error.name }, 'Idle database connection failed'));
  app.addHook('onClose', async () => pool.end());
  app.decorateRequest('actor', null);
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found' } }),
  );
  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error instanceof ApiError) {
      if (error.statusCode === 401) reply.header('WWW-Authenticate', 'Bearer');
      return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
    }
    if (error.validation) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: `Invalid request ${error.validationContext ?? 'data'}` },
      });
    }
    const status = error.statusCode ?? 500;
    const publicError = clientErrors[status];
    if (publicError) return reply.code(status).send({ error: publicError });
    request.log.error({ errorName: error.name, errorCode: error.code }, 'Request failed');
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error' } });
  });

  app.register(helmet, {
    contentSecurityPolicy: { directives: { frameAncestors: ["'none'"] } },
    xFrameOptions: { action: 'deny' },
  });
  app.register(cors, {
    origin: config.CORS_ORIGINS.length ? config.CORS_ORIGINS : false,
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    strictPreflight: false,
  });
  app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
  app.register(jwt, {
    secret: config.JWT_SECRET,
    sign: { algorithm: 'HS256', expiresIn: '15m' },
    verify: { algorithms: ['HS256'] },
  });
  app.register(swagger, {
    openapi: {
      openapi: '3.0.3',
      info: {
        title: 'Tickets API', version: '1.0.0',
        ...(config.demo && { description: demoDescription(config.demo) }),
      },
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    },
    transform: jsonSchemaTransform,
  });
  app.register(swaggerUi, {
    routePrefix: '/docs',
    staticCSP: {
      'default-src': "'self'",
      'script-src': "'self'",
      'style-src': "'self' 'unsafe-inline'",
      'img-src': "'self' data:",
      'object-src': "'none'",
      'frame-ancestors': "'none'",
    },
  });

  const options = { db, authenticate: createAuthenticate(db) };
  app.register(userRoutes, { ...options, demo: config.demo });
  app.register(ticketRoutes, options);
  if (config.demo) {
    app.get('/', { schema: { hide: true } }, (_request, reply) => reply.redirect('/docs'));
    const blocked = {
      schema: { hide: true },
      handler: async () => { throw demoActionDisabled(); },
    };
    app.post('/auth/change-password', blocked);
    app.post('/auth/tokens', blocked);
    app.delete('/me', blocked);
    app.delete('/users/:id', blocked);
    app.route({ ...blocked, method: ['GET', 'POST'], url: '/backups' });
  }
  app.register(async (routes) => {
    routes.withTypeProvider<ZodTypeProvider>().get('/health', {
      schema: {
        tags: ['System'], summary: 'Check the API and database connection',
        response: { 200: z.object({ status: z.literal('ok') }), default: errorResponse },
      },
    }, async (request) => {
      try {
        await pool.query('select 1');
        return { status: 'ok' as const };
      } catch (error) {
        request.log.warn({ errorName: error instanceof Error ? error.name : undefined }, 'Database unavailable');
        throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Database is unavailable');
      }
    });
  });

  return app;
}
