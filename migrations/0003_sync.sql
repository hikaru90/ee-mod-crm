-- Sync with Contacts and Email's audience (README "Sync with Contacts and Email", sync.ts). Add-only:
-- two new tables, and the actor kinds of values and records widened by `sync` (a person's edit made in
-- Contacts, or by a subscriber in Email). Widening a CHECK only lets more in: the previous version
-- still writes and reads what it knows (a `sync` author reads to it as someone other than a member).
ALTER TABLE "value" DROP CONSTRAINT "value_set_by_kind_check";
--> statement-breakpoint
ALTER TABLE "value" ADD CONSTRAINT "value_set_by_kind_check" CHECK ("set_by_kind" IN ('member', 'ai', 'system', 'sync'));
--> statement-breakpoint
ALTER TABLE "record" DROP CONSTRAINT "record_created_by_kind_check";
--> statement-breakpoint
ALTER TABLE "record" ADD CONSTRAINT "record_created_by_kind_check" CHECK ("created_by_kind" IN ('member', 'ai', 'system', 'sync'));
--> statement-breakpoint
-- A source an admin switched on: Contacts (one row), or one of Email's contact lists (one row each).
-- The cursor is where the pull stands, verbatim as the source answered it (null = from the start).
CREATE TABLE "sync_source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"kind" text NOT NULL CHECK ("kind" IN ('contacts', 'email_list')),
	"list_id" text,
	"on" boolean NOT NULL DEFAULT false,
	"keep_syncing" boolean NOT NULL DEFAULT true,
	"cursor_updated_at" text,
	"cursor_id" text,
	"last_run_at" timestamp with time zone,
	"last_error" text,
	"created_by" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CHECK (("kind" = 'contacts') = ("list_id" IS NULL)),
	CHECK (("cursor_updated_at" IS NULL) = ("cursor_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "sync_source_one" ON "sync_source" ("kind", coalesce("list_id", ''));
--> statement-breakpoint
-- A record linked to a contact or to a person on an Email list: the value last synced per field
-- (base, for the three-way reconcile), when, and why the last sync of it failed. Deleting the record
-- drops its links (the contact stays).
CREATE TABLE "sync_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"source_kind" text NOT NULL CHECK ("source_kind" IN ('contacts', 'email')),
	"source_id" text NOT NULL,
	"list_id" text,
	"record_id" uuid NOT NULL REFERENCES "record" ("id") ON DELETE CASCADE,
	"base" jsonb NOT NULL DEFAULT '{}',
	"synced_at" timestamp with time zone NOT NULL,
	"last_error" text,
	UNIQUE ("source_kind", "source_id"),
	CHECK (("source_kind" = 'contacts') = ("list_id" IS NULL))
);
--> statement-breakpoint
CREATE INDEX "sync_link_record" ON "sync_link" ("record_id");
--> statement-breakpoint
CREATE INDEX "sync_link_synced" ON "sync_link" ("source_kind", "synced_at");
