import { normalizeDomain } from 'eigen-sdk/official/hostname'
import { normalizeEmailAddress } from 'eigen-sdk/official'
import { columnOf, isDay, isUuid } from './values'
import {
  FILTER_OPS,
  SYSTEM_SLUGS,
  type Attribute,
  type AttributeType,
  type ConditionAst,
  type CrmList,
  type CrmObject,
  type FilterAst,
  type FilterInput,
  type FilterOp,
  type QueryAst,
  type SortAst,
  type SortSpec,
} from './types'

/**
 * The records query (crm.records_query, views, CSV export): Attio's filter syntax, checked against the
 * object's (and the list's) attributes and compiled into a QueryAst the stores run — in memory
 * (evaluate.ts) and as SQL (sql.ts). Structure only: slugs resolve exactly, option titles match
 * exactly (case-insensitive), values are normalised the way they are stored.
 *
 * Filter grammar (as Attio's `filter`):
 *   Filter    = { "$and": Filter[] } | { "$or": Filter[] } | { "$not": Filter } | Conditions
 *   Conditions = { "<slug>": Value | { "<op>": Value, … }, … }   (several keys or ops: all must hold)
 * A bare value is `$eq`. On a multi-value attribute a condition holds when any current value matches.
 *
 * Ops by type:
 *   text, email, phone, url, domain  $eq $in $contains $starts_with $ends_with $not_empty   (case-insensitive)
 *   number, currency, date           $eq $in $lt $lte $gt $gte $not_empty                   (currency: the amount)
 *   checkbox                         $eq                                                    (no value = false)
 *   select, status                   $eq $in $not_empty  (an option id or its exact title)
 *   member                           $eq $in $not_empty  (a user id; "@me" = the person asking)
 *   relation                         $eq $in $not_empty  (a record id)
 *   created_at                       $lt $lte $gt $gte   (ISO date-time or YYYY-MM-DD)
 * `$not_empty: false` = empty. The ledger's computed attributes (last_interaction, strength, …) are
 * shown, never filtered or sorted on: they are not in the module's tables (README, "Gaps").
 */

export class QueryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'QueryError'
  }
}

export const QUERY_LIMIT_MAX = 500
export const OFFSET_MAX = 100_000
export const SORTS_MAX = 5
const DEPTH_MAX = 8
const CONDITIONS_MAX = 100

const TEXT_TYPES: readonly AttributeType[] = ['text', 'email', 'phone', 'url', 'domain']
const ORDERED_TYPES: readonly AttributeType[] = ['number', 'currency', 'date']
const REF_TYPES: readonly AttributeType[] = ['select', 'status', 'member', 'relation']

export function opsFor(type: AttributeType | 'created_at'): readonly FilterOp[] {
  if (type === 'created_at') return ['$lt', '$lte', '$gt', '$gte']
  if (TEXT_TYPES.includes(type)) return ['$eq', '$in', '$contains', '$starts_with', '$ends_with', '$not_empty']
  if (ORDERED_TYPES.includes(type)) return ['$eq', '$in', '$lt', '$lte', '$gt', '$gte', '$not_empty']
  if (type === 'checkbox') return ['$eq']
  if (REF_TYPES.includes(type)) return ['$eq', '$in', '$not_empty']
  return []
}

/** Whether a view or query may sort by this attribute: one value, a comparable type. */
export function sortable(a: Pick<Attribute, 'type' | 'multi'>): boolean {
  return !a.multi && (TEXT_TYPES.includes(a.type) || ORDERED_TYPES.includes(a.type) || ['checkbox', 'select', 'status'].includes(a.type))
}

/** What a query runs over: the object, the list (entries) if any, their live attributes, who asks. */
export type QueryScope = {
  object: CrmObject
  list: CrmList | null
  recordAttributes: Attribute[]
  entryAttributes: Attribute[]
  /** The person asking ("@me"); null when no person asks. */
  viewerId: string | null
}

type Resolved = { on: 'record' | 'entry'; attribute: Attribute } | { on: 'created_at'; attribute: null }

function resolve(scope: QueryScope, slug: string): Resolved {
  if (slug === 'created_at') return { on: 'created_at', attribute: null }
  if (slug === 'in_pipelines') throw new QueryError('in_pipelines is computed from the lists: it can be shown as a column, not filtered or sorted on. Query the list itself (list) to filter by its stage.')
  const own = scope.recordAttributes.find((a) => a.slug === slug)
  if (slug === 'attention' && !own && !scope.entryAttributes.some((a) => a.slug === slug))
    throw new QueryError('attention is computed from the next step: it can be shown as a column, not filtered or sorted on. Filter next_step_on instead ({"next_step_on":{"$lt":"YYYY-MM-DD"}} with today for overdue), or {"next_step":{"$not_empty":false}} for no next step.')
  if (SYSTEM_SLUGS.has(slug) && slug !== 'attention')
    throw new QueryError(`${slug} is computed from the interaction ledger: it can be shown as a column, not filtered or sorted on.`)
  if (own) return { on: 'record', attribute: own }
  const e = scope.list ? scope.entryAttributes.find((a) => a.slug === slug) : undefined
  if (e) return { on: 'entry', attribute: e }
  const where = scope.list ? `${scope.object.plural} or the list ${scope.list.title}` : scope.object.plural
  throw new QueryError(`${where} has no attribute "${slug}" (crm.attributes_list lists them).`)
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function conditionValue(r: Resolved, op: FilterOp, raw: unknown, scope: QueryScope): string | number | boolean {
  const slug = r.attribute?.slug ?? 'created_at'
  if (r.on === 'created_at') {
    if (typeof raw !== 'string') throw new QueryError(`created_at compares with a date-time (ISO 8601) or a day (YYYY-MM-DD).`)
    const t = isDay(raw) ? Date.parse(`${raw}T00:00:00.000Z`) : Date.parse(raw)
    if (!Number.isFinite(t)) throw new QueryError(`created_at: "${raw}" is not a date-time.`)
    return new Date(t).toISOString()
  }
  const a = r.attribute
  const t = a.type
  if (TEXT_TYPES.includes(t)) {
    if (typeof raw !== 'string' || raw.trim() === '') throw new QueryError(`${slug} compares with text.`)
    const s = raw.trim()
    if (op === '$eq' || op === '$in') {
      try {
        if (t === 'email') return normalizeEmailAddress(s)
        if (t === 'domain') return normalizeDomain(s)
      } catch {
        throw new QueryError(`${slug}: "${s}" is not ${t === 'email' ? 'an email address' : 'a domain'}.`)
      }
    }
    return s.toLowerCase()
  }
  if (t === 'number' || t === 'currency') {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) throw new QueryError(`${slug} compares with a number.`)
    return raw
  }
  if (t === 'date') {
    if (typeof raw !== 'string' || !isDay(raw)) throw new QueryError(`${slug} compares with a day (YYYY-MM-DD).`)
    return raw
  }
  if (t === 'checkbox') {
    if (typeof raw !== 'boolean') throw new QueryError(`${slug} compares with true or false.`)
    return raw
  }
  if (t === 'select' || t === 'status') {
    if (typeof raw !== 'string') throw new QueryError(`${slug} compares with an option (its id or title).`)
    const byId = a.options.find((o) => o.id === raw)
    if (byId) return byId.id
    const hit = a.options.filter((o) => o.title.toLowerCase() === raw.trim().toLowerCase())
    if (hit.length !== 1) throw new QueryError(`${slug} has no option "${raw}" (options: ${a.options.map((o) => o.title).join(', ') || 'none'}).`)
    return hit[0]!.id
  }
  if (t === 'member') {
    if (raw === '@me') {
      if (!scope.viewerId) throw new QueryError(`${slug}: "@me" needs a person asking.`)
      return scope.viewerId
    }
    if (typeof raw !== 'string' || raw.trim() === '') throw new QueryError(`${slug} compares with a member's user id or "@me".`)
    return raw.trim()
  }
  if (t === 'relation') {
    if (typeof raw !== 'string' || !isUuid(raw)) throw new QueryError(`${slug} compares with a record id.`)
    return raw.toLowerCase()
  }
  throw new QueryError(`${slug} (${t}) cannot be filtered on.`)
}

function condition(scope: QueryScope, slug: string, op: string, raw: unknown): FilterAst {
  if (!(FILTER_OPS as readonly string[]).includes(op)) throw new QueryError(`${slug}: unknown operator ${op} (one of ${FILTER_OPS.join(', ')}).`)
  const r = resolve(scope, slug)
  const type = r.on === 'created_at' ? 'created_at' : r.attribute.type
  const allowed = opsFor(type)
  if (!allowed.includes(op as FilterOp)) throw new QueryError(`${slug} (${type}) takes ${allowed.join(', ') || 'no filter'}, not ${op}.`)
  const base = {
    kind: 'cond' as const,
    on: r.on,
    attributeId: r.attribute?.id ?? null,
    column: r.on === 'created_at' ? ('created_at' as const) : columnOf(r.attribute.type),
    op: op as FilterOp,
  }
  if (op === '$not_empty') {
    if (typeof raw !== 'boolean') throw new QueryError(`${slug}: $not_empty takes true or false.`)
    const c: ConditionAst = { ...base, values: [] }
    return raw ? c : { kind: 'not', filter: c }
  }
  if (op === '$in') {
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > 200) throw new QueryError(`${slug}: $in takes a list of 1–200 values.`)
    return { ...base, values: raw.map((v) => conditionValue(r, op, v, scope)) }
  }
  return { ...base, values: [conditionValue(r, op as FilterOp, raw, scope)] }
}

/** Compiles an Attio-style filter against the scope; throws QueryError naming what is wrong. */
export function compileFilter(scope: QueryScope, filter: FilterInput): FilterAst {
  let count = 0
  const walk = (f: unknown, depth: number): FilterAst => {
    if (depth > DEPTH_MAX) throw new QueryError(`A filter nests at most ${DEPTH_MAX} levels.`)
    if (!isPlainObject(f)) throw new QueryError('A filter is an object: { "$and": [...] }, { "$or": [...] }, { "$not": {...} } or { "<attribute>": … }.')
    const keys = Object.keys(f)
    if (keys.length === 0) throw new QueryError('An empty filter; leave it out to match everything.')
    const parts: FilterAst[] = []
    for (const key of keys) {
      const v = f[key]
      if (key === '$and' || key === '$or') {
        if (!Array.isArray(v) || v.length === 0) throw new QueryError(`${key} takes a non-empty list of filters.`)
        const list = v.map((x) => walk(x, depth + 1))
        parts.push(key === '$and' ? { kind: 'and', all: list } : { kind: 'or', any: list })
      } else if (key === '$not') {
        parts.push({ kind: 'not', filter: walk(v, depth + 1) })
      } else if (key.startsWith('$')) {
        throw new QueryError(`${key} is no filter keyword ($and, $or, $not); conditions are keyed by attribute slug.`)
      } else if (isPlainObject(v) && Object.keys(v).length > 0 && Object.keys(v).every((k) => k.startsWith('$'))) {
        for (const [op, raw] of Object.entries(v)) {
          if (++count > CONDITIONS_MAX) throw new QueryError(`At most ${CONDITIONS_MAX} conditions.`)
          parts.push(condition(scope, key, op, raw))
        }
      } else {
        if (++count > CONDITIONS_MAX) throw new QueryError(`At most ${CONDITIONS_MAX} conditions.`)
        parts.push(condition(scope, key, '$eq', v))
      }
    }
    return parts.length === 1 ? parts[0]! : { kind: 'and', all: parts }
  }
  return walk(filter, 0)
}

export function compileSorts(scope: QueryScope, sorts: readonly SortSpec[]): SortAst[] {
  if (sorts.length > SORTS_MAX) throw new QueryError(`At most ${SORTS_MAX} sorts.`)
  return sorts.map((s): SortAst => {
    const r = resolve(scope, s.attribute)
    if (r.on === 'created_at') return { on: 'created_at', attributeId: null, column: 'created_at', direction: s.direction }
    if (!sortable(r.attribute))
      throw new QueryError(`${s.attribute} (${r.attribute.multi ? 'several values' : r.attribute.type}) cannot be sorted on; sort by a one-value text, number, currency, date, checkbox, select or status attribute.`)
    const column = r.attribute.type === 'select' || r.attribute.type === 'status' ? 'option_position' : columnOf(r.attribute.type)
    return { on: r.on, attributeId: r.attribute.id, column, direction: s.direction }
  })
}

export function compileQuery(scope: QueryScope, q: { filter?: FilterInput | null; sorts?: readonly SortSpec[]; limit: number; offset: number }): QueryAst {
  if (!Number.isInteger(q.limit) || q.limit < 1 || q.limit > QUERY_LIMIT_MAX) throw new QueryError(`limit is 1–${QUERY_LIMIT_MAX}.`)
  if (!Number.isInteger(q.offset) || q.offset < 0 || q.offset > OFFSET_MAX) throw new QueryError(`offset is 0–${OFFSET_MAX}.`)
  return {
    objectId: scope.object.id,
    listId: scope.list?.id ?? null,
    filter: q.filter ? compileFilter(scope, q.filter) : null,
    sorts: compileSorts(scope, q.sorts ?? []),
    limit: q.limit,
    offset: q.offset,
  }
}
