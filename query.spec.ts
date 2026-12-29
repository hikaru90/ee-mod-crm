import { describe, expect, it } from 'vitest'
import { compileFilter, compileQuery, compileSorts, opsFor, QueryError, type QueryScope } from './query'
import type { Attribute, AttributeType, CrmList, CrmObject } from './types'

const AT = new Date('2026-12-15T10:00:00.000Z')
const object: CrmObject = { id: 'o-deals', slug: 'deals', singular: 'Deal', plural: 'Deals', standard: true, createdAt: AT }
const list: CrmList = { id: 'l-sales', objectId: 'o-deals', slug: 'sales', title: 'Sales', visibility: 'team', sharedUserIds: [], sharedGroupIds: [], createdAt: AT, createdBy: { kind: 'member', id: 'anna' } }

let n = 0
function attr(slug: string, type: AttributeType, over: Partial<Attribute> = {}): Attribute {
  const id = `a-${slug}`
  return { id, objectId: 'o-deals', listId: null, slug, title: slug, type, multi: false, unique: false, required: false, standard: false, locked: false, config: {}, position: n++, archivedAt: null, createdAt: AT, options: [], ...over }
}
const opt = (attributeId: string, id: string, title: string, position: number) => ({ id, attributeId, title, color: null, closed: false, position, archivedAt: null })

const record = [
  attr('name', 'text'),
  attr('value', 'currency', { config: { currency: 'EUR' } }),
  attr('close_date', 'date'),
  attr('stage', 'status', { options: [opt('a-stage', 'o-lead', 'Lead', 0), opt('a-stage', 'o-won', 'Won', 1)] }),
  attr('owner', 'member'),
  attr('tags', 'select', { multi: true, options: [opt('a-tags', 'o-hot', 'Hot', 0)] }),
  attr('company', 'relation'),
  attr('email', 'email'),
  attr('site', 'domain'),
  attr('done', 'checkbox'),
]
const entry = [attr('priority', 'select', { objectId: null, listId: 'l-sales', options: [opt('a-priority', 'o-p1', 'P1', 0)] })]
const scope: QueryScope = { object, list: null, recordAttributes: record, entryAttributes: [], viewerId: 'anna' }
const listScope: QueryScope = { ...scope, list, entryAttributes: entry }
const UUID = '7b0e2c1e-1111-4222-8333-944455556666'

describe('the filter compiler (Attio syntax → QueryAst)', () => {
  it('a bare value is $eq; several keys and several ops are all of them', () => {
    expect(compileFilter(scope, { name: 'Acme' })).toEqual({ kind: 'cond', on: 'record', attributeId: 'a-name', column: 'text', op: '$eq', values: ['acme'] })
    expect(compileFilter(scope, { value: { $gte: 10, $lt: 20 }, done: true })).toEqual({
      kind: 'and',
      all: [
        { kind: 'cond', on: 'record', attributeId: 'a-value', column: 'number', op: '$gte', values: [10] },
        { kind: 'cond', on: 'record', attributeId: 'a-value', column: 'number', op: '$lt', values: [20] },
        { kind: 'cond', on: 'record', attributeId: 'a-done', column: 'bool', op: '$eq', values: [true] },
      ],
    })
  })

  it('$and, $or, $not nest; $not_empty false is the negation', () => {
    expect(compileFilter(scope, { $or: [{ stage: 'won' }, { $not: { owner: { $not_empty: true } } }] })).toEqual({
      kind: 'or',
      any: [
        { kind: 'cond', on: 'record', attributeId: 'a-stage', column: 'optionId', op: '$eq', values: ['o-won'] },
        { kind: 'not', filter: { kind: 'cond', on: 'record', attributeId: 'a-owner', column: 'memberId', op: '$not_empty', values: [] } },
      ],
    })
    expect(compileFilter(scope, { owner: { $not_empty: false } })).toMatchObject({ kind: 'not', filter: { op: '$not_empty' } })
  })

  it('values are normalised as stored: option titles to ids, emails and domains, "@me", relation ids, created_at', () => {
    expect(compileFilter(scope, { stage: { $in: ['lead', 'o-won'] } })).toMatchObject({ values: ['o-lead', 'o-won'] })
    expect(compileFilter(scope, { email: ' Ada@ACME.com ' })).toMatchObject({ values: ['ada@acme.com'] })
    expect(compileFilter(scope, { site: 'https://www.acme.co.uk/x' })).toMatchObject({ values: ['acme.co.uk'] })
    expect(compileFilter(scope, { site: { $contains: 'ACME' } })).toMatchObject({ values: ['acme'] })
    expect(compileFilter(scope, { owner: '@me' })).toMatchObject({ values: ['anna'] })
    expect(compileFilter(scope, { company: UUID.toUpperCase() })).toMatchObject({ values: [UUID] })
    expect(compileFilter(scope, { created_at: { $gte: '2026-12-01' } })).toEqual({ kind: 'cond', on: 'created_at', attributeId: null, column: 'created_at', op: '$gte', values: ['2026-12-01T00:00:00.000Z'] })
  })

  it('refuses what does not fit, saying why', () => {
    const bad = (f: Record<string, unknown>, s: QueryScope = scope) => () => compileFilter(s, f)
    expect(bad({ nope: 1 })).toThrow(/no attribute "nope"/)
    expect(bad({ strength: { $gt: 50 } })).toThrow(/computed from the interaction ledger/)
    expect(bad({ name: { $gt: 'a' } })).toThrow(/takes \$eq/)
    expect(bad({ name: { $like: 'a' } })).toThrow(/unknown operator/)
    expect(bad({ value: '10' })).toThrow(/compares with a number/)
    expect(bad({ close_date: '2026-02-30' })).toThrow(/YYYY-MM-DD/)
    expect(bad({ stage: 'Maybe' })).toThrow(/has no option "Maybe"/)
    expect(bad({ owner: '@me' }, { ...scope, viewerId: null })).toThrow(/needs a person asking/)
    expect(bad({ company: 'acme' })).toThrow(/record id/)
    expect(bad({ email: 'not an address' })).toThrow(/not an email address/)
    expect(bad({ stage: { $in: [] } })).toThrow(/list of 1–200/)
    expect(bad({ $xor: [] })).toThrow(/no filter keyword/)
    expect(bad({})).toThrow(/empty filter/)
    expect(bad({ priority: 'P1' })).toThrow(/no attribute "priority"/)
    expect(bad({ done: { $not_empty: 'yes' } })).toThrow(QueryError)
  })

  it('a list scope reaches its own attributes (on: entry) as well as the record’s', () => {
    expect(compileFilter(listScope, { priority: 'P1', name: { $starts_with: 'A' } })).toEqual({
      kind: 'and',
      all: [
        { kind: 'cond', on: 'entry', attributeId: 'a-priority', column: 'optionId', op: '$eq', values: ['o-p1'] },
        { kind: 'cond', on: 'record', attributeId: 'a-name', column: 'text', op: '$starts_with', values: ['a'] },
      ],
    })
  })

  it('ops per type are as documented', () => {
    expect(opsFor('checkbox')).toEqual(['$eq'])
    expect(opsFor('status')).toEqual(['$eq', '$in', '$not_empty'])
    expect(opsFor('created_at')).toEqual(['$lt', '$lte', '$gt', '$gte'])
    expect(opsFor('ai')).toEqual([])
  })
})

describe('sorts and the query', () => {
  it('sorts one-value comparable attributes (select/status by stage order) and created_at; refuses the rest', () => {
    expect(compileSorts(listScope, [{ attribute: 'stage', direction: 'asc' }, { attribute: 'priority', direction: 'desc' }, { attribute: 'created_at', direction: 'desc' }])).toEqual([
      { on: 'record', attributeId: 'a-stage', column: 'option_position', direction: 'asc' },
      { on: 'entry', attributeId: 'a-priority', column: 'option_position', direction: 'desc' },
      { on: 'created_at', attributeId: null, column: 'created_at', direction: 'desc' },
    ])
    expect(() => compileSorts(scope, [{ attribute: 'tags', direction: 'asc' }])).toThrow(/cannot be sorted/)
    expect(() => compileSorts(scope, [{ attribute: 'owner', direction: 'asc' }])).toThrow(/cannot be sorted/)
    expect(() => compileSorts(scope, [{ attribute: 'last_interaction', direction: 'asc' }])).toThrow(/computed/)
  })

  it('limits and offsets are bounded', () => {
    expect(compileQuery(listScope, { limit: 50, offset: 0 })).toEqual({ objectId: 'o-deals', listId: 'l-sales', filter: null, sorts: [], limit: 50, offset: 0 })
    expect(() => compileQuery(scope, { limit: 0, offset: 0 })).toThrow(/limit/)
    expect(() => compileQuery(scope, { limit: 501, offset: 0 })).toThrow(/limit/)
    expect(() => compileQuery(scope, { limit: 10, offset: -1 })).toThrow(/offset/)
  })
})
