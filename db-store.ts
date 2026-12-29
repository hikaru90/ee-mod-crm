import type postgres from 'postgres'
import { compileSql } from './sql'
import {
  UniqueConflictError,
  type Actor,
  type ActorKind,
  type Attribute,
  type AttributeConfig,
  type AttributeOption,
  type AttributePatch,
  type AttributeType,
  type CrmList,
  type CrmObject,
  type CrmRecord,
  type CrmStore,
  type FilterInput,
  type ListEntry,
  type ListVisibility,
  type NewAttribute,
  type Note,
  type NewOption,
  type OptionPatch,
  type QueryAst,
  type QueryPage,
  type SortSpec,
  type StoredValue,
  type SyncBase,
  type SyncLink,
  type SyncLinkKind,
  type SyncSource,
  type SyncSourceKind,
  type SyncSourcePatch,
  type ValueChange,
  type ValueTarget,
  type View,
  type ViewColumn,
  type ViewKind,
  type ViewVisibility,
} from './types'

/**
 * The CrmStore over the module's own tables (migrations/0001_init.sql), on the module role's
 * connection (`ctx.data.db()`: search_path = mod_crm). Semantics: types.ts; the shared spec:
 * store-contract.ts. Days travel as `date::text`, numbers as `numeric::float8`, value ids as text.
 */

type Sql = postgres.Sql | postgres.TransactionSql
const actor = (kind: ActorKind, id: string | null): Actor => ({ kind, id })

type ObjectRow = { id: string; slug: string; singular: string; plural: string; standard: boolean; created_at: Date }
const toObject = (r: ObjectRow): CrmObject => ({ id: r.id, slug: r.slug, singular: r.singular, plural: r.plural, standard: r.standard, createdAt: r.created_at })

type AttributeRow = {
  id: string
  object_id: string | null
  list_id: string | null
  slug: string
  title: string
  type: AttributeType
  multi: boolean
  unique: boolean
  required: boolean
  standard: boolean
  locked: boolean
  config: AttributeConfig
  position: number
  archived_at: Date | null
  created_at: Date
}
type OptionRow = { id: string; attribute_id: string; title: string; color: string | null; closed: boolean; position: number; archived_at: Date | null }
const toOption = (r: OptionRow): AttributeOption => ({ id: r.id, attributeId: r.attribute_id, title: r.title, color: r.color, closed: r.closed, position: r.position, archivedAt: r.archived_at })
const toAttribute = (r: AttributeRow, options: AttributeOption[]): Attribute => ({
  id: r.id,
  objectId: r.object_id,
  listId: r.list_id,
  slug: r.slug,
  title: r.title,
  type: r.type,
  multi: r.multi,
  unique: r.unique,
  required: r.required,
  standard: r.standard,
  locked: r.locked,
  config: r.config,
  position: r.position,
  archivedAt: r.archived_at,
  createdAt: r.created_at,
  options: options.filter((o) => o.attributeId === r.id).sort((a, b) => a.position - b.position),
})

type RecordRow = {
  id: string
  object_id: string
  brain_entity_id: string | null
  anchor_checked_at: Date | null
  anchor_error: string | null
  created_at: Date
  created_by_kind: ActorKind
  created_by_id: string | null
}
const RECORD_COLUMNS = 'id::text, object_id::text, brain_entity_id, anchor_checked_at, anchor_error, created_at, created_by_kind, created_by_id'
const toRecord = (r: RecordRow): CrmRecord => ({
  id: r.id,
  objectId: r.object_id,
  brainEntityId: r.brain_entity_id,
  anchorCheckedAt: r.anchor_checked_at,
  anchorError: r.anchor_error,
  createdAt: r.created_at,
  createdBy: actor(r.created_by_kind, r.created_by_id),
})

type ValueRow = {
  id: string
  attribute_id: string
  record_id: string | null
  entry_id: string | null
  text_value: string | null
  number_value: number | null
  currency_code: string | null
  date_value: string | null
  bool_value: boolean | null
  option_id: string | null
  member_id: string | null
  ref_record_id: string | null
  unique_key: string | null
  active_from: Date
  active_until: Date | null
  set_by_kind: ActorKind
  set_by_id: string | null
}
const VALUE_COLUMNS = `id::text, attribute_id::text, record_id::text, entry_id::text, text_value, number_value::float8 AS number_value, currency_code,
  date_value::text AS date_value, bool_value, option_id::text, member_id, ref_record_id::text, unique_key, active_from, active_until, set_by_kind, set_by_id`
const toValue = (r: ValueRow): StoredValue => ({
  id: r.id,
  attributeId: r.attribute_id,
  recordId: r.record_id,
  entryId: r.entry_id,
  data: {
    text: r.text_value,
    number: r.number_value,
    currency: r.currency_code,
    date: r.date_value,
    bool: r.bool_value,
    optionId: r.option_id,
    memberId: r.member_id,
    refRecordId: r.ref_record_id,
  },
  uniqueKey: r.unique_key,
  activeFrom: r.active_from,
  activeUntil: r.active_until,
  setBy: actor(r.set_by_kind, r.set_by_id),
})

type ListRow = {
  id: string
  object_id: string
  slug: string
  title: string
  visibility: ListVisibility
  shared_user_ids: string[]
  shared_group_ids: string[]
  created_at: Date
  created_by_kind: ActorKind
  created_by_id: string | null
}
const LIST_COLUMNS = 'id::text, object_id::text, slug, title, visibility, shared_user_ids, shared_group_ids, created_at, created_by_kind, created_by_id'
const toList = (r: ListRow): CrmList => ({
  id: r.id,
  objectId: r.object_id,
  slug: r.slug,
  title: r.title,
  visibility: r.visibility,
  sharedUserIds: r.shared_user_ids,
  sharedGroupIds: r.shared_group_ids,
  createdAt: r.created_at,
  createdBy: actor(r.created_by_kind, r.created_by_id),
})

type EntryRow = { id: string; list_id: string; record_id: string; created_at: Date; created_by_kind: ActorKind; created_by_id: string | null }
const ENTRY_COLUMNS = 'id::text, list_id::text, record_id::text, created_at, created_by_kind, created_by_id'
const toEntry = (r: EntryRow): ListEntry => ({ id: r.id, listId: r.list_id, recordId: r.record_id, createdAt: r.created_at, createdBy: actor(r.created_by_kind, r.created_by_id) })

type ViewRow = {
  id: string
  object_id: string | null
  list_id: string | null
  title: string
  kind: ViewKind
  filter: FilterInput | null
  sorts: SortSpec[]
  group_by: string | null
  columns: ViewColumn[]
  sum_attribute: string | null
  visibility: ViewVisibility
  owner_id: string
  position: number
  created_at: Date
  updated_at: Date
}
const VIEW_COLUMNS = 'id::text, object_id::text, list_id::text, title, kind, filter, sorts, group_by, columns, sum_attribute, visibility, owner_id, position, created_at, updated_at'
const toView = (r: ViewRow): View => ({
  id: r.id,
  objectId: r.object_id,
  listId: r.list_id,
  title: r.title,
  kind: r.kind,
  filter: r.filter,
  sorts: r.sorts,
  groupBy: r.group_by,
  columns: r.columns,
  sumAttribute: r.sum_attribute,
  visibility: r.visibility,
  ownerId: r.owner_id,
  position: r.position,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
})

type NoteRow = {
  id: string
  record_id: string
  title: string | null
  body: string
  created_by_kind: ActorKind
  created_by_id: string | null
  created_at: Date
  updated_at: Date
  updated_by_kind: ActorKind
  updated_by_id: string | null
}
const NOTE_COLUMNS = 'id::text, record_id::text, title, body, created_by_kind, created_by_id, created_at, updated_at, updated_by_kind, updated_by_id'
const toNote = (r: NoteRow): Note => ({
  id: r.id,
  recordId: r.record_id,
  title: r.title,
  body: r.body,
  createdBy: actor(r.created_by_kind, r.created_by_id),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  updatedBy: actor(r.updated_by_kind, r.updated_by_id),
})

type SyncSourceRow = {
  id: string
  kind: SyncSourceKind
  list_id: string | null
  on: boolean
  keep_syncing: boolean
  cursor_updated_at: string | null
  cursor_id: string | null
  last_run_at: Date | null
  last_error: string | null
  created_by: string | null
  created_at: Date
  updated_at: Date
}
const SYNC_SOURCE_COLUMNS = 'id::text, kind, list_id, "on", keep_syncing, cursor_updated_at, cursor_id, last_run_at, last_error, created_by, created_at, updated_at'
const toSyncSource = (r: SyncSourceRow): SyncSource => ({
  id: r.id,
  kind: r.kind,
  listId: r.list_id,
  on: r.on,
  keepSyncing: r.keep_syncing,
  cursor: r.cursor_updated_at !== null && r.cursor_id !== null ? { updatedAt: r.cursor_updated_at, id: r.cursor_id } : null,
  lastRunAt: r.last_run_at,
  lastError: r.last_error,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
})

type SyncLinkRow = { id: string; source_kind: SyncLinkKind; source_id: string; list_id: string | null; record_id: string; base: SyncBase; synced_at: Date; last_error: string | null }
const SYNC_LINK_COLUMNS = 'id::text, source_kind, source_id, list_id, record_id::text, base, synced_at, last_error'
const toSyncLink = (r: SyncLinkRow): SyncLink => ({
  id: r.id,
  sourceKind: r.source_kind,
  sourceId: r.source_id,
  listId: r.list_id,
  recordId: r.record_id,
  base: r.base,
  syncedAt: r.synced_at,
  lastError: r.last_error,
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Lookups by id take only a uuid (a slug or a typo is no id: no cast error from Postgres). */
const asUuid = (s: string): string | null => (UUID.test(s) ? s : null)

/** The Postgres unique-violation of the current-value index, as the store's own error. */
function isUniqueViolation(err: unknown, index: string): boolean {
  const e = err as { code?: string; constraint_name?: string }
  return e?.code === '23505' && e.constraint_name === index
}

export class PgCrmStore implements CrmStore {
  constructor(private readonly sql: postgres.Sql) {}

  // ── schema ──────────────────────────────────────────────────────────────────────────────────

  async addObject(o: { slug: string; singular: string; plural: string; standard: boolean }, at: Date): Promise<CrmObject> {
    const rows = await this.sql<ObjectRow[]>`
      INSERT INTO object (slug, singular, plural, standard, created_at) VALUES (${o.slug}, ${o.singular}, ${o.plural}, ${o.standard}, ${at})
      ON CONFLICT (slug) DO NOTHING
      RETURNING id::text, slug, singular, plural, standard, created_at`
    if (!rows[0]) throw new Error(`An object "${o.slug}" exists already.`)
    return toObject(rows[0])
  }

  async objects(): Promise<CrmObject[]> {
    const rows = await this.sql<ObjectRow[]>`SELECT id::text, slug, singular, plural, standard, created_at FROM object ORDER BY created_at, slug COLLATE "C"`
    return rows.map(toObject)
  }

  async object(idOrSlug: string): Promise<CrmObject | null> {
    const rows = await this.sql<ObjectRow[]>`
      SELECT id::text, slug, singular, plural, standard, created_at FROM object WHERE id = ${asUuid(idOrSlug)}::uuid OR slug = ${idOrSlug}`
    return rows[0] ? toObject(rows[0]) : null
  }

  private async loadAttributes(db: Sql, where: { objectId?: string; listId?: string; id?: string }, includeArchived: boolean): Promise<Attribute[]> {
    const rows = await db<AttributeRow[]>`
      SELECT id::text, object_id::text, list_id::text, slug, title, type, multi, "unique", required, standard, locked, config, position, archived_at, created_at
      FROM attribute
      WHERE (${where.objectId ?? null}::uuid IS NULL OR object_id = ${where.objectId ?? null}::uuid)
        AND (${where.listId ?? null}::uuid IS NULL OR list_id = ${where.listId ?? null}::uuid)
        AND (${where.id ?? null}::uuid IS NULL OR id = ${where.id ?? null}::uuid)
        AND (${includeArchived} OR archived_at IS NULL)
      ORDER BY position, created_at`
    if (rows.length === 0) return []
    const options = await db<OptionRow[]>`
      SELECT id::text, attribute_id::text, title, color, closed, position, archived_at FROM attribute_option
      WHERE attribute_id = ANY(${rows.map((r) => r.id)}::uuid[]) ORDER BY position`
    const opts = options.map(toOption)
    return rows.map((r) => toAttribute(r, opts))
  }

  async attributes(owner: { objectId: string } | { listId: string }, includeArchived = false): Promise<Attribute[]> {
    return this.loadAttributes(this.sql, 'objectId' in owner ? { objectId: owner.objectId } : { listId: owner.listId }, includeArchived)
  }

  async attribute(id: string): Promise<Attribute | null> {
    if (!asUuid(id)) return null
    return (await this.loadAttributes(this.sql, { id }, true))[0] ?? null
  }

  private async insertAttribute(tx: Sql, a: NewAttribute, at: Date): Promise<string> {
    if ((a.objectId === null) === (a.listId === null)) throw new Error('An attribute belongs to an object or a list.')
    // One slug namespace per object with its lists' attributes (a list query names both kinds by slug).
    const [taken] = a.listId
      ? await tx`SELECT 1 FROM attribute WHERE slug = ${a.slug} AND (list_id = ${a.listId}::uuid OR object_id = (SELECT object_id FROM list WHERE id = ${a.listId}::uuid))`
      : await tx`SELECT 1 FROM attribute WHERE slug = ${a.slug} AND (object_id = ${a.objectId}::uuid OR list_id IN (SELECT id FROM list WHERE object_id = ${a.objectId}::uuid))`
    if (taken) throw new Error(`An attribute "${a.slug}" exists already there.`)
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO attribute (object_id, list_id, slug, title, type, multi, "unique", required, standard, locked, config, position, created_at)
      VALUES (${a.objectId}::uuid, ${a.listId}::uuid, ${a.slug}, ${a.title}, ${a.type}, ${a.multi}, ${a.unique}, ${a.required}, ${a.standard}, ${a.locked},
        ${tx.json(a.config as unknown as postgres.JSONValue)},
        coalesce(${a.position ?? null}::int, (SELECT coalesce(max(position) + 1, 0) FROM attribute WHERE object_id IS NOT DISTINCT FROM ${a.objectId}::uuid AND list_id IS NOT DISTINCT FROM ${a.listId}::uuid)),
        ${at})
      RETURNING id::text`
    for (const [i, o] of a.options.entries())
      await tx`INSERT INTO attribute_option (attribute_id, title, color, closed, position) VALUES (${row!.id}::uuid, ${o.title}, ${o.color}, ${o.closed ?? false}, ${i})`
    return row!.id
  }

  async addAttribute(a: NewAttribute, at: Date, inverse?: NewAttribute): Promise<Attribute[]> {
    return this.sql.begin(async (tx) => {
      const one = await this.insertAttribute(tx, a, at)
      if (!inverse) return this.loadAttributes(tx, { id: one }, true)
      const two = await this.insertAttribute(tx, inverse, at)
      await tx`UPDATE attribute SET config = jsonb_set(config, '{relation}', jsonb_build_object('targetObjectId', ${inverse.objectId}::text, 'inverseAttributeId', ${two}::text)) WHERE id = ${one}::uuid`
      await tx`UPDATE attribute SET config = jsonb_set(config, '{relation}', jsonb_build_object('targetObjectId', ${a.objectId}::text, 'inverseAttributeId', ${one}::text)) WHERE id = ${two}::uuid`
      return [...(await this.loadAttributes(tx, { id: one }, true)), ...(await this.loadAttributes(tx, { id: two }, true))]
    })
  }

  async updateAttribute(id: string, patch: AttributePatch): Promise<Attribute> {
    const rows = await this.sql`
      UPDATE attribute SET
        title = CASE WHEN ${patch.title !== undefined} THEN ${patch.title ?? null} ELSE title END,
        required = CASE WHEN ${patch.required !== undefined} THEN ${patch.required ?? null}::boolean ELSE required END,
        archived_at = CASE WHEN ${patch.archivedAt !== undefined} THEN ${patch.archivedAt ?? null}::timestamptz ELSE archived_at END
      WHERE id = ${asUuid(id)}::uuid RETURNING id`
    if (!rows[0]) throw new Error(`No attribute ${id}.`)
    return (await this.attribute(id))!
  }

  async addOption(attributeId: string, option: NewOption): Promise<AttributeOption> {
    try {
      const [row] = await this.sql<OptionRow[]>`
        INSERT INTO attribute_option (attribute_id, title, color, closed, position)
        VALUES (${attributeId}::uuid, ${option.title}, ${option.color}, ${option.closed ?? false}, (SELECT coalesce(max(position) + 1, 0) FROM attribute_option WHERE attribute_id = ${attributeId}::uuid))
        RETURNING id::text, attribute_id::text, title, color, closed, position, archived_at`
      return toOption(row!)
    } catch (err) {
      if (isUniqueViolation(err, 'attribute_option_title')) throw new Error(`This attribute has an option "${option.title}" already.`)
      throw err
    }
  }

  async updateOption(optionId: string, patch: OptionPatch): Promise<AttributeOption> {
    try {
      const rows = await this.sql<OptionRow[]>`
        UPDATE attribute_option SET
          title = CASE WHEN ${patch.title !== undefined} THEN ${patch.title ?? null} ELSE title END,
          color = CASE WHEN ${patch.color !== undefined} THEN ${patch.color ?? null} ELSE color END,
          closed = CASE WHEN ${patch.closed !== undefined} THEN ${patch.closed ?? null}::boolean ELSE closed END,
          position = CASE WHEN ${patch.position !== undefined} THEN ${patch.position ?? null}::int ELSE position END,
          archived_at = CASE WHEN ${patch.archivedAt !== undefined} THEN ${patch.archivedAt ?? null}::timestamptz ELSE archived_at END
        WHERE id = ${asUuid(optionId)}::uuid
        RETURNING id::text, attribute_id::text, title, color, closed, position, archived_at`
      if (!rows[0]) throw new Error(`No option ${optionId}.`)
      return toOption(rows[0])
    } catch (err) {
      if (isUniqueViolation(err, 'attribute_option_title')) throw new Error(`This attribute has an option "${patch.title}" already.`)
      throw err
    }
  }

  // ── records and values ──────────────────────────────────────────────────────────────────────

  async createRecord(r: { objectId: string; createdBy: Actor; at: Date }): Promise<CrmRecord> {
    const [row] = await this.sql.unsafe<RecordRow[]>(
      `INSERT INTO record (object_id, created_at, created_by_kind, created_by_id) VALUES ($1::uuid, $2, $3, $4) RETURNING ${RECORD_COLUMNS}`,
      [r.objectId, r.at, r.createdBy.kind, r.createdBy.id],
    )
    return toRecord(row!)
  }

  async record(id: string): Promise<CrmRecord | null> {
    if (!asUuid(id)) return null
    const [row] = await this.sql.unsafe<RecordRow[]>(`SELECT ${RECORD_COLUMNS} FROM record WHERE id = $1::uuid`, [id])
    return row ? toRecord(row) : null
  }

  async records(ids: readonly string[]): Promise<CrmRecord[]> {
    const wanted = ids.filter((x) => asUuid(x))
    if (wanted.length === 0) return []
    const rows = await this.sql.unsafe<RecordRow[]>(`SELECT ${RECORD_COLUMNS} FROM record WHERE id = ANY($1::uuid[])`, [wanted])
    const byId = new Map(rows.map((r) => [r.id, toRecord(r)]))
    return wanted.map((id) => byId.get(id)).filter((r): r is CrmRecord => !!r)
  }

  async deleteRecord(id: string): Promise<boolean> {
    if (!asUuid(id)) return false
    const rows = await this.sql`DELETE FROM record WHERE id = ${id}::uuid RETURNING id`
    return rows.length > 0
  }

  async currentValues(targets: { recordIds?: readonly string[]; entryIds?: readonly string[] }): Promise<StoredValue[]> {
    const r = (targets.recordIds ?? []).filter((x) => asUuid(x))
    const e = (targets.entryIds ?? []).filter((x) => asUuid(x))
    if (r.length === 0 && e.length === 0) return []
    const rows = await this.sql.unsafe<ValueRow[]>(
      `SELECT ${VALUE_COLUMNS} FROM value WHERE active_until IS NULL AND (record_id = ANY($1::uuid[]) OR entry_id = ANY($2::uuid[])) ORDER BY active_from, id`,
      [r, e],
    )
    return rows.map(toValue)
  }

  async valueHistory(target: ValueTarget, attributeId: string): Promise<StoredValue[]> {
    const rows = await this.sql.unsafe<ValueRow[]>(
      `SELECT ${VALUE_COLUMNS} FROM value WHERE attribute_id = $1::uuid AND ${'recordId' in target ? 'record_id' : 'entry_id'} = $2::uuid ORDER BY active_from DESC, id DESC`,
      [attributeId, 'recordId' in target ? target.recordId : target.entryId],
    )
    return rows.map(toValue)
  }

  private async apply(tx: Sql, changes: readonly ValueChange[], actorOf: (c: ValueChange) => Actor, at: Date): Promise<void> {
    const ends = changes.flatMap((c) => c.end)
    if (ends.length > 0) {
      const ended = await tx`UPDATE value SET active_until = ${at} WHERE id = ANY(${ends}::bigint[]) AND active_until IS NULL RETURNING id`
      if (ended.length !== new Set(ends).size) throw new Error('A value changed meanwhile (it is no longer current); try again.')
    }
    for (const c of changes) {
      const by = actorOf(c)
      for (const n of c.insert) {
        try {
          await tx`
            INSERT INTO value (attribute_id, record_id, entry_id, text_value, number_value, currency_code, date_value, bool_value, option_id, member_id, ref_record_id,
              unique_key, active_from, set_by_kind, set_by_id)
            VALUES (${c.attributeId}::uuid, ${'recordId' in c.target ? c.target.recordId : null}::uuid, ${'entryId' in c.target ? c.target.entryId : null}::uuid,
              ${n.data.text}, ${n.data.number}::numeric, ${n.data.currency}, ${n.data.date}::date, ${n.data.bool}::boolean, ${n.data.optionId}::uuid,
              ${n.data.memberId}, ${n.data.refRecordId}::uuid, ${n.uniqueKey}, ${at}, ${by.kind}, ${by.id})`
        } catch (err) {
          if (!isUniqueViolation(err, 'value_unique_current') || n.uniqueKey === null) throw err
          const [holder] = await this.sql<{ owner: string }[]>`
            SELECT coalesce(record_id::text, entry_id::text) AS owner FROM value WHERE attribute_id = ${c.attributeId}::uuid AND unique_key = ${n.uniqueKey} AND active_until IS NULL`
          throw new UniqueConflictError(c.attributeId, n.uniqueKey, holder?.owner ?? 'unknown')
        }
      }
    }
  }

  async applyChanges(changes: readonly ValueChange[], actor: Actor, at: Date): Promise<void> {
    if (changes.length === 0) return
    await this.sql.begin((tx) => this.apply(tx, changes, () => actor, at))
  }

  async recordByUnique(attributeId: string, uniqueKey: string): Promise<string | null> {
    const [row] = await this.sql<{ record_id: string | null }[]>`
      SELECT record_id::text FROM value WHERE attribute_id = ${attributeId}::uuid AND unique_key = ${uniqueKey} AND active_until IS NULL`
    return row?.record_id ?? null
  }

  async setAnchor(recordId: string, a: { brainEntityId: string | null; checkedAt: Date | null; error: string | null }): Promise<void> {
    const rows = await this.sql`
      UPDATE record SET brain_entity_id = ${a.brainEntityId}, anchor_checked_at = ${a.checkedAt}, anchor_error = ${a.error} WHERE id = ${recordId}::uuid RETURNING id`
    if (!rows[0]) throw new Error(`No record ${recordId}.`)
  }

  async anchorQueue(objectIds: readonly string[], staleBefore: Date, limit: number): Promise<CrmRecord[]> {
    const rows = await this.sql.unsafe<RecordRow[]>(
      `SELECT ${RECORD_COLUMNS} FROM record WHERE object_id = ANY($1::uuid[]) AND (anchor_checked_at IS NULL OR anchor_checked_at < $2)
       ORDER BY anchor_checked_at NULLS FIRST, created_at LIMIT $3`,
      [objectIds as string[], staleBefore, limit],
    )
    return rows.map(toRecord)
  }

  async query(q: QueryAst): Promise<QueryPage> {
    const c = compileSql(q)
    const [{ total }] = (await this.sql.unsafe(c.count, c.countParams as never[])) as unknown as [{ total: number }]
    const rows = (await this.sql.unsafe(c.page, c.params as never[])) as unknown as Array<{ record_id: string; entry_id: string | null }>
    return { total, rows: rows.map((r) => ({ recordId: r.record_id, entryId: r.entry_id })) }
  }

  async search(text: string, attributeIds: readonly string[], limit: number): Promise<Array<{ recordId: string; attributeId: string; text: string }>> {
    if (attributeIds.length === 0) return []
    const pattern = `%${text.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`
    const rows = await this.sql<{ record_id: string; attribute_id: string; text_value: string }[]>`
      SELECT DISTINCT ON (r.created_at, r.id) r.id::text AS record_id, v.attribute_id::text, v.text_value
      FROM value v JOIN record r ON r.id = v.record_id
      WHERE v.active_until IS NULL AND v.attribute_id = ANY(${attributeIds as string[]}::uuid[]) AND lower(v.text_value) LIKE ${pattern} ESCAPE '\\'
      ORDER BY r.created_at DESC, r.id ASC, v.active_from, v.id
      LIMIT ${limit}`
    return rows.map((r) => ({ recordId: r.record_id, attributeId: r.attribute_id, text: r.text_value }))
  }

  async mergeRecords(keepId: string, mergeId: string, changes: readonly ValueChange[], by: Actor, at: Date): Promise<void> {
    await this.sql.begin(async (tx) => {
      const records = await tx<{ id: string; object_id: string }[]>`SELECT id::text, object_id::text FROM record WHERE id = ANY(${[keepId, mergeId]}::uuid[]) FOR UPDATE`
      const keep = records.find((r) => r.id === keepId)
      const gone = records.find((r) => r.id === mergeId)
      if (!keep || !gone) throw new Error(`No record ${!keep ? keepId : mergeId}.`)
      if (keep.object_id !== gone.object_id) throw new Error('Only records of one object merge.')
      // The merged record's unique values end first, so the kept record can take them over.
      await tx`UPDATE value SET active_until = ${at} WHERE record_id = ${mergeId}::uuid AND unique_key IS NOT NULL AND active_until IS NULL`
      await this.apply(tx, changes, () => by, at)
      await tx`DELETE FROM list_entry WHERE record_id = ${mergeId}::uuid AND list_id IN (SELECT list_id FROM list_entry WHERE record_id = ${keepId}::uuid)`
      await tx`UPDATE list_entry SET record_id = ${keepId}::uuid WHERE record_id = ${mergeId}::uuid`
      await tx`UPDATE note SET record_id = ${keepId}::uuid WHERE record_id = ${mergeId}::uuid`
      // Its links to contacts and Email lists stay with the person (each contact keeps syncing, now to the kept record).
      await tx`UPDATE sync_link SET record_id = ${keepId}::uuid WHERE record_id = ${mergeId}::uuid`
      await tx`DELETE FROM record WHERE id = ${mergeId}::uuid`
    })
  }

  async hasData(): Promise<boolean> {
    const [row] = await this.sql<{ any: boolean }[]>`SELECT (EXISTS (SELECT 1 FROM record) OR EXISTS (SELECT 1 FROM list)) AS any`
    return row!.any
  }

  // ── lists and entries ───────────────────────────────────────────────────────────────────────

  async lists(objectId?: string): Promise<CrmList[]> {
    const rows = await this.sql.unsafe<ListRow[]>(
      `SELECT ${LIST_COLUMNS} FROM list WHERE ($1::uuid IS NULL OR object_id = $1::uuid) ORDER BY created_at, slug COLLATE "C"`,
      [objectId ?? null],
    )
    return rows.map(toList)
  }

  async list(idOrSlug: string): Promise<CrmList | null> {
    const [row] = await this.sql.unsafe<ListRow[]>(`SELECT ${LIST_COLUMNS} FROM list WHERE id = $1::uuid OR slug = $2`, [asUuid(idOrSlug), idOrSlug])
    return row ? toList(row) : null
  }

  async addList(l: Omit<CrmList, 'id'>): Promise<CrmList> {
    const rows = await this.sql.unsafe<ListRow[]>(
      `INSERT INTO list (object_id, slug, title, visibility, shared_user_ids, shared_group_ids, created_at, created_by_kind, created_by_id)
       VALUES ($1::uuid, $2, $3, $4, $5::text[], $6::text[], $7, $8, $9) ON CONFLICT (slug) DO NOTHING RETURNING ${LIST_COLUMNS}`,
      [l.objectId, l.slug, l.title, l.visibility, [...new Set(l.sharedUserIds)].sort(), [...new Set(l.sharedGroupIds)].sort(), l.createdAt, l.createdBy.kind, l.createdBy.id],
    )
    if (!rows[0]) throw new Error(`A list "${l.slug}" exists already.`)
    return toList(rows[0])
  }

  async updateList(id: string, patch: Partial<Pick<CrmList, 'title' | 'visibility' | 'sharedUserIds' | 'sharedGroupIds'>>): Promise<CrmList> {
    const users = patch.sharedUserIds ? [...new Set(patch.sharedUserIds)].sort() : null
    const groups = patch.sharedGroupIds ? [...new Set(patch.sharedGroupIds)].sort() : null
    const rows = await this.sql.unsafe<ListRow[]>(
      `UPDATE list SET title = coalesce($2, title), visibility = coalesce($3, visibility),
         shared_user_ids = coalesce($4::text[], shared_user_ids), shared_group_ids = coalesce($5::text[], shared_group_ids)
       WHERE id = $1::uuid RETURNING ${LIST_COLUMNS}`,
      [asUuid(id), patch.title ?? null, patch.visibility ?? null, users, groups],
    )
    if (!rows[0]) throw new Error(`No list ${id}.`)
    return toList(rows[0])
  }

  async deleteList(id: string): Promise<boolean> {
    if (!asUuid(id)) return false
    // Entries, list attributes (their options and values) and views go by ON DELETE CASCADE.
    const rows = await this.sql`DELETE FROM list WHERE id = ${id}::uuid RETURNING id`
    return rows.length > 0
  }

  async addEntry(e: { listId: string; recordId: string; createdBy: Actor; at: Date }): Promise<ListEntry> {
    return this.sql.begin(async (tx) => {
      const [fit] = await tx<{ list_object: string | null; record_object: string | null }[]>`
        SELECT (SELECT object_id::text FROM list WHERE id = ${e.listId}::uuid) AS list_object, (SELECT object_id::text FROM record WHERE id = ${e.recordId}::uuid) AS record_object`
      if (!fit?.list_object) throw new Error(`No list ${e.listId}.`)
      if (!fit.record_object) throw new Error(`No record ${e.recordId}.`)
      if (fit.list_object !== fit.record_object) throw new Error('The record is not of the list’s object.')
      const rows = await tx.unsafe<EntryRow[]>(
        `INSERT INTO list_entry (list_id, record_id, created_at, created_by_kind, created_by_id) VALUES ($1::uuid, $2::uuid, $3, $4, $5)
         ON CONFLICT (list_id, record_id) DO NOTHING RETURNING ${ENTRY_COLUMNS}`,
        [e.listId, e.recordId, e.at, e.createdBy.kind, e.createdBy.id],
      )
      if (!rows[0]) throw new Error('The record is in this list already.')
      return toEntry(rows[0])
    })
  }

  async entry(id: string): Promise<ListEntry | null> {
    if (!asUuid(id)) return null
    const [row] = await this.sql.unsafe<EntryRow[]>(`SELECT ${ENTRY_COLUMNS} FROM list_entry WHERE id = $1::uuid`, [id])
    return row ? toEntry(row) : null
  }

  async entries(ids: readonly string[]): Promise<ListEntry[]> {
    const wanted = ids.filter((x) => asUuid(x))
    if (wanted.length === 0) return []
    const rows = await this.sql.unsafe<EntryRow[]>(`SELECT ${ENTRY_COLUMNS} FROM list_entry WHERE id = ANY($1::uuid[])`, [wanted])
    return rows.map(toEntry)
  }

  async entriesOfRecord(recordId: string): Promise<ListEntry[]> {
    const rows = await this.sql.unsafe<EntryRow[]>(`SELECT ${ENTRY_COLUMNS} FROM list_entry WHERE record_id = $1::uuid ORDER BY created_at, id`, [recordId])
    return rows.map(toEntry)
  }

  async entriesOfRecords(recordIds: readonly string[]): Promise<ListEntry[]> {
    if (recordIds.length === 0) return []
    const rows = await this.sql.unsafe<EntryRow[]>(`SELECT ${ENTRY_COLUMNS} FROM list_entry WHERE record_id = ANY($1::uuid[]) ORDER BY created_at, id`, [[...recordIds]])
    return rows.map(toEntry)
  }

  async entryOf(listId: string, recordId: string): Promise<ListEntry | null> {
    const [row] = await this.sql.unsafe<EntryRow[]>(`SELECT ${ENTRY_COLUMNS} FROM list_entry WHERE list_id = $1::uuid AND record_id = $2::uuid`, [listId, recordId])
    return row ? toEntry(row) : null
  }

  async removeEntry(id: string): Promise<boolean> {
    if (!asUuid(id)) return false
    const rows = await this.sql`DELETE FROM list_entry WHERE id = ${id}::uuid RETURNING id`
    return rows.length > 0
  }

  async entryCounts(): Promise<Map<string, number>> {
    const rows = await this.sql<{ list_id: string; n: number }[]>`SELECT list_id::text, count(*)::int AS n FROM list_entry GROUP BY list_id`
    return new Map(rows.map((r) => [r.list_id, r.n]))
  }

  // ── views ───────────────────────────────────────────────────────────────────────────────────

  async views(owner: { objectId: string } | { listId: string }): Promise<View[]> {
    const rows = await this.sql.unsafe<ViewRow[]>(
      `SELECT ${VIEW_COLUMNS} FROM view WHERE ${'objectId' in owner ? 'object_id' : 'list_id'} = $1::uuid ORDER BY position, created_at`,
      ['objectId' in owner ? owner.objectId : owner.listId],
    )
    return rows.map(toView)
  }

  async view(id: string): Promise<View | null> {
    if (!asUuid(id)) return null
    const [row] = await this.sql.unsafe<ViewRow[]>(`SELECT ${VIEW_COLUMNS} FROM view WHERE id = $1::uuid`, [id])
    return row ? toView(row) : null
  }

  async addView(v: Omit<View, 'id' | 'position' | 'createdAt' | 'updatedAt'>, at: Date): Promise<View> {
    if ((v.objectId === null) === (v.listId === null)) throw new Error('A view is over an object or a list.')
    const [row] = await this.sql<ViewRow[]>`
      INSERT INTO view (object_id, list_id, title, kind, filter, sorts, group_by, columns, sum_attribute, visibility, owner_id, position, created_at, updated_at)
      VALUES (${v.objectId}::uuid, ${v.listId}::uuid, ${v.title}, ${v.kind}, ${v.filter ? this.sql.json(v.filter as unknown as postgres.JSONValue) : null},
        ${this.sql.json(v.sorts as unknown as postgres.JSONValue)}, ${v.groupBy}, ${this.sql.json(v.columns as unknown as postgres.JSONValue)}, ${v.sumAttribute}, ${v.visibility}, ${v.ownerId},
        (SELECT coalesce(max(position) + 1, 0) FROM view WHERE object_id IS NOT DISTINCT FROM ${v.objectId}::uuid AND list_id IS NOT DISTINCT FROM ${v.listId}::uuid),
        ${at}, ${at})
      RETURNING id::text, object_id::text, list_id::text, title, kind, filter, sorts, group_by, columns, sum_attribute, visibility, owner_id, position, created_at, updated_at`
    return toView(row!)
  }

  async updateView(id: string, patch: Partial<Pick<View, 'title' | 'kind' | 'filter' | 'sorts' | 'groupBy' | 'columns' | 'sumAttribute' | 'visibility' | 'position'>>, at: Date): Promise<View> {
    const has = (k: keyof typeof patch) => patch[k] !== undefined
    const json = (v: unknown) => (v === undefined || v === null ? null : this.sql.json(v as postgres.JSONValue))
    const rows = await this.sql<ViewRow[]>`
      UPDATE view SET
        title = CASE WHEN ${has('title')} THEN ${patch.title ?? null} ELSE title END,
        kind = CASE WHEN ${has('kind')} THEN ${patch.kind ?? null} ELSE kind END,
        filter = CASE WHEN ${has('filter')} THEN ${json(patch.filter)}::jsonb ELSE filter END,
        sorts = CASE WHEN ${has('sorts')} THEN ${json(patch.sorts)}::jsonb ELSE sorts END,
        group_by = CASE WHEN ${has('groupBy')} THEN ${patch.groupBy ?? null} ELSE group_by END,
        columns = CASE WHEN ${has('columns')} THEN ${json(patch.columns)}::jsonb ELSE columns END,
        sum_attribute = CASE WHEN ${has('sumAttribute')} THEN ${patch.sumAttribute ?? null} ELSE sum_attribute END,
        visibility = CASE WHEN ${has('visibility')} THEN ${patch.visibility ?? null} ELSE visibility END,
        position = CASE WHEN ${has('position')} THEN ${patch.position ?? null}::int ELSE position END,
        updated_at = ${at}
      WHERE id = ${asUuid(id)}::uuid
      RETURNING id::text, object_id::text, list_id::text, title, kind, filter, sorts, group_by, columns, sum_attribute, visibility, owner_id, position, created_at, updated_at`
    if (!rows[0]) throw new Error(`No view ${id}.`)
    return toView(rows[0])
  }

  async deleteView(id: string): Promise<boolean> {
    if (!asUuid(id)) return false
    const rows = await this.sql`DELETE FROM view WHERE id = ${id}::uuid RETURNING id`
    return rows.length > 0
  }

  // ── notes ───────────────────────────────────────────────────────────────────────────────────

  async notes(recordId: string): Promise<Note[]> {
    const rows = await this.sql.unsafe<NoteRow[]>(`SELECT ${NOTE_COLUMNS} FROM note WHERE record_id = $1::uuid ORDER BY created_at DESC, id`, [recordId])
    return rows.map(toNote)
  }

  async note(id: string): Promise<Note | null> {
    if (!asUuid(id)) return null
    const [row] = await this.sql.unsafe<NoteRow[]>(`SELECT ${NOTE_COLUMNS} FROM note WHERE id = $1::uuid`, [id])
    return row ? toNote(row) : null
  }

  async addNote(n: { recordId: string; title: string | null; body: string; by: Actor; at: Date }): Promise<Note> {
    const [exists] = await this.sql`SELECT 1 FROM record WHERE id = ${n.recordId}::uuid`
    if (!exists) throw new Error(`No record ${n.recordId}.`)
    const [row] = await this.sql.unsafe<NoteRow[]>(
      `INSERT INTO note (record_id, title, body, created_by_kind, created_by_id, created_at, updated_at, updated_by_kind, updated_by_id)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $6, $4, $5) RETURNING ${NOTE_COLUMNS}`,
      [n.recordId, n.title, n.body, n.by.kind, n.by.id, n.at],
    )
    return toNote(row!)
  }

  async updateNote(id: string, patch: { title?: string | null; body?: string }, by: Actor, at: Date): Promise<Note> {
    const rows = await this.sql.unsafe<NoteRow[]>(
      `UPDATE note SET title = CASE WHEN $2::boolean THEN $3 ELSE title END, body = coalesce($4, body), updated_at = $5, updated_by_kind = $6, updated_by_id = $7
       WHERE id = $1::uuid RETURNING ${NOTE_COLUMNS}`,
      [asUuid(id), patch.title !== undefined, patch.title ?? null, patch.body ?? null, at, by.kind, by.id],
    )
    if (!rows[0]) throw new Error(`No note ${id}.`)
    return toNote(rows[0])
  }

  async deleteNote(id: string): Promise<boolean> {
    if (!asUuid(id)) return false
    const rows = await this.sql`DELETE FROM note WHERE id = ${id}::uuid RETURNING id`
    return rows.length > 0
  }

  async forgetMember(memberId: string, at: Date): Promise<void> {
    await this.sql.begin(async (tx) => {
      await tx`DELETE FROM view WHERE visibility = 'personal' AND owner_id = ${memberId}`
      await tx`UPDATE list SET shared_user_ids = array_remove(shared_user_ids, ${memberId}) WHERE ${memberId} = ANY(shared_user_ids)`
      await tx`UPDATE value SET active_until = ${at} WHERE member_id = ${memberId} AND active_until IS NULL`
    })
  }

  // ── sync ────────────────────────────────────────────────────────────────────────────────────

  async lastChanges(recordIds: readonly string[], attributeIds: readonly string[]): Promise<Map<string, Date>> {
    const r = recordIds.filter((x) => asUuid(x))
    const a = attributeIds.filter((x) => asUuid(x))
    if (r.length === 0 || a.length === 0) return new Map()
    const rows = await this.sql<{ record_id: string; attribute_id: string; at: Date }[]>`
      SELECT record_id::text, attribute_id::text, max(greatest(active_from, coalesce(active_until, active_from))) AS at
      FROM value WHERE record_id = ANY(${r as string[]}::uuid[]) AND attribute_id = ANY(${a as string[]}::uuid[])
      GROUP BY record_id, attribute_id`
    return new Map(rows.map((x) => [`${x.record_id}|${x.attribute_id}`, x.at]))
  }

  async syncSources(): Promise<SyncSource[]> {
    const rows = await this.sql.unsafe<SyncSourceRow[]>(`SELECT ${SYNC_SOURCE_COLUMNS} FROM sync_source ORDER BY kind, created_at, id`)
    return rows.map(toSyncSource)
  }

  async syncSource(kind: SyncSourceKind, listId: string | null): Promise<SyncSource | null> {
    const [row] = await this.sql.unsafe<SyncSourceRow[]>(`SELECT ${SYNC_SOURCE_COLUMNS} FROM sync_source WHERE kind = $1 AND coalesce(list_id, '') = coalesce($2, '')`, [kind, listId])
    return row ? toSyncSource(row) : null
  }

  async putSyncSource(s: { kind: SyncSourceKind; listId: string | null; by: string | null; at: Date } & SyncSourcePatch): Promise<SyncSource> {
    return this.sql.begin(async (tx) => {
      await tx`
        INSERT INTO sync_source (kind, list_id, created_by, created_at, updated_at) VALUES (${s.kind}, ${s.listId}, ${s.by}, ${s.at}, ${s.at})
        ON CONFLICT (kind, (coalesce(list_id, ''))) DO NOTHING`
      const sets: string[] = ['updated_at = $3']
      const params: unknown[] = [s.kind, s.listId, s.at]
      const set = (column: string, value: unknown) => {
        params.push(value)
        sets.push(`${column} = $${params.length}`)
      }
      if (s.on !== undefined) set('"on"', s.on)
      if (s.keepSyncing !== undefined) set('keep_syncing', s.keepSyncing)
      if (s.cursor !== undefined) {
        set('cursor_updated_at', s.cursor?.updatedAt ?? null)
        set('cursor_id', s.cursor?.id ?? null)
      }
      if (s.lastRunAt !== undefined) set('last_run_at', s.lastRunAt)
      if (s.lastError !== undefined) set('last_error', s.lastError)
      const [row] = await tx.unsafe<SyncSourceRow[]>(
        `UPDATE sync_source SET ${sets.join(', ')} WHERE kind = $1 AND coalesce(list_id, '') = coalesce($2, '') RETURNING ${SYNC_SOURCE_COLUMNS}`,
        params as never[],
      )
      return toSyncSource(row!)
    })
  }

  async syncLink(sourceKind: SyncLinkKind, sourceId: string): Promise<SyncLink | null> {
    const [row] = await this.sql.unsafe<SyncLinkRow[]>(`SELECT ${SYNC_LINK_COLUMNS} FROM sync_link WHERE source_kind = $1 AND source_id = $2`, [sourceKind, sourceId])
    return row ? toSyncLink(row) : null
  }

  /** `::text::jsonb`: a bare `::jsonb` makes the driver encode the already encoded text once more, and the base comes back as a string. */
  async addSyncLink(l: Omit<SyncLink, 'id'>): Promise<SyncLink> {
    try {
      const [row] = await this.sql.unsafe<SyncLinkRow[]>(
        `INSERT INTO sync_link (source_kind, source_id, list_id, record_id, base, synced_at, last_error) VALUES ($1, $2, $3, $4::uuid, $5::text::jsonb, $6, $7) RETURNING ${SYNC_LINK_COLUMNS}`,
        [l.sourceKind, l.sourceId, l.listId, l.recordId, JSON.stringify(l.base), l.syncedAt, l.lastError],
      )
      return toSyncLink(row!)
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new Error(`The ${l.sourceKind === 'contacts' ? 'contact' : 'audience entry'} ${l.sourceId} is linked to a record already.`)
      throw err
    }
  }

  async updateSyncLink(id: string, patch: { base?: SyncBase; syncedAt?: Date; lastError?: string | null }): Promise<void> {
    if (!asUuid(id)) throw new Error(`No sync link ${id}.`)
    const sets: string[] = []
    const params: unknown[] = [id]
    const set = (column: string, value: unknown, cast = '') => {
      params.push(value)
      sets.push(`${column} = $${params.length}${cast}`)
    }
    if (patch.base !== undefined) set('base', JSON.stringify(patch.base), '::text::jsonb')
    if (patch.syncedAt !== undefined) set('synced_at', patch.syncedAt)
    if (patch.lastError !== undefined) set('last_error', patch.lastError)
    if (sets.length === 0) return
    const rows = await this.sql.unsafe(`UPDATE sync_link SET ${sets.join(', ')} WHERE id = $1::uuid RETURNING id`, params as never[])
    if (!rows[0]) throw new Error(`No sync link ${id}.`)
  }

  async deleteSyncLink(id: string): Promise<boolean> {
    if (!asUuid(id)) return false
    const rows = await this.sql`DELETE FROM sync_link WHERE id = ${id}::uuid RETURNING id`
    return rows.length > 0
  }

  async syncLinkCounts(): Promise<Map<string, number>> {
    const rows = await this.sql<{ key: string; n: number }[]>`
      SELECT CASE WHEN source_kind = 'contacts' THEN 'contacts' ELSE 'email:' || list_id END AS key, count(DISTINCT record_id)::int AS n
      FROM sync_link GROUP BY 1`
    return new Map(rows.map((r) => [r.key, r.n]))
  }

  async syncLinkErrors(limit: number): Promise<SyncLink[]> {
    const rows = await this.sql.unsafe<SyncLinkRow[]>(`SELECT ${SYNC_LINK_COLUMNS} FROM sync_link WHERE last_error IS NOT NULL ORDER BY synced_at DESC, id LIMIT $1`, [limit])
    return rows.map(toSyncLink)
  }

  async syncPushQueue(attributeIds: readonly string[], limit: number): Promise<SyncLink[]> {
    const a = attributeIds.filter((x) => asUuid(x))
    if (a.length === 0) return []
    const rows = await this.sql.unsafe<SyncLinkRow[]>(
      `SELECT ${SYNC_LINK_COLUMNS.split(', ').map((c) => `l.${c}`).join(', ')} FROM sync_link l
       WHERE l.source_kind = 'contacts' AND EXISTS (
         SELECT 1 FROM value v WHERE v.record_id = l.record_id AND v.attribute_id = ANY($1::uuid[])
           AND ((v.active_from > l.synced_at AND NOT (v.set_by_kind = 'sync' AND v.set_by_id IS NOT DISTINCT FROM 'contacts')) OR v.active_until > l.synced_at))
       ORDER BY l.synced_at, l.id LIMIT $2`,
      [a, limit],
    )
    return rows.map(toSyncLink)
  }
}
