CREATE TYPE "user_role" AS ENUM ('customer', 'agent', 'admin');
--> statement-breakpoint
CREATE TYPE "ticket_status" AS ENUM ('open', 'in_progress', 'resolved', 'closed');
--> statement-breakpoint
CREATE TYPE "ticket_priority" AS ENUM ('low', 'medium', 'high', 'urgent');
--> statement-breakpoint
CREATE TABLE "users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "email" text NOT NULL CONSTRAINT "users_email_unique" UNIQUE,
  "password_hash" text NOT NULL,
  "role" "user_role" NOT NULL DEFAULT 'customer',
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "tickets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "title" text NOT NULL,
  "description" text NOT NULL,
  "status" "ticket_status" NOT NULL DEFAULT 'open',
  "priority" "ticket_priority" NOT NULL DEFAULT 'medium',
  "customer_id" uuid NOT NULL REFERENCES "users" ("id"),
  "assignee_id" uuid REFERENCES "users" ("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "comments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "ticket_id" uuid NOT NULL REFERENCES "tickets" ("id") ON DELETE CASCADE,
  "author_id" uuid NOT NULL REFERENCES "users" ("id"),
  "body" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "tickets_customer_created_idx" ON "tickets" ("customer_id", "created_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX "tickets_created_idx" ON "tickets" ("created_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX "tickets_assignee_idx" ON "tickets" ("assignee_id");
--> statement-breakpoint
CREATE INDEX "comments_ticket_created_idx" ON "comments" ("ticket_id", "created_at", "id");
