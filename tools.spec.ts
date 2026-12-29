import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { toolErrorCode, type ModulePrivacyView, type ToolContext, type ToolDescriptor } from 'eigen-sdk/official'
import { normalizeDomain } from 'eigen-sdk/official/hostname'
import { bindTestHost, bindTestReaderLocale, memoryInteractions, TestToolError } from 'eigen-sdk/official/test-kernel'
import { crmManifest } from './manifest'
import { InMemoryCrmStore } from './memory-store'
import { seedStandard } from './seed'
import { fakePorts, memoryAudience, type MemoryAudience } from './sync-fakes'
import { createCrmTools, slugify, type CrmDeps } from './tools'
import { CRM_READ_TOOLS, CRM_TOOL_NAMES, CRM_WRITE_TOOLS, type CrmEvent } from './types'

const NOW = new Date('2026-12-15T12:00:00.000Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000)

const ctx = (id: string, roles: string[] = ['member'], kind: ToolContext['principal']['kind'] = 'human'): ToolContext => ({ principal: { id, kind, roles, ...(kind === 'coworker' ? { agentId: 'agent-1' } : {}) }, requestId: 'r' })
const ANNA = ctx('anna')
const BEN = ctx('ben')
const ADA = ctx('ada', ['admin'])
const COWORKER = ctx('cw', ['member'], 'coworker')

/** Privacy mode on for anna: ben is hidden from her. */
function privacyFor(viewerId: string | null): ModulePrivacyView {
  const hidden = (id: string) => viewerId === 'anna' && id === 'ben'
  return {
    on: viewerId === 'anna',
    isHidden: hidden,
    presentPeople: (list) => list.filter((p) => !hidden(p.id)).map((p) => ({ ...p, email: null })),
    visiblePeople: (list) => list.filter((p) => !hidden(p.id)),
    displayName: (p) => (hidden(p.id) ? 'Hidden person' : (p.name ?? '')),
    maskNames: (names) => new Map([...names].map(([id, n]) => [id, hidden(id) ? 'Hidden person' : n])),
    imageOf: (id, image) => (hidden(id) ? null : image),
    maskPerson: (p) => (hidden(p.id) ? { ...p, name: 'Hidden person', image: null } : p),
  }
}

bindTestHost()

let store: InMemoryCrmStore
let emitted: Array<{ type: CrmEvent; payload: Record<string, unknown> }>
let plan: boolean
let now: Date
let zones: Record<string, string>
let ledger: ReturnType<typeof memoryInteractions>
let brainMerges: Array<[string, string, string]>
let tools: Map<string, ToolDescriptor>
let audience: MemoryAudience

beforeEach(async () => {
  store = new InMemoryCrmStore()
  await seedStandard(store, daysAgo(100))
  emitted = []
  plan = true
  now = NOW
  zones = {}
  ledger = memoryInteractions({ normalizeDomain })
  brainMerges = []
  const deps: CrmDeps = {
    now: () => now,
    store,
    emit: async (type, payload) => void emitted.push({ type, payload }),
    planIncludes: async () => plan,
    assertPlan: async () => {
      if (!plan) throw new TestToolError('plan_limit', 'Your plan does not include the CRM.', { limit: 'crm' })
    },
    people: {
      members: async () => [
        { id: 'anna', name: 'Anna' },
        { id: 'ben', name: 'Ben' },
        { id: 'ada', name: 'Ada' },
        { id: 'cw', name: 'Scout' },
      ],
      formerNames: async () => new Map([['gone', 'Former member']]),
      groups: async () => [{ id: 'g-sales', name: 'Sales', memberIds: ['ben'] }],
      privacy: async (viewerId) => privacyFor(viewerId),
    },
    zoneOf: async (id) => zones[id] ?? 'Europe/Berlin',
    summaryOf: (keys, now) => ledger.summaryOf(keys, now),
    mergeBrainEntities: async (call, fromId, intoId) => void brainMerges.push([call.principal.id, fromId, intoId]),
    sync: fakePorts(null, (audience = memoryAudience(() => NOW))),
  }
  tools = new Map(createCrmTools(async () => deps).map((t) => [t.name, t]))
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (name: string, c: ToolContext, input: unknown) => tools.get(name)!.handler(c, input) as Promise<any>
const refused = async (p: Promise<unknown>, code: string, message?: RegExp) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err, 'expected a refusal').not.toBeNull()
  expect(toolErrorCode(err)).toBe(code)
  if (message) expect((err as Error).message).toMatch(message)
}
const types = () => emitted.map((e) => e.type)

describe('the tool set', () => {
  it('every tool is named in the manifest, reads are reads, every write is approval-gated with an activity sentence and a summary agents can use', () => {
    expect([...tools.keys()].sort()).toEqual([...CRM_TOOL_NAMES].sort())
    expect(crmManifest.tools.sort()).toEqual([...CRM_TOOL_NAMES].sort())
    expect(crmManifest.approvalGated!.sort()).toEqual([...CRM_WRITE_TOOLS].sort())
    for (const t of tools.values()) {
      expect(t.module).toBe('crm')
      expect(t.summary.length).toBeGreaterThan(40)
      expect(t.permission.roles).toEqual(['admin', 'member', 'agent'])
      if ((CRM_READ_TOOLS as readonly string[]).includes(t.name)) expect(t.auditClass).toBe('read')
      else {
        expect(t.auditClass).toBe('mutate')
        expect(t.approvalRisk).toBeDefined()
        expect(t.activity!({}, {})).toMatch(/^[A-Z]\w+ /)
      }
    }
    expect(tools.get('crm.record_delete')!.approvalRisk).toBe('destructive')
    expect(slugify('Lead source (2027)')).toBe('lead_source_2027')
    expect(slugify('Über Größe')).toBe('uber_gro_e')
    expect(slugify('2nd round')).toBe('a_2nd_round')
  })
})

describe('the plan gate', () => {
  it('without the CRM in the plan: every write refuses with plan_limit; reads refuse while there is no CRM data', async () => {
    plan = false
    await refused(run('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada' } }), 'plan_limit')
    await refused(run('crm.list_create', ANNA, { title: 'Sales', object: 'deals' }), 'plan_limit')
    await refused(run('crm.objects_list', ANNA, {}), 'plan_limit')
    await refused(run('crm.export_csv', ANNA, { object: 'people' }), 'plan_limit')
  })

  it('after a downgrade nothing is deleted: reads and the export keep working, writes refuse', async () => {
    const made = await run('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada', email_addresses: 'ada@acme.com' } })
    plan = false
    expect((await run('crm.record_get', ANNA, { recordId: made.record.id })).record.displayName).toBe('Ada')
    expect((await run('crm.export_csv', ANNA, { object: 'people', attributes: ['name'] })).rows).toBe(1)
    await refused(run('crm.record_update', ANNA, { recordId: made.record.id, values: { name: 'Ada L.' } }), 'plan_limit')
  })
})

describe('records', () => {
  it('a person with an address at a company domain gets that company (found or created by the system); events for both', async () => {
    const r = await run('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada Lovelace', email_addresses: ['Ada@Acme.com', 'ada@gmail.com'], job_title: 'CEO' } })
    expect(r.created).toBe(true)
    expect(r.record.values.email_addresses.map((v: { value: string }) => v.value)).toEqual(['ada@acme.com', 'ada@gmail.com'])
    expect(r.record.values.name[0]).toMatchObject({ value: 'Ada Lovelace', setBy: { kind: 'member', id: 'anna', name: 'Anna' }, setAt: NOW.toISOString() })
    const got = await run('crm.record_get', ANNA, { recordId: r.record.id })
    const company = got.record.values.company[0]
    expect(company).toMatchObject({ value: { object: 'companies', displayName: 'acme.com' }, setBy: { kind: 'system', id: null } })
    expect(types()).toEqual(['crm.record_created', 'crm.record_created'])
    expect(emitted[1]!.payload).toMatchObject({ object: 'companies', reason: 'domain_of_person', personId: r.record.id })

    const bob = await run('crm.record_create', ANNA, { object: 'people', values: { name: 'Bob', email_addresses: 'bob@acme.com' } })
    expect((await run('crm.record_get', ANNA, { recordId: bob.record.id })).record.values.company[0].value.recordId).toBe(company.value.recordId)
    const acme = await run('crm.record_get', ANNA, { recordId: company.value.recordId })
    expect(acme.record.values.team.map((v: { value: { displayName: string } }) => v.value.displayName).sort()).toEqual(['Ada Lovelace', 'Bob'])
  })

  it('matchOn finds and updates instead of creating; several-value attributes are added to; a taken unique value is a conflict', async () => {
    const first = await run('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada', email_addresses: 'ada@acme.com' } })
    const again = await run('crm.record_create', ANNA, { object: 'people', matchOn: 'email_addresses', values: { email_addresses: ['ada@acme.com', 'ada@home.org'], job_title: 'CTO' } })
    expect(again).toMatchObject({ created: false, record: { id: first.record.id } })
    expect(again.record.values.email_addresses).toHaveLength(2)
    await refused(run('crm.record_create', ANNA, { object: 'people', values: { email_addresses: 'ada@home.org' } }), 'data_conflict', /belongs to another record/)
    await refused(run('crm.record_create', ANNA, { object: 'people', matchOn: 'name', values: { name: 'x' } }), 'invalid_input', /unique attribute/)
    expect((await run('crm.objects_list', ANNA, {})).objects.find((o: { slug: string }) => o.slug === 'people').recordCount).toBe(1)
  })

  it('refuses what does not fit: missing required values, unknown or computed slugs, wrong types, non-members', async () => {
    await refused(run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Big' } }), 'invalid_input', /Deal stage \(stage\)/)
    await refused(run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Big', stage: 'Lead', nope: 1 } }), 'invalid_input', /No attribute "nope"/)
    await refused(run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Big', stage: 'Lead', strength: 5 } }), 'invalid_input', /computed/)
    await refused(run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Big', stage: 'Lead', value: '10k' } }), 'invalid_input', /amount/)
    await refused(run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Big', stage: 'Lead', owner: 'stranger' } }), 'invalid_input', /not a member/)
    await refused(run('crm.record_create', ANNA, { object: 'companies', values: { domains: 'gmail.com' } }), 'invalid_input', /free-mail/)
    await refused(run('crm.record_create', ANNA, { object: 'nope', values: {} }), 'data_not_found')
    expect((await run('crm.objects_list', ANNA, {})).objects.every((o: { recordCount: number }) => o.recordCount === 0)).toBe(true)
  })

  it('a member’s value wins: an AI co-worker’s write keeps it and says so; events name only what changed', async () => {
    const r = await run('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada', job_title: 'CEO' } })
    emitted = []
    const ai = await run('crm.record_update', COWORKER, { recordId: r.record.id, values: { job_title: 'CTO', description: 'Met at the fair' } })
    expect(ai.kept).toEqual(['job_title'])
    expect(ai.record.values.job_title[0]).toMatchObject({ value: 'CEO', setBy: { kind: 'member' } })
    expect(ai.record.values.description[0]).toMatchObject({ value: 'Met at the fair', setBy: { kind: 'ai', id: 'cw', name: 'Scout' } })
    expect(emitted).toEqual([{ type: 'crm.record_updated', payload: { recordId: r.record.id, object: 'people', attributes: ['description'], by: { kind: 'ai', id: 'cw' } } }])
    const history = await run('crm.record_value_history', ANNA, { recordId: r.record.id, attribute: 'job_title' })
    expect(history.values).toEqual([{ value: 'CEO', setBy: { kind: 'member', id: 'anna', name: 'Anna' }, setAt: NOW.toISOString(), until: null }])
  })

  it('a deal’s stage move emits crm.stage_changed with both stages; creating with a stage emits it from none', async () => {
    const d = await run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Big', stage: 'Lead', value: 1200, owner: 'ben' } })
    expect(d.record.values.value[0].value).toEqual({ amount: 1200, currency: 'EUR' })
    expect(types()).toEqual(['crm.record_created', 'crm.stage_changed'])
    expect(emitted[1]!.payload).toMatchObject({ attribute: 'stage', from: null, to: { title: 'Lead' }, listId: null })
    emitted = []
    await run('crm.record_update', ANNA, { recordId: d.record.id, values: { stage: 'won' } })
    expect(types()).toEqual(['crm.record_updated', 'crm.stage_changed'])
    expect(emitted[1]!.payload).toMatchObject({ recordId: d.record.id, object: 'deals', attribute: 'stage', from: { title: 'Lead' }, to: { title: 'Won' } })
  })

  it('member names follow privacy mode for the viewer: a hidden colleague reads "Hidden person"', async () => {
    const d = await run('crm.record_create', ADA, { object: 'deals', values: { name: 'Big', stage: 'Lead', owner: 'ben' } })
    expect((await run('crm.record_get', ADA, { recordId: d.record.id })).record.values.owner[0].value).toEqual({ memberId: 'ben', name: 'Ben' })
    expect((await run('crm.record_get', ANNA, { recordId: d.record.id })).record.values.owner[0].value).toEqual({ memberId: 'ben', name: 'Hidden person' })
  })

  it('search finds by name, address or domain', async () => {
    const p = await run('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada Lovelace', email_addresses: 'ada@analytical.org' } })
    const hits = (await run('crm.records_search', ANNA, { query: 'analytical' })).results
    // Both made in one call (the company from her domain): same creation time, so compare as a set.
    expect(hits.map((h: { recordId: string; object: string }) => [h.object, h.recordId === p.record.id]).sort()).toEqual([['companies', false], ['people', true]])
    expect((await run('crm.records_search', ANNA, { query: 'LOVELACE', objects: ['people'] })).results[0]).toMatchObject({ recordId: p.record.id, displayName: 'Ada Lovelace', matched: { attribute: 'name' } })
  })

  it('merge: the kept record takes the other’s addresses and empty fields; different brain entities need an admin, who merges them too', async () => {
    const keep = await run('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada', email_addresses: 'ada@acme.com' } })
    const gone = await run('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada L.', email_addresses: 'ada@home.org', job_title: 'CEO' } })
    await run('crm.note_add', ANNA, { recordId: gone.record.id, body: 'Met in Berlin' })
    await store.setAnchor(keep.record.id, { brainEntityId: 'e1', checkedAt: NOW, error: null })
    await store.setAnchor(gone.record.id, { brainEntityId: 'e2', checkedAt: NOW, error: null })
    await refused(run('crm.record_merge', ANNA, { keepId: keep.record.id, mergeId: gone.record.id }), 'permission_denied', /admin/)
    const merged = await run('crm.record_merge', ADA, { keepId: keep.record.id, mergeId: gone.record.id })
    expect(brainMerges).toEqual([['ada', 'e2', 'e1']])
    expect(merged.record.values.name.map((v: { value: string }) => v.value)).toEqual(['Ada'])
    expect(merged.record.values.job_title[0].value).toBe('CEO')
    expect(merged.record.values.email_addresses.map((v: { value: string }) => v.value).sort()).toEqual(['ada@acme.com', 'ada@home.org'])
    expect((await run('crm.notes_list', ANNA, { recordId: keep.record.id })).notes).toHaveLength(1)
    await refused(run('crm.record_get', ANNA, { recordId: gone.record.id }), 'data_not_found')
    expect((await store.record(keep.record.id))!.anchorCheckedAt).toBeNull()
  })

  it('delete takes the record for good', async () => {
    const r = await run('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada' } })
    expect(await run('crm.record_delete', ANNA, { recordId: r.record.id })).toEqual({ deleted: true, recordId: r.record.id })
    await refused(run('crm.record_delete', ANNA, { recordId: r.record.id }), 'data_not_found')
  })
})

describe('the computed attributes from the interaction ledger', () => {
  it('last interaction, next meeting, 30/90-day touches, strength and who knows them best (names as the viewer may see them)', async () => {
    const p = await run('crm.record_create', ADA, { object: 'people', values: { name: 'Ada', email_addresses: 'ada@acme.com' } })
    const mail = (id: string, at: Date, direction: 'inbound' | 'outbound', member: string) => ({
      sourceKind: 'mail' as const,
      sourceId: id,
      occurredAt: at,
      direction,
      memberUserId: member,
      via: `${member}@us.de`,
      exchangeId: id,
      participants: [{ address: 'ada@acme.com', role: direction === 'inbound' ? ('from' as const) : ('to' as const) }],
    })
    await ledger.report('email', [mail('m1', daysAgo(2), 'inbound', 'anna'), mail('m2', daysAgo(10), 'outbound', 'ben')])
    await ledger.report('calendar', {
      sourceKind: 'meeting',
      sourceId: 'ev1',
      occurredAt: daysAgo(40),
      direction: 'meeting',
      memberUserId: 'ben',
      via: null,
      exchangeId: 'uid-1',
      participants: [{ address: 'ada@acme.com', role: 'guest' }],
    })
    await ledger.report('calendar', { sourceKind: 'meeting', sourceId: 'ev2', occurredAt: new Date(NOW.getTime() + 86_400_000), direction: 'meeting', memberUserId: 'anna', via: null, exchangeId: 'uid-2', participants: [{ address: 'ada@acme.com', role: 'guest' }] })

    const page = await run('crm.records_query', ADA, { object: 'people', attributes: ['name', 'last_interaction', 'next_meeting', 'interactions_30d', 'interactions_90d', 'strength', 'knows_best'] })
    const v = page.rows[0].record.values
    expect(Object.keys(v).sort()).toEqual(['interactions_30d', 'interactions_90d', 'knows_best', 'last_interaction', 'name', 'next_meeting', 'strength'])
    expect(v.last_interaction[0].value).toBe(daysAgo(2).toISOString())
    expect(v.next_meeting[0].value).toBe(new Date(NOW.getTime() + 86_400_000).toISOString())
    expect([v.interactions_30d[0].value, v.interactions_90d[0].value]).toEqual([2, 3])
    expect(v.strength[0].value).toEqual({ score: 68, band: 'strong' })
    expect(v.knows_best[0].value.map((k: { memberId: string; name: string; count: number }) => [k.memberId, k.name, k.count])).toEqual([['ben', 'Ben', 2], ['anna', 'Anna', 1]])
    expect(v.strength[0].setBy).toEqual({ kind: 'system', id: null, name: null })

    const asAnna = await run('crm.record_get', ANNA, { recordId: p.record.id })
    expect(asAnna.record.values.knows_best[0].value[0].name).toBe('Hidden person')

    // A company's touches are its team's: Ada is on Acme's team (linked from her domain).
    const acmeId = asAnna.record.values.company[0].value.recordId
    const acme = await run('crm.record_get', ANNA, { recordId: acmeId })
    expect(acme.record.values.interactions_90d[0].value).toBe(3)
    // Deals have no ledger attributes; the ledger is not asked when no computed ledger column is.
    const deals = await run('crm.attributes_list', ANNA, { object: 'deals' })
    expect(deals.attributes.filter((a: { computed: boolean }) => a.computed).map((a: { slug: string }) => a.slug)).toEqual(['created_at', 'attention'])
  })
})

describe('lists and pipelines', () => {
  it('a pipeline list: stage list attribute, table and board views; entries emit list_entry_added and stage_changed; board counts per stage', async () => {
    const created = await run('crm.list_create', ANNA, { title: 'Fundraising', object: 'companies', stages: ['Intro', 'Pitch', 'Term sheet'] })
    expect(created.list).toMatchObject({ slug: 'fundraising', object: 'companies', visibility: 'team', canManage: true })
    const attrs = await run('crm.attributes_list', ANNA, { list: 'fundraising' })
    const stage = attrs.attributes.find((a: { slug: string }) => a.slug === 'stage')
    expect(stage).toMatchObject({ on: 'entry', type: 'status', options: [{ title: 'Intro' }, { title: 'Pitch' }, { title: 'Term sheet' }] })
    expect(attrs.attributes.find((a: { slug: string }) => a.slug === 'domains')).toMatchObject({ on: 'record' })
    const views = await run('crm.views_list', ANNA, { list: 'fundraising' })
    expect(views.views.map((v: { title: string; kind: string; groupBy: string | null }) => [v.title, v.kind, v.groupBy])).toEqual([['Table', 'table', null], ['Board', 'board', 'stage']])

    const acme = await run('crm.record_create', ANNA, { object: 'companies', values: { name: 'Acme', domains: 'acme.com' } })
    const beta = await run('crm.record_create', ANNA, { object: 'companies', values: { name: 'Beta' } })
    emitted = []
    const e1 = await run('crm.list_entry_add', ANNA, { listId: created.list.id, recordId: acme.record.id, values: { stage: 'Intro' } })
    await run('crm.list_entry_add', ANNA, { listId: 'fundraising', recordId: beta.record.id })
    expect(types()).toEqual(['crm.list_entry_added', 'crm.stage_changed', 'crm.list_entry_added'])
    expect(emitted[1]!.payload).toMatchObject({ list: 'fundraising', entryId: e1.entry.id, recordId: acme.record.id, attribute: 'stage', from: null, to: { title: 'Intro' } })
    await refused(run('crm.list_entry_add', ANNA, { listId: 'fundraising', recordId: acme.record.id }), 'data_conflict')
    emitted = []
    await run('crm.list_entry_update', ANNA, { entryId: e1.entry.id, values: { stage: 'Term sheet' } })
    expect(emitted.map((e) => [e.type, (e.payload.to as { title: string }).title])).toEqual([['crm.stage_changed', 'Term sheet']])

    const board = await run('crm.records_query', ANNA, { list: 'fundraising', groupBy: 'stage', sorts: [{ attribute: 'stage', direction: 'asc' }] })
    expect(board.total).toBe(2)
    expect(board.groups.map((g: { title: string | null; count: number }) => [g.title, g.count])).toEqual([['Intro', 0], ['Pitch', 0], ['Term sheet', 1], [null, 1]])
    expect(board.rows[0].entry.values.stage[0].value.title).toBe('Term sheet')
    const got = await run('crm.record_get', ANNA, { recordId: acme.record.id })
    expect(got.lists).toEqual([{ list: { id: created.list.id, slug: 'fundraising', title: 'Fundraising' }, entry: expect.objectContaining({ id: e1.entry.id }) }])
  })

  it('stages get colours of their own (never red, orange or yellow), chosen ones stay, and every colour can be changed', async () => {
    const colours = (a: { options: Array<{ title: string; color: string | null }> }) => a.options.map((o) => [o.title, o.color])
    await run('crm.list_create', ANNA, { title: 'Sales', object: 'people', stages: ['Intro', { title: 'Stuck', color: 'red' }, { title: 'Offer' }] })
    const stage = (await run('crm.attributes_list', ANNA, { list: 'sales' })).attributes.find((a: { slug: string }) => a.slug === 'stage')
    expect(colours(stage)).toEqual([['Intro', 'blue'], ['Stuck', 'red'], ['Offer', 'purple']])
    const upd = await run('crm.attribute_update', ANNA, { attributeId: stage.id, options: { add: [{ title: 'Won' }], update: [{ id: stage.options[0].id, color: 'green' }] } })
    expect(colours(upd.attribute)).toEqual([['Intro', 'green'], ['Stuck', 'red'], ['Offer', 'purple'], ['Won', 'teal']])
    // The input stays as published (core-api): any name up to 30 characters, one the kit does not know is shown neutral.
    const other = await run('crm.attribute_update', ANNA, { attributeId: stage.id, options: { update: [{ id: stage.options[0].id, color: 'turquoise' }] } })
    expect(colours(other.attribute)[0]).toEqual(['Intro', 'turquoise'])
    await expect(run('crm.attribute_update', ANNA, { attributeId: stage.id, options: { update: [{ id: stage.options[0].id, color: 'x'.repeat(31) }] } })).rejects.toThrow(/color/)
    const source = await run('crm.attribute_create', ANNA, { list: 'sales', title: 'Source', type: 'select', options: [{ title: 'Fair' }] })
    expect(colours(source.attribute)).toEqual([['Fair', null]])
    const deals = await run('crm.attributes_list', ANNA, { object: 'deals' })
    expect(deals.attributes.find((a: { slug: string }) => a.slug === 'stage').options.map((o: { color: string }) => o.color)).toEqual(['gray', 'blue', 'green', 'pink'])
  })

  it('in_pipelines: the stage in every pipeline the viewer sees, on the plain list, the record and the export', async () => {
    const p = await run('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada' } })
    const other = await run('crm.record_create', ANNA, { object: 'people', values: { name: 'Zoe' } })
    const slugs = async (c: ToolContext) => (await run('crm.attributes_list', c, { object: 'people' })).attributes.map((a: { slug: string }) => a.slug)
    expect(await slugs(ANNA)).not.toContain('in_pipelines')
    await run('crm.list_create', ANNA, { title: 'Newsletter', object: 'people' })
    expect(await slugs(ANNA)).not.toContain('in_pipelines')

    await run('crm.list_create', ANNA, { title: 'Sales', object: 'people', stages: ['Intro', 'Offer'] })
    await run('crm.list_create', ANNA, { title: 'Hiring', object: 'people', stages: ['Call', 'Trial'], visibility: 'private' })
    await run('crm.list_entry_add', ANNA, { listId: 'sales', recordId: p.record.id, values: { stage: 'Offer' } })
    await run('crm.list_entry_add', ANNA, { listId: 'hiring', recordId: p.record.id, values: { stage: 'Call' } })
    await run('crm.list_entry_add', ANNA, { listId: 'sales', recordId: other.record.id })
    const column = async (c: ToolContext) => (await run('crm.attributes_list', c, { object: 'people' })).attributes.find((a: { slug: string }) => a.slug === 'in_pipelines')
    expect((await column(ANNA)).options.map((o: { title: string }) => o.title).sort()).toEqual(['Call · Hiring', 'Intro · Sales', 'Offer · Sales', 'Trial · Hiring'])
    // Ben does not see the private pipeline: neither its stages nor that Ada is in it.
    expect((await column(BEN)).options.map((o: { title: string }) => o.title)).toEqual(['Intro', 'Offer'])

    const read = async (c: ToolContext) => (await run('crm.records_query', c, { object: 'people', attributes: ['in_pipelines'], sorts: [{ attribute: 'name', direction: 'asc' }] })).rows.map((r: { record: { values: { in_pipelines: Array<{ value: Array<{ listTitle: string; stage: { title: string; color: string } | null }> }> } } }) => r.record.values.in_pipelines[0]!.value.map((x) => [x.listTitle, x.stage?.title ?? null]).sort())
    expect(await read(ANNA)).toEqual([[['Hiring', 'Call'], ['Sales', 'Offer']], [['Sales', null]]])
    expect(await read(BEN)).toEqual([[['Sales', 'Offer']], [['Sales', null]]])
    expect((await run('crm.record_get', BEN, { recordId: p.record.id })).record.values.in_pipelines[0].value).toMatchObject([{ list: 'sales', stage: { title: 'Offer', color: 'purple' } }])
    expect((await run('crm.export_csv', BEN, { object: 'people', attributes: ['name', 'in_pipelines'] })).csv).toContain('Sales: Offer')
    await refused(run('crm.records_query', ANNA, { object: 'people', filter: { in_pipelines: 'Offer' } }), 'invalid_input', /Query the list itself/)
  })

  it('attention: what a deal needs, from its next step and the caller’s day; none when fine or closed; shown everywhere, not filtered', async () => {
    const deal = (name: string, values: Record<string, unknown>) => run('crm.record_create', ANNA, { object: 'deals', values: { name, stage: 'Lead', ...values } })
    await deal('a late', { next_step: 'Call', next_step_on: '2026-12-14' })
    await deal('b today', { next_step: 'Call', next_step_on: '2026-12-15' })
    await deal('c fine', { next_step: 'Call', next_step_on: '2026-12-16' })
    const none = await deal('d none', {})
    const won = await deal('e won', { stage: 'Won', next_step_on: '2026-12-01' })
    const read = async (c: ToolContext) => (await run('crm.records_query', c, { object: 'deals', attributes: ['attention'], sorts: [{ attribute: 'name', direction: 'asc' }] })).rows.map((r: { record: { values: { attention: Array<{ value: { optionId: string } | null }> } } }) => r.record.values.attention[0]!.value?.optionId ?? null)
    expect(await read(ANNA)).toEqual(['overdue', 'due_today', null, 'no_next_step', null])
    expect((await run('crm.record_get', COWORKER, { recordId: none.record.id })).record.values.attention).toEqual([{ value: { optionId: 'no_next_step', title: 'No next step', color: 'yellow' }, setBy: { kind: 'system', id: null, name: null }, setAt: null }])
    // 23:30 UTC on the 15th is the 16th in Berlin, still the 15th in New York.
    now = new Date('2026-12-15T23:30:00.000Z')
    zones = { ben: 'America/New_York' }
    expect(await read(ANNA)).toEqual(['overdue', 'overdue', 'due_today', 'no_next_step', null])
    expect(await read(BEN)).toEqual(['overdue', 'due_today', null, 'no_next_step', null])

    const attrs = async (object: string) => (await run('crm.attributes_list', ANNA, { object })).attributes as Array<{ slug: string; title: string; computed: boolean; options: Array<{ id: string; title: string; color: string; closed: boolean }> }>
    expect((await attrs('deals')).find((a) => a.slug === 'attention')).toMatchObject({ title: 'Status', computed: true, filterOps: [], sortable: false, options: [{ id: 'overdue', title: 'Overdue', color: 'red' }, { id: 'due_today', title: 'Due today', color: 'orange' }, { id: 'no_next_step', title: 'No next step', color: 'yellow' }] })
    for (const o of ['people', 'companies']) expect((await attrs(o)).some((a) => a.slug === 'attention')).toBe(false)
    const views = (await run('crm.views_list', ANNA, { object: 'deals' })).views as Array<{ id: string; kind: string; columns: Array<{ attribute: string }> }>
    expect(views.map((v) => v.columns.map((x) => x.attribute))).toEqual([['name', 'stage', 'attention', 'next_step', 'next_step_on', 'owner', 'value', 'close_date', 'associated_company'], ['name', 'attention', 'value', 'owner', 'associated_company']])
    const { csv } = await run('crm.export_csv', ANNA, { viewId: views[0]!.id })
    expect(csv.split('\r\n')[0]).toContain('Deal stage,Status,Next step,Next step due')
    expect(csv).toContain('a late,Lead,Overdue,Call,2026-12-14')
    expect(csv).toContain('e won,Won,,,2026-12-01')
    await refused(run('crm.records_query', ANNA, { object: 'deals', filter: { attention: 'overdue' } }), 'invalid_input', /Filter next_step_on instead/)
    await refused(run('crm.records_query', ANNA, { object: 'deals', sorts: [{ attribute: 'attention', direction: 'asc' }] }), 'invalid_input', /Filter next_step_on instead/)
    await refused(run('crm.record_update', ANNA, { recordId: won.record.id, values: { attention: 'overdue' } }), 'invalid_input', /computed/)

    // Closed is a setting of the stage, whatever its title.
    const stage = (await attrs('deals')).find((a) => a.slug === 'stage')! as unknown as { id: string; options: Array<{ id: string; title: string; closed: boolean }> }
    expect(stage.options.map((o) => [o.title, o.closed])).toEqual([['Lead', false], ['In progress', false], ['Won', true], ['Lost', true]])
    const upd = await run('crm.attribute_update', ADA, { attributeId: stage.id, options: { add: [{ title: 'Parked', closed: true }], update: [{ id: stage.options[0]!.id, closed: true }, { id: stage.options[2]!.id, closed: false }] } })
    expect(upd.attribute.options.map((o: { closed: boolean }) => o.closed)).toEqual([true, false, false, true, true])
    expect(await read(ANNA)).toEqual([null, null, null, null, 'overdue'])
  })

  it('attention gives way to a field of the company’s own that had the slug first, on deals or in a list over them', async () => {
    const deals = (await store.object('deals'))!
    const own = { listId: null, objectId: deals.id, title: 'Attention', type: 'text' as const, multi: false, unique: false, required: false, standard: false, locked: false, config: {}, options: [] }
    const sales = await run('crm.list_create', ANNA, { title: 'Sales', object: 'deals' })
    const d = await run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Big', stage: 'Lead' } })
    const [inList] = await store.addAttribute({ ...own, objectId: null, listId: sales.list.id, slug: 'attention' }, NOW)
    const added = await run('crm.list_entry_add', ANNA, { listId: 'sales', recordId: d.record.id, values: { attention: 'mine' } })
    expect((await run('crm.attributes_list', ANNA, { list: 'sales' })).attributes.filter((a: { slug: string }) => a.slug === 'attention')).toHaveLength(1)
    expect((await run('crm.records_query', ANNA, { list: 'sales', filter: { attention: 'mine' } })).rows[0].entry.id).toBe(added.entry.id)
    expect(inList!.slug).toBe('attention')

    await store.deleteList(sales.list.id)
    await store.addAttribute({ ...own, slug: 'attention' }, NOW)
    await run('crm.record_update', ANNA, { recordId: d.record.id, values: { attention: 'ours' } })
    expect((await run('crm.records_query', ANNA, { object: 'deals', filter: { attention: 'ours' } })).rows[0].record.values.attention[0]).toMatchObject({ value: 'ours', setBy: { id: 'anna' } })
    expect((await run('crm.attributes_list', ANNA, { object: 'deals' })).attributes.filter((a: { slug: string }) => a.slug === 'attention')).toHaveLength(1)
  })

  it('a private list is seen by its creator, admins and whom it is shared with (people and groups); only they manage it', async () => {
    const l = await run('crm.list_create', ANNA, { title: 'Board seats', object: 'people', visibility: 'private' })
    expect((await run('crm.lists_list', BEN, {})).lists).toEqual([])
    await refused(run('crm.attributes_list', BEN, { list: 'board_seats' }), 'data_not_found')
    expect((await run('crm.lists_list', ADA, {})).lists).toHaveLength(1)
    await refused(run('crm.list_update', ANNA, { listId: l.list.id, shareWith: { userIds: ['stranger'] } }), 'invalid_input', /Not members/)
    await run('crm.list_update', ANNA, { listId: l.list.id, shareWith: { groupIds: ['g-sales'] } })
    const seen = (await run('crm.lists_list', BEN, {})).lists
    expect(seen.map((x: { slug: string; canManage: boolean }) => [x.slug, x.canManage])).toEqual([['board_seats', false]])
    expect(seen[0].sharedWith).toEqual([{ kind: 'group', id: 'g-sales', name: 'Sales' }])
    await refused(run('crm.list_delete', BEN, { listId: l.list.id }), 'permission_denied')
    expect(await run('crm.list_delete', ANNA, { listId: l.list.id })).toEqual({ deleted: true, listId: l.list.id })
  })
})

describe('attributes', () => {
  it('object attributes are the admins’; a relation creates its inverse; types, options and currency are checked', async () => {
    await refused(run('crm.attribute_create', ANNA, { object: 'deals', title: 'Source', type: 'select', options: [] }), 'permission_denied')
    const src = await run('crm.attribute_create', ADA, { object: 'deals', title: 'Lead source', type: 'select', options: [{ title: 'Referral' }] })
    expect(src.attribute).toMatchObject({ slug: 'lead_source', type: 'select', options: [{ title: 'Referral' }], filterOps: ['$eq', '$in', '$not_empty'], sortable: true })
    const rel = await run('crm.attribute_create', ADA, { object: 'deals', title: 'Investors', type: 'relation', relation: { object: 'people', inverseTitle: 'Invested in', cardinality: 'many_to_many' } })
    expect(rel.attribute.relation).toMatchObject({ object: 'people', inverseSlug: 'invested_in', cardinality: 'many_to_many' })
    expect(rel.inverse).toMatchObject({ slug: 'invested_in', relation: { object: 'deals', inverseSlug: 'investors', cardinality: 'many_to_many' } })
    await refused(run('crm.attribute_create', ADA, { object: 'deals', title: 'Lead source', type: 'text' }), 'data_conflict')
    await refused(run('crm.attribute_create', ADA, { object: 'deals', title: 'X', type: 'text', multi: true }), 'invalid_input', /holds one value/)
    await refused(run('crm.attribute_create', ADA, { object: 'deals', title: 'X', type: 'currency' }), 'invalid_input', /currency/)
    await refused(run('crm.attribute_create', ADA, { object: 'deals', title: 'X', type: 'status', options: [] }), 'invalid_input', /stage/)
    await refused(run('crm.attribute_create', ADA, { object: 'deals', title: 'X', type: 'ai' }), 'invalid_input', /not available yet/)
    await refused(run('crm.attribute_create', ADA, { object: 'deals', title: 'Strength', type: 'number' }), 'invalid_input', /computed/)

    const upd = await run('crm.attribute_update', ADA, { attributeId: src.attribute.id, title: 'Source', options: { add: [{ title: 'Website', color: 'blue' }], archive: [src.attribute.options[0].id] } })
    expect(upd.attribute.options.map((o: { title: string; archived: boolean }) => [o.title, o.archived])).toEqual([['Referral', true], ['Website', false]])
    await refused(run('crm.attribute_archive', ADA, { attributeId: (await run('crm.attributes_list', ADA, { object: 'people' })).attributes[0].id, archived: true }), 'invalid_input', /names or keys/)
    const archived = await run('crm.attribute_archive', ADA, { attributeId: rel.attribute.id, archived: true })
    expect(archived.attribute.archived).toBe(true)
    expect((await run('crm.attributes_list', ADA, { object: 'people' })).attributes.some((a: { slug: string }) => a.slug === 'invested_in')).toBe(false)
  })
})

describe('views', () => {
  it('personal views are their owner’s; a board needs a select/status groupBy; filters and columns are checked', async () => {
    await refused(run('crm.view_create', ANNA, { object: 'deals', title: 'Mine', kind: 'board' }), 'invalid_input', /groupBy/)
    await refused(run('crm.view_create', ANNA, { object: 'deals', title: 'Mine', filter: { stage: 'Maybe' } }), 'invalid_input', /no option/)
    await refused(run('crm.view_create', ANNA, { object: 'deals', title: 'Mine', columns: [{ attribute: 'nope' }] }), 'invalid_input', /No such columns/)
    const v = await run('crm.view_create', ANNA, { object: 'deals', title: 'My deals', filter: { owner: '@me' }, sorts: [{ attribute: 'value', direction: 'desc' }], columns: [{ attribute: 'name', width: 240 }, { attribute: 'value' }] })
    expect(v.view).toMatchObject({ visibility: 'personal', owner: { id: 'anna' }, canEdit: true, canDelete: true })
    expect((await run('crm.views_list', BEN, { object: 'deals' })).views.map((x: { title: string }) => x.title)).toEqual(['All deals', 'Deals by stage'])
    await refused(run('crm.view_update', BEN, { viewId: v.view.id, title: 'x' }), 'data_not_found')

    await run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Mine', stage: 'Lead', owner: 'anna', value: 5 } })
    await run('crm.record_create', ANNA, { object: 'deals', values: { name: 'Bens', stage: 'Lead', owner: 'ben', value: 9 } })
    const rows = await run('crm.records_query', ANNA, { viewId: v.view.id })
    expect(rows.rows.map((r: { record: { displayName: string } }) => r.record.displayName)).toEqual(['Mine'])
    expect(Object.keys(rows.rows[0].record.values).sort()).toEqual(['name', 'value'])
    expect(rows.view).toEqual({ id: v.view.id, title: 'My deals', kind: 'table' })
    await run('crm.view_update', ANNA, { viewId: v.view.id, visibility: 'shared' })
    expect((await run('crm.views_list', BEN, { object: 'deals' })).views.map((x: { title: string; canDelete: boolean }) => [x.title, x.canDelete])).toContainEqual(['My deals', false])
    await refused(run('crm.view_delete', BEN, { viewId: v.view.id }), 'permission_denied')
    expect(await run('crm.view_delete', ANNA, { viewId: v.view.id })).toEqual({ deleted: true, viewId: v.view.id })
  })

  it('a board sums a one-value number or currency attribute per column; the standard deals board sums the value', async () => {
    const board = (await run('crm.views_list', ANNA, { object: 'deals' })).views.find((x: { title: string }) => x.title === 'Deals by stage')
    expect(board).toMatchObject({ kind: 'board', groupBy: 'stage', sumAttribute: 'value' })
    await refused(run('crm.view_create', ANNA, { object: 'deals', title: 'B', kind: 'board', groupBy: 'stage', sumAttribute: 'name' }), 'invalid_input', /sumAttribute/)
    const v = await run('crm.view_create', ANNA, { object: 'deals', title: 'B', kind: 'board', groupBy: 'stage', sumAttribute: 'value' })
    expect(v.view.sumAttribute).toBe('value')
    expect((await run('crm.view_update', ANNA, { viewId: v.view.id, sumAttribute: null })).view.sumAttribute).toBeNull()
    expect((await run('crm.view_update', ANNA, { viewId: v.view.id, title: 'B2' })).view).toMatchObject({ title: 'B2', sumAttribute: null })
  })
})

describe('members', () => {
  it('lists who a member attribute can name, with names as the viewer may see them', async () => {
    expect((await run('crm.members_list', ADA, {})).members).toEqual([
      { id: 'anna', name: 'Anna' },
      { id: 'ben', name: 'Ben' },
      { id: 'ada', name: 'Ada' },
      { id: 'cw', name: 'Scout' },
    ])
    expect((await run('crm.members_list', ANNA, {})).members).toContainEqual({ id: 'ben', name: 'Hidden person' })
  })
})

describe('notes', () => {
  it('only the author or an admin edits or deletes a note', async () => {
    const r = await run('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada' } })
    const n = await run('crm.note_add', ANNA, { recordId: r.record.id, title: 'Call', body: 'Wants a demo' })
    await refused(run('crm.note_edit', BEN, { noteId: n.note.id, body: 'x' }), 'permission_denied')
    expect((await run('crm.note_edit', ADA, { noteId: n.note.id, body: 'Wants a demo in May' })).note.body).toBe('Wants a demo in May')
    const listed = await run('crm.notes_list', BEN, { recordId: r.record.id })
    expect(listed.notes[0]).toMatchObject({ title: 'Call', createdBy: { id: 'anna', name: 'Anna' }, updatedBy: { id: 'ada', name: 'Ada' } })
    await refused(run('crm.note_delete', BEN, { noteId: n.note.id }), 'permission_denied')
    expect((await run('crm.note_delete', ANNA, { noteId: n.note.id })).deleted).toBe(true)
  })
})

describe('CSV import and export', () => {
  const file = 'Name;Mail;Role;Ignored\nAda;ada@acme.com; CEO ;x\nBob;not-an-address;CTO;y\n;;;\nCara;cara@acme.com;;z\n'
  const mapping = ['name', 'email_addresses', 'job_title', null]

  it('imports by the person’s mapping, reports each failed row, matches existing records by address, adds to a list', async () => {
    await refused(run('crm.import_csv', ANNA, { object: 'people', csv: file, separator: ';', mapping: ['name'] }), 'invalid_input', /4 columns/)
    await refused(run('crm.import_csv', ANNA, { object: 'people', csv: file, separator: ';', mapping: ['name', 'name', null, null] }), 'invalid_input', /Only one column/)
    const dry = await run('crm.import_csv', ANNA, { object: 'people', csv: file, separator: ';', mapping, dryRun: true })
    expect(dry).toMatchObject({ dryRun: true, rows: 4, created: 2, updated: 0 })
    expect(dry.failed.map((f: { row: number }) => f.row)).toEqual([3, 4])
    expect((await run('crm.objects_list', ANNA, {})).objects.find((o: { slug: string }) => o.slug === 'people').recordCount).toBe(0)

    await run('crm.list_create', ANNA, { title: 'Leads', object: 'people' })
    const done = await run('crm.import_csv', ANNA, { object: 'people', csv: file, separator: ';', mapping, list: 'leads' })
    expect(done).toMatchObject({ rows: 4, created: 2, updated: 0, dryRun: false })
    expect(done.failed).toEqual([{ row: 3, error: expect.stringMatching(/not an email address/) }, { row: 4, error: 'The row is empty.' }])
    const again = await run('crm.import_csv', ANNA, { object: 'people', csv: 'Ada Lovelace;ada@acme.com;CEO;\n', separator: ';', headerRow: false, mapping })
    expect(again).toMatchObject({ created: 0, updated: 1 })
    expect((await run('crm.records_query', ANNA, { list: 'leads' })).total).toBe(2)
  })

  it('exports a query as CSV: record id, then the columns by title; several values joined', async () => {
    await run('crm.record_create', ANNA, { object: 'people', values: { name: 'Ada, Countess', email_addresses: ['ada@acme.com', 'ada@home.org'] } })
    const out = await run('crm.export_csv', ANNA, { object: 'people', attributes: ['name', 'email_addresses', 'company'] })
    const [header, row] = out.csv.trim().split('\r\n')
    expect(header).toBe('record_id,Name,Email addresses,Company')
    expect(row).toMatch(/^[0-9a-f-]{36},"Ada, Countess",ada@acme\.com; ada@home\.org,acme\.com$/)
    expect(out.rows).toBe(1)
  })
})

describe('member lifecycle and refusals by id', () => {
  it('a bad id is data_not_found, never a crash', async () => {
    await refused(run('crm.record_get', ANNA, { recordId: 'not-a-uuid' }), 'data_not_found')
    await refused(run('crm.list_entry_remove', ANNA, { entryId: '7b0e2c1e-1111-4222-8333-944455556666' }), 'data_not_found')
    await refused(run('crm.records_query', ANNA, { object: 'people', list: 'x' }), 'invalid_input', /exactly one/)
    await refused(run('crm.records_query', ANNA, { object: 'people', filter: { strength: { $gt: 1 } } }), 'invalid_input', /computed/)
  })
})

describe('sync with Contacts and Email', () => {
  it('every member reads the status; only an admin switches a source or syncs now', async () => {
    audience.addList({ id: 'l1', name: 'Newsletter', contacts: 0 })
    const status = await run('crm.sync_status', ANNA, {})
    expect(status).toMatchObject({
      canManage: false,
      contacts: { available: false, on: false, keepSyncing: true, lastRunAt: null, linked: 0 },
      email: { available: true, lists: [{ listId: 'l1', name: 'Newsletter', on: false, linked: 0 }] },
      errors: [],
    })
    expect(status.contacts.unavailable).toMatch(/Contacts is switched off/)
    await refused(run('crm.sync_set', ANNA, { source: 'contacts', on: true }), 'permission_denied')
    await refused(run('crm.sync_run_now', ANNA, {}), 'permission_denied')
    await refused(run('crm.sync_set', COWORKER, { source: 'contacts', on: true }), 'permission_denied')
    expect((await run('crm.sync_status', ADA, {})).canManage).toBe(true)
  })

  it('switching on imports from the start; keepSyncing false is a one-off; off deletes nothing; an Email list must exist', async () => {
    audience.addList({ id: 'l1', name: 'Newsletter', contacts: 0 })
    expect(await run('crm.sync_set', ADA, { source: 'contacts', on: true, keepSyncing: false })).toEqual({ source: 'contacts', listId: null, on: true, keepSyncing: false, importing: true })
    await store.putSyncSource({ kind: 'contacts', listId: null, by: null, at: NOW, cursor: { updatedAt: '2026-12-15T11:00:00.000Z', id: 'c9' } })
    expect(await run('crm.sync_set', ADA, { source: 'contacts', on: true })).toMatchObject({ importing: false, keepSyncing: true })
    expect((await store.syncSource('contacts', null))!.cursor).toEqual({ updatedAt: '2026-12-15T11:00:00.000Z', id: 'c9' })
    await run('crm.sync_set', ADA, { source: 'contacts', on: false })
    expect(await run('crm.sync_set', ADA, { source: 'contacts', on: true })).toMatchObject({ importing: true })
    expect((await store.syncSource('contacts', null))!.cursor).toBeNull()

    await refused(run('crm.sync_set', ADA, { source: 'email_list', on: true }), 'invalid_input', /listId/)
    await refused(run('crm.sync_set', ADA, { source: 'contacts', listId: 'l1', on: true }), 'invalid_input')
    await refused(run('crm.sync_set', ADA, { source: 'email_list', listId: 'nope', on: true }), 'data_not_found')
    expect(await run('crm.sync_set', ADA, { source: 'email_list', listId: 'l1', on: true })).toMatchObject({ source: 'email_list', listId: 'l1', on: true, importing: true })
    expect((await run('crm.sync_status', ANNA, {})).email.lists).toMatchObject([{ listId: 'l1', on: true, keepSyncing: true }])
  })

  it('sync now runs one pass and answers its counts; without the plan it refuses like every write', async () => {
    audience.addList({ id: 'l1', name: 'Newsletter', contacts: 0 })
    audience.put({ id: 'm1', listId: 'l1', email: 'eve@gmail.com', firstName: 'Eve', lastName: null })
    await run('crm.sync_set', ADA, { source: 'email_list', listId: 'l1', on: true })
    expect(await run('crm.sync_run_now', ADA, {})).toEqual({ created: 1, updated: 0, pushed: 0, linked: 1, unlinked: 0, errors: 0 })
    const status = await run('crm.sync_status', ANNA, {})
    expect(status.email.lists[0]).toMatchObject({ linked: 1, lastRunAt: NOW.toISOString(), lastError: null })
    plan = false
    await refused(run('crm.sync_run_now', ADA, {}), 'plan_limit')
    await refused(run('crm.sync_set', ADA, { source: 'contacts', on: true }), 'plan_limit')
  })
})

describe('the caller’s language (coreApi 1.12.0)', () => {
  afterEach(() => bindTestReaderLocale('en'))

  it('a person reads a refusal in their own language; an agent in the company’s', async () => {
    bindTestReaderLocale('en', { people: { anna: 'de' }, company: 'de' })
    await expect(run('crm.record_get', ANNA, { recordId: 'not-a-uuid' })).rejects.toThrow('Kein Datensatz not-a-uuid.')
    await expect(run('crm.record_get', BEN, { recordId: 'not-a-uuid' })).rejects.toThrow('No record not-a-uuid.')
    await expect(run('crm.record_get', COWORKER, { recordId: 'not-a-uuid' })).rejects.toThrow('Kein Datensatz not-a-uuid.')
  })

  it('computed attributes are titled in the caller’s language', async () => {
    bindTestReaderLocale('en', { people: { anna: 'de' } })
    const de = await run('crm.attributes_list', ANNA, { object: 'people' })
    expect(de.attributes.find((a: { slug: string }) => a.slug === 'strength').title).toBe('Stärke der Verbindung')
    const en = await run('crm.attributes_list', BEN, { object: 'people' })
    expect(en.attributes.find((a: { slug: string }) => a.slug === 'strength').title).toBe('Connection strength')
  })
})
