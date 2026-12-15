import { describe, expect, it } from 'vitest'
import { compileSql, likeEscape } from './sql'
import type { QueryAst } from './types'

const base: QueryAst = { objectId: 'o1', listId: null, filter: null, sorts: [], limit: 50, offset: 0 }

describe('QueryAst → SQL', () => {
  it('an object query: records of the object, newest first, paged; count binds only the filter', () => {
    const c = compileSql(base)
    expect(c.count).toBe('SELECT count(*)::int AS total FROM record r WHERE r.object_id = $1::uuid')
    expect(c.countParams).toEqual(['o1'])
    expect(c.page).toBe('SELECT r.id::text AS record_id, NULL::text AS entry_id FROM record r WHERE r.object_id = $1::uuid ORDER BY r.created_at DESC, r.id ASC LIMIT $2 OFFSET $3')
    expect(c.params).toEqual(['o1', 50, 0])
  })

  it('a list query: one row per entry; entry conditions read the entry’s values', () => {
    const c = compileSql({
      ...base,
      listId: 'l1',
      filter: { kind: 'cond', on: 'entry', attributeId: 'a1', column: 'optionId', op: '$in', values: ['x', 'y'] },
      sorts: [{ on: 'entry', attributeId: 'a1', column: 'option_position', direction: 'asc' }],
    })
    expect(c.count).toBe(
      'SELECT count(*)::int AS total FROM list_entry e JOIN record r ON r.id = e.record_id WHERE e.list_id = $2::uuid AND r.object_id = $1::uuid AND EXISTS (SELECT 1 FROM value v WHERE v.entry_id = e.id AND v.attribute_id = $3::uuid AND v.active_until IS NULL AND v.option_id = ANY($4::uuid[]))',
    )
    expect(c.countParams).toEqual(['o1', 'l1', 'a1', ['x', 'y']])
    expect(c.page).toContain('(SELECT o.position FROM value v JOIN attribute_option o ON o.id = v.option_id WHERE v.entry_id = e.id AND v.attribute_id = $5::uuid AND v.active_until IS NULL ORDER BY v.active_from DESC LIMIT 1) ASC NULLS LAST, r.created_at DESC, r.id ASC, e.id ASC LIMIT $6 OFFSET $7')
    expect(c.params).toEqual(['o1', 'l1', 'a1', ['x', 'y'], 'a1', 50, 0])
  })

  it('text is compared in lower case; LIKE patterns escape % _ \\', () => {
    const c = compileSql({ ...base, filter: { kind: 'cond', on: 'record', attributeId: 'a', column: 'text', op: '$contains', values: ['50%_\\'] } })
    expect(c.count).toContain("lower(v.text_value) LIKE $3 ESCAPE '\\'")
    expect(c.countParams[2]).toBe('%50\\%\\_\\\\%')
    expect(likeEscape('a%b_c\\d')).toBe('a\\%b\\_c\\\\d')
  })

  it('$and/$or/$not, checkbox false, created_at and ordered comparisons', () => {
    const c = compileSql({
      ...base,
      filter: {
        kind: 'and',
        all: [
          { kind: 'or', any: [{ kind: 'cond', on: 'record', attributeId: 'n', column: 'number', op: '$gte', values: [10] }, { kind: 'cond', on: 'created_at', attributeId: null, column: 'created_at', op: '$lt', values: ['2026-12-01T00:00:00.000Z'] }] },
          { kind: 'not', filter: { kind: 'cond', on: 'record', attributeId: 'm', column: 'memberId', op: '$not_empty', values: [] } },
          { kind: 'cond', on: 'record', attributeId: 'b', column: 'bool', op: '$eq', values: [false] },
        ],
      },
      sorts: [{ on: 'record', attributeId: 't', column: 'text', direction: 'desc' }],
    })
    expect(c.count).toBe(
      'SELECT count(*)::int AS total FROM record r WHERE r.object_id = $1::uuid AND ((EXISTS (SELECT 1 FROM value v WHERE v.record_id = r.id AND v.attribute_id = $2::uuid AND v.active_until IS NULL AND v.number_value >= $3::numeric) OR r.created_at < $4::timestamptz) AND NOT EXISTS (SELECT 1 FROM value v WHERE v.record_id = r.id AND v.attribute_id = $5::uuid AND v.active_until IS NULL AND v.member_id IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM value v WHERE v.record_id = r.id AND v.attribute_id = $6::uuid AND v.active_until IS NULL AND v.bool_value = true))',
    )
    expect(c.page).toContain('(SELECT lower(v.text_value) COLLATE "C" FROM value v WHERE v.record_id = r.id AND v.attribute_id = $7::uuid AND v.active_until IS NULL ORDER BY v.active_from DESC LIMIT 1) DESC NULLS LAST')
    expect(c.params).toEqual(['o1', 'n', 10, '2026-12-01T00:00:00.000Z', 'm', 'b', 't', 50, 0])
  })
})
