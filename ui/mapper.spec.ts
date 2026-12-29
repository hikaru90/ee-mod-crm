import { beforeEach, describe, expect, it } from 'vitest'
import type { FilterClause, ViewState } from 'eigen-sdk/official/ui'
import {
  agoText,
  answeredSlugs,
  clauseReady,
  exportInput,
  fromCrmFilter,
  fromCrmView,
  kitAttribute,
  kitAttributes,
  kitRow,
  queryInput,
  relationIdsIn,
  savedQueryInput,
  splitList,
  strengthText,
  toCrmFilter,
  toCrmValue,
  toCrmView,
  toneOf,
  BOARD_LIMIT,
  TABLE_PAGE,
} from './mapper'
import { ctx, daysAgo, MAP, NOW, testCrm, WORDS, type TestCrm } from './test-crm'
import type { AttributesWire, AttributeWire, QueryWire, ViewWire } from './wire'

const ANNA = ctx('anna')
const ADA = ctx('ada', ['admin'])
const look = { members: [{ id: 'anna', name: 'Anna' }, { id: 'ben', name: 'Ben' }], recordTitles: {}, words: WORDS }

let crm: TestCrm
let people: AttributeWire[]
let deals: AttributeWire[]
const attr = (attrs: AttributeWire[], slug: string) => attrs.find((a) => a.slug === slug)!

beforeEach(async () => {
  crm = await testCrm()
  people = (await crm.run<AttributesWire>('crm.attributes_list', ANNA, { object: 'people' })).attributes
  deals = (await crm.run<AttributesWire>('crm.attributes_list', ANNA, { object: 'deals' })).attributes
})

describe('attributes', () => {
  it('maps every CRM type onto the kit; the slug is the id; computed ledger ones are read-only highlights', () => {
    const kit = kitAttributes(people, WORDS)
    expect(kit.map((a) => [a.id, a.type, a.readonly, a.system])).toEqual([
      ['name', 'text', false, false],
      ['email_addresses', 'text', false, false],
      ['phone_numbers', 'text', false, false],
      ['job_title', 'text', false, false],
      ['company', 'record', false, false],
      ['description', 'text', false, false],
      ['linkedin', 'url', false, false],
      ['deals', 'record', false, false],
      ['created_at', 'date', true, false],
      ['last_interaction', 'date', true, true],
      ['next_meeting', 'date', true, true],
      ['interactions_30d', 'number', true, true],
      ['interactions_90d', 'number', true, true],
      ['strength', 'text', true, true],
      ['knows_best', 'text', true, true],
    ])
    expect(kit.find((a) => a.id === 'company')!.config).toEqual({ object: 'companies', multiple: false })
    const stage = kitAttribute(attr(deals, 'stage'), WORDS)
    expect(stage).toMatchObject({ type: 'status', config: { stages: [{ title: 'Lead', color: 'grey' }, { title: 'In progress', color: 'blue' }, { title: 'Won', color: 'green' }, { title: 'Lost', color: 'pink' }] } })
    expect(kitAttribute(attr(deals, 'value'), WORDS)).toMatchObject({ type: 'currency', config: { currency: 'EUR' } })
    expect(kitAttribute(attr(deals, 'owner'), WORDS)).toMatchObject({ type: 'member', config: { multiple: false } })
    expect(kitAttribute(attr(deals, 'associated_people'), WORDS)).toMatchObject({ type: 'record', config: { object: 'people', multiple: true } })
  })

  it('archived options read as archived; archived attributes are hidden; colours become the kit’s tones', async () => {
    const stage = attr(deals, 'stage')
    await crm.run('crm.attribute_update', ADA, { attributeId: stage.id, options: { archive: [stage.options[3]!.id] } })
    const after = (await crm.run<AttributesWire>('crm.attributes_list', ADA, { object: 'deals', includeArchived: true })).attributes
    const kit = kitAttribute(attr(after, 'stage'), WORDS)
    expect(kit.type === 'status' && kit.config.stages.map((s) => s.title)).toEqual(['Lead', 'In progress', 'Won', 'Lost (archived)'])
    await crm.run('crm.attribute_archive', ADA, { attributeId: attr(after, 'close_date').id, archived: true })
    const hidden = (await crm.run<AttributesWire>('crm.attributes_list', ADA, { object: 'deals', includeArchived: true })).attributes
    expect(kitAttributes(hidden, WORDS).map((a) => a.id)).not.toContain('close_date')
    expect([toneOf('gray'), toneOf('teal'), toneOf(null), toneOf('magenta')]).toEqual(['grey', 'teal', 'grey', 'grey'])
  })
})

describe('rows and values', () => {
  it('a query row becomes the kit’s row: values by slug, several addresses as one text, relations and members as refs', async () => {
    const made = await crm.run<{ record: { id: string } }>('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada Lovelace', email_addresses: ['ada@acme.com', 'ada@home.org'], job_title: 'CEO' } })
    const deal = await crm.run<{ record: { id: string } }>('crm.record_create', ANNA, { object: 'deals', values: { name: 'Big', stage: 'Won', owner: 'ben', value: 1200.5, associated_people: [made.record.id] } })
    const q = await crm.run<QueryWire>('crm.records_query', ANNA, { object: 'people' })
    const { row, recordId, entryId } = kitRow(q.rows[0]!, people, MAP)
    expect([row.id, recordId, entryId, row.title]).toEqual([made.record.id, made.record.id, null, 'Ada Lovelace'])
    expect(row.values.email_addresses).toBe('ada@acme.com, ada@home.org')
    expect(row.values.company).toEqual([{ id: expect.any(String), title: 'acme.com' }])
    expect(row.values.deals).toEqual([{ id: deal.record.id, title: 'Big' }])
    expect(row.values.strength).toBe('No interactions yet')
    expect(row.values.knows_best).toBeNull()
    const d = await crm.run<QueryWire>('crm.records_query', ANNA, { object: 'deals' })
    const dealRow = kitRow(d.rows[0]!, deals, MAP).row
    const won = attr(deals, 'stage').options.find((o) => o.title === 'Won')!.id
    expect([dealRow.values.stage, dealRow.values.value, dealRow.values.owner]).toEqual([won, 1200.5, [{ id: 'ben', title: 'Ben' }]])
  })

  it('in a list a row is the entry: its id is the entry’s, list attributes come from the entry', async () => {
    const p = await crm.run<{ record: { id: string } }>('crm.record_create', ANNA, { object: 'people', values: { name: 'Grace' } })
    const list = await crm.run<{ list: { id: string } }>('crm.list_create', ANNA, { title: 'Hiring', object: 'people', stages: ['Intro', 'Offer'] })
    const e = await crm.run<{ entry: { id: string } }>('crm.list_entry_add', ANNA, { listId: list.list.id, recordId: p.record.id, values: { stage: 'Offer' } })
    const attrs = (await crm.run<AttributesWire>('crm.attributes_list', ANNA, { list: list.list.id })).attributes
    const q = await crm.run<QueryWire>('crm.records_query', ANNA, { list: list.list.id })
    const r = kitRow(q.rows[0]!, attrs, MAP)
    expect([r.row.id, r.recordId, r.entryId]).toEqual([e.entry.id, p.record.id, e.entry.id])
    expect(r.row.values.stage).toBe(attr(attrs, 'stage').options.find((o) => o.title === 'Offer')!.id)
  })

  it('the pipeline stage is a column of coloured labels once there is a pipeline; a saved view keeps it until then', async () => {
    const view = (await crm.run<{ views: ViewWire[] }>('crm.views_list', ANNA, { object: 'people' })).views[0]!
    expect(view.columns[1]).toEqual({ attribute: 'in_pipelines', width: null })
    // No pipeline yet: the column is not shown, and saving the view does not lose it.
    const before = fromCrmView(view, people, look).view
    expect(before.columns.map((c) => c.attribute)).not.toContain('in_pipelines')
    expect(toCrmView(before, people, null, view.columns).columns.slice(0, 2)).toEqual([{ attribute: 'name', width: null }, { attribute: 'in_pipelines', width: null }])

    const p = await crm.run<{ record: { id: string } }>('crm.record_create', ANNA, { object: 'people', values: { name: 'Grace' } })
    const list = await crm.run<{ list: { id: string } }>('crm.list_create', ANNA, { title: 'Hiring', object: 'people', stages: ['Intro', 'Offer'] })
    await crm.run('crm.list_entry_add', ANNA, { listId: list.list.id, recordId: p.record.id, values: { stage: 'Offer' } })
    const attrs = (await crm.run<AttributesWire>('crm.attributes_list', ANNA, { object: 'people' })).attributes
    const kit = kitAttribute(attr(attrs, 'in_pipelines'), WORDS)
    expect(kit).toMatchObject({ type: 'select', readonly: true, system: true, config: { multiple: true, options: [{ title: 'Intro', color: 'blue' }, { title: 'Offer', color: 'purple' }] } })
    const q = await crm.run<QueryWire>('crm.records_query', ANNA, savedQueryInput({ kind: 'object', object: 'people' }, view))
    expect(kitRow(q.rows[0]!, attrs, MAP).row.values.in_pipelines).toEqual([attr(attrs, 'in_pipelines').options[1]!.id])
    // Hidden by the person: gone from the saved view too.
    const shown = fromCrmView(view, attrs, look).view
    expect(shown.columns[0]).toEqual({ attribute: 'in_pipelines' })
    expect(toCrmView({ ...shown, columns: shown.columns.slice(1) }, attrs, null, view.columns).columns.map((c) => c.attribute)).not.toContain('in_pipelines')
  })

  it('a deal’s status is one read-only coloured label with its text, from the standard table and board; a fine deal has none', async () => {
    const stage = attr(deals, 'attention')
    expect(kitAttribute(stage, WORDS)).toMatchObject({ title: 'Status', type: 'select', readonly: true, system: true, config: { multiple: false, options: [{ id: 'overdue', title: 'Overdue', color: 'red' }, { id: 'due_today', title: 'Due today', color: 'orange' }, { id: 'no_next_step', title: 'No next step', color: 'yellow' }] } })
    await crm.run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Fine', stage: 'Lead', next_step: 'Call', next_step_on: '2027-01-05' } })
    await crm.run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Late', stage: 'Lead', next_step: 'Call', next_step_on: '2026-12-01' } })
    for (const view of (await crm.run<{ views: ViewWire[] }>('crm.views_list', ANNA, { object: 'deals' })).views) {
      const q = await crm.run<QueryWire>('crm.records_query', ANNA, savedQueryInput({ kind: 'object', object: 'deals' }, view))
      expect(Object.fromEntries(q.rows.map((r) => [r.record.displayName, kitRow(r, deals, MAP).row.values.attention]))).toEqual({ Fine: [], Late: ['overdue'] })
    }
    expect(() => toCrmValue(stage, ['overdue'])).toThrow(/not written by hand/)
  })

  it('the strength shows its band with the observable facts next to it, never a bare adjective', async () => {
    await crm.run('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada', email_addresses: 'ada@acme.com' } })
    const mail = (id: string, at: Date, direction: 'inbound' | 'outbound') => ({
      sourceKind: 'mail' as const,
      sourceId: id,
      occurredAt: at,
      direction,
      memberUserId: 'anna',
      via: 'anna@us.de',
      exchangeId: id,
      participants: [{ address: 'ada@acme.com', role: direction === 'inbound' ? ('from' as const) : ('to' as const) }],
    })
    await crm.ledger.report('email', [mail('m1', daysAgo(3), 'inbound'), mail('m2', daysAgo(5), 'outbound'), mail('m3', daysAgo(20), 'outbound')])
    const q = await crm.run<QueryWire>('crm.records_query', ANNA, { object: 'people', attributes: answeredSlugs({ kind: 'table', columns: [{ attribute: 'strength' }, { attribute: 'knows_best' }], groupBy: null, sumAttribute: null }) })
    const row = kitRow(q.rows[0]!, people, MAP).row
    expect(row.values.strength).toMatch(/^(Weak|Good|Strong|Very strong) · 3 touches in 90 days, last 3 days ago$/)
    expect(row.values.knows_best).toBe('Anna · 3')
    expect(strengthText({ band: 'weak' }, 1, daysAgo(1).toISOString(), MAP)).toBe('Weak · 1 touch in 90 days, last yesterday')
    expect(() => strengthText({ band: 'weak' }, null, daysAgo(1).toISOString(), MAP)).toThrow(/interactions_90d/)
    expect([agoText(daysAgo(0).toISOString(), NOW, 'en'), agoText(daysAgo(21).toISOString(), NOW, 'en'), agoText(daysAgo(90).toISOString(), NOW, 'de')]).toEqual(['today', '3 weeks ago', 'vor 3 Monaten'])
  })

  it('an edit becomes the value the tools take, and the tools accept it', async () => {
    const p = await crm.run<{ record: { id: string } }>('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada' } })
    expect(toCrmValue(attr(people, 'email_addresses'), 'a@acme.com, b@acme.com; c@acme.com')).toEqual(['a@acme.com', 'b@acme.com', 'c@acme.com'])
    expect(toCrmValue(attr(people, 'email_addresses'), '  ')).toBeNull()
    expect(toCrmValue(attr(people, 'job_title'), '')).toBeNull()
    expect(toCrmValue(attr(deals, 'owner'), [{ id: 'ben', title: 'Ben' }])).toBe('ben')
    expect(toCrmValue(attr(deals, 'owner'), [])).toBeNull()
    expect(toCrmValue(attr(deals, 'associated_people'), [{ id: p.record.id, title: 'Ada' }])).toEqual([p.record.id])
    expect(toCrmValue(attr(deals, 'value'), null)).toBeNull()
    expect(toCrmValue(attr(deals, 'close_date'), '2027-01-31')).toBe('2027-01-31')
    expect(() => toCrmValue(attr(people, 'strength'), 'x')).toThrow(/not written by hand/)
    const out = await crm.run<{ record: { values: Record<string, Array<{ value: unknown }>> } }>('crm.record_update', ANNA, {
      recordId: p.record.id,
      values: { email_addresses: toCrmValue(attr(people, 'email_addresses'), 'ada@acme.com, ada@home.org'), job_title: toCrmValue(attr(people, 'job_title'), 'CTO') },
    })
    expect(out.record.values.email_addresses!.map((v) => v.value)).toEqual(['ada@acme.com', 'ada@home.org'])
    expect(splitList('a, b;\nc,,')).toEqual(['a', 'b', 'c'])
  })
})

describe('filters', () => {
  const clauses = (): FilterClause[] => {
    const won = attr(deals, 'stage').options.find((o) => o.title === 'Won')!.id
    return [
      { attribute: 'name', operator: 'contains', value: 'big' },
      { attribute: 'name', operator: 'not_contains', value: 'test' },
      { attribute: 'value', operator: 'gte', value: 1000 },
      { attribute: 'value', operator: 'neq', value: 5 },
      { attribute: 'stage', operator: 'is_any_of', value: [won] },
      { attribute: 'stage', operator: 'is_none_of', value: [won] },
      { attribute: 'owner', operator: 'is_any_of', value: [{ id: 'anna', title: 'Anna' }] },
      { attribute: 'close_date', operator: 'before', value: '2027-01-01' },
      { attribute: 'close_date', operator: 'is_empty', value: null },
      { attribute: 'created_at', operator: 'on', value: '2026-12-15' },
      { attribute: 'created_at', operator: 'after', value: '2026-12-01' },
    ]
  }

  it('the kit’s clauses become one Attio-style filter; unfinished clauses filter nothing yet', () => {
    const f = toCrmFilter([...clauses(), { attribute: 'name', operator: 'is', value: '  ' }], deals)
    const won = attr(deals, 'stage').options.find((o) => o.title === 'Won')!.id
    expect(f).toEqual({
      $and: [
        { name: { $contains: 'big' } },
        { $not: { name: { $contains: 'test' } } },
        { value: { $gte: 1000 } },
        { $not: { value: { $eq: 5 } } },
        { stage: { $in: [won] } },
        { $not: { stage: { $in: [won] } } },
        { owner: { $in: ['anna'] } },
        { close_date: { $lt: '2027-01-01' } },
        { close_date: { $not_empty: false } },
        { created_at: { $gte: '2026-12-15', $lt: '2026-12-16' } },
        { created_at: { $gte: '2026-12-02' } },
      ],
    })
    expect(toCrmFilter([], deals)).toBeNull()
    expect(clauseReady({ attribute: 'name', operator: 'is_empty', value: null })).toBe(true)
    expect(clauseReady({ attribute: 'stage', operator: 'is_any_of', value: [] })).toBe(false)
  })

  it('the records query accepts every filter the mapper writes', async () => {
    await crm.run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Big one', stage: 'Lead', owner: 'anna', value: 2000 } })
    await crm.run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Big two', stage: 'Lead', owner: 'ben', value: 2000 } })
    const lead = attr(deals, 'stage').options.find((o) => o.title === 'Lead')!.id
    const f = toCrmFilter([...clauses().filter((c) => c.attribute !== 'stage' && c.attribute !== 'created_at' && c.operator !== 'before'), { attribute: 'stage', operator: 'is_any_of', value: [lead] }], deals)
    const q = await crm.run<QueryWire>('crm.records_query', ANNA, { object: 'deals', filter: f })
    expect(q.rows.map((r) => r.record.displayName)).toEqual(['Big one'])
    const all = await crm.run<QueryWire>('crm.records_query', ANNA, { object: 'deals', filter: toCrmFilter(clauses(), deals) })
    expect(all.total).toBe(0)
  })

  it('a saved filter comes back as the same clauses; what the filter bar cannot show stays aside, as written', () => {
    const back = fromCrmFilter(toCrmFilter(clauses(), deals), deals, look)
    expect(back.rest).toBeNull()
    expect(back.clauses).toEqual(clauses())
    const won = attr(deals, 'stage').options.find((o) => o.title === 'Won')!.id
    const mixed = fromCrmFilter({ stage: 'won', owner: '@me', $or: [{ value: { $gt: 1 } }, { name: 'x' }], name: { $ends_with: 'Ltd' } }, deals, look)
    expect(mixed.clauses).toEqual([{ attribute: 'stage', operator: 'is_any_of', value: [won] }])
    expect(mixed.rest).toEqual({ $and: [{ owner: '@me' }, { $or: [{ value: { $gt: 1 } }, { name: 'x' }] }, { name: { $ends_with: 'Ltd' } }] })
    expect(toCrmFilter(mixed.clauses, deals, mixed.rest)).toEqual({ $and: [mixed.rest, { stage: { $in: [won] } }] })
    expect(fromCrmFilter({ owner: { $in: ['ben', 'gone'] } }, deals, look).clauses[0]!.value).toEqual([
      { id: 'ben', title: 'Ben' },
      { id: 'gone', title: 'Former member' },
    ])
    expect(relationIdsIn({ $and: [{ associated_company: 'c1' }, { associated_people: { $in: ['p1', 'p2'] } }, { name: 'c9' }] }, deals)).toEqual(['c1', 'p1', 'p2'])
  })
})

describe('views', () => {
  it('a saved view becomes the kit’s (name column dropped: it is the title) and saves back the same', async () => {
    const views = (await crm.run<{ views: ViewWire[] }>('crm.views_list', ANNA, { object: 'deals' })).views
    const board = views.find((v) => v.kind === 'board')!
    const { view, rest } = fromCrmView(board, deals, look)
    expect(view).toEqual({ id: board.id, name: 'Deals by stage', kind: 'board', filters: [], sorts: [], groupBy: 'stage', columns: [{ attribute: 'attention' }, { attribute: 'value' }, { attribute: 'owner' }, { attribute: 'associated_company' }], sumAttribute: 'value', shared: true })
    expect(rest).toBeNull()
    const back = toCrmView(view, deals, rest)
    expect(back).toEqual({
      title: 'Deals by stage',
      kind: 'board',
      filter: null,
      sorts: [],
      groupBy: 'stage',
      columns: [{ attribute: 'name', width: null }, { attribute: 'attention', width: null }, { attribute: 'value', width: null }, { attribute: 'owner', width: null }, { attribute: 'associated_company', width: null }],
      sumAttribute: 'value',
      visibility: 'shared',
    })
    const saved = await crm.run<{ view: ViewWire }>('crm.view_create', ANNA, { object: 'deals', ...back, title: 'Copy' })
    expect(fromCrmView(saved.view, deals, look).view).toEqual({ ...view, id: saved.view.id, name: 'Copy' })
  })

  it('the query for a view: its target, filter, sorts, the slugs its rows need, a page of the table or the whole board', () => {
    const lead = attr(deals, 'stage').options.find((o) => o.title === 'Lead')!.id
    const table: ViewState = { name: 'T', kind: 'table', filters: [{ attribute: 'stage', operator: 'is_any_of', value: [lead] }], sorts: [{ attribute: 'value', direction: 'desc' }], groupBy: null, columns: [{ attribute: 'value', width: 120 }, { attribute: 'strength' }], shared: false }
    expect(queryInput({ kind: 'object', object: 'deals' }, table, deals, null, 50)).toEqual({
      object: 'deals',
      filter: { stage: { $in: [lead] } },
      sorts: [{ attribute: 'value', direction: 'desc' }],
      attributes: ['name', 'value', 'strength', 'interactions_90d', 'last_interaction'],
      limit: TABLE_PAGE,
      offset: 50,
    })
    const board: ViewState = { ...table, kind: 'board', groupBy: 'stage', sumAttribute: 'value', filters: [] }
    expect(queryInput({ kind: 'list', list: 'sales', object: 'deals' }, board, deals, { owner: '@me' }, 50)).toMatchObject({ list: 'sales', filter: { owner: '@me' }, limit: BOARD_LIMIT, offset: 0 })
    expect(exportInput({ kind: 'object', object: 'deals' }, table, deals, null)).toEqual({ object: 'deals', filter: { stage: { $in: [lead] } }, sorts: [{ attribute: 'value', direction: 'desc' }], attributes: ['name', 'value', 'strength'] })
  })

  it('the first load runs a saved view as stored; the records query takes it', async () => {
    const views = (await crm.run<{ views: ViewWire[] }>('crm.views_list', ANNA, { object: 'deals' })).views
    const board = views.find((v) => v.kind === 'board')!
    const input = savedQueryInput({ kind: 'object', object: 'deals' }, board)
    expect(input).toEqual({ object: 'deals', sorts: [], attributes: ['name', 'attention', 'value', 'owner', 'associated_company', 'stage'], limit: BOARD_LIMIT, offset: 0 })
    await crm.run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Big', stage: 'Lead', value: 5 } })
    const q = await crm.run<QueryWire>('crm.records_query', ANNA, input)
    expect(Object.keys(q.rows[0]!.record.values).sort()).toEqual(['associated_company', 'attention', 'name', 'owner', 'stage', 'value'])
    expect(savedQueryInput({ kind: 'list', list: 'x', object: 'deals' }, null)).toEqual({ list: 'x', limit: TABLE_PAGE, offset: 0 })
  })
})
