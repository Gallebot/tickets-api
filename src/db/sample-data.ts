import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { sampleEmails, samplePassword, type DemoConfig } from '../config.js';
import { hashPassword } from '../users.js';
import type { Database } from './client.js';
import { comments, tickets, users } from './schema.js';

export async function seedSampleData(db: Database, demo?: DemoConfig) {
  const adminId = demo ? randomUUID() : 'a0000000-0000-4000-8000-000000000001';
  const agentId = demo ? randomUUID() : 'a0000000-0000-4000-8000-000000000002';
  const customerId = demo ? randomUUID() : 'a0000000-0000-4000-8000-000000000003';
  const otherCustomerId = demo ? randomUUID() : 'a0000000-0000-4000-8000-000000000004';
  const ticketId = demo ? randomUUID() : 'a0000000-0000-4000-8000-000000000010';
  const emails = demo?.emails ?? sampleEmails;
  const password = demo?.password ?? samplePassword;
  const [adminHash, agentHash, customerHash] = await Promise.all([
    hashPassword(password), hashPassword(password), hashPassword(password),
  ]);
  // Not a public login: random password so only the three documented accounts can sign in.
  const otherHash = await hashPassword(randomUUID());

  return db.transaction(async (tx) => {
    // Recreate the public accounts and invalidate JWTs from the previous dataset.
    if (demo) await tx.execute(sql`truncate ${comments}, ${tickets}, ${users}`);
    const [admin] = await tx.insert(users).values({
      id: adminId, name: 'Alex Admin', email: emails.admin, role: 'admin', passwordHash: adminHash,
    }).onConflictDoNothing({ target: users.id }).returning({ id: users.id });
    if (!admin) return false;
    await tx.insert(users).values([
      { id: agentId, name: 'Sam Agent', email: emails.agent, role: 'agent', passwordHash: agentHash },
      { id: customerId, name: 'Taylor Customer', email: emails.customer, role: 'customer', passwordHash: customerHash },
      { id: otherCustomerId, name: 'Jordan Rivera', email: 'jordan@example.test', role: 'customer', passwordHash: otherHash },
    ]);
    await tx.insert(tickets).values([
      {
        id: ticketId, customerId, assigneeId: agentId, status: 'in_progress', priority: 'high',
        title: 'Cannot download invoice', description: 'The February invoice opens as a blank page.',
      },
      {
        id: demo ? randomUUID() : 'a0000000-0000-4000-8000-000000000011', customerId,
        title: 'Update billing contact', description: 'Please help me change the billing contact.',
      },
      ...extraTickets.map(([status, priority, title, description], index) => ({
        id: demo ? randomUUID() : `a0000000-0000-4000-8000-0000000001${String(index).padStart(2, '0')}`,
        customerId: index % 3 === 0 ? customerId : otherCustomerId,
        assigneeId: status === 'open' ? null : agentId,
        status, priority, title, description,
      })),
    ]);
    await tx.insert(comments).values([
      {
        id: demo ? randomUUID() : 'a0000000-0000-4000-8000-000000000020', ticketId, authorId: agentId,
        body: 'I am checking the invoice export.',
      },
      {
        id: demo ? randomUUID() : 'a0000000-0000-4000-8000-000000000021', ticketId, authorId: customerId,
        body: 'Thanks! It also happens with the January invoice.',
      },
    ]);
    return true;
  });
}

type Extra = ['open' | 'in_progress' | 'resolved' | 'closed', 'low' | 'medium' | 'high' | 'urgent', string, string];

const extraTickets: Extra[] = [
  ['open', 'urgent', 'Checkout fails with card payments', 'The payment step shows an error after entering a test card.'],
  ['open', 'medium', 'Add dark mode to the dashboard', 'It would be easier to work at night with a dark theme.'],
  ['in_progress', 'high', 'Password reset email not arriving', 'I requested a reset twice and nothing reached my inbox.'],
  ['in_progress', 'low', 'Typo on the pricing page', 'The word "monthly" is misspelled in the third plan.'],
  ['resolved', 'medium', 'Export to CSV misses the date column', 'The exported file has every column except the date.'],
  ['resolved', 'high', 'Two-factor code rejected', 'The code from my authenticator app is always invalid.'],
  ['closed', 'low', 'How do I change my avatar?', 'I cannot find where to upload a profile picture.'],
  ['closed', 'medium', 'Duplicate charge on my account', 'I see two identical charges for the same order.'],
];
