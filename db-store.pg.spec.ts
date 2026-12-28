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
    expect(tables.map((r) => r.table_name)).toEqual(['attribute', 'attribute_option', 'list', 'list_entry', 'note', 'object', 'record', 'sync_link', 'sync_source', 'value', 'view'])
  })

  it('a unique value held by a current value is refused by the index too, not only by the store', async () => {
    await sql`TRUNCATE object, list, attribute, attribute_option, record, list_entry, value, view, note, sync_source, sync_link CASCADE`
    const [o] = await sql`INSERT INTO object (slug, singular, plural) VALUES ('people', 'Person', 'People') RETURNING id`
    const [a] = await sql`INSERT INTO attribute (object_id, slug, title, type, "unique", position, created_at) VALUES (${o!.id}, 'email', 'Email', 'email', true, 0, now()) RETURNING id`
    const [r1] = await sql`INSERT INTO record (object_id, created_at, created_by_kind) VALUES (${o!.id}, now(), 'system') RETURNING id`
    const [r2] = await sql`INSERT INTO record (object_id, created_at, created_by_kind) VALUES (${o!.id}, now(), 'system') RETURNING id`
    await sql`INSERT INTO value (attribute_id, record_id, text_value, unique_key, active_from, set_by_kind) VALUES (${a!.id}, ${r1!.id}, 'a@b.de', 'a@b.de', now(), 'system')`
    await expect(sql`INSERT INTO value (attribute_id, record_id, text_value, unique_key, active_from, set_by_kind) VALUES (${a!.id}, ${r2!.id}, 'a@b.de', 'a@b.de', now(), 'system')`).rejects.toThrow(/value_unique_current/)
  })

  it('0003_sync: values and records take the sync actor; a source is one per kind and list, a link one per entry', async () => {
    await sql`TRUNCATE object, list, attribute, attribute_option, record, list_entry, value, view, note, sync_source, sync_link CASCADE`
    const [o] = await sql`INSERT INTO object (slug, singular, plural) VALUES ('people', 'Person', 'People') RETURNING id`
    const [r] = await sql`INSERT INTO record (object_id, created_at, created_by_kind, created_by_id) VALUES (${o!.id}, now(), 'sync', 'contacts') RETURNING id`
    await expect(sql`INSERT INTO record (object_id, created_at, created_by_kind) VALUES (${o!.id}, now(), 'robot')`).rejects.toThrow(/record_created_by_kind_check/)
    await sql`INSERT INTO sync_source (kind, created_at, updated_at) VALUES ('contacts', now(), now())`
    await expect(sql`INSERT INTO sync_source (kind, created_at, updated_at) VALUES ('contacts', now(), now())`).rejects.toThrow(/sync_source_one/)
    await expect(sql`INSERT INTO sync_source (kind, created_at, updated_at) VALUES ('email_list', now(), now())`).rejects.toThrow(/check/)
    await sql`INSERT INTO sync_link (source_kind, source_id, record_id, synced_at) VALUES ('contacts', 'c-1', ${r!.id}, now())`
    await expect(sql`INSERT INTO sync_link (source_kind, source_id, record_id, synced_at) VALUES ('contacts', 'c-1', ${r!.id}, now())`).rejects.toThrow(/sync_link_source_kind_source_id_key/)
    await sql`DELETE FROM record WHERE id = ${r!.id}`
    expect(await sql`SELECT 1 FROM sync_link`).toHaveLength(0)
  })

  it('0004_sync_base_object: a base stored as a JSON string becomes the object again, an object stays as it is', async () => {
    await sql`TRUNCATE object, list, attribute, attribute_option, record, list_entry, value, view, note, sync_source, sync_link CASCADE`
    const [o] = await sql`INSERT INTO object (slug, singular, plural) VALUES ('people', 'Person', 'People') RETURNING id`
    const [r] = await sql`INSERT INTO record (object_id, created_at, created_by_kind, created_by_id) VALUES (${o!.id}, now(), 'sync', 'contacts') RETURNING id`
    const base = { name: ['Ada'] }
    await sql`INSERT INTO sync_link (source_kind, source_id, record_id, synced_at, base) VALUES ('contacts', 'c-1', ${r!.id}, now(), to_jsonb(${JSON.stringify(base)}::text)), ('contacts', 'c-2', ${r!.id}, now(), ${JSON.stringify(base)}::text::jsonb)`
    await sql.unsafe(readFileSync(new URL('./migrations/0004_sync_base_object.sql', import.meta.url), 'utf8'))
    expect((await sql`SELECT base FROM sync_link ORDER BY source_id`).map((l) => l.base)).toEqual([base, base])
  })

  it('0005_view_pipelines: the People and Companies tables that came with the CRM show the stage after the name; other views stay', async () => {
    await sql`TRUNCATE object, list, attribute, attribute_option, record, list_entry, value, view, note, sync_source, sync_link CASCADE`
    const [p] = await sql`INSERT INTO object (slug, singular, plural) VALUES ('people', 'Person', 'People') RETURNING id`
    const [d] = await sql`INSERT INTO object (slug, singular, plural) VALUES ('deals', 'Deal', 'Deals') RETURNING id`
    const view = (object: string, title: string, owner: string, columns: string[]) =>
      sql`INSERT INTO view (object_id, title, kind, columns, visibility, owner_id, position, created_at, updated_at) VALUES (${object}, ${title}, 'table', ${sql.json(columns.map((attribute) => ({ attribute, width: 200 })))}, 'shared', ${owner}, 0, now(), now())`
    await view(p!.id, 'a seeded', 'system', ['name', 'company'])
    await view(p!.id, 'b nameless', 'system', ['company'])
    await view(p!.id, 'c own', 'anna', ['name', 'company'])
    await view(d!.id, 'd deals', 'system', ['name', 'stage'])
    const migration = readFileSync(new URL('./migrations/0005_view_pipelines.sql', import.meta.url), 'utf8')
    await sql.unsafe(migration)
    await sql.unsafe(migration)
    const rows = await sql<{ columns: Array<{ attribute: string; width: number | null }> }[]>`SELECT columns FROM view ORDER BY title`
    expect(rows.map((r) => r.columns.map((c) => c.attribute))).toEqual([['name', 'in_pipelines', 'company'], ['in_pipelines', 'company'], ['name', 'company'], ['name', 'stage']])
    expect(rows[0]!.columns).toEqual([{ attribute: 'name', width: 200 }, { attribute: 'in_pipelines', width: null }, { attribute: 'company', width: 200 }])
  })

  describeCrmStore('Postgres', async () => {
    await sql`TRUNCATE object, list, attribute, attribute_option, record, list_entry, value, view, note, sync_source, sync_link CASCADE`
    return new PgCrmStore(sql)
  })
})
