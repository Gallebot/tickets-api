import { index, pgEnum, pgTable, text, timestamp, uuid, boolean } from 'drizzle-orm/pg-core';

export const roles = ['customer', 'agent', 'admin'] as const;
export const statuses = ['open', 'in_progress', 'resolved', 'closed'] as const;
export const priorities = ['low', 'medium', 'high', 'urgent'] as const;

export const userRole = pgEnum('user_role', roles);
export const ticketStatus = pgEnum('ticket_status', statuses);
export const ticketPriority = pgEnum('ticket_priority', priorities);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: userRole('role').notNull().default('customer'),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const tickets = pgTable('tickets', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  status: ticketStatus('status').notNull().default('open'),
  priority: ticketPriority('priority').notNull().default('medium'),
  customerId: uuid('customer_id').notNull().references(() => users.id),
  assigneeId: uuid('assignee_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('tickets_customer_created_idx').on(table.customerId, table.createdAt.desc(), table.id.desc()),
  index('tickets_created_idx').on(table.createdAt.desc(), table.id.desc()),
  index('tickets_assignee_idx').on(table.assigneeId),
]);

export const comments = pgTable('comments', {
  id: uuid('id').primaryKey().defaultRandom(),
  ticketId: uuid('ticket_id').notNull().references(() => tickets.id, { onDelete: 'cascade' }),
  authorId: uuid('author_id').notNull().references(() => users.id),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('comments_ticket_created_idx').on(table.ticketId, table.createdAt, table.id),
]);
