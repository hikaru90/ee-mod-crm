import type {
  FilterClause,
  FilterOperator,
  RecordAttribute,
  RecordColor,
  RecordRow,
  RecordValue,
  RecordRef,
  SavedView,
  SortClause,
  ViewColumn,
  ViewState,
} from 'eigen-sdk/official/ui'
import type { FilterInput } from '../types'
import { lensTarget, type AttentionWire, type AttributeWire, type PipelineWire, type Lens, type MemberWire, type QueryRowWire, type ValueWire, type ViewWire } from './wire'

/**
 * The CRM's tools on the core's records UI (plan/phase-crm.md C2), both ways, pure: attributes,
 * values and rows (crm.attributes_list, crm.records_query) → the kit's RecordAttribute / RecordRow;
 * an edit in the kit → the value crm.record_update takes; the kit's FilterClause / SortClause /
 * ViewState ↔ the CRM's Attio-style filter and saved view. Structure only, no meaning is guessed.
 *
 * The kit names attributes by `id`; here that id is the CRM slug, so a view's filter, sorts, columns
 * and groupBy keep the CRM's own words (a list's attributes share the namespace with its object's).
 * The record's name is the table's pinned title column, so it is never one of the kit's columns; a
 * saved view keeps it as its first column.
 */

/** The computed attributes (from the ledger, the lists, the next step): the record page's highlights (observations, never a judgment). */
export const HIGHLIGHT_SLUGS: ReadonlySet<string> = new Set(['attention', 'in_pipelines', 'last_interaction', 'next_meeting', 'interactions_30d', 'interactions_90d', 'strength', 'knows_best'])
/** What the strength line reads besides the score: shown with it, so they are always asked for with it. */
export const STRENGTH_FACTS = ['interactions_90d', 'last_interaction'] as const
export const NAME_SLUG = 'name'

const TEXT_LIKE = new Set(['text', 'email', 'phone', 'url', 'domain'])
const KIT_COLORS: ReadonlySet<string> = new Set(['grey', 'blue', 'teal', 'green', 'yellow', 'orange', 'red', 'purple', 'pink'])

export type StrengthBand = 'none' | 'weak' | 'good' | 'strong' | 'very_strong'

/** The page's words the mapper needs (the module's messages; specs pass plain ones). */
export type MapperWords = {
  /** A record without a name. */
  untitled: string
  /** A member id the directory no longer names. */
  unknownMember: string
  /** A record a filter names that the page has no title for. */
  unknownRecord: string
  archivedOption: (title: string) => string
  band: (band: StrengthBand) => string
  /** "Strong · 12 touches in 90 days, last 3 days ago". */
  strengthLine: (p: { band: string; touches: string; ago: string }) => string
  /** No interaction was ever observed. */
  strengthNever: string
  touches: (count: number) => string
  /** One person of "who knows them best": "Anna · 14". */
  knowsBest: (p: { name: string; count: number }) => string
}

export type MapContext = { words: MapperWords; locale: string; now: Date }

// ── attributes ────────────────────────────────────────────────────────────────────────────────

/** A CRM colour token as one of the kit's tones (the CRM writes `gray`); a token the kit has no tone for draws grey. */
export function toneOf(color: string | null): RecordColor {
  if (color === null) return 'grey'
  const c = color === 'gray' ? 'grey' : color
  return (KIT_COLORS.has(c) ? c : 'grey') as RecordColor
}

/** A CRM attribute (crm.attributes_list) as the kit draws and edits it. */
export function kitAttribute(a: AttributeWire, words: Pick<MapperWords, 'archivedOption'>): RecordAttribute {
  const options = a.options.map((o) => ({ id: o.id, title: o.archived ? words.archivedOption(o.title) : o.title, color: toneOf(o.color) }))
  const base = { id: a.slug, slug: a.slug, title: a.title, readonly: a.computed || a.archived, system: a.computed && HIGHLIGHT_SLUGS.has(a.slug) }
  if (a.computed) {
    switch (a.slug) {
      case 'created_at':
      case 'last_interaction':
      case 'next_meeting':
        return { ...base, type: 'date', config: { withTime: true } }
      case 'interactions_30d':
      case 'interactions_90d':
        return { ...base, type: 'number', config: {} }
      // The stage in each pipeline: every stage of the pipelines the viewer sees is one of its options.
      case 'in_pipelines':
        return { ...base, type: 'select', config: { options, multiple: true } }
      // A deal's status hint: at most one of its options, always with its text.
      case 'attention':
        return { ...base, type: 'select', config: { options, multiple: false } }
      case 'strength':
      case 'knows_best':
        return { ...base, type: 'text', config: {} }
      default:
        throw new Error(`crm: the computed attribute ${a.slug} has no view`)
    }
  }
  switch (a.type) {
    case 'text':
      return { ...base, type: 'text', config: {} }
    // The kit's email, phone and url hold one value; several are shown and written as one comma-separated text.
    case 'email':
      return a.multi ? { ...base, type: 'text', config: {} } : { ...base, type: 'email', config: {} }
    case 'phone':
      return a.multi ? { ...base, type: 'text', config: {} } : { ...base, type: 'phone', config: {} }
    case 'url':
      return a.multi ? { ...base, type: 'text', config: {} } : { ...base, type: 'url', config: {} }
    case 'domain':
      return a.multi ? { ...base, type: 'text', config: {} } : { ...base, type: 'url', config: {} }
    case 'number':
      return { ...base, type: 'number', config: {} }
    case 'currency':
      if (!a.currency) throw new Error(`crm: the currency attribute ${a.slug} has no currency`)
      return { ...base, type: 'currency', config: { currency: a.currency } }
    case 'date':
      return { ...base, type: 'date', config: {} }
    case 'checkbox':
      return { ...base, type: 'checkbox', config: {} }
    case 'select':
      return { ...base, type: 'select', config: { options, multiple: a.multi } }
    case 'status':
      return { ...base, type: 'status', config: { stages: options } }
    case 'member':
      return { ...base, type: 'member', config: { multiple: a.multi } }
    case 'relation':
      if (!a.relation?.object) throw new Error(`crm: the relation ${a.slug} names no object`)
      return { ...base, type: 'record', config: { object: a.relation.object, multiple: a.multi } }
    case 'ai':
      return { ...base, readonly: true, type: 'ai', config: {} }
    default:
      throw new Error(`crm: the attribute ${a.slug} has the unknown type ${a.type}`)
  }
}

/** The attributes a records page shows (archived ones are hidden, as in Attio). */
export const kitAttributes = (attrs: readonly AttributeWire[], words: Pick<MapperWords, 'archivedOption'>): RecordAttribute[] =>
  attrs.filter((a) => !a.archived).map((a) => kitAttribute(a, words))

// ── values and rows ───────────────────────────────────────────────────────────────────────────

const field = <T>(v: unknown, key: string): T => (v as Record<string, T>)[key]

/** How long ago, in the page's language ("3 days ago", "yesterday", "vor 2 Wochen"). */
export function agoText(iso: string, now: Date, locale: string): string {
  const days = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000))
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (days < 14) return rtf.format(-days, 'day')
  if (days < 60) return rtf.format(-Math.round(days / 7), 'week')
  return rtf.format(-Math.round(days / 30), 'month')
}

/**
 * The connection strength as the band with the observable facts next to it (owner: observation, not
 * judgment): "Strong · 12 touches in 90 days, last 3 days ago"; never seen: "No interactions yet".
 */
export function strengthText(strength: { band: StrengthBand } | null, touches90: number | null, lastAt: string | null, ctx: MapContext): string | null {
  if (!strength) return null
  if (lastAt === null) return ctx.words.strengthNever
  if (touches90 === null) throw new Error('crm: the strength line needs interactions_90d (ask for it with strength)')
  return ctx.words.strengthLine({ band: ctx.words.band(strength.band), touches: ctx.words.touches(touches90), ago: agoText(lastAt, ctx.now, ctx.locale) })
}

/** One attribute's values (the tool's wire) as the kit's value of that attribute. */
export function kitValue(a: AttributeWire, values: readonly ValueWire[] | undefined, words: MapperWords): RecordValue | undefined {
  if (values === undefined) return undefined
  const first = values[0]?.value
  if (a.computed) {
    if (a.slug === 'knows_best') {
      const people = (first ?? []) as Array<{ memberId: string; name: string | null; count: number }>
      return people.length ? people.map((p) => words.knowsBest({ name: p.name ?? words.unknownMember, count: p.count })).join(', ') : null
    }
    if (a.slug === 'in_pipelines') return ((first ?? []) as PipelineWire[]).flatMap((p) => (p.stage ? [p.stage.optionId] : []))
    if (a.slug === 'attention') return first ? [(first as AttentionWire).optionId] : []
    if (a.slug === 'strength') throw new Error('crm: strength is read with its facts (kitRow)')
    return (first ?? null) as RecordValue
  }
  switch (a.type) {
    case 'text':
    case 'email':
    case 'phone':
    case 'url':
    case 'domain':
      if (a.multi) return values.length ? values.map((v) => v.value as string).join(', ') : null
      return (first ?? null) as string | null
    case 'number':
    case 'date':
      return (first ?? null) as number | string | null
    case 'currency':
      return first === undefined ? null : field<number | null>(first, 'amount')
    case 'checkbox':
      return first === true
    case 'select':
      return values.map((v) => field<string>(v.value, 'optionId'))
    case 'status':
      return first === undefined ? null : field<string>(first, 'optionId')
    case 'member':
      return values.map((v) => ({ id: field<string>(v.value, 'memberId'), title: field<string | null>(v.value, 'name') ?? words.unknownMember }))
    case 'relation':
      return values.map((v) => ({ id: field<string>(v.value, 'recordId'), title: field<string | null>(v.value, 'displayName') ?? words.untitled }))
    case 'ai':
      return (first ?? null) as string | null
    default:
      throw new Error(`crm: the attribute ${a.slug} has the unknown type ${a.type}`)
  }
}

/** A row of the table or board, with the record and (in a list) the entry it stands for. */
export type KitRow = { row: RecordRow; recordId: string; entryId: string | null }

/** A query row (a record, and in a list its entry) as the kit's row: values by slug, the strength with its facts. */
export function kitRow(q: QueryRowWire, attrs: readonly AttributeWire[], ctx: MapContext): KitRow {
  const values: Record<string, RecordValue> = {}
  for (const a of attrs) {
    if (a.archived) continue
    const source = a.on === 'entry' ? q.entry?.values : q.record.values
    const wire = source?.[a.slug]
    if (wire === undefined) continue
    if (a.computed && a.slug === 'strength') {
      const s = (wire[0]?.value ?? null) as { band: StrengthBand } | null
      const touches = q.record.values.interactions_90d?.[0]?.value as number | undefined
      const last = q.record.values.last_interaction?.[0]?.value as string | null | undefined
      values[a.slug] = strengthText(s, touches ?? null, last ?? null, ctx)
      continue
    }
    const v = kitValue(a, wire, ctx.words)
    if (v !== undefined) values[a.slug] = v
  }
  return { row: { id: q.entry?.id ?? q.record.id, title: q.record.displayName ?? ctx.words.untitled, values }, recordId: q.record.id, entryId: q.entry?.id ?? null }
}

// ── edits ─────────────────────────────────────────────────────────────────────────────────────

/** A comma, semicolon or line separated text as its parts (several email addresses, phone numbers, domains). */
export const splitList = (text: string): string[] =>
  text
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter((s) => s !== '')

/** The ids of a list value: option ids as they are, members and records by their id. */
const ids = (v: RecordValue | FilterClause['value']): string[] =>
  Array.isArray(v) ? (v as Array<string | RecordRef>).map((x) => (typeof x === 'string' ? x : x.id)) : []

/** An edit in the kit as the value crm.record_update / crm.list_entry_update take for that slug (null clears). */
export function toCrmValue(a: AttributeWire, value: RecordValue): unknown {
  if (a.computed || a.archived) throw new Error(`crm: ${a.slug} is not written by hand`)
  switch (a.type) {
    case 'text':
    case 'email':
    case 'phone':
    case 'url':
    case 'domain': {
      const s = typeof value === 'string' ? value.trim() : ''
      if (a.multi) {
        const parts = splitList(s)
        return parts.length ? parts : null
      }
      return s === '' ? null : s
    }
    case 'number':
    case 'currency':
      return typeof value === 'number' && Number.isFinite(value) ? value : null
    case 'date':
      return typeof value === 'string' && value !== '' ? value.slice(0, 10) : null
    case 'checkbox':
      return value === true
    case 'status':
      return typeof value === 'string' && value !== '' ? value : null
    case 'select':
    case 'member':
    case 'relation': {
      const list = ids(value)
      if (a.multi) return list
      return list[0] ?? null
    }
    default:
      throw new Error(`crm: ${a.slug} (${a.type}) is not written by hand`)
  }
}

// ── filters ───────────────────────────────────────────────────────────────────────────────────

const nextDay = (day: string): string => {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}
const previousDay = (day: string): string => {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

const UNARY: ReadonlySet<FilterOperator> = new Set(['is_empty', 'is_not_empty', 'is_true', 'is_false'])

/** Whether a clause has the operand its operator needs (the kit's rule: an unfinished clause filters nothing yet). */
export function clauseReady(c: FilterClause): boolean {
  if (UNARY.has(c.operator)) return true
  const v = c.value
  if (typeof v === 'number') return Number.isFinite(v)
  if (typeof v === 'string') return v.trim() !== ''
  return Array.isArray(v) && v.length > 0
}

const attributeNamed = (attrs: readonly AttributeWire[], slug: string): AttributeWire => {
  const a = attrs.find((x) => x.slug === slug)
  if (!a) throw new Error(`crm: the view names ${slug}, which is no attribute here`)
  return a
}

/** One kit clause as one Attio-style condition. */
export function conditionOf(c: FilterClause, attrs: readonly AttributeWire[]): FilterInput {
  const a = attributeNamed(attrs, c.attribute)
  const s = a.slug
  const v = c.value
  const one = (op: string, value: unknown): FilterInput => ({ [s]: { [op]: value } })
  const not = (f: FilterInput): FilterInput => ({ $not: f })
  const stamp = a.computed && a.slug === 'created_at'
  switch (c.operator) {
    case 'is_empty':
      return one('$not_empty', false)
    case 'is_not_empty':
      return one('$not_empty', true)
    case 'is_true':
      return one('$eq', true)
    case 'is_false':
      return one('$eq', false)
    case 'contains':
      return one('$contains', v)
    case 'not_contains':
      return not(one('$contains', v))
    case 'is':
    case 'eq':
      return one('$eq', v)
    case 'is_not':
    case 'neq':
      return not(one('$eq', v))
    case 'starts_with':
      return one('$starts_with', v)
    case 'gt':
      return one('$gt', v)
    case 'gte':
      return one('$gte', v)
    case 'lt':
      return one('$lt', v)
    case 'lte':
      return one('$lte', v)
    case 'on':
      return stamp ? { [s]: { $gte: String(v).slice(0, 10), $lt: nextDay(String(v)) } } : one('$eq', String(v).slice(0, 10))
    case 'before':
      return one('$lt', String(v).slice(0, 10))
    case 'after':
      return stamp ? one('$gte', nextDay(String(v))) : one('$gt', String(v).slice(0, 10))
    case 'is_any_of':
      return one('$in', ids(v))
    case 'is_none_of':
      return not(one('$in', ids(v)))
  }
}

/** All of these filters (null when there are none). */
export function allOf(parts: readonly FilterInput[]): FilterInput | null {
  if (parts.length === 0) return null
  if (parts.length === 1) return parts[0]!
  return { $and: [...parts] }
}

/** The view's clauses (the ready ones) and the conditions the kit cannot show (`rest`, kept as written) as one CRM filter. */
export function toCrmFilter(clauses: readonly FilterClause[], attrs: readonly AttributeWire[], rest: FilterInput | null = null): FilterInput | null {
  return allOf([...(rest ? [rest] : []), ...clauses.filter(clauseReady).map((c) => conditionOf(c, attrs))])
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A filter as the conditions that all hold: `$and` flattened, several keys and several operators split. */
function conjuncts(f: FilterInput): FilterInput[] {
  const out: FilterInput[] = []
  for (const [key, v] of Object.entries(f)) {
    if (key === '$and' && Array.isArray(v)) {
      for (const x of v) if (isPlain(x)) out.push(...conjuncts(x))
      else out.push({ $and: [x] })
    } else if (key.startsWith('$') || !isPlain(v) || Object.keys(v).length === 0 || !Object.keys(v).every((k) => k.startsWith('$'))) {
      out.push({ [key]: v })
    } else if (key === 'created_at' && '$gte' in v && '$lt' in v && Object.keys(v).length === 2) {
      out.push({ [key]: v })
    } else {
      for (const [op, x] of Object.entries(v)) out.push({ [key]: { [op]: x } })
    }
  }
  return out
}

type Lookups = { members: readonly MemberWire[]; recordTitles: Readonly<Record<string, string>>; words: Pick<MapperWords, 'unknownMember' | 'unknownRecord'> }

/** One CRM condition as a kit clause, or null when the kit's filter bar cannot show it. */
function clauseOfCondition(cond: FilterInput, attrs: readonly AttributeWire[], look: Lookups): FilterClause | null {
  const keys = Object.keys(cond)
  if (keys.length !== 1) return null
  const key = keys[0]!
  if (key === '$not') {
    const inner = cond.$not
    if (!isPlain(inner)) return null
    const parts = conjuncts(inner)
    if (parts.length !== 1) return null
    const c = clauseOfCondition(parts[0]!, attrs, look)
    if (!c) return null
    const negated: Partial<Record<FilterOperator, FilterOperator>> = { contains: 'not_contains', is: 'is_not', eq: 'neq', is_any_of: 'is_none_of' }
    const op = negated[c.operator]
    return op ? { ...c, operator: op } : null
  }
  if (key.startsWith('$')) return null
  const a = attrs.find((x) => x.slug === key && !x.archived)
  if (!a) return null
  const raw = cond[key]
  const ops: Record<string, unknown> = isPlain(raw) ? raw : { $eq: raw }
  const [op, value]: [string, unknown] = Object.entries(ops)[0] ?? ['', undefined]
  const clause = (operator: FilterOperator, v: FilterClause['value']): FilterClause => ({ attribute: a.slug, operator, value: v })

  if (op === '$not_empty') return typeof value === 'boolean' ? clause(value ? 'is_not_empty' : 'is_empty', null) : null
  if (a.computed) {
    if (a.slug !== 'created_at') return null
    const from = ops.$gte
    if (typeof from === 'string' && Object.keys(ops).length === 2 && ops.$lt === nextDay(from)) return clause('on', from)
    if (op === '$lt' && typeof value === 'string') return clause('before', value.slice(0, 10))
    if (op === '$gte' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return clause('after', previousDay(value))
    return null
  }
  if (TEXT_LIKE.has(a.type)) {
    if (typeof value !== 'string') return null
    const map: Record<string, FilterOperator> = { $eq: 'is', $contains: 'contains', $starts_with: 'starts_with' }
    return map[op] ? clause(map[op]!, value) : null
  }
  if (a.type === 'number' || a.type === 'currency') {
    if (typeof value !== 'number') return null
    const map: Record<string, FilterOperator> = { $eq: 'eq', $gt: 'gt', $gte: 'gte', $lt: 'lt', $lte: 'lte' }
    return map[op] ? clause(map[op]!, value) : null
  }
  if (a.type === 'date') {
    if (typeof value !== 'string') return null
    const map: Record<string, FilterOperator> = { $eq: 'on', $lt: 'before', $gt: 'after' }
    return map[op] ? clause(map[op]!, value) : null
  }
  if (a.type === 'checkbox') return op === '$eq' && typeof value === 'boolean' ? clause(value ? 'is_true' : 'is_false', null) : null
  if (op !== '$eq' && op !== '$in') return null
  const list = op === '$in' ? value : [value]
  if (!Array.isArray(list) || !list.every((x) => typeof x === 'string')) return null
  if (a.type === 'select' || a.type === 'status') {
    // An option by id, or by its exact title (case-insensitive), as the query reads it.
    const optionIds = list.map((x) => a.options.find((o) => o.id === x || o.title.toLowerCase() === (x as string).toLowerCase())?.id)
    return optionIds.every((x): x is string => x !== undefined) ? clause('is_any_of', optionIds) : null
  }
  if (a.type === 'member') {
    if (list.includes('@me')) return null
    return clause(
      'is_any_of',
      (list as string[]).map((id) => ({ id, title: look.members.find((mem) => mem.id === id)?.name ?? look.words.unknownMember })),
    )
  }
  if (a.type === 'relation') return clause('is_any_of', (list as string[]).map((id) => ({ id, title: look.recordTitles[id] ?? look.words.unknownRecord })))
  return null
}

/**
 * A saved CRM filter as the kit's clauses, and what the kit's filter bar cannot show (`rest`: an `$or`,
 * "@me", an operator it has no word for), which stays part of the view exactly as written.
 */
export function fromCrmFilter(filter: FilterInput | null, attrs: readonly AttributeWire[], look: Lookups): { clauses: FilterClause[]; rest: FilterInput | null } {
  if (!filter) return { clauses: [], rest: null }
  const clauses: FilterClause[] = []
  const rest: FilterInput[] = []
  for (const part of conjuncts(filter)) {
    const c = clauseOfCondition(part, attrs, look)
    if (c) clauses.push(c)
    else rest.push(part)
  }
  return { clauses, rest: allOf(rest) }
}

/** Relation record ids a filter names (their titles are looked up for the filter bar). */
export function relationIdsIn(filter: FilterInput | null, attrs: readonly AttributeWire[]): string[] {
  if (!filter) return []
  const relations = new Set(attrs.filter((a) => a.type === 'relation').map((a) => a.slug))
  const out = new Set<string>()
  const walk = (f: unknown): void => {
    if (Array.isArray(f)) return f.forEach(walk)
    if (!isPlain(f)) return
    for (const [k, v] of Object.entries(f)) {
      if (relations.has(k)) {
        const vals = isPlain(v) ? Object.values(v) : [v]
        for (const x of vals.flat()) if (typeof x === 'string') out.add(x)
      } else walk(v)
    }
  }
  walk(filter)
  return [...out]
}

// ── views ─────────────────────────────────────────────────────────────────────────────────────

/** A saved CRM view as the kit's, with the conditions the filter bar cannot show kept aside. */
export function fromCrmView(v: ViewWire, attrs: readonly AttributeWire[], look: Lookups): { view: SavedView; rest: FilterInput | null } {
  const shown = new Set(attrs.filter((a) => !a.archived).map((a) => a.slug))
  const { clauses, rest } = fromCrmFilter(v.filter, attrs, look)
  const columns: ViewColumn[] = v.columns
    .filter((c) => c.attribute !== NAME_SLUG && shown.has(c.attribute))
    .map((c) => (c.width === null ? { attribute: c.attribute } : { attribute: c.attribute, width: c.width }))
  return {
    view: {
      id: v.id,
      name: v.title,
      kind: v.kind,
      filters: clauses,
      sorts: v.sorts.map((s) => ({ attribute: s.attribute, direction: s.direction })),
      groupBy: v.groupBy,
      columns,
      sumAttribute: v.sumAttribute,
      shared: v.visibility === 'shared',
    },
    rest,
  }
}

/**
 * What crm.view_create / crm.view_update take for the kit's view (the name column first). `stored`: the
 * columns of the view as saved; the pipeline stage column stays among them while no pipeline exists yet
 * (the attribute is not offered then, so the person could not have hidden it).
 */
export function toCrmView(view: ViewState, attrs: readonly AttributeWire[], rest: FilterInput | null, stored: ViewWire['columns'] = []) {
  const unseen = attrs.some((a) => a.slug === 'in_pipelines') ? [] : stored.filter((c) => c.attribute === 'in_pipelines')
  return {
    title: view.name,
    kind: view.kind,
    filter: toCrmFilter(view.filters, attrs, rest),
    sorts: view.sorts.map((s: SortClause) => ({ attribute: s.attribute, direction: s.direction })),
    groupBy: view.groupBy,
    columns: [{ attribute: NAME_SLUG, width: null }, ...unseen, ...view.columns.filter((c) => c.attribute !== NAME_SLUG).map((c) => ({ attribute: c.attribute, width: c.width ?? null }))],
    sumAttribute: view.sumAttribute ?? null,
    visibility: view.shared ? ('shared' as const) : ('personal' as const),
  }
}

/** The slugs a view's rows must carry: its columns, the board's grouping and sum, and the strength's facts. */
export function answeredSlugs(view: Pick<ViewState, 'columns' | 'groupBy' | 'sumAttribute' | 'kind'>): string[] {
  const out = new Set<string>([NAME_SLUG, ...view.columns.map((c) => c.attribute)])
  if (view.kind === 'board' && view.groupBy) out.add(view.groupBy)
  if (view.sumAttribute) out.add(view.sumAttribute)
  if (out.has('strength')) for (const s of STRENGTH_FACTS) out.add(s)
  return [...out]
}

/** The rows of one page of a view: the board shows every row at once (up to the query's limit). */
export const TABLE_PAGE = 50
export const BOARD_LIMIT = 500

/** crm.records_query's input for a view over a lens (its working copy, as the person changed it). */
export function queryInput(lens: Lens, view: ViewState, attrs: readonly AttributeWire[], rest: FilterInput | null, offset = 0) {
  const filter = toCrmFilter(view.filters, attrs, rest)
  const board = view.kind === 'board' && view.groupBy !== null
  return {
    ...lensTarget(lens),
    ...(filter ? { filter } : {}),
    sorts: view.sorts.map((s) => ({ attribute: s.attribute, direction: s.direction })),
    attributes: answeredSlugs(view),
    limit: board ? BOARD_LIMIT : TABLE_PAGE,
    offset: board ? 0 : offset,
  }
}

/** crm.export_csv's input for the same view: its rows, its columns (name first). */
export function exportInput(lens: Lens, view: ViewState, attrs: readonly AttributeWire[], rest: FilterInput | null) {
  const filter = toCrmFilter(view.filters, attrs, rest)
  return {
    ...lensTarget(lens),
    ...(filter ? { filter } : {}),
    sorts: view.sorts.map((s) => ({ attribute: s.attribute, direction: s.direction })),
    attributes: [NAME_SLUG, ...view.columns.map((c) => c.attribute).filter((s) => s !== NAME_SLUG)],
  }
}

/** crm.records_query's input for a saved view as it is stored (the page's first load), or the lens's first page without one. */
export function savedQueryInput(lens: Lens, v: ViewWire | null) {
  if (!v) return { ...lensTarget(lens), limit: TABLE_PAGE, offset: 0 }
  const board = v.kind === 'board' && v.groupBy !== null
  const columns = v.columns.filter((c) => c.attribute !== NAME_SLUG).map((c) => ({ attribute: c.attribute }))
  return {
    ...lensTarget(lens),
    ...(v.filter ? { filter: v.filter } : {}),
    sorts: v.sorts.map((s) => ({ attribute: s.attribute, direction: s.direction })),
    attributes: answeredSlugs({ kind: v.kind, columns, groupBy: v.groupBy, sumAttribute: v.sumAttribute }),
    limit: board ? BOARD_LIMIT : TABLE_PAGE,
    offset: 0,
  }
}

/** The view a lens shows before anyone saved one: a table of every attribute but the name (the title column). */
export function defaultView(name: string, attrs: readonly AttributeWire[]): ViewState {
  return {
    name,
    kind: 'table',
    filters: [],
    sorts: [],
    groupBy: null,
    columns: attrs.filter((a) => !a.archived && a.slug !== NAME_SLUG).map((a) => ({ attribute: a.slug })),
    sumAttribute: null,
    shared: false,
  }
}
