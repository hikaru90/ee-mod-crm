import { z } from 'zod'
import { toolRefusal, type InteractionKeySummary, type InteractionSummaryKey, type ModulePrivacyView, type ToolContext, type ToolDescriptor } from 'eigen-sdk/official'
import { columnCount, parseCsv, toCsv, CSV_SEPARATORS } from './csv'
import { displayNames, hydrate, namesFrom, type EntryWire, type Names, type RecordWire, type ValueWire } from './hydrate'
import { compileFilter, compileQuery, compileSorts, opsFor, QueryError, sortable, QUERY_LIMIT_MAX, type QueryScope } from './query'
import { IDENTITY_SLUGS, NAME_SLUG } from './standard'
import { contactsError, ERRORS_SHOWN, runSyncPass, type SyncPorts } from './sync'
import { isUuid, parseValue, rawList, type ParsedValue } from './values'
import { linkCompany } from './company'
import { planWrites, storeIo, type WriteOp, type WritePlan } from './write'
import {
  ATTRIBUTE_TYPES,
  CARDINALITIES,
  CRM_MODULE_ID,
  CURRENCY,
  LEDGER_OBJECTS,
  LIST_VISIBILITIES,
  MULTI_TYPES,
  OPTION_TYPES,
  SYSTEM_ATTRIBUTES,
  SYSTEM_SLUGS,
  UNIQUE_TYPES,
  UniqueConflictError,
  VIEW_KINDS,
  VIEW_VISIBILITIES,
  type Actor,
  type Attribute,
  type AttributeType,
  type Cardinality,
  type CrmEvent,
  type CrmList,
  type CrmObject,
  type CrmRecord,
  type CrmStore,
  type FilterInput,
  type ListEntry,
  type NewAttribute,
  type SortSpec,
  type ValueTarget,
  type View,
  type ViewColumn,
} from './types'

/**
 * The CRM's registry tools: every action and every read the CRM has (the kernel's table, board and
 * record page, the `ee` CLI, MCP and the agent all call these). Wire shapes: hydrate.ts.
 *
 * Who may do what:
 *  - every member (and an agent, through the company's approval mode for writes) reads everything,
 *    and creates and edits records, notes, list entries, lists and views;
 *  - object attributes (company-wide schema) are created, changed and archived by admins; a list's
 *    attributes and settings by its creator or an admin;
 *  - a private list is seen by its creator, admins, and the people and groups it is shared with;
 *    records themselves are company-wide (as Attio's);
 *  - a personal view is its owner's alone; a shared view is seen by everyone who sees its list.
 *
 * The plan gate: the CRM is a paid feature (`planOf(ctx)`, feature `crm`). Without it every write
 * refuses with the plan's `plan_limit`; reads and the CSV export keep working while the company has
 * CRM data (a downgrade deletes nothing and keeps it readable), and refuse too when it has none.
 */

export type CrmPeople = {
  /** Members now (people and AI co-workers) with their names (directoryOf(ctx).members()). */
  members(): Promise<Array<{ id: string; name: string }>>
  /** Removed members → how they read now. */
  formerNames(): Promise<ReadonlyMap<string, string>>
  groups(): Promise<Array<{ id: string; name: string; memberIds: string[] }>>
  /** Privacy mode for one viewer (privacyOf(ctx).forViewer). */
  privacy(viewerId: string | null): Promise<ModulePrivacyView>
}

export type CrmDeps = {
  now: () => Date
  store: CrmStore
  emit: (type: CrmEvent, payload: Record<string, unknown>) => Promise<void>
  /** planOf(ctx).includes('crm'). */
  planIncludes: () => Promise<boolean>
  /** planOf(ctx).assertIncluded('crm'): throws the plan's `plan_limit` refusal. */
  assertPlan: () => Promise<void>
  people: CrmPeople
  /** The ledger's aggregate per key (interactionsOf(ctx).summaryOf): one key per record. */
  summaryOf: (keys: InteractionSummaryKey[], now: Date) => Promise<InteractionKeySummary[]>
  /** brain.entity_merge as the caller (admins), through the registry. */
  mergeBrainEntities: (ctx: ToolContext, fromId: string, intoId: string) => Promise<void>
  /** Contacts' `contacts.sync` port and Email's audience (sync.ts). */
  sync: SyncPorts
}

const ROLES = { roles: ['admin', 'member', 'agent'] }
export const IMPORT_ROWS_MAX = 5_000
export const EXPORT_ROWS_MAX = 50_000
export const CSV_BYTES_MAX = 5_000_000

// ── the call ──────────────────────────────────────────────────────────────────────────────────

type Call = {
  d: CrmDeps
  ctx: ToolContext
  at: Date
  actor: Actor
  /** The person (or co-worker) asking; null for an agent or a service. */
  viewerId: string | null
  admin: boolean
  names(): Promise<Names>
  groupsOfViewer(): Promise<Set<string>>
  memberIds(): Promise<Set<string>>
}

/** A person (also through their assistant) is a member; a co-worker or an agent is the AI; a service is the system. */
export function actorOf(ctx: ToolContext): Actor {
  const p = ctx.principal
  if (p.kind === 'human') return { kind: 'member', id: p.id }
  if (p.kind === 'service') return { kind: 'system', id: p.id }
  return { kind: 'ai', id: p.id }
}

function callOf(d: CrmDeps, ctx: ToolContext): Call {
  const p = ctx.principal
  const viewerId = p.kind === 'human' || p.kind === 'coworker' ? p.id : null
  let names: Promise<Names> | null = null
  let groups: Promise<Set<string>> | null = null
  let members: Promise<Set<string>> | null = null
  return {
    d,
    ctx,
    at: d.now(),
    actor: actorOf(ctx),
    viewerId,
    admin: p.roles.includes('admin') || p.roles.includes('owner') || p.kind === 'service',
    names: () =>
      (names ??= (async () => {
        const [list, former, privacy] = await Promise.all([d.people.members(), d.people.formerNames(), d.people.privacy(viewerId)])
        return namesFrom(list, former, privacy)
      })()),
    groupsOfViewer: () =>
      (groups ??= (async () => (viewerId ? new Set((await d.people.groups()).filter((g) => g.memberIds.includes(viewerId)).map((g) => g.id)) : new Set<string>()))()),
    memberIds: () => (members ??= (async () => new Set((await d.people.members()).map((m) => m.id)))()),
  }
}

/** Writes need the plan; reads too, unless the company has CRM data (a downgrade keeps it readable). */
async function gate(c: Call, kind: 'read' | 'write'): Promise<void> {
  if (kind === 'write') return c.d.assertPlan()
  if (await c.d.planIncludes()) return
  if (await c.d.store.hasData()) return
  await c.d.assertPlan()
}

/** Domain validation (values.ts, query.ts, write.ts) as a refusal the caller can act on. */
async function asInput<T>(run: () => Promise<T> | T): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof UniqueConflictError) throw toolRefusal('data_conflict', err.message, { attributeId: err.attributeId, value: err.uniqueKey, recordId: err.holderRecordId })
    if (err instanceof QueryError || (err instanceof Error && err.name === 'Error')) throw toolRefusal('invalid_input', err.message)
    throw err
  }
}

async function objectOf(d: CrmDeps, slug: string): Promise<CrmObject> {
  const o = await d.store.object(slug)
  if (!o) throw toolRefusal('data_not_found', `No object "${slug}" (crm.objects_list lists them).`)
  return o
}

async function recordOf(d: CrmDeps, id: string): Promise<CrmRecord> {
  const r = isUuid(id) ? await d.store.record(id) : null
  if (!r) throw toolRefusal('data_not_found', `No record ${id}.`)
  return r
}

function canSeeList(c: Call, l: CrmList, groups: Set<string>): boolean {
  if (l.visibility === 'team' || c.admin) return true
  const me = c.ctx.principal.id
  return l.createdBy.id === me || l.sharedUserIds.includes(me) || l.sharedGroupIds.some((g) => groups.has(g))
}

const canManageList = (c: Call, l: CrmList) => c.admin || l.createdBy.id === c.ctx.principal.id

async function listOf(c: Call, idOrSlug: string): Promise<CrmList> {
  const l = await c.d.store.list(idOrSlug)
  if (!l || !canSeeList(c, l, await c.groupsOfViewer())) throw toolRefusal('data_not_found', `No list "${idOrSlug}" you can see (crm.lists_list lists them).`)
  return l
}

async function visibleLists(c: Call, objectId?: string): Promise<CrmList[]> {
  const groups = await c.groupsOfViewer()
  return (await c.d.store.lists(objectId)).filter((l) => canSeeList(c, l, groups))
}

const io = storeIo

/** "a 'Lead source' → lead_source" (structure: ASCII letters and digits, `_` between). */
export function slugify(title: string): string {
  const s = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60)
  if (s === '') throw new Error(`"${title}" gives no slug; pass one (lower case letters, digits, _).`)
  return /^[a-z]/.test(s) ? s : `a_${s}`.slice(0, 63)
}

// ── values written by a tool ──────────────────────────────────────────────────────────────────

const valuesInput = z.record(z.string(), z.unknown())
type ValuesInput = { values?: Record<string, unknown>; add?: Record<string, unknown>; remove?: Record<string, unknown> }

async function opsOf(c: Call, attrs: readonly Attribute[], input: ValuesInput): Promise<WriteOp[]> {
  const members = await c.memberIds()
  const ops: WriteOp[] = []
  for (const [mode, map] of [['set', input.values], ['add', input.add], ['remove', input.remove]] as const) {
    for (const [slug, raw] of Object.entries(map ?? {})) {
      if (SYSTEM_SLUGS.has(slug)) throw new Error(`${slug} is computed; it cannot be written.`)
      const a = attrs.find((x) => x.slug === slug)
      if (!a) throw new Error(`No attribute "${slug}" here (crm.attributes_list lists them).`)
      const values: ParsedValue[] = rawList(a, raw).map((v) => parseValue(a, v, { isMember: (id) => members.has(id) }))
      ops.push({ attribute: a, mode, values })
    }
  }
  return ops
}

async function applyWrite(c: Call, target: ValueTarget, attrs: readonly Attribute[], input: ValuesInput): Promise<WritePlan> {
  return asInput(async () => {
    const plan = await planWrites(target, await opsOf(c, attrs, input), c.actor, io(c.d.store))
    await c.d.store.applyChanges(plan.changes, c.actor, c.at)
    return plan
  })
}

/** The record_updated / stage_changed events of one write. */
async function emitWrite(c: Call, object: CrmObject, recordId: string, attrs: readonly Attribute[], plan: WritePlan, entry: { list: CrmList; entryId: string } | null): Promise<void> {
  const slugOf = (id: string) => attrs.find((a) => a.id === id)?.slug ?? id
  const by = { kind: c.actor.kind, id: c.actor.id }
  if (!entry && plan.changed.length > 0) await c.d.emit('crm.record_updated', { recordId, object: object.slug, attributes: plan.changed.map(slugOf), by })
  for (const s of plan.statusChanges) {
    const a = attrs.find((x) => x.id === s.attributeId)!
    const opt = (id: string | null) => (id === null ? null : { optionId: id, title: a.options.find((o) => o.id === id)?.title ?? null })
    await c.d.emit('crm.stage_changed', {
      recordId,
      object: object.slug,
      listId: entry?.list.id ?? null,
      list: entry?.list.slug ?? null,
      entryId: entry?.entryId ?? null,
      attribute: a.slug,
      from: opt(s.from),
      to: opt(s.to),
      by,
    })
  }
}


// ── wire: schema ──────────────────────────────────────────────────────────────────────────────

const objectWire = (o: CrmObject) => ({ id: o.id, slug: o.slug, singular: o.singular, plural: o.plural, standard: o.standard, ledger: LEDGER_OBJECTS.has(o.slug) })

/** A relation's cardinality from its own side: `many_to_one` = this holds one, the other side many. */
function cardinalityOf(a: Attribute, inverse: Attribute | null): Cardinality {
  const other = inverse?.multi ?? true
  if (a.multi) return other ? 'many_to_many' : 'one_to_many'
  return other ? 'many_to_one' : 'one_to_one'
}

async function attributeWire(d: CrmDeps, a: Attribute, on: 'record' | 'entry') {
  let relation: { object: string | null; inverseAttributeId: string; inverseSlug: string | null; cardinality: Cardinality } | null = null
  if (a.config.relation) {
    const inverse = await d.store.attribute(a.config.relation.inverseAttributeId)
    const target = await d.store.object(a.config.relation.targetObjectId)
    relation = { object: target?.slug ?? null, inverseAttributeId: a.config.relation.inverseAttributeId, inverseSlug: inverse?.slug ?? null, cardinality: cardinalityOf(a, inverse) }
  }
  return {
    id: a.id,
    slug: a.slug,
    title: a.title,
    type: a.type as string,
    on: on as 'record' | 'entry',
    computed: false,
    multi: a.multi,
    unique: a.unique,
    required: a.required,
    standard: a.standard,
    locked: a.locked,
    archived: a.archivedAt !== null,
    position: a.position,
    options: a.options.map((o) => ({ id: o.id, title: o.title, color: o.color, position: o.position, archived: o.archivedAt !== null })),
    currency: a.config.currency ?? null,
    relation,
    filterOps: [...opsFor(a.type)] as string[],
    sortable: sortable(a),
  }
}

function computedWires(object: CrmObject) {
  return SYSTEM_ATTRIBUTES.filter((s) => !s.ledger || LEDGER_OBJECTS.has(object.slug)).map((s, i) => ({
    id: `system:${s.slug}`,
    slug: s.slug,
    title: s.title,
    type: s.type as string,
    on: 'record' as const,
    computed: true,
    multi: false,
    unique: false,
    required: false,
    standard: true,
    locked: true,
    archived: false,
    position: 10_000 + i,
    options: [],
    currency: null,
    relation: null,
    filterOps: s.slug === 'created_at' ? ([...opsFor('created_at')] as string[]) : [],
    sortable: s.slug === 'created_at',
  }))
}

const attributeSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  type: z.string(),
  on: z.enum(['record', 'entry']),
  computed: z.boolean(),
  multi: z.boolean(),
  unique: z.boolean(),
  required: z.boolean(),
  standard: z.boolean(),
  locked: z.boolean(),
  archived: z.boolean(),
  position: z.number(),
  options: z.array(z.object({ id: z.string(), title: z.string(), color: z.string().nullable(), position: z.number(), archived: z.boolean() })),
  currency: z.string().nullable(),
  relation: z.object({ object: z.string().nullable(), inverseAttributeId: z.string(), inverseSlug: z.string().nullable(), cardinality: z.enum(CARDINALITIES) }).nullable(),
  filterOps: z.array(z.string()),
  sortable: z.boolean(),
})

async function listWire(c: Call, l: CrmList, counts: Map<string, number>, objects: Map<string, CrmObject>) {
  const names = await c.names()
  const groups = new Map((await c.d.people.groups()).map((g) => [g.id, g.name]))
  return {
    id: l.id,
    slug: l.slug,
    title: l.title,
    object: objects.get(l.objectId)?.slug ?? null,
    visibility: l.visibility,
    sharedWith: [
      ...l.sharedUserIds.map((id) => ({ kind: 'user' as const, id, name: names.nameOf(id) })),
      ...l.sharedGroupIds.map((id) => ({ kind: 'group' as const, id, name: groups.get(id) ?? null })),
    ],
    entryCount: counts.get(l.id) ?? 0,
    createdAt: l.createdAt.toISOString(),
    createdBy: names.actor(l.createdBy),
    canManage: canManageList(c, l),
  }
}

async function viewWire(c: Call, v: View, objects: Map<string, CrmObject>, lists: Map<string, CrmList>) {
  const names = await c.names()
  const mine = v.ownerId === c.ctx.principal.id
  return {
    id: v.id,
    title: v.title,
    kind: v.kind,
    object: v.objectId ? (objects.get(v.objectId)?.slug ?? null) : (objects.get(lists.get(v.listId!)?.objectId ?? '')?.slug ?? null),
    list: v.listId ? (lists.get(v.listId)?.slug ?? null) : null,
    filter: v.filter,
    sorts: v.sorts,
    groupBy: v.groupBy,
    columns: v.columns,
    sumAttribute: v.sumAttribute,
    visibility: v.visibility,
    owner: { id: v.ownerId, name: v.ownerId === 'system' ? null : names.nameOf(v.ownerId) },
    position: v.position,
    canEdit: mine || v.visibility === 'shared',
    canDelete: mine || c.admin,
    createdAt: v.createdAt.toISOString(),
    updatedAt: v.updatedAt.toISOString(),
  }
}

// ── reads of records ──────────────────────────────────────────────────────────────────────────

async function hydrateIo(c: Call) {
  return { store: c.d.store, names: await c.names(), now: c.at, summaryOf: c.d.summaryOf }
}

async function recordWires(c: Call, records: readonly CrmRecord[], include: ReadonlySet<string> | null): Promise<Map<string, RecordWire>> {
  const out = new Map<string, RecordWire>()
  for (const objectId of new Set(records.map((r) => r.objectId))) {
    const object = (await c.d.store.object(objectId))!
    const attrs = await c.d.store.attributes({ objectId })
    const { records: wires } = await hydrate(await hydrateIo(c), object, attrs, records.filter((r) => r.objectId === objectId), include)
    for (const [id, w] of wires) out.set(id, w)
  }
  return out
}

async function oneRecordWire(c: Call, r: CrmRecord): Promise<RecordWire> {
  return (await recordWires(c, [r], null)).get(r.id)!
}

async function entryWire(c: Call, list: CrmList, e: ListEntry): Promise<EntryWire> {
  const object = (await c.d.store.object(list.objectId))!
  const record = (await c.d.store.record(e.recordId))!
  const { entries } = await hydrate(await hydrateIo(c), object, await c.d.store.attributes({ objectId: object.id }), [record], new Set([NAME_SLUG]), {
    list,
    attrs: await c.d.store.attributes({ listId: list.id }),
    rows: [e],
    include: null,
  })
  return entries.get(e.id)!
}

/** The target and lens of a records query: an object, a list, or a saved view (its filter, sorts, columns). */
type Lens = { object: CrmObject; list: CrmList | null; view: View | null }

async function lensOf(c: Call, i: { object?: string; list?: string; viewId?: string }): Promise<Lens> {
  const given = [i.object, i.list, i.viewId].filter((x) => x !== undefined).length
  if (given !== 1) throw toolRefusal('invalid_input', 'Name exactly one of object, list or viewId.')
  if (i.viewId) {
    const v = await viewOf(c, i.viewId)
    if (v.listId) {
      const list = await listOf(c, v.listId)
      return { object: (await c.d.store.object(list.objectId))!, list, view: v }
    }
    return { object: (await c.d.store.object(v.objectId!))!, list: null, view: v }
  }
  if (i.list) {
    const list = await listOf(c, i.list)
    return { object: (await c.d.store.object(list.objectId))!, list, view: null }
  }
  return { object: await objectOf(c.d, i.object!), list: null, view: null }
}

async function scopeOf(c: Call, lens: Lens): Promise<QueryScope> {
  return {
    object: lens.object,
    list: lens.list,
    recordAttributes: await c.d.store.attributes({ objectId: lens.object.id }),
    entryAttributes: lens.list ? await c.d.store.attributes({ listId: lens.list.id }) : [],
    viewerId: c.viewerId,
  }
}

async function viewOf(c: Call, id: string): Promise<View> {
  const v = isUuid(id) ? await c.d.store.view(id) : null
  if (!v || (v.visibility === 'personal' && v.ownerId !== c.ctx.principal.id)) throw toolRefusal('data_not_found', `No view ${id} you can see.`)
  if (v.listId) await listOf(c, v.listId)
  return v
}

/** A view's filter AND the caller's (both apply). */
function bothFilters(a: FilterInput | null | undefined, b: FilterInput | null | undefined): FilterInput | null {
  if (a && b) return { $and: [a, b] }
  return a ?? b ?? null
}

async function runQuery(c: Call, lens: Lens, i: { filter?: FilterInput | null; sorts?: SortSpec[]; attributes?: string[]; limit: number; offset: number }) {
  const scope = await scopeOf(c, lens)
  const filter = bothFilters(lens.view?.filter, i.filter)
  const sorts = i.sorts ?? lens.view?.sorts ?? []
  const ast = await asInput(() => compileQuery(scope, { filter, sorts, limit: i.limit, offset: i.offset }))
  const page = await c.d.store.query(ast)
  const records = await c.d.store.records([...new Set(page.rows.map((r) => r.recordId))])
  const entries = await c.d.store.entries(page.rows.map((r) => r.entryId).filter((x): x is string => x !== null))
  const columns = i.attributes ?? lens.view?.columns.map((col) => col.attribute)
  const include = columns ? new Set([...columns, NAME_SLUG]) : null
  const wires = await hydrate(await hydrateIo(c), lens.object, scope.recordAttributes, records, include, lens.list ? { list: lens.list, attrs: scope.entryAttributes, rows: entries, include } : undefined)
  return { scope, filter, page, rows: page.rows.map((r) => ({ record: wires.records.get(r.recordId)!, entry: r.entryId ? (wires.entries.get(r.entryId) ?? null) : null })) }
}

/** A cell as CSV text (export). */
function cellText(values: ValueWire[] | undefined): string {
  if (!values) return ''
  return values
    .map((v) => {
      const x = v.value as unknown
      if (x === null || x === undefined) return ''
      if (Array.isArray(x)) return x.map((k: { name?: string | null; memberId?: string }) => k.name ?? k.memberId ?? '').join(', ')
      if (typeof x !== 'object') return String(x)
      const o = x as Record<string, unknown>
      if ('amount' in o) return o.amount === null ? '' : `${o.amount} ${o.currency}`
      if ('title' in o) return String(o.title ?? '')
      if ('displayName' in o) return String(o.displayName ?? o.recordId ?? '')
      if ('memberId' in o) return String(o.name ?? o.memberId ?? '')
      if ('score' in o) return String(o.score)
      return JSON.stringify(o)
    })
    .filter((s) => s !== '')
    .join('; ')
}

// ── input schemas ─────────────────────────────────────────────────────────────────────────────

const id = z.string().min(1).max(200)
const slug = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/, 'a slug: a lower-case letter, then letters, digits or _')
const filterInput = z.record(z.string(), z.unknown()).describe('Attio-style filter, e.g. {"stage":"Won"}, {"value":{"$gte":1000}}, {"$or":[…]}, {"$not":{…}}; ops per attribute: crm.attributes_list filterOps.')
const sortInput = z.object({ attribute: z.string().min(1), direction: z.enum(['asc', 'desc']) }).strict()
const target = { object: slug.optional().describe('Object slug: people, companies, deals, …'), list: z.string().min(1).optional().describe('List slug or id.') }
const writeValues = {
  values: valuesInput.optional().describe('Attribute slug → value (or a list for several-value attributes; null clears). Replaces what the attribute holds.'),
  add: valuesInput.optional().describe('Several-value attributes: slug → values to add.'),
  remove: valuesInput.optional().describe('Several-value attributes: slug → values to remove.'),
}
const optionInput = z.object({ title: z.string().trim().min(1).max(100), color: z.string().trim().min(1).max(30).nullable().optional() }).strict()
const shareInput = z.object({ userIds: z.array(id).max(200).optional(), groupIds: z.array(id).max(200).optional() }).strict()
const columnInput = z.object({ attribute: z.string().min(1), width: z.number().int().min(40).max(2000).nullable().optional() }).strict()

// ── the tools ─────────────────────────────────────────────────────────────────────────────────

export function createCrmTools(deps: () => Promise<CrmDeps>): ToolDescriptor[] {
  const read = (
    name: string,
    summary: string,
    inputSchema: z.ZodType,
    handler: (c: Call, input: never) => Promise<unknown>,
    outputSchema?: z.ZodType,
  ): ToolDescriptor => ({
    name,
    module: CRM_MODULE_ID,
    summary,
    auditClass: 'read',
    permission: ROLES,
    inputSchema,
    ...(outputSchema ? { outputSchema } : {}),
    handler: async (ctx, input) => {
      const c = callOf(await deps(), ctx)
      await gate(c, 'read')
      return handler(c, inputSchema.parse(input) as never)
    },
  })
  const write = (
    name: string,
    summary: string,
    risk: 'internal' | 'destructive',
    activity: string,
    inputSchema: z.ZodType,
    handler: (c: Call, input: never) => Promise<unknown>,
  ): ToolDescriptor => ({
    name,
    module: CRM_MODULE_ID,
    summary,
    auditClass: 'mutate',
    approvalRisk: risk,
    activity: () => activity,
    permission: ROLES,
    inputSchema,
    handler: async (ctx, input) => {
      const c = callOf(await deps(), ctx)
      await gate(c, 'write')
      return handler(c, inputSchema.parse(input) as never)
    },
  })

  // ── schema reads ──
  const objectsInput = z.object({}).strict()
  const attributesInput = z.object({ ...target, includeArchived: z.boolean().default(false) }).strict()
  const listsInput = z.object({ object: slug.optional() }).strict()
  const viewsInput = z.object({ ...target }).strict()

  // ── attribute writes ──
  const attributeCreateInput = z
    .object({
      ...target,
      title: z.string().trim().min(1).max(100),
      slug: slug.optional().describe('Default: from the title. Immutable.'),
      type: z.enum(ATTRIBUTE_TYPES),
      multi: z.boolean().default(false).describe(`Several values at once (types ${MULTI_TYPES.join(', ')}; not for relation: use cardinality).`),
      unique: z.boolean().default(false).describe(`One record per value (types ${UNIQUE_TYPES.join(', ')}).`),
      required: z.boolean().default(false),
      options: z.array(optionInput).max(100).optional().describe('select: the choices; status: the stages in order.'),
      currency: z.string().regex(CURRENCY).optional().describe('currency: the ISO 4217 code (EUR, USD, …).'),
      relation: z
        .object({
          object: slug.describe('The related object.'),
          inverseTitle: z.string().trim().min(1).max(100).describe('The title of the attribute created on the related object.'),
          inverseSlug: slug.optional(),
          cardinality: z.enum(CARDINALITIES).describe('From this side: many_to_one = this holds one record, the other side many (People.company ↔ Companies.team); one_to_many the reverse; one_to_one; many_to_many.'),
        })
        .strict()
        .optional(),
    })
    .strict()
  const attributeUpdateInput = z
    .object({
      attributeId: id,
      title: z.string().trim().min(1).max(100).optional(),
      required: z.boolean().optional(),
      options: z
        .object({
          add: z.array(optionInput).max(100).optional(),
          update: z.array(z.object({ id, title: z.string().trim().min(1).max(100).optional(), color: z.string().trim().min(1).max(30).nullable().optional(), position: z.number().int().min(-1000).max(1000).optional() }).strict()).max(100).optional(),
          archive: z.array(id).max(100).optional(),
          restore: z.array(id).max(100).optional(),
        })
        .strict()
        .optional(),
    })
    .strict()
  const attributeArchiveInput = z.object({ attributeId: id, archived: z.boolean().describe('true archives (hidden, values kept), false restores.') }).strict()

  // ── record inputs ──
  const recordIdInput = z.object({ recordId: id }).strict()
  const recordCreateInput = z
    .object({
      object: slug,
      values: valuesInput.default({}).describe('Attribute slug → value, or a list for several-value attributes (crm.attributes_list says types and how to write each).'),
      matchOn: slug.optional().describe('A unique attribute (email_addresses, domains): when a record holds one of the given values already, that record is updated instead (several-value attributes are added to).'),
    })
    .strict()
  const recordUpdateInput = z.object({ recordId: id, ...writeValues }).strict()
  const historyInput = z.object({ recordId: id.optional(), entryId: id.optional(), attribute: z.string().min(1) }).strict()
  const mergeInput = z.object({ keepId: id.describe('The record that stays.'), mergeId: id.describe('The record merged into it, then gone.') }).strict()
  const queryInput = z
    .object({
      ...target,
      viewId: id.optional().describe('Query through a saved view: its target, filter, sorts and columns (a filter given here applies too; sorts given here replace the view’s).'),
      filter: filterInput.optional(),
      sorts: z.array(sortInput).max(5).optional(),
      attributes: z.array(z.string().min(1)).max(200).optional().describe('Slugs to answer (the visible columns); default: all, computed ones included. The ledger is read only when a computed ledger slug is asked for.'),
      groupBy: z.string().min(1).optional().describe('A select/status slug: also answer how many rows fall in each option (and none), for a board.'),
      limit: z.number().int().min(1).max(QUERY_LIMIT_MAX).default(50),
      offset: z.number().int().min(0).max(100_000).default(0),
    })
    .strict()
  const searchInput = z.object({ query: z.string().trim().min(1).max(200), objects: z.array(slug).max(20).optional(), limit: z.number().int().min(1).max(50).default(10) }).strict()

  // ── list inputs ──
  const listCreateInput = z
    .object({
      title: z.string().trim().min(1).max(100),
      object: slug,
      slug: slug.optional(),
      stages: z.array(z.string().trim().min(1).max(100)).min(2).max(30).optional().describe('Makes it a pipeline: a status list attribute "Stage" with these stages in order, and a board view by stage.'),
      visibility: z.enum(LIST_VISIBILITIES).default('team').describe('team: every member; private: you, admins and whom you share it with.'),
      shareWith: shareInput.optional(),
    })
    .strict()
  const listUpdateInput = z.object({ listId: id, title: z.string().trim().min(1).max(100).optional(), visibility: z.enum(LIST_VISIBILITIES).optional(), shareWith: shareInput.optional().describe('Replaces whom a private list is shared with.') }).strict()
  const listIdInput = z.object({ listId: id }).strict()
  const entryAddInput = z.object({ listId: id, recordId: id, values: valuesInput.optional().describe('List attribute slug → value (e.g. {"stage":"Intro"}).') }).strict()
  const entryIdInput = z.object({ entryId: id }).strict()
  const entryUpdateInput = z.object({ entryId: id, ...writeValues }).strict()

  // ── view inputs ──
  const viewCreateInput = z
    .object({
      ...target,
      title: z.string().trim().min(1).max(100),
      kind: z.enum(VIEW_KINDS).default('table'),
      filter: filterInput.nullable().optional(),
      sorts: z.array(sortInput).max(5).default([]),
      groupBy: z.string().min(1).nullable().optional().describe('board: the select/status attribute whose options are the columns (required for a board).'),
      columns: z.array(columnInput).max(200).optional().describe('Visible attributes in order; default: all.'),
      sumAttribute: z.string().min(1).nullable().optional().describe('board: a one-value number or currency attribute summed per column (the column totals).'),
      visibility: z.enum(VIEW_VISIBILITIES).default('personal'),
    })
    .strict()
  const viewUpdateInput = z
    .object({
      viewId: id,
      title: z.string().trim().min(1).max(100).optional(),
      kind: z.enum(VIEW_KINDS).optional(),
      filter: filterInput.nullable().optional(),
      sorts: z.array(sortInput).max(5).optional(),
      groupBy: z.string().min(1).nullable().optional(),
      columns: z.array(columnInput).max(200).optional(),
      sumAttribute: z.string().min(1).nullable().optional(),
      visibility: z.enum(VIEW_VISIBILITIES).optional(),
      position: z.number().int().min(0).max(10_000).optional(),
    })
    .strict()
  const viewIdInput = z.object({ viewId: id }).strict()

  const membersInput = z.object({}).strict()

  // ── sync ──
  const syncStatusInput = z.object({}).strict()
  const syncSetInput = z
    .object({
      source: z.enum(['contacts', 'email_list']).describe('contacts: the contacts shared with the whole team (two-way); email_list: one of Email’s contact lists (into the CRM only).'),
      listId: id.optional().describe('email_list: the list’s id (crm.sync_status lists them).'),
      on: z.boolean().describe('true switches it on and imports from the start; false switches it off (nothing is deleted).'),
      keepSyncing: z.boolean().default(true).describe('false: a one-off import — the source switches itself off once everything is in.'),
    })
    .strict()
  const syncRunInput = z.object({}).strict()

  // ── notes, import, export ──
  const noteAddInput = z.object({ recordId: id, title: z.string().trim().min(1).max(200).nullable().optional(), body: z.string().trim().min(1).max(100_000).describe('Markdown.') }).strict()
  const noteEditInput = z.object({ noteId: id, title: z.string().trim().min(1).max(200).nullable().optional(), body: z.string().trim().min(1).max(100_000).optional() }).strict()
  const noteIdInput = z.object({ noteId: id }).strict()
  const importInput = z
    .object({
      object: slug,
      csv: z.string().min(1).max(CSV_BYTES_MAX),
      separator: z.enum(CSV_SEPARATORS).default(','),
      headerRow: z.boolean().default(true),
      mapping: z.array(z.string().min(1).nullable()).min(1).max(200).describe('One entry per column: the attribute slug it fills, or null to skip it. Several values in one cell are separated by ";".'),
      matchOn: slug.optional().describe('A unique attribute: a row whose value a record holds already updates that record. Default: email_addresses for people, domains for companies.'),
      list: z.string().min(1).optional().describe('Also add every imported record to this list (slug or id).'),
      dryRun: z.boolean().default(false).describe('Check every row and say what would happen, write nothing.'),
    })
    .strict()
  const exportInput = z
    .object({
      ...target,
      viewId: id.optional(),
      filter: filterInput.optional(),
      sorts: z.array(sortInput).max(5).optional(),
      attributes: z.array(z.string().min(1)).max(200).optional().describe('Columns in order; default: the view’s columns, else every attribute.'),
      separator: z.enum(CSV_SEPARATORS).default(','),
    })
    .strict()

  // ── helpers bound to the tools ──

  async function attributeTarget(c: Call, i: { object?: string; list?: string }): Promise<{ object: CrmObject; list: CrmList | null }> {
    if ((i.object === undefined) === (i.list === undefined)) throw toolRefusal('invalid_input', 'Name exactly one of object or list.')
    if (i.list) {
      const list = await listOf(c, i.list)
      return { object: (await c.d.store.object(list.objectId))!, list }
    }
    return { object: await objectOf(c.d, i.object!), list: null }
  }

  async function mayChangeSchema(c: Call, a: { listId: string | null }): Promise<void> {
    if (a.listId) {
      const l = await listOf(c, a.listId)
      if (!canManageList(c, l)) throw toolRefusal('permission_denied', `Only the list's creator or an admin changes the attributes of ${l.title}.`)
    } else if (!c.admin) throw toolRefusal('permission_denied', 'Only an admin changes an object’s attributes (they are the whole company’s); a list’s own attributes are its creator’s.')
  }

  async function attributeOf(c: Call, attributeId: string): Promise<Attribute> {
    const a = isUuid(attributeId) ? await c.d.store.attribute(attributeId) : null
    if (!a) throw toolRefusal('data_not_found', `No attribute ${attributeId}.`)
    return a
  }

  async function createRecordWith(c: Call, object: CrmObject, attrs: readonly Attribute[], values: Record<string, unknown>): Promise<{ record: CrmRecord; plan: WritePlan }> {
    const missing = attrs.filter((a) => a.required && rawList(a, values[a.slug]).length === 0)
    if (missing.length) throw toolRefusal('invalid_input', `${object.singular} needs ${missing.map((a) => `${a.title} (${a.slug})`).join(', ')}.`)
    const record = await c.d.store.createRecord({ objectId: object.id, createdBy: c.actor, at: c.at })
    try {
      const plan = await applyWrite(c, { recordId: record.id }, attrs, { values })
      return { record, plan }
    } catch (err) {
      // The record never existed for anyone: it goes again with its values (none were written).
      await c.d.store.deleteRecord(record.id)
      throw err
    }
  }

  async function matchRecord(c: Call, attrs: readonly Attribute[], matchOn: string, values: Record<string, unknown>): Promise<string | null> {
    const a = attrs.find((x) => x.slug === matchOn)
    if (!a || !a.unique) throw toolRefusal('invalid_input', `matchOn names a unique attribute (${attrs.filter((x) => x.unique).map((x) => x.slug).join(', ') || 'none here'}).`)
    const members = await c.memberIds()
    const parsed = await asInput(() => rawList(a, values[a.slug]).map((v) => parseValue(a, v, { isMember: (m) => members.has(m) })))
    for (const p of parsed) {
      const holder = await c.d.store.recordByUnique(a.id, p.uniqueKey!)
      if (holder) return holder
    }
    return null
  }

  async function afterRecordWrite(c: Call, object: CrmObject, record: CrmRecord, attrs: readonly Attribute[], plan: WritePlan, created: boolean): Promise<void> {
    if (created) await c.d.emit('crm.record_created', { recordId: record.id, object: object.slug, by: { kind: c.actor.kind, id: c.actor.id } })
    else await emitWrite(c, object, record.id, attrs, plan, null)
    if (created) for (const s of plan.statusChanges) if (s.to !== null) await emitWrite(c, object, record.id, attrs, { ...plan, changed: [], statusChanges: [s] }, null)
    const email = attrs.find((a) => a.slug === IDENTITY_SLUGS.people)
    if (object.slug === 'people' && email && plan.changed.includes(email.id)) await linkCompany({ store: c.d.store, emit: c.d.emit, at: c.at }, record, attrs)
    // New addresses or domains: the background anchoring (anchor.ts) checks this record first.
    const identity = attrs.find((a) => (object.slug === 'people' && a.slug === IDENTITY_SLUGS.people) || (object.slug === 'companies' && a.slug === IDENTITY_SLUGS.companies))
    if (!created && identity && plan.changed.includes(identity.id)) await c.d.store.setAnchor(record.id, { brainEntityId: record.brainEntityId, checkedAt: null, error: null })
  }

  async function listSchemaFor(c: Call, list: CrmList) {
    return { object: (await c.d.store.object(list.objectId))!, attrs: await c.d.store.attributes({ listId: list.id }) }
  }

  async function validateView(c: Call, lens: { object: CrmObject; list: CrmList | null }, v: { kind: string; filter?: FilterInput | null; sorts?: SortSpec[]; groupBy?: string | null; columns?: Array<{ attribute: string }>; sumAttribute?: string | null }) {
    const scope = await scopeOf(c, { ...lens, view: null })
    await asInput(() => {
      if (v.filter) compileFilter(scope, v.filter)
      if (v.sorts) compileSorts(scope, v.sorts)
    })
    const all = [...scope.recordAttributes, ...scope.entryAttributes]
    if (v.groupBy) {
      const g = all.find((a) => a.slug === v.groupBy)
      if (!g || !OPTION_TYPES.includes(g.type) || g.multi) throw toolRefusal('invalid_input', `groupBy names a one-value select or status attribute; "${v.groupBy}" is not one here.`)
    }
    if (v.kind === 'board' && !v.groupBy) throw toolRefusal('invalid_input', 'A board needs groupBy: the select or status attribute whose options are its columns.')
    if (v.sumAttribute) {
      const sum = all.find((a) => a.slug === v.sumAttribute)
      if (!sum || (sum.type !== 'number' && sum.type !== 'currency') || sum.multi) throw toolRefusal('invalid_input', `sumAttribute names a one-value number or currency attribute; "${v.sumAttribute}" is not one here.`)
    }
    const known = new Set([...all.map((a) => a.slug), ...computedWires(lens.object).map((s) => s.slug)])
    const unknown = (v.columns ?? []).map((col) => col.attribute).filter((s) => !known.has(s))
    if (unknown.length) throw toolRefusal('invalid_input', `No such columns here: ${unknown.join(', ')} (crm.attributes_list lists them).`)
  }

  async function addListWithSlug(c: Call, l: Omit<CrmList, 'id' | 'slug'>, wanted: string): Promise<CrmList> {
    for (let n = 1; n <= 50; n++) {
      const s = n === 1 ? wanted : `${wanted.slice(0, 58)}_${n}`
      if (await c.d.store.list(s)) continue
      return c.d.store.addList({ ...l, slug: s })
    }
    throw toolRefusal('data_conflict', `The list slug "${wanted}" and its numbered variants are taken; pass another slug.`)
  }

  async function checkShares(c: Call, share: { userIds?: string[]; groupIds?: string[] } | undefined) {
    if (!share) return
    const members = await c.memberIds()
    const unknownUsers = (share.userIds ?? []).filter((u) => !members.has(u))
    if (unknownUsers.length) throw toolRefusal('invalid_input', `Not members of this company: ${unknownUsers.join(', ')}.`)
    const groups = new Set((await c.d.people.groups()).map((g) => g.id))
    const unknownGroups = (share.groupIds ?? []).filter((g) => !groups.has(g))
    if (unknownGroups.length) throw toolRefusal('invalid_input', `No such member groups: ${unknownGroups.join(', ')}.`)
  }

  async function exportCsv(c: Call, i: z.infer<typeof exportInput>) {
    const lens = await lensOf(c, i)
    const scope = await scopeOf(c, lens)
    const columns = i.attributes ?? lens.view?.columns.map((col) => col.attribute) ?? [...scope.recordAttributes, ...scope.entryAttributes].map((a) => a.slug)
    const titles = new Map<string, string>([...scope.recordAttributes, ...scope.entryAttributes].map((a) => [a.slug, a.title]))
    for (const s of computedWires(lens.object)) titles.set(s.slug, s.title)
    const unknown = columns.filter((s) => !titles.has(s))
    if (unknown.length) throw toolRefusal('invalid_input', `No such attributes here: ${unknown.join(', ')}.`)
    const rows: string[][] = [['record_id', ...columns.map((s) => titles.get(s)!)]]
    for (let offset = 0; ; offset += QUERY_LIMIT_MAX) {
      const page = await runQuery(c, lens, { filter: i.filter, sorts: i.sorts, attributes: columns, limit: QUERY_LIMIT_MAX, offset })
      if (page.page.total > EXPORT_ROWS_MAX) throw toolRefusal('invalid_input', `${page.page.total} rows; an export holds at most ${EXPORT_ROWS_MAX}. Narrow it with a filter.`)
      for (const r of page.rows) rows.push([r.record.id, ...columns.map((s) => cellText(r.entry?.values[s] ?? r.record.values[s]))])
      if (offset + QUERY_LIMIT_MAX >= page.page.total) break
    }
    return { csv: toCsv(rows, i.separator), rows: rows.length - 1, columns }
  }

  return [
    // ── schema reads ────────────────────────────────────────────────────────────────────────
    read(
      'crm.objects_list',
      'The CRM’s objects (kinds of records): People, Companies, Deals and any custom ones, each with its slug, names, whether it is standard, whether the interaction ledger applies (people, companies: last interaction, strength, who knows them best) and how many records it has.',
      objectsInput,
      async (c) => {
        const out = []
        for (const o of await c.d.store.objects()) {
          const count = await c.d.store.query({ objectId: o.id, listId: null, filter: null, sorts: [], limit: 1, offset: 0 })
          out.push({ ...objectWire(o), recordCount: count.total })
        }
        return { objects: out }
      },
    ),
    read(
      'crm.attributes_list',
      'The attributes (columns) of an object, or of a list: for a list, its parent object’s attributes (on: record) and the list’s own (on: entry). Each with slug, title, type, whether it holds several values, is unique or required, its options (select, status: in order), currency, relation (object, inverse, cardinality), which filter operators it takes and whether it sorts. Computed attributes come last (computed: true): created_at, and for people and companies last_interaction, next_meeting, interactions_30d, interactions_90d, strength, knows_best — shown, not written; only created_at filters and sorts.',
      attributesInput,
      async (c, i: z.infer<typeof attributesInput>) => {
        const t = await attributeTarget(c, i)
        const own = await c.d.store.attributes({ objectId: t.object.id }, i.includeArchived)
        const wires = [...(await Promise.all(own.map((a) => attributeWire(c.d, a, 'record'))))]
        if (t.list) wires.push(...(await Promise.all((await c.d.store.attributes({ listId: t.list.id }, i.includeArchived)).map((a) => attributeWire(c.d, a, 'entry')))))
        return { object: objectWire(t.object), list: t.list ? { id: t.list.id, slug: t.list.slug, title: t.list.title } : null, attributes: [...wires, ...computedWires(t.object)] }
      },
      z.object({ object: z.object({ id: z.string(), slug: z.string(), singular: z.string(), plural: z.string(), standard: z.boolean(), ledger: z.boolean() }), list: z.object({ id: z.string(), slug: z.string(), title: z.string() }).nullable(), attributes: z.array(attributeSchema) }),
    ),
    read(
      'crm.lists_list',
      'The lists you can see (pipelines and other processes over records), optionally of one object: slug, title, object, visibility (team or private) and whom a private list is shared with, how many entries, who made it and whether you may change it. A list’s own attributes: crm.attributes_list with list.',
      listsInput,
      async (c, i: z.infer<typeof listsInput>) => {
        const object = i.object ? await objectOf(c.d, i.object) : null
        const objects = new Map((await c.d.store.objects()).map((o) => [o.id, o]))
        const counts = await c.d.store.entryCounts()
        return { lists: await Promise.all((await visibleLists(c, object?.id)).map((l) => listWire(c, l, counts, objects))) }
      },
    ),
    read(
      'crm.views_list',
      'The saved views of an object or a list: the shared ones and your personal ones, in order — title, kind (table or board), filter, sorts, groupBy (a board’s columns), visible columns, sumAttribute (a board’s column totals), visibility, owner, and whether you may edit or delete it. Run one with crm.records_query viewId.',
      viewsInput,
      async (c, i: z.infer<typeof viewsInput>) => {
        const t = await attributeTarget(c, i)
        const views = (await c.d.store.views(t.list ? { listId: t.list.id } : { objectId: t.object.id })).filter((v) => v.visibility === 'shared' || v.ownerId === c.ctx.principal.id)
        const objects = new Map((await c.d.store.objects()).map((o) => [o.id, o]))
        const lists = new Map((t.list ? [t.list] : []).map((l) => [l.id, l]))
        return { views: await Promise.all(views.map((v) => viewWire(c, v, objects, lists))) }
      },
    ),

    // ── attribute writes ────────────────────────────────────────────────────────────────────
    write(
      'crm.attribute_create',
      'Add an attribute to an object (admins) or to a list (its creator or an admin): title, type (text, number, currency, date, checkbox, select, status, member, relation, email, phone, url, domain), several values, unique, required; options for select/status; currency code for currency. A relation creates its inverse on the related object too (cardinality from this side). The slug is immutable.',
      'internal',
      'Added an attribute to the CRM',
      attributeCreateInput,
      async (c, i: z.infer<typeof attributeCreateInput>) => {
        const t = await attributeTarget(c, i)
        await mayChangeSchema(c, { listId: t.list?.id ?? null })
        const type: AttributeType = i.type
        if (type === 'ai') throw toolRefusal('invalid_input', 'AI attributes are not available yet.')
        const s = i.slug ?? (await asInput(() => slugify(i.title)))
        if (SYSTEM_SLUGS.has(s)) throw toolRefusal('invalid_input', `"${s}" is a computed attribute’s slug; pick another.`)
        if (i.multi && !MULTI_TYPES.includes(type)) throw toolRefusal('invalid_input', `A ${type} attribute holds one value.`)
        if (i.unique && !UNIQUE_TYPES.includes(type)) throw toolRefusal('invalid_input', `A ${type} attribute cannot be unique.`)
        if (i.unique && t.list) throw toolRefusal('invalid_input', 'A list attribute cannot be unique.')
        if (OPTION_TYPES.includes(type) !== (i.options !== undefined)) throw toolRefusal('invalid_input', OPTION_TYPES.includes(type) ? `A ${type} attribute needs options (they may be added later: pass []).` : `Only select and status attributes have options.`)
        if (type === 'status' && (i.options?.length ?? 0) === 0) throw toolRefusal('invalid_input', 'A status attribute needs at least one stage.')
        if ((type === 'currency') !== (i.currency !== undefined)) throw toolRefusal('invalid_input', type === 'currency' ? 'A currency attribute needs its currency (ISO 4217, like EUR).' : 'Only a currency attribute has a currency.')
        if ((type === 'relation') !== (i.relation !== undefined)) throw toolRefusal('invalid_input', type === 'relation' ? 'A relation needs relation: { object, inverseTitle, cardinality }.' : 'Only a relation attribute has relation.')
        const titles = (i.options ?? []).map((o) => o.title.toLowerCase())
        if (new Set(titles).size < titles.length) throw toolRefusal('invalid_input', 'Two options with the same title.')
        const base: NewAttribute = {
          objectId: t.list ? null : t.object.id,
          listId: t.list?.id ?? null,
          slug: s,
          title: i.title,
          type,
          multi: type === 'relation' ? false : i.multi,
          unique: i.unique,
          required: i.required,
          standard: false,
          locked: false,
          config: i.currency ? { currency: i.currency } : {},
          options: (i.options ?? []).map((o) => ({ title: o.title, color: o.color ?? null })),
        }
        try {
          if (type !== 'relation') {
            const [a] = await c.d.store.addAttribute(base, c.at)
            return { attribute: await attributeWire(c.d, a!, t.list ? 'entry' : 'record') }
          }
          if (t.list) throw toolRefusal('invalid_input', 'A relation lives on an object, not on a list.')
          const rel = i.relation!
          const other = await objectOf(c.d, rel.object)
          const inverseSlug = rel.inverseSlug ?? (await asInput(() => slugify(rel.inverseTitle)))
          if (other.id === t.object.id && inverseSlug === s) throw toolRefusal('invalid_input', 'A relation to its own object needs an inverse slug of its own.')
          const mine = rel.cardinality === 'one_to_many' || rel.cardinality === 'many_to_many'
          const theirs = rel.cardinality === 'many_to_one' || rel.cardinality === 'many_to_many'
          const [a, inv] = await c.d.store.addAttribute(
            { ...base, multi: mine, config: { relation: { targetObjectId: other.id, inverseAttributeId: '' } } },
            c.at,
            { ...base, objectId: other.id, slug: inverseSlug, title: rel.inverseTitle, multi: theirs, required: false, config: { relation: { targetObjectId: t.object.id, inverseAttributeId: '' } } },
          )
          return { attribute: await attributeWire(c.d, a!, 'record'), inverse: await attributeWire(c.d, inv!, 'record') }
        } catch (err) {
          if (err instanceof Error && /exists already/.test(err.message)) throw toolRefusal('data_conflict', err.message)
          throw err
        }
      },
    ),
    write(
      'crm.attribute_update',
      'Change an attribute: its title, whether it is required, and its options (select choices, status stages): add, rename, recolour, reorder (position), archive and restore. Options are never deleted; archived ones stay on the values that hold them. The type and slug never change.',
      'internal',
      'Changed an attribute in the CRM',
      attributeUpdateInput,
      async (c, i: z.infer<typeof attributeUpdateInput>) => {
        const a = await attributeOf(c, i.attributeId)
        await mayChangeSchema(c, a)
        if (i.options && !OPTION_TYPES.includes(a.type)) throw toolRefusal('invalid_input', `${a.slug} has no options (only select and status do).`)
        if (i.title !== undefined || i.required !== undefined) await c.d.store.updateAttribute(a.id, { title: i.title, required: i.required })
        const own = new Set(a.options.map((o) => o.id))
        const foreign = [...(i.options?.update ?? []).map((u) => u.id), ...(i.options?.archive ?? []), ...(i.options?.restore ?? [])].filter((x) => !own.has(x))
        if (foreign.length) throw toolRefusal('invalid_input', `Not options of ${a.slug}: ${foreign.join(', ')}.`)
        await asInput(async () => {
          for (const o of i.options?.add ?? []) await c.d.store.addOption(a.id, { title: o.title, color: o.color ?? null })
          for (const u of i.options?.update ?? []) await c.d.store.updateOption(u.id, { title: u.title, color: u.color, position: u.position })
          for (const x of i.options?.archive ?? []) await c.d.store.updateOption(x, { archivedAt: c.at })
          for (const x of i.options?.restore ?? []) await c.d.store.updateOption(x, { archivedAt: null })
        })
        const after = (await c.d.store.attribute(a.id))!
        if (after.type === 'status' && after.options.every((o) => o.archivedAt !== null)) throw toolRefusal('invalid_input', 'A status attribute keeps at least one stage that is not archived.')
        return { attribute: await attributeWire(c.d, after, after.listId ? 'entry' : 'record') }
      },
    ),
    write(
      'crm.attribute_archive',
      'Archive an attribute (archived: true) or restore it (false). Archived attributes are hidden and take no writes; their values stay and come back on restore. A relation archives and restores with its inverse. The attributes that name or key a record (name, email_addresses, domains) stay.',
      'internal',
      'Archived or restored an attribute in the CRM',
      attributeArchiveInput,
      async (c, i: z.infer<typeof attributeArchiveInput>) => {
        const a = await attributeOf(c, i.attributeId)
        await mayChangeSchema(c, a)
        if (a.locked) throw toolRefusal('invalid_input', `${a.title} (${a.slug}) names or keys the record; it stays.`)
        const at = i.archived ? c.at : null
        await c.d.store.updateAttribute(a.id, { archivedAt: at })
        if (a.config.relation) await c.d.store.updateAttribute(a.config.relation.inverseAttributeId, { archivedAt: at })
        return { attribute: await attributeWire(c.d, (await c.d.store.attribute(a.id))!, a.listId ? 'entry' : 'record') }
      },
    ),

    // ── records ─────────────────────────────────────────────────────────────────────────────
    read(
      'crm.records_query',
      'Records of an object, entries of a list, or a saved view’s rows: Attio-style filter ({"stage":"Won"}, {"value":{"$gte":1000}}, {"$or":[…]}, {"$not":{…}}, "@me" for member attributes), sorts (empty values last), limit/offset paging with the total. Each row: the record with its values by slug (typed, with who set them and when) and, for a list, the entry with its list-attribute values. attributes limits the answered slugs (the visible columns); groupBy also counts rows per option of a select/status attribute (a board’s columns).',
      queryInput,
      async (c, i: z.infer<typeof queryInput>) => {
        const lens = await lensOf(c, i)
        const r = await runQuery(c, lens, i)
        let groups: Array<{ optionId: string | null; title: string | null; color: string | null; archived: boolean; count: number }> | null = null
        if (i.groupBy) {
          const g = [...r.scope.recordAttributes, ...r.scope.entryAttributes].find((a) => a.slug === i.groupBy)
          if (!g || !OPTION_TYPES.includes(g.type) || g.multi) throw toolRefusal('invalid_input', `groupBy names a one-value select or status attribute; "${i.groupBy}" is not one here.`)
          const count = async (extra: FilterInput) => (await c.d.store.query(await asInput(() => compileQuery(r.scope, { filter: bothFilters(r.filter, extra), sorts: [], limit: 1, offset: 0 })))).total
          groups = []
          // Options in stage order; an archived one only while rows still hold it; then the rows with none.
          for (const o of g.options) {
            const n = await count({ [g.slug]: o.id })
            if (o.archivedAt === null || n > 0) groups.push({ optionId: o.id, title: o.title, color: o.color, archived: o.archivedAt !== null, count: n })
          }
          groups.push({ optionId: null, title: null, color: null, archived: false, count: await count({ [g.slug]: { $not_empty: false } }) })
        }
        return {
          object: objectWire(lens.object),
          list: lens.list ? { id: lens.list.id, slug: lens.list.slug, title: lens.list.title } : null,
          view: lens.view ? { id: lens.view.id, title: lens.view.title, kind: lens.view.kind } : null,
          total: r.page.total,
          limit: i.limit,
          offset: i.offset,
          rows: r.rows,
          groups,
        }
      },
    ),
    read(
      'crm.record_get',
      'One record with every value (typed, with who set it and when), its computed attributes (created_at; for people and companies last interaction, next meeting, interactions in 30/90 days, connection strength 0–100 with its band, who knows them best), its brain anchor, and the lists you can see it in with its entry there (list-attribute values such as the stage). Notes: crm.notes_list; a value’s history: crm.record_value_history.',
      recordIdInput,
      async (c, i: z.infer<typeof recordIdInput>) => {
        const r = await recordOf(c.d, i.recordId)
        const record = await oneRecordWire(c, r)
        const groups = await c.groupsOfViewer()
        const lists = []
        for (const e of await c.d.store.entriesOfRecord(r.id)) {
          const l = (await c.d.store.list(e.listId))!
          if (!canSeeList(c, l, groups)) continue
          lists.push({ list: { id: l.id, slug: l.slug, title: l.title }, entry: await entryWire(c, l, e) })
        }
        return { record, lists }
      },
    ),
    read(
      'crm.record_value_history',
      'Every value an attribute of a record (recordId) or of a list entry (entryId) ever held, newest first: the value, who set it (a member, the AI, the system) and when, and until when it held (null = it holds now).',
      historyInput,
      async (c, i: z.infer<typeof historyInput>) => {
        if ((i.recordId === undefined) === (i.entryId === undefined)) throw toolRefusal('invalid_input', 'Name a recordId or an entryId.')
        let attrs: Attribute[]
        let targetValue: ValueTarget
        if (i.recordId) {
          const r = await recordOf(c.d, i.recordId)
          attrs = await c.d.store.attributes({ objectId: r.objectId }, true)
          targetValue = { recordId: r.id }
        } else {
          const e = isUuid(i.entryId!) ? await c.d.store.entry(i.entryId!) : null
          if (!e) throw toolRefusal('data_not_found', `No list entry ${i.entryId}.`)
          await listOf(c, e.listId)
          attrs = await c.d.store.attributes({ listId: e.listId }, true)
          targetValue = { entryId: e.id }
        }
        const a = attrs.find((x) => x.slug === i.attribute)
        if (!a) throw toolRefusal('invalid_input', `No stored attribute "${i.attribute}" here (computed attributes have no history).`)
        const history = await c.d.store.valueHistory(targetValue, a.id)
        const names = await c.names()
        const refs = await c.d.store.records([...new Set(history.map((v) => v.data.refRecordId).filter((x): x is string => x !== null))])
        const refNames = await displayNames(c.d.store, refs)
        const objects = new Map((await c.d.store.objects()).map((o) => [o.id, o.slug]))
        const valueOf = (v: (typeof history)[number]) => {
          const d = v.data
          switch (a.type) {
            case 'number':
              return d.number
            case 'currency':
              return { amount: d.number, currency: d.currency }
            case 'date':
              return d.date
            case 'checkbox':
              return d.bool
            case 'select':
            case 'status': {
              const o = a.options.find((x) => x.id === d.optionId)
              return { optionId: d.optionId, title: o?.title ?? null, color: o?.color ?? null }
            }
            case 'member':
              return { memberId: d.memberId, name: names.nameOf(d.memberId) }
            case 'relation': {
              const ref = refs.find((x) => x.id === d.refRecordId)
              return { recordId: d.refRecordId, object: ref ? (objects.get(ref.objectId) ?? null) : null, displayName: refNames.get(d.refRecordId!) ?? null }
            }
            default:
              return d.text
          }
        }
        return {
          attribute: a.slug,
          values: history.map((v) => ({ value: valueOf(v), setBy: names.actor(v.setBy), setAt: v.activeFrom.toISOString(), until: v.activeUntil?.toISOString() ?? null })),
        }
      },
    ),
    read(
      'crm.records_search',
      'Quick search over records (⌘K): records whose name, email address or domain contains the text (case-insensitive), newest first, optionally of some objects only. Each hit: record id, object, display name, and the attribute and text that matched.',
      searchInput,
      async (c, i: z.infer<typeof searchInput>) => {
        const objects = i.objects ? await Promise.all(i.objects.map((s) => objectOf(c.d, s))) : await c.d.store.objects()
        const attributeIds: string[] = []
        const slugOf = new Map<string, string>()
        for (const o of objects)
          for (const a of await c.d.store.attributes({ objectId: o.id }))
            if (a.slug === NAME_SLUG || a.type === 'email' || a.type === 'domain') {
              attributeIds.push(a.id)
              slugOf.set(a.id, a.slug)
            }
        const hits = await c.d.store.search(i.query, attributeIds, i.limit)
        const records = await c.d.store.records(hits.map((h) => h.recordId))
        const names = await displayNames(c.d.store, records)
        const objectSlug = new Map(objects.map((o) => [o.id, o.slug]))
        return {
          results: hits.map((h) => {
            const r = records.find((x) => x.id === h.recordId)!
            return { recordId: h.recordId, object: objectSlug.get(r.objectId)!, displayName: names.get(h.recordId) ?? null, matched: { attribute: slugOf.get(h.attributeId)!, text: h.text } }
          }),
        }
      },
    ),
    write(
      'crm.record_create',
      'Create a record of an object (people, companies, deals, …) with its values by attribute slug (crm.attributes_list: types and how to write each). Required attributes must be given (deals: name, stage). With matchOn (a unique attribute such as email_addresses or domains) an existing record holding one of the values is updated instead (find-or-create). A person with an address at a company domain is linked to that company (created if missing). Answers the record and which attributes kept a member’s value (an AI or system write never overwrites one).',
      'internal',
      'Created or updated a CRM record',
      recordCreateInput,
      async (c, i: z.infer<typeof recordCreateInput>) => {
        const object = await objectOf(c.d, i.object)
        const attrs = await c.d.store.attributes({ objectId: object.id })
        const slugOf = (ids: string[]) => ids.map((x) => attrs.find((a) => a.id === x)?.slug ?? x)
        const matched = i.matchOn ? await matchRecord(c, attrs, i.matchOn, i.values) : null
        if (matched) {
          const record = (await c.d.store.record(matched))!
          const add = Object.fromEntries(Object.entries(i.values).filter(([s]) => attrs.find((a) => a.slug === s)?.multi))
          const values = Object.fromEntries(Object.entries(i.values).filter(([s]) => !attrs.find((a) => a.slug === s)?.multi))
          const plan = await applyWrite(c, { recordId: record.id }, attrs, { values, add })
          await afterRecordWrite(c, object, record, attrs, plan, false)
          return { record: await oneRecordWire(c, record), created: false, kept: slugOf(plan.kept) }
        }
        const { record, plan } = await createRecordWith(c, object, attrs, i.values)
        await afterRecordWrite(c, object, record, attrs, plan, true)
        return { record: await oneRecordWire(c, record), created: true, kept: slugOf(plan.kept) }
      },
    ),
    write(
      'crm.record_update',
      'Change a record’s values by attribute slug: values replaces what an attribute holds (null clears), add and remove change several-value attributes (email addresses, categories, team …). Relations update both sides. An AI or system write never overwrites a value a member set: such attributes come back in kept.',
      'internal',
      'Updated a CRM record',
      recordUpdateInput,
      async (c, i: z.infer<typeof recordUpdateInput>) => {
        if (!i.values && !i.add && !i.remove) throw toolRefusal('invalid_input', 'Nothing to change: pass values, add or remove.')
        const record = await recordOf(c.d, i.recordId)
        const object = (await c.d.store.object(record.objectId))!
        const attrs = await c.d.store.attributes({ objectId: object.id })
        const plan = await applyWrite(c, { recordId: record.id }, attrs, i)
        await afterRecordWrite(c, object, record, attrs, plan, false)
        return { record: await oneRecordWire(c, record), kept: plan.kept.map((x) => attrs.find((a) => a.id === x)?.slug ?? x) }
      },
    ),
    write(
      'crm.record_delete',
      'Delete a record for good: its values and their history, its list entries and notes, and the relations pointing at it. Not undoable (merging duplicates is crm.record_merge).',
      'destructive',
      'Deleted a CRM record',
      recordIdInput,
      async (c, i: z.infer<typeof recordIdInput>) => {
        const r = await recordOf(c.d, i.recordId)
        await c.d.store.deleteRecord(r.id)
        return { deleted: true, recordId: r.id }
      },
    ),
    write(
      'crm.record_merge',
      'Merge two records of one object that are the same person, company or deal: mergeId goes into keepId. Several-value attributes are combined; a one-value attribute keeps keepId’s value and takes mergeId’s only where keepId has none; list entries (keepId’s win where both are in a list), notes and relations move over; mergeId is deleted. When both are anchored to different company-brain entities, those merge too (brain.entity_merge), which only an admin may do.',
      'destructive',
      'Merged two CRM records',
      mergeInput,
      async (c, i: z.infer<typeof mergeInput>) => {
        if (i.keepId === i.mergeId) throw toolRefusal('invalid_input', 'keepId and mergeId are the same record.')
        const keep = await recordOf(c.d, i.keepId)
        const gone = await recordOf(c.d, i.mergeId)
        if (keep.objectId !== gone.objectId) throw toolRefusal('invalid_input', 'Only records of one object merge.')
        if (keep.brainEntityId && gone.brainEntityId && keep.brainEntityId !== gone.brainEntityId) {
          if (!c.admin) throw toolRefusal('permission_denied', 'These two records are two different entities in the company brain; an admin merges them (the brain entities merge too).')
          await c.d.mergeBrainEntities(c.ctx, gone.brainEntityId, keep.brainEntityId)
        }
        const object = (await c.d.store.object(keep.objectId))!
        const attrs = await c.d.store.attributes({ objectId: object.id })
        const values = await c.d.store.currentValues({ recordIds: [keep.id, gone.id] })
        const ops: WriteOp[] = []
        for (const a of attrs) {
          const theirs = values.filter((v) => v.recordId === gone.id && v.attributeId === a.id && v.data.refRecordId !== keep.id)
          if (theirs.length === 0) continue
          const mine = values.filter((v) => v.recordId === keep.id && v.attributeId === a.id)
          if (!a.multi && mine.length > 0) continue
          ops.push({ attribute: a, mode: a.multi ? 'add' : 'set', values: theirs.map((v) => ({ data: v.data, uniqueKey: v.uniqueKey })) })
        }
        // Relations are planned with both sides (write.ts); what still points at mergeId goes with it.
        const plan = await asInput(() => planWrites({ recordId: keep.id }, ops, c.actor, io(c.d.store)))
        await asInput(() => c.d.store.mergeRecords(keep.id, gone.id, plan.changes, c.actor, c.at))
        // Its identifiers changed: anchoring checks it again first (the brain entities merged above, if two).
        await c.d.store.setAnchor(keep.id, { brainEntityId: keep.brainEntityId ?? gone.brainEntityId, checkedAt: null, error: null })
        await emitWrite(c, object, keep.id, attrs, plan, null)
        return { record: await oneRecordWire(c, (await c.d.store.record(keep.id))!), mergedId: gone.id }
      },
    ),

    // ── lists and entries ───────────────────────────────────────────────────────────────────
    write(
      'crm.list_create',
      'Create a list over records of one object: a process such as Sales, Fundraising, Hiring. With stages it is a pipeline: a status list attribute "Stage" (slug stage) with those stages in order, and a board view by stage. visibility team (default) or private (you, admins and whom you share it with). Gets a table view.',
      'internal',
      'Created a CRM list',
      listCreateInput,
      async (c, i: z.infer<typeof listCreateInput>) => {
        const object = await objectOf(c.d, i.object)
        await checkShares(c, i.shareWith)
        const wanted = i.slug ?? (await asInput(() => slugify(i.title)))
        const fields = { objectId: object.id, title: i.title, visibility: i.visibility, sharedUserIds: i.shareWith?.userIds ?? [], sharedGroupIds: i.shareWith?.groupIds ?? [], createdAt: c.at, createdBy: c.actor }
        let list: CrmList
        if (i.slug) {
          if (await c.d.store.list(i.slug)) throw toolRefusal('data_conflict', `A list "${i.slug}" exists already.`)
          list = await c.d.store.addList({ ...fields, slug: i.slug })
        } else list = await addListWithSlug(c, fields, wanted)
        const owner = c.ctx.principal.id
        const nameColumn = { attribute: NAME_SLUG, width: null }
        if (i.stages) {
          const objectAttrs = await c.d.store.attributes({ objectId: object.id }, true)
          const stageSlug = objectAttrs.some((a) => a.slug === 'stage') ? 'list_stage' : 'stage'
          await c.d.store.addAttribute(
            { objectId: null, listId: list.id, slug: stageSlug, title: 'Stage', type: 'status', multi: false, unique: false, required: false, standard: false, locked: false, config: {}, options: i.stages.map((t) => ({ title: t, color: null })) },
            c.at,
          )
          await c.d.store.addView({ objectId: null, listId: list.id, title: 'Table', kind: 'table', filter: null, sorts: [], groupBy: null, columns: [nameColumn, { attribute: stageSlug, width: null }], sumAttribute: null, visibility: 'shared', ownerId: owner }, c.at)
          await c.d.store.addView({ objectId: null, listId: list.id, title: 'Board', kind: 'board', filter: null, sorts: [], groupBy: stageSlug, columns: [nameColumn], sumAttribute: null, visibility: 'shared', ownerId: owner }, c.at)
        } else {
          await c.d.store.addView({ objectId: null, listId: list.id, title: 'Table', kind: 'table', filter: null, sorts: [], groupBy: null, columns: [nameColumn], sumAttribute: null, visibility: 'shared', ownerId: owner }, c.at)
        }
        const objects = new Map([[object.id, object]])
        return { list: await listWire(c, list, new Map(), objects) }
      },
    ),
    write(
      'crm.list_update',
      'Change a list: title, visibility (team or private) and whom a private list is shared with (people and member groups; replaces the shares). Its creator or an admin.',
      'internal',
      'Changed a CRM list',
      listUpdateInput,
      async (c, i: z.infer<typeof listUpdateInput>) => {
        const l = await listOf(c, i.listId)
        if (!canManageList(c, l)) throw toolRefusal('permission_denied', `Only the creator of ${l.title} or an admin changes it.`)
        await checkShares(c, i.shareWith)
        const next = await c.d.store.updateList(l.id, { title: i.title, visibility: i.visibility, sharedUserIds: i.shareWith ? (i.shareWith.userIds ?? []) : undefined, sharedGroupIds: i.shareWith ? (i.shareWith.groupIds ?? []) : undefined })
        const objects = new Map((await c.d.store.objects()).map((o) => [o.id, o]))
        return { list: await listWire(c, next, await c.d.store.entryCounts(), objects) }
      },
    ),
    write(
      'crm.list_delete',
      'Delete a list for good with its entries, its list attributes and their values, and its views. The records stay. Its creator or an admin.',
      'destructive',
      'Deleted a CRM list',
      listIdInput,
      async (c, i: z.infer<typeof listIdInput>) => {
        const l = await listOf(c, i.listId)
        if (!canManageList(c, l)) throw toolRefusal('permission_denied', `Only the creator of ${l.title} or an admin deletes it.`)
        await c.d.store.deleteList(l.id)
        return { deleted: true, listId: l.id }
      },
    ),
    write(
      'crm.list_entry_add',
      'Put a record into a list (once per list), optionally with list-attribute values such as {"stage":"Intro"}. Emits crm.list_entry_added (and crm.stage_changed when a stage is set).',
      'internal',
      'Added a record to a CRM list',
      entryAddInput,
      async (c, i: z.infer<typeof entryAddInput>) => {
        const l = await listOf(c, i.listId)
        const r = await recordOf(c.d, i.recordId)
        if (r.objectId !== l.objectId) throw toolRefusal('invalid_input', `${l.title} holds records of another object.`)
        if (await c.d.store.entryOf(l.id, r.id)) throw toolRefusal('data_conflict', `The record is in ${l.title} already.`)
        const { object, attrs } = await listSchemaFor(c, l)
        const e = await c.d.store.addEntry({ listId: l.id, recordId: r.id, createdBy: c.actor, at: c.at })
        let plan: WritePlan | null = null
        if (i.values && Object.keys(i.values).length > 0) {
          try {
            plan = await applyWrite(c, { entryId: e.id }, attrs, { values: i.values })
          } catch (err) {
            await c.d.store.removeEntry(e.id)
            throw err
          }
        }
        await c.d.emit('crm.list_entry_added', { listId: l.id, list: l.slug, entryId: e.id, recordId: r.id, object: object.slug, by: { kind: c.actor.kind, id: c.actor.id } })
        if (plan) await emitWrite(c, object, r.id, attrs, plan, { list: l, entryId: e.id })
        return { entry: await entryWire(c, l, e) }
      },
    ),
    write(
      'crm.list_entry_remove',
      'Take a record out of a list: the entry and its list-attribute values go; the record stays.',
      'internal',
      'Removed a record from a CRM list',
      entryIdInput,
      async (c, i: z.infer<typeof entryIdInput>) => {
        const e = isUuid(i.entryId) ? await c.d.store.entry(i.entryId) : null
        if (!e) throw toolRefusal('data_not_found', `No list entry ${i.entryId}.`)
        await listOf(c, e.listId)
        await c.d.store.removeEntry(e.id)
        return { removed: true, entryId: e.id }
      },
    ),
    write(
      'crm.list_entry_update',
      'Change a list entry’s list-attribute values (the stage of a pipeline, a priority …): values replaces (null clears), add/remove for several-value attributes. Moving the stage emits crm.stage_changed. The record’s own values: crm.record_update.',
      'internal',
      'Updated a CRM list entry',
      entryUpdateInput,
      async (c, i: z.infer<typeof entryUpdateInput>) => {
        if (!i.values && !i.add && !i.remove) throw toolRefusal('invalid_input', 'Nothing to change: pass values, add or remove.')
        const e = isUuid(i.entryId) ? await c.d.store.entry(i.entryId) : null
        if (!e) throw toolRefusal('data_not_found', `No list entry ${i.entryId}.`)
        const l = await listOf(c, e.listId)
        const { object, attrs } = await listSchemaFor(c, l)
        const plan = await applyWrite(c, { entryId: e.id }, attrs, i)
        await emitWrite(c, object, e.recordId, attrs, plan, { list: l, entryId: e.id })
        return { entry: await entryWire(c, l, e), kept: plan.kept.map((x) => attrs.find((a) => a.id === x)?.slug ?? x) }
      },
    ),

    // ── views ───────────────────────────────────────────────────────────────────────────────
    write(
      'crm.view_create',
      'Save a view over an object or a list: title, kind (table or board; a board needs groupBy, a one-value select or status attribute), filter and sorts (as crm.records_query), visible columns in order (with widths), sumAttribute (a board’s column totals: a number or currency attribute), personal (default, only you) or shared (everyone who sees the list).',
      'internal',
      'Saved a CRM view',
      viewCreateInput,
      async (c, i: z.infer<typeof viewCreateInput>) => {
        const t = await attributeTarget(c, i)
        const columns: ViewColumn[] = i.columns ? i.columns.map((col) => ({ attribute: col.attribute, width: col.width ?? null })) : []
        await validateView(c, t, { kind: i.kind, filter: i.filter, sorts: i.sorts, groupBy: i.groupBy ?? null, columns, sumAttribute: i.sumAttribute ?? null })
        const v = await c.d.store.addView(
          { objectId: t.list ? null : t.object.id, listId: t.list?.id ?? null, title: i.title, kind: i.kind, filter: i.filter ?? null, sorts: i.sorts, groupBy: i.groupBy ?? null, columns, sumAttribute: i.sumAttribute ?? null, visibility: i.visibility, ownerId: c.ctx.principal.id },
          c.at,
        )
        return { view: await viewWire(c, v, new Map([[t.object.id, t.object]]), new Map(t.list ? [[t.list.id, t.list]] : [])) }
      },
    ),
    write(
      'crm.view_update',
      'Change a saved view: title, kind, filter (null clears), sorts, groupBy, columns, sumAttribute (null clears), position, visibility. A personal view only its owner changes; a shared one everyone who sees it, but only its owner or an admin changes who sees it.',
      'internal',
      'Changed a CRM view',
      viewUpdateInput,
      async (c, i: z.infer<typeof viewUpdateInput>) => {
        const v = await viewOf(c, i.viewId)
        const mine = v.ownerId === c.ctx.principal.id
        if (i.visibility !== undefined && i.visibility !== v.visibility && !mine && !c.admin) throw toolRefusal('permission_denied', 'Only the view’s owner or an admin changes who sees it.')
        const list = v.listId ? await listOf(c, v.listId) : null
        const object = (await c.d.store.object(list?.objectId ?? v.objectId!))!
        const columns = i.columns?.map((col) => ({ attribute: col.attribute, width: col.width ?? null }))
        const next = { kind: i.kind ?? v.kind, filter: i.filter === undefined ? v.filter : i.filter, sorts: i.sorts ?? v.sorts, groupBy: i.groupBy === undefined ? v.groupBy : i.groupBy, columns: columns ?? v.columns, sumAttribute: i.sumAttribute === undefined ? v.sumAttribute : i.sumAttribute }
        await validateView(c, { object, list }, next)
        const updated = await c.d.store.updateView(v.id, { title: i.title, kind: i.kind, filter: i.filter, sorts: i.sorts, groupBy: i.groupBy, columns, sumAttribute: i.sumAttribute, visibility: i.visibility, position: i.position }, c.at)
        return { view: await viewWire(c, updated, new Map([[object.id, object]]), new Map(list ? [[list.id, list]] : [])) }
      },
    ),
    write(
      'crm.view_delete',
      'Delete a saved view (its owner, or an admin for a shared one). The records stay.',
      'internal',
      'Deleted a CRM view',
      viewIdInput,
      async (c, i: z.infer<typeof viewIdInput>) => {
        const v = await viewOf(c, i.viewId)
        if (v.ownerId !== c.ctx.principal.id && !c.admin) throw toolRefusal('permission_denied', 'Only the view’s owner or an admin deletes it.')
        await c.d.store.deleteView(v.id)
        return { deleted: true, viewId: v.id }
      },
    ),

    // ── who may be named ────────────────────────────────────────────────────────────────────
    read(
      'crm.members_list',
      'The company’s members (people and AI co-workers) a member attribute can name (a deal’s owner …), each with the id a value takes and the name as you may see it (privacy mode). For the member pickers of the table and record page, and for agents writing member values.',
      membersInput,
      async (c) => {
        const names = await c.names()
        return { members: (await c.d.people.members()).map((m) => ({ id: m.id, name: names.nameOf(m.id) ?? m.name })) }
      },
    ),

    // ── notes ───────────────────────────────────────────────────────────────────────────────
    read(
      'crm.notes_list',
      'The notes on a record, newest first: title, markdown body, who wrote it and when, who last edited it.',
      recordIdInput,
      async (c, i: z.infer<typeof recordIdInput>) => {
        const r = await recordOf(c.d, i.recordId)
        const names = await c.names()
        return {
          notes: (await c.d.store.notes(r.id)).map((n) => ({ id: n.id, recordId: n.recordId, title: n.title, body: n.body, createdBy: names.actor(n.createdBy), createdAt: n.createdAt.toISOString(), updatedBy: names.actor(n.updatedBy), updatedAt: n.updatedAt.toISOString() })),
        }
      },
    ),
    write('crm.note_add', 'Write a note on a record (markdown body, optional title).', 'internal', 'Added a note to a CRM record', noteAddInput, async (c, i: z.infer<typeof noteAddInput>) => {
      const r = await recordOf(c.d, i.recordId)
      const n = await c.d.store.addNote({ recordId: r.id, title: i.title ?? null, body: i.body, by: c.actor, at: c.at })
      return { note: { id: n.id, recordId: n.recordId, title: n.title, body: n.body, createdAt: n.createdAt.toISOString() } }
    }),
    write('crm.note_edit', 'Edit a note’s title or body: its author, or an admin.', 'internal', 'Edited a note on a CRM record', noteEditInput, async (c, i: z.infer<typeof noteEditInput>) => {
      const n = isUuid(i.noteId) ? await c.d.store.note(i.noteId) : null
      if (!n) throw toolRefusal('data_not_found', `No note ${i.noteId}.`)
      if (n.createdBy.id !== c.ctx.principal.id && !c.admin) throw toolRefusal('permission_denied', 'Only the note’s author or an admin edits it.')
      if (i.title === undefined && i.body === undefined) throw toolRefusal('invalid_input', 'Nothing to change: pass title or body.')
      const next = await c.d.store.updateNote(n.id, { title: i.title, body: i.body }, c.actor, c.at)
      return { note: { id: next.id, recordId: next.recordId, title: next.title, body: next.body, updatedAt: next.updatedAt.toISOString() } }
    }),
    write('crm.note_delete', 'Delete a note on a record for good: its author, or an admin.', 'internal', 'Deleted a note on a CRM record', noteIdInput, async (c, i: z.infer<typeof noteIdInput>) => {
      const n = isUuid(i.noteId) ? await c.d.store.note(i.noteId) : null
      if (!n) throw toolRefusal('data_not_found', `No note ${i.noteId}.`)
      if (n.createdBy.id !== c.ctx.principal.id && !c.admin) throw toolRefusal('permission_denied', 'Only the note’s author or an admin deletes it.')
      await c.d.store.deleteNote(n.id)
      return { deleted: true, noteId: n.id }
    }),

    // ── sync with Contacts and Email ────────────────────────────────────────────────────────
    read(
      'crm.sync_status',
      'The CRM’s sync with Contacts and Email: the contacts source (the contacts shared with the whole team; two-way for name, organisation, title, email, phone and LinkedIn) and every Email contact list (into the CRM only), each with whether it is on, whether it keeps syncing or was a one-off import, when it last ran, its last error and how many records it links; whether Contacts and Email can be reached now; and up to 20 linked records whose last sync failed, with why. canManage: whether the caller (an admin) may switch sources and sync now.',
      syncStatusInput,
      async (c) => {
        const [sources, counts, errors] = await Promise.all([c.d.store.syncSources(), c.d.store.syncLinkCounts(), c.d.store.syncLinkErrors(ERRORS_SHOWN)])
        const wire = (kind: 'contacts' | 'email_list', listId: string | null) => {
          const s = sources.find((x) => x.kind === kind && x.listId === listId)
          return {
            on: s?.on ?? false,
            keepSyncing: s?.keepSyncing ?? true,
            lastRunAt: s?.lastRunAt?.toISOString() ?? null,
            lastError: s?.lastError ?? null,
            linked: counts.get(kind === 'contacts' ? 'contacts' : `email:${listId}`) ?? 0,
          }
        }
        let contactsUnavailable: string | null = null
        try {
          await c.d.sync.contacts()
        } catch (err) {
          contactsUnavailable = contactsError(err)
        }
        let lists: Array<{ id: string; name: string | null; contacts: number | null }> = []
        let emailUnavailable: string | null = null
        try {
          lists = (await c.d.sync.audience().lists()).map((l) => ({ id: l.id, name: l.name, contacts: l.contacts }))
        } catch (err) {
          emailUnavailable = err instanceof Error ? err.message : String(err)
        }
        // A list switched on that Email no longer has still shows (name null), so it can be switched off.
        for (const s of sources) if (s.kind === 'email_list' && s.listId && !lists.some((l) => l.id === s.listId)) lists.push({ id: s.listId, name: null, contacts: null })
        const records = await c.d.store.records([...new Set(errors.map((e) => e.recordId))])
        const shown = records.length ? await recordWires(c, records, new Set([NAME_SLUG])) : new Map<string, RecordWire>()
        return {
          canManage: c.admin,
          contacts: { available: contactsUnavailable === null, unavailable: contactsUnavailable, ...wire('contacts', null) },
          email: {
            available: emailUnavailable === null,
            unavailable: emailUnavailable,
            lists: lists.map((l) => ({ listId: l.id, name: l.name, contacts: l.contacts, ...wire('email_list', l.id) })),
          },
          errors: errors.map((e) => ({
            source: e.sourceKind,
            sourceId: e.sourceId,
            listId: e.listId,
            recordId: e.recordId,
            displayName: shown.get(e.recordId)?.displayName ?? null,
            error: e.lastError,
            syncedAt: e.syncedAt.toISOString(),
          })),
        }
      },
    ),
    write(
      'crm.sync_set',
      'Switch a sync source on or off (admins). source contacts: the contacts shared with the whole team, two-way (name, organisation ↔ company, title, email, phone, LinkedIn; the last edit wins per field; private contacts never enter the CRM). source email_list with listId: one of Email’s contact lists, into the CRM only (addresses added, names taken; the CRM never rewrites what a subscriber entered). Switching on imports from the start; keepSyncing false makes it a one-off import that switches itself off when done. Switching off deletes nothing. The background sync runs every minute; crm.sync_run_now runs it now.',
      'internal',
      'Changed the CRM’s sync with Contacts or Email',
      syncSetInput,
      async (c, i: z.infer<typeof syncSetInput>) => {
        if (!c.admin) throw toolRefusal('permission_denied', 'Only an admin switches the CRM’s sync with Contacts or Email.')
        if (i.source === 'contacts' && i.listId !== undefined) throw toolRefusal('invalid_input', 'The contacts source has no listId.')
        if (i.source === 'email_list' && i.listId === undefined) throw toolRefusal('invalid_input', 'Name the Email list: listId (crm.sync_status lists them).')
        const listId = i.source === 'email_list' ? i.listId! : null
        if (listId !== null && i.on) {
          const lists = await c.d.sync.audience().lists()
          if (!lists.some((l) => l.id === listId)) throw toolRefusal('data_not_found', `Email has no contact list ${listId} (crm.sync_status lists them).`)
        }
        const was = await c.d.store.syncSource(i.source, listId)
        const starting = i.on && !was?.on
        const s = await c.d.store.putSyncSource({
          kind: i.source,
          listId,
          by: c.ctx.principal.id,
          at: c.at,
          on: i.on,
          keepSyncing: i.keepSyncing,
          // Switching on starts from the beginning: the import.
          ...(starting ? { cursor: null, lastError: null } : {}),
        })
        return { source: s.kind, listId: s.listId, on: s.on, keepSyncing: s.keepSyncing, importing: starting }
      },
    ),
    write(
      'crm.sync_run_now',
      'Run the CRM’s sync with Contacts and Email now (admins) instead of waiting for the background minute: each source that is on takes up to 200 changed entries, then up to 100 changed records go back to Contacts. Answers how many records were created, updated, linked and unlinked, how many contacts were updated, and how many entries failed (crm.sync_status says why).',
      'internal',
      'Ran the CRM’s sync with Contacts and Email',
      syncRunInput,
      async (c) => {
        if (!c.admin) throw toolRefusal('permission_denied', 'Only an admin runs the CRM’s sync now.')
        return runSyncPass({ store: c.d.store, now: c.d.now, emit: c.d.emit, planIncludes: c.d.planIncludes, ports: c.d.sync })
      },
    ),

    // ── import and export ───────────────────────────────────────────────────────────────────
    write(
      'crm.import_csv',
      `Import records of an object from CSV text. You say what each column holds (mapping: attribute slug or null per column; never guessed from the header). Rows with a matchOn value an existing record holds update it (default: email_addresses for people, domains for companies); others create records. Several values in one cell are separated by ";"; checkbox cells take true/false/yes/no/1/0. Each row stands alone: rows that fail are listed with why, the rest are imported. dryRun checks without writing. Optionally adds every row’s record to a list. At most ${IMPORT_ROWS_MAX} rows.`,
      'internal',
      'Imported CRM records from CSV',
      importInput,
      async (c, i: z.infer<typeof importInput>) => {
        const object = await objectOf(c.d, i.object)
        const attrs = await c.d.store.attributes({ objectId: object.id })
        const rows = await asInput(() => parseCsv(i.csv, i.separator))
        if (columnCount(rows) !== i.mapping.length) throw toolRefusal('invalid_input', `The file has ${columnCount(rows)} columns; mapping names ${i.mapping.length}.`)
        const mapped = i.mapping.filter((m): m is string => m !== null)
        const unknown = mapped.filter((s) => !attrs.some((a) => a.slug === s))
        if (unknown.length) throw toolRefusal('invalid_input', `No such attributes on ${object.plural}: ${unknown.join(', ')}.`)
        const doubled = mapped.filter((s, n) => mapped.indexOf(s) !== n && !attrs.find((a) => a.slug === s)!.multi)
        if (doubled.length) throw toolRefusal('invalid_input', `Only one column can fill ${[...new Set(doubled)].join(', ')} (it holds one value).`)
        const matchOn = i.matchOn ?? (object.slug === 'people' ? IDENTITY_SLUGS.people : object.slug === 'companies' ? IDENTITY_SLUGS.companies : null)
        const list = i.list ? await listOf(c, i.list) : null
        if (list && list.objectId !== object.id) throw toolRefusal('invalid_input', `${list.title} holds records of another object.`)
        const body = i.headerRow ? rows.slice(1) : rows
        if (body.length > IMPORT_ROWS_MAX) throw toolRefusal('invalid_input', `${body.length} rows; at most ${IMPORT_ROWS_MAX} per import.`)
        const members = await c.memberIds()
        const result = { rows: body.length, created: 0, updated: 0, failed: [] as Array<{ row: number; error: string }>, recordIds: [] as string[] }
        for (const [n, row] of body.entries()) {
          const line = n + 1 + (i.headerRow ? 1 : 0)
          try {
            const values: Record<string, unknown> = {}
            i.mapping.forEach((s, col) => {
              if (s === null) return
              const cell = (row[col] ?? '').trim()
              if (cell === '') return
              const a = attrs.find((x) => x.slug === s)!
              const parts = a.multi ? cell.split(';').map((p) => p.trim()).filter((p) => p !== '') : [cell]
              const typed = parts.map((p) => cellValue(a, p))
              values[s] = a.multi ? [...((values[s] as unknown[]) ?? []), ...typed] : typed[0]
            })
            if (Object.keys(values).length === 0) throw new Error('The row is empty.')
            const existing = matchOn && values[matchOn] !== undefined ? await matchRecord(c, attrs, matchOn, values) : null
            if (i.dryRun) {
              for (const [s, raw] of Object.entries(values)) {
                const a = attrs.find((x) => x.slug === s)!
                rawList(a, raw).forEach((v) => parseValue(a, v, { isMember: (m) => members.has(m) }))
              }
              if (!existing) {
                const missing = attrs.filter((a) => a.required && values[a.slug] === undefined)
                if (missing.length) throw new Error(`${object.singular} needs ${missing.map((a) => a.slug).join(', ')}.`)
              }
              if (existing) result.updated++
              else result.created++
              continue
            }
            let record: CrmRecord
            if (existing) {
              record = (await c.d.store.record(existing))!
              const add = Object.fromEntries(Object.entries(values).filter(([s]) => attrs.find((a) => a.slug === s)!.multi))
              const set = Object.fromEntries(Object.entries(values).filter(([s]) => !attrs.find((a) => a.slug === s)!.multi))
              const plan = await applyWrite(c, { recordId: record.id }, attrs, { values: set, add })
              await afterRecordWrite(c, object, record, attrs, plan, false)
              result.updated++
            } else {
              const made = await createRecordWith(c, object, attrs, values)
              record = made.record
              await afterRecordWrite(c, object, record, attrs, made.plan, true)
              result.created++
            }
            if (list && !(await c.d.store.entryOf(list.id, record.id))) {
              const e = await c.d.store.addEntry({ listId: list.id, recordId: record.id, createdBy: c.actor, at: c.at })
              await c.d.emit('crm.list_entry_added', { listId: list.id, list: list.slug, entryId: e.id, recordId: record.id, object: object.slug, by: { kind: c.actor.kind, id: c.actor.id } })
            }
            if (result.recordIds.length < 500) result.recordIds.push(record.id)
          } catch (err) {
            result.failed.push({ row: line, error: err instanceof Error ? err.message : String(err) })
          }
        }
        return { ...result, dryRun: i.dryRun }
      },
    ),
    read(
      'crm.export_csv',
      `Export records of an object, entries of a list, or a saved view’s rows as CSV text (same filter and sorts as crm.records_query): a record_id column, then one column per attribute (default: the view’s columns, else all) titled by the attribute; several values joined with "; ". At most ${EXPORT_ROWS_MAX} rows. Works after a downgrade too: the company’s data stays exportable.`,
      exportInput,
      async (c, i: z.infer<typeof exportInput>) => exportCsv(c, i),
    ),
  ]
}

/** A CSV cell as the value a tool would take (structure: numbers, booleans, the rest as written). */
function cellValue(a: Attribute, cell: string): unknown {
  if (a.type === 'number' || a.type === 'currency') {
    const n = Number(cell)
    if (cell === '' || !Number.isFinite(n)) throw new Error(`${a.slug}: "${cell}" is not a number (write 1234.5).`)
    return n
  }
  if (a.type === 'checkbox') {
    const v = cell.toLowerCase()
    if (['true', 'yes', '1'].includes(v)) return true
    if (['false', 'no', '0'].includes(v)) return false
    throw new Error(`${a.slug}: "${cell}" is not true/false, yes/no or 1/0.`)
  }
  return cell
}

export const _test = { cellValue, cardinalityOf }
