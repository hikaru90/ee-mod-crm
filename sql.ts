import type { ConditionAst, FilterAst, QueryAst, SortAst, ValueData } from './types'

/**
 * A QueryAst as SQL over the module's tables (db-store.ts; the same semantics as evaluate.ts). Every
 * value is a bind parameter (`$n`); only column names chosen from fixed maps are written into the text.
 *
 *  - FROM `record r` (an object query) or `list_entry e JOIN record r` (a list query: one row per entry).
 *  - A condition is `EXISTS (current value of the attribute matching)` on the record (`v.record_id = r.id`)
 *    or the entry (`v.entry_id = e.id`); checkbox `$eq false` is `NOT EXISTS (… = true)`.
 *  - Text compares as `lower(text_value)`; `$contains`/`$starts_with`/`$ends_with` are LIKE with the
 *    pattern's own % _ \ escaped.
 *  - A sort is the attribute's current value (an option's position for select/status), NULLS LAST,
 *    text in byte order (COLLATE "C"); ties by r.created_at DESC, r.id, e.id.
 */

const COLUMN: Record<keyof ValueData, { sql: string; cast: string }> = {
  text: { sql: 'v.text_value', cast: 'text' },
  number: { sql: 'v.number_value', cast: 'numeric' },
  currency: { sql: 'v.currency_code', cast: 'text' },
  date: { sql: 'v.date_value', cast: 'date' },
  bool: { sql: 'v.bool_value', cast: 'boolean' },
  optionId: { sql: 'v.option_id', cast: 'uuid' },
  memberId: { sql: 'v.member_id', cast: 'text' },
  refRecordId: { sql: 'v.ref_record_id', cast: 'uuid' },
}

const COMPARE: Record<'$lt' | '$lte' | '$gt' | '$gte', string> = { $lt: '<', $lte: '<=', $gt: '>', $gte: '>=' }

/** The LIKE pattern's literal part: \ % _ escaped (ESCAPE '\'). */
export function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** `count` binds `countParams` (the filter's), `page` binds `params` (the filter's, then sorts, limit, offset). */
export type CompiledSql = { count: string; countParams: unknown[]; page: string; params: unknown[] }

class Params {
  readonly list: unknown[] = []
  add(v: unknown): string {
    this.list.push(v)
    return `$${this.list.length}`
  }
}

function owner(on: 'record' | 'entry'): string {
  return on === 'record' ? 'v.record_id = r.id' : 'v.entry_id = e.id'
}

function condition(c: ConditionAst, p: Params): string {
  if (c.on === 'created_at') {
    if (!(c.op in COMPARE)) throw new Error(`created_at takes no ${c.op}`)
    return `r.created_at ${COMPARE[c.op as keyof typeof COMPARE]} ${p.add(c.values[0])}::timestamptz`
  }
  if (c.column === 'created_at') throw new Error('a value condition names a value column')
  if (c.on !== 'record' && c.on !== 'entry') throw new Error(`unknown condition target ${String(c.on)}`)
  const col = COLUMN[c.column]
  const head = `SELECT 1 FROM value v WHERE ${owner(c.on)} AND v.attribute_id = ${p.add(c.attributeId)}::uuid AND v.active_until IS NULL`
  if (c.column === 'bool' && c.op === '$eq' && c.values[0] === false) return `NOT EXISTS (${head} AND v.bool_value = true)`
  const lhs = c.column === 'text' ? 'lower(v.text_value)' : col.sql
  const one = () => `${p.add(c.values[0])}::${col.cast}`
  let pred: string
  switch (c.op) {
    case '$not_empty':
      pred = `${col.sql} IS NOT NULL`
      break
    case '$eq':
      pred = `${lhs} = ${one()}`
      break
    case '$in':
      pred = `${lhs} = ANY(${p.add(c.values)}::${col.cast}[])`
      break
    case '$contains':
    case '$starts_with':
    case '$ends_with': {
      if (c.column !== 'text') throw new Error(`${c.op} needs a text column`)
      const s = likeEscape(String(c.values[0]))
      const pattern = c.op === '$contains' ? `%${s}%` : c.op === '$starts_with' ? `${s}%` : `%${s}`
      pred = `${lhs} LIKE ${p.add(pattern)} ESCAPE '\\'`
      break
    }
    case '$lt':
    case '$lte':
    case '$gt':
    case '$gte':
      pred = `${lhs} ${COMPARE[c.op]} ${one()}`
      break
  }
  return `EXISTS (${head} AND ${pred})`
}

export function filterSql(f: FilterAst, p: Params): string {
  switch (f.kind) {
    case 'and':
      return `(${f.all.map((x) => filterSql(x, p)).join(' AND ')})`
    case 'or':
      return `(${f.any.map((x) => filterSql(x, p)).join(' OR ')})`
    case 'not':
      return `NOT ${filterSql(f.filter, p)}`
    case 'cond':
      return condition(f, p)
  }
}

function sortSql(s: SortAst, p: Params): string {
  const dir = s.direction === 'asc' ? 'ASC' : 'DESC'
  if (s.on === 'created_at') return `r.created_at ${dir}`
  const where = `${owner(s.on)} AND v.attribute_id = ${p.add(s.attributeId)}::uuid AND v.active_until IS NULL`
  if (s.column === 'option_position')
    return `(SELECT o.position FROM value v JOIN attribute_option o ON o.id = v.option_id WHERE ${where} ORDER BY v.active_from DESC LIMIT 1) ${dir} NULLS LAST`
  if (s.column === 'created_at') throw new Error('a value sort names a value column')
  const expr = s.column === 'text' ? 'lower(v.text_value) COLLATE "C"' : COLUMN[s.column].sql
  return `(SELECT ${expr} FROM value v WHERE ${where} ORDER BY v.active_from DESC LIMIT 1) ${dir} NULLS LAST`
}

export function compileSql(q: QueryAst): CompiledSql {
  const p = new Params()
  const objectParam = p.add(q.objectId)
  const from = q.listId
    ? `FROM list_entry e JOIN record r ON r.id = e.record_id WHERE e.list_id = ${p.add(q.listId)}::uuid AND r.object_id = ${objectParam}::uuid`
    : `FROM record r WHERE r.object_id = ${objectParam}::uuid`
  const where = q.filter ? ` AND ${filterSql(q.filter, p)}` : ''
  const count = `SELECT count(*)::int AS total ${from}${where}`
  const countParams = [...p.list]
  const orderParts = q.sorts.map((s) => sortSql(s, p))
  orderParts.push('r.created_at DESC', 'r.id ASC')
  if (q.listId) orderParts.push('e.id ASC')
  const select = q.listId ? 'SELECT r.id::text AS record_id, e.id::text AS entry_id' : 'SELECT r.id::text AS record_id, NULL::text AS entry_id'
  const page = `${select} ${from}${where} ORDER BY ${orderParts.join(', ')} LIMIT ${p.add(q.limit)} OFFSET ${p.add(q.offset)}`
  return { count, countParams, page, params: p.list }
}
