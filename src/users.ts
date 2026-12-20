import { hash, argon2id, verify } from 'argon2';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from '@fastify/type-provider-zod';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { DemoConfig } from './config.js';
import type { Database } from './db/client.js';
import { roles, tickets, users } from './db/schema.js';
import {
  ApiError, bearerSecurity, demoActionDisabled, errorResponse, idParams, nonEmpty, pageResponse,
  pageResult, paginationQuery, serializeCreatedAt, textField,
} from './http.js';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string };
    user: { sub: string };
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    actor: PublicUser | null;
  }
}

const userFields = {
  id: users.id,
  name: users.name,
  email: users.email,
  role: users.role,
  active: users.active,
  createdAt: users.createdAt,
};

type Role = (typeof roles)[number];
type PublicUser = Omit<typeof users.$inferSelect, 'passwordHash'>;

const userResponse = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.email(),
  role: z.enum(roles),
  active: z.boolean(),
  createdAt: z.iso.datetime(),
});
const credentials = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()).meta({ format: 'email' }),
  password: z.string().min(12).max(128).meta({ format: 'password', writeOnly: true }),
});
const registration = credentials.extend({ name: textField(100) });
const adminCreate = registration.extend({ role: z.enum(roles) });
const adminUpdate = nonEmpty(z.strictObject({
  name: textField(100).optional(),
  role: z.enum(roles).optional(),
  active: z.boolean().optional(),
}));
const accessToken = z.object({ accessToken: z.string(), tokenType: z.literal('Bearer') });
const authLimit = { rateLimit: { max: 10, timeWindow: '1 minute' } };

export function hashPassword(password: string) {
  return hash(password, { type: argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

async function createUser(db: Database, input: z.output<typeof registration> & { role: Role }) {
  const { password, ...profile } = input;
  const passwordHash = await hashPassword(password);
  const [user] = await db.insert(users).values({ ...profile, passwordHash })
    .onConflictDoNothing({ target: users.email }).returning(userFields);
  if (!user) throw new ApiError(409, 'EMAIL_IN_USE', 'Email is already registered');
  return serializeCreatedAt(user);
}

export function createAuthenticate(db: Database) {
  return async function authenticate(request: FastifyRequest, reply: FastifyReply) {
    try {
      await request.jwtVerify();
    } catch {
      throw new ApiError(401, 'UNAUTHORIZED', 'A valid access token is required');
    }
    const subject = z.uuid().safeParse(request.user.sub);
    if (!subject.success) throw new ApiError(401, 'UNAUTHORIZED', 'Invalid access token subject');
    const [user] = await db.select(userFields).from(users)
      .where(and(eq(users.id, subject.data), eq(users.active, true)));
    if (!user) throw new ApiError(401, 'UNAUTHORIZED', 'Account is unavailable');
    request.actor = user;
    reply.header('Cache-Control', 'no-store');
  };
}

export function requireActor(request: FastifyRequest, ...allowed: Role[]) {
  const user = request.actor;
  if (!user) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required');
  if (allowed.length && !allowed.includes(user.role)) {
    throw new ApiError(403, 'FORBIDDEN', 'Your role cannot perform this action');
  }
  return user;
}

export type RouteOptions = { db: Database; authenticate: ReturnType<typeof createAuthenticate> };

export const userRoutes: FastifyPluginAsyncZod<RouteOptions & { demo: DemoConfig | null }> = async (
  app, { db, authenticate, demo },
) => {
  app.post('/auth/register', {
    config: authLimit,
    schema: {
      tags: ['Authentication'], summary: 'Register a customer account',
      body: registration, response: { 201: userResponse, default: errorResponse },
    },
  }, async (request, reply) => {
    const user = await createUser(db, { ...request.body, role: 'customer' });
    return reply.code(201).send(user);
  });

  app.post('/auth/login', {
    config: authLimit,
    schema: {
      tags: ['Authentication'], summary: 'Get an access token',
      description: demo ? 'Use one of the public accounts listed at the top of this page.' : undefined,
      body: credentials, response: { 200: accessToken, default: errorResponse },
    },
  }, async ({ body }, reply) => {
    const [user] = await db.select({
      id: users.id, passwordHash: users.passwordHash, active: users.active,
    }).from(users).where(eq(users.email, body.email)).limit(1);
    const valid = user ? await verify(user.passwordHash, body.password) : false;
    if (!user) await hashPassword(body.password);
    if (!user?.active || !valid) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    reply.header('Cache-Control', 'no-store');
    return { accessToken: await reply.jwtSign({ sub: user.id }), tokenType: 'Bearer' as const };
  });

  app.get('/me', {
    onRequest: authenticate,
    schema: {
      tags: ['Authentication'], security: bearerSecurity, summary: 'Get your profile',
      response: { 200: userResponse, default: errorResponse },
    },
  }, async (request) => serializeCreatedAt(requireActor(request)));

  const admin = async (request: FastifyRequest) => {
    requireActor(request, 'admin');
  };
  const adminRoute = { onRequest: [authenticate, admin] };
  const adminSchema = { tags: ['Users'], security: bearerSecurity };

  app.get('/users', {
    ...adminRoute,
    schema: {
      ...adminSchema, summary: 'List users (admin)', querystring: paginationQuery,
      response: { 200: pageResponse(userResponse), default: errorResponse },
    },
  }, async ({ query }) => {
    const rows = await db.select(userFields).from(users).orderBy(desc(users.createdAt), desc(users.id))
      .limit(query.pageSize + 1).offset((query.page - 1) * query.pageSize);
    return pageResult(rows, query, serializeCreatedAt);
  });

  app.post('/users', {
    ...adminRoute,
    schema: {
      ...adminSchema, summary: 'Create a user (admin)', body: adminCreate,
      response: { 201: userResponse, default: errorResponse },
    },
  }, async ({ body }, reply) => reply.code(201).send(await createUser(db, body)));

  app.get('/users/:id', {
    ...adminRoute,
    schema: {
      ...adminSchema, summary: 'Get a user (admin)', params: idParams,
      response: { 200: userResponse, default: errorResponse },
    },
  }, async ({ params }) => {
    const [user] = await db.select(userFields).from(users).where(eq(users.id, params.id));
    if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
    return serializeCreatedAt(user);
  });

  app.patch('/users/:id', {
    ...adminRoute,
    schema: {
      ...adminSchema, summary: 'Change a user profile, role or active status (admin)',
      params: idParams, body: adminUpdate,
      response: { 200: userResponse, default: errorResponse },
    },
  }, async (request) => {
    const { body, params } = request;
    const changesAccess = body.role !== undefined || body.active !== undefined;
    if (demo && changesAccess) {
      const [target] = await db.select({ email: users.email }).from(users).where(eq(users.id, params.id));
      if (target && Object.values(demo.emails).includes(target.email)) {
        throw demoActionDisabled('The role and active status of demo accounts cannot be changed');
      }
    }
    if (params.id === requireActor(request).id && changesAccess) {
      throw new ApiError(403, 'SELF_ACCESS_CHANGE', 'You cannot change your own role or active status');
    }
    const updated = await db.transaction(async (tx) => {
      const [user] = await tx.update(users).set(body).where(eq(users.id, params.id)).returning(userFields);
      if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
      if (user.role !== 'agent' || !user.active) {
        await tx.update(tickets).set({ assigneeId: null, updatedAt: sql`now()` })
          .where(eq(tickets.assigneeId, user.id));
      }
      return user;
    });
    return serializeCreatedAt(updated);
  });
};
