-- CRM module: its tables (Attio's model: objects, attributes, records, typed values with history,
-- lists with entries, views, notes). Runs as the module role with search_path = mod_crm (the core's
-- module migration runner): names are unqualified and nothing here reaches a core table. Links to
-- core data (members, groups, brain entities) are plain ids. Add-only: a later change is a new file.

-- A kind of record: People, Companies, Deals (seeded by the module), custom objects later.
CREATE TABLE "object" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"slug" text NOT NULL UNIQUE CHECK ("slug" ~ '^[a-z][a-z0-9_]{0,62}$'),
	"singular" text NOT NULL,
	"plural" text NOT NULL,
	"standard" boolean NOT NULL DEFAULT false,
	"created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- A process over records of one object (a pipeline is a list with a status list attribute).
CREATE TABLE "list" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"object_id" uuid NOT NULL REFERENCES "object" ("id"),
	"slug" text NOT NULL UNIQUE CHECK ("slug" ~ '^[a-z][a-z0-9_]{0,62}$'),
	"title" text NOT NULL,
	-- team: every member; private: its creator, admins, and the people and groups it is shared with.
	"visibility" text NOT NULL CHECK ("visibility" IN ('team', 'private')),
	"shared_user_ids" text[] NOT NULL DEFAULT '{}',
	"shared_group_ids" text[] NOT NULL DEFAULT '{}',
	"created_at" timestamp with time zone NOT NULL,
	"created_by_kind" text NOT NULL CHECK ("created_by_kind" IN ('member', 'ai', 'system')),
	"created_by_id" text
);
--> statement-breakpoint
-- A typed field of an object, or of a list (a list attribute: it exists only in that list).
CREATE TABLE "attribute" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"object_id" uuid REFERENCES "object" ("id"),
	"list_id" uuid REFERENCES "list" ("id") ON DELETE CASCADE,
	"slug" text NOT NULL CHECK ("slug" ~ '^[a-z][a-z0-9_]{0,62}$'),
	"title" text NOT NULL,
	"type" text NOT NULL CHECK ("type" IN ('text', 'number', 'currency', 'date', 'checkbox', 'select', 'status', 'member', 'relation', 'email', 'phone', 'url', 'domain', 'ai')),
	"multi" boolean NOT NULL DEFAULT false,
	"unique" boolean NOT NULL DEFAULT false,
	"required" boolean NOT NULL DEFAULT false,
	"standard" boolean NOT NULL DEFAULT false,
	"locked" boolean NOT NULL DEFAULT false,
	-- currency: { currency }; relation: { relation: { targetObjectId, inverseAttributeId } }.
	"config" jsonb NOT NULL DEFAULT '{}',
	"position" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CHECK (("object_id" IS NULL) <> ("list_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "attribute_object_slug" ON "attribute" ("object_id", "slug") WHERE "object_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "attribute_list_slug" ON "attribute" ("list_id", "slug") WHERE "list_id" IS NOT NULL;
--> statement-breakpoint
-- The choices of a select attribute, the stages of a status attribute (archived, never deleted).
CREATE TABLE "attribute_option" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"attribute_id" uuid NOT NULL REFERENCES "attribute" ("id") ON DELETE CASCADE,
	"title" text NOT NULL,
	"color" text,
	"position" integer NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "attribute_option_title" ON "attribute_option" ("attribute_id", lower("title"));
--> statement-breakpoint
-- One person, company, deal …; anchored to the company-brain entity its email address or domain keys.
CREATE TABLE "record" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"object_id" uuid NOT NULL REFERENCES "object" ("id"),
	"brain_entity_id" text,
	"anchor_checked_at" timestamp with time zone,
	"anchor_error" text,
	"created_at" timestamp with time zone NOT NULL,
	"created_by_kind" text NOT NULL CHECK ("created_by_kind" IN ('member', 'ai', 'system')),
	"created_by_id" text
);
--> statement-breakpoint
CREATE INDEX "record_object" ON "record" ("object_id", "created_at" DESC, "id");
--> statement-breakpoint
CREATE INDEX "record_anchor" ON "record" ("anchor_checked_at" NULLS FIRST);
--> statement-breakpoint
-- A record in a list (once per list).
CREATE TABLE "list_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"list_id" uuid NOT NULL REFERENCES "list" ("id") ON DELETE CASCADE,
	"record_id" uuid NOT NULL REFERENCES "record" ("id") ON DELETE CASCADE,
	"created_at" timestamp with time zone NOT NULL,
	"created_by_kind" text NOT NULL CHECK ("created_by_kind" IN ('member', 'ai', 'system')),
	"created_by_id" text,
	UNIQUE ("list_id", "record_id")
);
--> statement-breakpoint
CREATE INDEX "list_entry_record" ON "list_entry" ("record_id");
--> statement-breakpoint
-- Typed values with history: a write ends the current value (active_until) and adds the new one,
-- each with who set it. Exactly the column of the attribute's type is set. A unique attribute's
-- current values hold their key (unique_key) once across the object.
CREATE TABLE "value" (
	"id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	"attribute_id" uuid NOT NULL REFERENCES "attribute" ("id") ON DELETE CASCADE,
	"record_id" uuid REFERENCES "record" ("id") ON DELETE CASCADE,
	"entry_id" uuid REFERENCES "list_entry" ("id") ON DELETE CASCADE,
	"text_value" text,
	"number_value" numeric,
	"currency_code" text,
	"date_value" date,
	"bool_value" boolean,
	"option_id" uuid REFERENCES "attribute_option" ("id"),
	"member_id" text,
	"ref_record_id" uuid REFERENCES "record" ("id") ON DELETE CASCADE,
	"unique_key" text,
	"active_from" timestamp with time zone NOT NULL,
	"active_until" timestamp with time zone,
	"set_by_kind" text NOT NULL CHECK ("set_by_kind" IN ('member', 'ai', 'system')),
	"set_by_id" text,
	CHECK (("record_id" IS NULL) <> ("entry_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "value_unique_current" ON "value" ("attribute_id", "unique_key") WHERE "unique_key" IS NOT NULL AND "active_until" IS NULL;
--> statement-breakpoint
CREATE INDEX "value_record_current" ON "value" ("record_id", "attribute_id") WHERE "record_id" IS NOT NULL AND "active_until" IS NULL;
--> statement-breakpoint
CREATE INDEX "value_entry_current" ON "value" ("entry_id", "attribute_id") WHERE "entry_id" IS NOT NULL AND "active_until" IS NULL;
--> statement-breakpoint
CREATE INDEX "value_history" ON "value" ("record_id", "attribute_id", "active_from" DESC);
--> statement-breakpoint
CREATE INDEX "value_ref" ON "value" ("ref_record_id") WHERE "ref_record_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "value_member" ON "value" ("member_id") WHERE "member_id" IS NOT NULL AND "active_until" IS NULL;
--> statement-breakpoint
CREATE INDEX "value_text_current" ON "value" ("attribute_id", lower("text_value")) WHERE "text_value" IS NOT NULL AND "active_until" IS NULL;
--> statement-breakpoint
-- A saved table or board over an object or a list.
CREATE TABLE "view" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"object_id" uuid REFERENCES "object" ("id"),
	"list_id" uuid REFERENCES "list" ("id") ON DELETE CASCADE,
	"title" text NOT NULL,
	"kind" text NOT NULL CHECK ("kind" IN ('table', 'board')),
	"filter" jsonb,
	"sorts" jsonb NOT NULL DEFAULT '[]',
	"group_by" text,
	"columns" jsonb NOT NULL DEFAULT '[]',
	"visibility" text NOT NULL CHECK ("visibility" IN ('shared', 'personal')),
	"owner_id" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CHECK (("object_id" IS NULL) <> ("list_id" IS NULL))
);
--> statement-breakpoint
-- A note on a record (markdown).
CREATE TABLE "note" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"record_id" uuid NOT NULL REFERENCES "record" ("id") ON DELETE CASCADE,
	"title" text,
	"body" text NOT NULL,
	"created_by_kind" text NOT NULL CHECK ("created_by_kind" IN ('member', 'ai', 'system')),
	"created_by_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"updated_by_kind" text NOT NULL CHECK ("updated_by_kind" IN ('member', 'ai', 'system')),
	"updated_by_id" text
);
--> statement-breakpoint
CREATE INDEX "note_record" ON "note" ("record_id", "created_at" DESC);
