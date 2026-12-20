import type { FastifyPluginAsyncZod } from '@fastify/type-provider-zod';
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { comments, priorities, statuses, tickets, users } from './db/schema.js';
import {
  ApiError, bearerSecurity, errorResponse, idParams, nonEmpty, pageResponse,
  pageResult, paginationQuery, serializeCreatedAt, textField,
} from './http.js';
import { requireActor, type RouteOptions } from './users.js';

const createTicket = z.strictObject({
  title: textField(160),
  description: textField(5000),
  priority: z.enum(priorities).default('medium'),
});
const updateTicket = nonEmpty(createTicket.extend({
  priority: z.enum(priorities),
  status: z.enum(statuses),
}).partial());
const ticketFilters = paginationQuery.extend({
  status: z.enum(statuses).optional(),
  priority: z.enum(priorities).optional(),
  q: textField(100).optional(),
});
const ticketResponse = z.object({
  id: z.uuid(),
  title: z.string(),
  description: z.string(),
  priority: z.enum(priorities),
  status: z.enum(statuses),
  customerId: z.uuid(),
  assigneeId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
const createComment = z.strictObject({ body: textField(5000) });
const commentResponse = z.object({
  id: z.uuid(),
  ticketId: z.uuid(),
  authorId: z.uuid(),
  body: z.string(),
  createdAt: z.iso.datetime(),
});
const assignment = z.strictObject({ agentId: z.uuid().nullable() });

function serializeTicket({ updatedAt, ...ticket }: typeof tickets.$inferSelect) {
  return { ...serializeCreatedAt(ticket), updatedAt: updatedAt.toISOString() };
}

function scope(actor: ReturnType<typeof requireActor>) {
  return actor.role === 'customer' ? eq(tickets.customerId, actor.id) : undefined;
}

function requireTicket<T>(ticket: T | undefined): T {
  if (!ticket) throw new ApiError(404, 'TICKET_NOT_FOUND', 'Ticket not found');
  return ticket;
}

export const ticketRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db, authenticate }) => {
  app.addHook('onRequest', authenticate);
  const common = { tags: ['Tickets'], security: bearerSecurity };
  const ticketResult = { 200: ticketResponse, default: errorResponse };

  app.post('/tickets', {
    schema: {
      ...common, summary: 'Open a ticket', body: createTicket,
      response: { 201: ticketResponse, default: errorResponse },
    },
  }, async (request, reply) => {
    const [ticket] = await db.insert(tickets)
      .values({ ...request.body, customerId: requireActor(request).id }).returning();
    const created = serializeTicket(requireTicket(ticket));
    return reply.header('Location', `/tickets/${created.id}`).code(201).send(created);
  });

  app.get('/tickets', {
    schema: {
      ...common, summary: 'List visible tickets', querystring: ticketFilters,
      response: { 200: pageResponse(ticketResponse), default: errorResponse },
    },
  }, async (request) => {
    const { status, priority, q, page, pageSize } = request.query;
    // Escape LIKE metacharacters so the search is a literal substring.
    const pattern = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : undefined;
    const rows = await db.select().from(tickets).where(and(
      scope(requireActor(request)),
      status ? eq(tickets.status, status) : undefined,
      priority ? eq(tickets.priority, priority) : undefined,
      pattern ? or(ilike(tickets.title, pattern), ilike(tickets.description, pattern)) : undefined,
    )).orderBy(desc(tickets.createdAt), desc(tickets.id)).limit(pageSize + 1).offset((page - 1) * pageSize);
    return pageResult(rows, request.query, serializeTicket);
  });

  app.get('/tickets/:id', {
    schema: { ...common, summary: 'Get a ticket', params: idParams, response: ticketResult },
  }, async (request) => {
    const [ticket] = await db.select().from(tickets)
      .where(and(eq(tickets.id, request.params.id), scope(requireActor(request))));
    return serializeTicket(requireTicket(ticket));
  });

  app.patch('/tickets/:id', {
    schema: {
      ...common, summary: 'Update a ticket', params: idParams, body: updateTicket, response: ticketResult,
    },
  }, async (request) => {
    const actor = requireActor(request);
    const visibleTicket = and(eq(tickets.id, request.params.id), scope(actor));
    const updated = await db.transaction(async (tx) => {
      const [ticket] = await tx.select().from(tickets).where(visibleTicket).for('no key update');
      const current = requireTicket(ticket);
      if (actor.role === 'customer' && (current.status !== 'open' || request.body.status !== undefined)) {
        throw new ApiError(403, 'FORBIDDEN', 'Customers can only edit the details of their open tickets');
      }
      const [result] = await tx.update(tickets).set({ ...request.body, updatedAt: sql`now()` })
        .where(eq(tickets.id, current.id)).returning();
      return requireTicket(result);
    });
    return serializeTicket(updated);
  });

  app.delete('/tickets/:id', {
    schema: {
      ...common, summary: 'Delete a ticket and its comments (admin)', params: idParams,
      response: { 204: z.null(), default: errorResponse },
    },
  }, async (request, reply) => {
    requireActor(request, 'admin');
    const [deleted] = await db.delete(tickets).where(eq(tickets.id, request.params.id))
      .returning({ id: tickets.id });
    requireTicket(deleted);
    return reply.code(204).send(null);
  });

  app.patch('/tickets/:id/assignee', {
    schema: {
      ...common, summary: 'Claim a ticket or change its assigned agent', params: idParams,
      body: assignment, response: ticketResult,
    },
  }, async (request) => {
    const actor = requireActor(request, 'agent', 'admin');
    const { agentId } = request.body;
    if (actor.role === 'agent' && agentId !== actor.id) {
      throw new ApiError(403, 'FORBIDDEN', 'Agents can only assign tickets to themselves');
    }
    const updated = await db.transaction(async (tx) => {
      if (agentId) {
        // Lock the agent before the ticket, matching the order of user updates.
        const [agent] = await tx.select({ id: users.id }).from(users)
          .where(and(eq(users.id, agentId), eq(users.role, 'agent'), eq(users.active, true)))
          .for('no key update');
        if (!agent) throw new ApiError(422, 'INVALID_ASSIGNEE', 'Assignee must be an active agent');
      }
      const [row] = await tx.select().from(tickets)
        .where(eq(tickets.id, request.params.id)).for('no key update');
      const ticket = requireTicket(row);
      if (actor.role === 'agent' && ticket.assigneeId && ticket.assigneeId !== agentId) {
        throw new ApiError(409, 'TICKET_ALREADY_ASSIGNED', 'Ticket already has an assigned agent');
      }
      if (ticket.assigneeId === agentId) return ticket;
      const [result] = await tx.update(tickets).set({ assigneeId: agentId, updatedAt: sql`now()` })
        .where(eq(tickets.id, ticket.id)).returning();
      return requireTicket(result);
    });
    return serializeTicket(updated);
  });

  app.get('/tickets/:id/comments', {
    schema: {
      ...common, summary: 'List ticket comments', params: idParams, querystring: paginationQuery,
      response: { 200: pageResponse(commentResponse), default: errorResponse },
    },
  }, async (request) => {
    const visibleTicket = and(eq(tickets.id, request.params.id), scope(requireActor(request)));
    const [ticket] = await db.select({ id: tickets.id }).from(tickets).where(visibleTicket);
    const { page, pageSize } = request.query;
    const rows = await db.select().from(comments).where(eq(comments.ticketId, requireTicket(ticket).id))
      .orderBy(asc(comments.createdAt), asc(comments.id)).limit(pageSize + 1).offset((page - 1) * pageSize);
    return pageResult(rows, request.query, serializeCreatedAt);
  });

  app.post('/tickets/:id/comments', {
    schema: {
      ...common, summary: 'Add a ticket comment', params: idParams, body: createComment,
      response: { 201: commentResponse, default: errorResponse },
    },
  }, async (request, reply) => {
    const actor = requireActor(request);
    const visibleTicket = and(eq(tickets.id, request.params.id), scope(actor));
    const comment = await db.transaction(async (tx) => {
      const [ticket] = await tx.select({ id: tickets.id }).from(tickets).where(visibleTicket).for('key share');
      const [created] = await tx.insert(comments)
        .values({ ticketId: requireTicket(ticket).id, authorId: actor.id, body: request.body.body }).returning();
      if (!created) throw new Error('Comment insert returned no row');
      return created;
    });
    return reply.code(201).send(serializeCreatedAt(comment));
  });
};
