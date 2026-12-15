import type { ConditionAst, FilterAst, QueryAst, QueryPage, SortAst, StoredValue, ValueData } from './types'

/**
 * A QueryAst run over rows in memory (memory-store.ts): the same semantics as the SQL (sql.ts), and
 * the contract spec holds both to them.
 *  - A condition holds when any current value of the attribute matches; text compares in lower case.
 *  - checkbox `$eq false` holds when no current value is true (no value = false).
 *  - Sorts put empty values last in both directions; ties go by the record's creation (newest first)
 *    and then its id, so pages never overlap. No sort = newest record first.
 */

export type EvalRow = {
  recordId: string
  entryId: string | null
  createdAt: Date
  recordValues: StoredValue[]
  entryValues: StoredValue[]
}

function matchOne(c: ConditionAst, v: ValueData): boolean {
  const raw = v[c.column as keyof ValueData]
  if (raw === null || raw === undefined) return false
  // Only text compares in lower case (as the SQL's lower(text_value)); ids compare exactly.
  const text = (x: unknown) => (c.column === 'text' && typeof x === 'string' ? x.toLowerCase() : x)
  const have = text(raw)
  const [first] = c.values
  switch (c.op) {
    case '$not_empty':
      return true
    case '$eq':
      return have === text(first)
    case '$in':
      return c.values.some((x) => have === text(x))
    case '$contains':
      return String(have).includes(String(first))
    case '$starts_with':
      return String(have).startsWith(String(first))
    case '$ends_with':
      return String(have).endsWith(String(first))
    case '$lt':
      return (have as number | string) < (first as number | string)
    case '$lte':
      return (have as number | string) <= (first as number | string)
    case '$gt':
      return (have as number | string) > (first as number | string)
    case '$gte':
      return (have as number | string) >= (first as number | string)
  }
}

function holds(c: ConditionAst, row: EvalRow): boolean {
  if (c.on === 'created_at') {
    const at = row.createdAt.toISOString()
    const x = c.values[0] as string
    if (c.op === '$lt') return at < x
    if (c.op === '$lte') return at <= x
    if (c.op === '$gt') return at > x
    if (c.op === '$gte') return at >= x
    throw new Error(`created_at takes no ${c.op}`)
  }
  const values = (c.on === 'record' ? row.recordValues : row.entryValues).filter((v) => v.attributeId === c.attributeId)
  if (c.column === 'bool' && c.op === '$eq' && c.values[0] === false) return !values.some((v) => v.data.bool === true)
  return values.some((v) => matchOne(c, v.data))
}

export function evaluate(f: FilterAst, row: EvalRow): boolean {
  switch (f.kind) {
    case 'and':
      return f.all.every((x) => evaluate(x, row))
    case 'or':
      return f.any.some((x) => evaluate(x, row))
    case 'not':
      return !evaluate(f.filter, row)
    case 'cond':
      return holds(f, row)
  }
}

function sortKey(s: SortAst, row: EvalRow, optionPosition: (id: string) => number): string | number | boolean | null {
  if (s.on === 'created_at') return row.createdAt.getTime()
  const v = (s.on === 'record' ? row.recordValues : row.entryValues).find((x) => x.attributeId === s.attributeId)
  if (!v) return null
  if (s.column === 'option_position') return v.data.optionId === null ? null : optionPosition(v.data.optionId)
  const raw = v.data[s.column as keyof ValueData]
  return s.column === 'text' && typeof raw === 'string' ? raw.toLowerCase() : raw
}

function compare(a: string | number | boolean, b: string | number | boolean): number {
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0
  return Number(a) - Number(b)
}

export function runQuery(q: QueryAst, rows: readonly EvalRow[], optionPosition: (id: string) => number): QueryPage {
  const hit = q.filter ? rows.filter((r) => evaluate(q.filter!, r)) : [...rows]
  hit.sort((x, y) => {
    for (const s of q.sorts) {
      const a = sortKey(s, x, optionPosition)
      const b = sortKey(s, y, optionPosition)
      if (a === null && b === null) continue
      if (a === null) return 1
      if (b === null) return -1
      const c = compare(a, b)
      if (c !== 0) return s.direction === 'asc' ? c : -c
    }
    const t = y.createdAt.getTime() - x.createdAt.getTime()
    if (t !== 0) return t
    // Byte order (the SQL sorts ids and text with COLLATE "C").
    if (x.recordId !== y.recordId) return x.recordId < y.recordId ? -1 : 1
    const ex = x.entryId ?? ''
    const ey = y.entryId ?? ''
    return ex < ey ? -1 : ex > ey ? 1 : 0
  })
  return {
    total: hit.length,
    rows: hit.slice(q.offset, q.offset + q.limit).map((r) => ({ recordId: r.recordId, entryId: r.entryId })),
  }
}
