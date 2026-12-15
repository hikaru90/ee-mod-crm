import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PgCrmStore } from './db-store'
import { describeCrmStore } from './store-contract'

/**
 * The Postgres CrmStore on a real Postgres (the core's test DB, :5433), AS THE MODULE ROLE on its own
 * schema mod_crm, after this repo's migrations ran in journal order. Every contract test starts on
 * empty tables. Needs DATABASE_URL (a role that may create roles and schemas); skipped without it.
 *
 * The role and schema are made the way the core's module-db provisions them (LOGIN, NOINHERIT,
 * search_path = its schema, which it owns), and each migration file runs in its own transaction split
 * on `--> statement-breakpoint`, as the core's module migration runner does. The core's bookkeeping
 * and add-only lint are the core's own tests, not here.
 *
 * Careful on a shared test database: this drops and recreates `mod_crm` (role and schema) only.
 */

const url = process.env.DATABASE_URL?.trim()
const ROLE = 'mod_crm'
const MIGRATIONS = join(import.meta.dirname, 'migrations')
const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] }

async function dropModuleDb(owner: postgres.Sql): Promise<void> {
  await owner.begin(async (tx) => {
    const [role] = await tx`SELECT 1 FROM pg_roles WHERE rolname = ${ROLE}`
    if (role) await tx`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = ${ROLE}`
    await tx.unsafe(`DROP SCHEMA IF EXISTS "${ROLE}" CASCADE`)
    const [book] = await tx`SELECT to_regclass('drizzle.__ee_module_migrations') AS t`
    if (book?.t) {
      await tx.unsafe(`DROP POLICY IF EXISTS "${ROLE}" ON drizzle.__ee_module_migrations`)
      await tx`DELETE FROM drizzle.__ee_module_migrations WHERE module_id = 'crm'`
    }
    if (role) {
      await tx.unsafe(`DROP OWNED BY "${ROLE}"`)
      await tx.unsafe(`DROP ROLE "${ROLE}"`)
    }
  })
}

describe.skipIf(!url)('CRM store (Postgres, module role)', () => {
  let owner: postgres.Sql
  let sql: postgres.Sql
  const applied: string[] = []

  beforeAll(async () => {
    owner = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    await dropModuleDb(owner)
    const password = randomBytes(16).toString('hex')
    const [{ db }] = await owner<{ db: string }[]>`SELECT current_database() AS db`
    await owner.unsafe(`CREATE ROLE "${ROLE}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '${password}'`)
    await owner.unsafe(`ALTER ROLE "${ROLE}" SET search_path = "${ROLE}"`)
    await owner.unsafe(`GRANT CONNECT ON DATABASE "${db}" TO "${ROLE}"`)
    await owner.unsafe(`CREATE SCHEMA "${ROLE}" AUTHORIZATION "${ROLE}"`)
    const u = new URL(url!)
    u.username = ROLE
    u.password = password
    sql = postgres(u.toString(), { prepare: false, max: 2, onnotice: () => {} })
    for (const { tag } of journal.entries) {
      const statements = readFileSync(join(MIGRATIONS, `${tag}.sql`), 'utf8')
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
      await sql.begin(async (tx) => {
        await tx.unsafe(`SET LOCAL search_path TO "${ROLE}"`)
        for (const stmt of statements) await tx.unsafe(stmt)
      })
      applied.push(tag)
    }
  })
  afterAll(async () => {
    await sql?.end()
    if (owner) {
      await dropModuleDb(owner)
      await owner.end()
    }
  })

  it('runs every migration as the module role inside its own schema, which holds its tables', async () => {
    expect(applied).toEqual(journal.entries.map((e) => e.tag))
    const [who] = await sql`SELECT current_user AS u, current_schema() AS s`
    expect(who).toEqual({ u: ROLE, s: ROLE })
    const tables = await owner`SELECT table_name FROM information_schema.tables WHERE table_schema = ${ROLE} ORDER BY table_name`
    expect(tables.map((r) => r.table_name)).toEqual(['attribute', 'attribute_option', 'list', 'list_entry', 'note', 'object', 'record', 'value', 'view'])
  })

  it('a unique value held by a current value is refused by the index too, not only by the store', async () => {
    await sql`TRUNCATE object, list, attribute, attribute_option, record, list_entry, value, view, note CASCADE`
    const [o] = await sql`INSERT INTO object (slug, singular, plural) VALUES ('people', 'Person', 'People') RETURNING id`
    const [a] = await sql`INSERT INTO attribute (object_id, slug, title, type, "unique", position, created_at) VALUES (${o!.id}, 'email', 'Email', 'email', true, 0, now()) RETURNING id`
    const [r1] = await sql`INSERT INTO record (object_id, created_at, created_by_kind) VALUES (${o!.id}, now(), 'system') RETURNING id`
    const [r2] = await sql`INSERT INTO record (object_id, created_at, created_by_kind) VALUES (${o!.id}, now(), 'system') RETURNING id`
    await sql`INSERT INTO value (attribute_id, record_id, text_value, unique_key, active_from, set_by_kind) VALUES (${a!.id}, ${r1!.id}, 'a@b.de', 'a@b.de', now(), 'system')`
    await expect(sql`INSERT INTO value (attribute_id, record_id, text_value, unique_key, active_from, set_by_kind) VALUES (${a!.id}, ${r2!.id}, 'a@b.de', 'a@b.de', now(), 'system')`).rejects.toThrow(/value_unique_current/)
  })

  describeCrmStore('Postgres', async () => {
    await sql`TRUNCATE object, list, attribute, attribute_option, record, list_entry, value, view, note CASCADE`
    return new PgCrmStore(sql)
  })
})
