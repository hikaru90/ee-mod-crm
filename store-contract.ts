import { describe, expect, it } from 'vitest'
import { compileQuery, type QueryScope } from './query'
import { seedStandard } from './seed'
import { STANDARD_OBJECTS } from './standard'
import { parseValue } from './values'
import { planWrites, type WriteIo } from './write'
import { UniqueConflictError, type Actor, type Attribute, type CrmStore, type FilterInput, type SortSpec, type ValueTarget } from './types'

/**
 * The CrmStore semantics (types.ts) as one spec both implementations pass: in memory
 * (memory-store.spec.ts) and Postgres as the module role (db-store.pg.spec.ts). `fresh()` = an empty
 * store. Values are written the way the tools write them (values.ts → write.ts → applyChanges), and
 * queries compiled from Attio-style filters (query.ts), so the compiler, the in-memory evaluator and
 * the SQL are held to the same answers.
 */

export const AT = new Date('2026-12-15T10:00:00.000Z')
export const later = (ms: number) => new Date(AT.getTime() + ms)
export const ANNA: Actor = { kind: 'member', id: 'anna' }
export const AI: Actor = { kind: 'ai', id: 'coworker-1' }
export const SYNC: Actor = { kind: 'sync', id: 'contacts' }
const MEMBERS = new Set(['anna', 'ben'])

export const io = (s: CrmStore): WriteIo => ({
  current: async (t, attributeId) => (await s.currentValues('recordId' in t ? { recordIds: [t.recordId] } : { entryIds: [t.entryId] })).filter((v) => v.attributeId === attributeId),
  attribute: (id) => s.attribute(id),
  record: (id) => s.record(id),
})

/** Writes `values` (slug → one value, a list, or null) as `by`, mode set; returns the plan's kept/changed. */
export async function write(s: CrmStore, target: ValueTarget, attrs: Attribute[], values: Record<string, unknown>, by: Actor = ANNA, at: Date = AT, mode: 'set' | 'add' | 'remove' = 'set') {
  const ops = Object.entries(values).map(([slug, raw]) => {
    const a = attrs.find((x) => x.slug === slug)
    if (!a) throw new Error(`no attribute ${slug}`)
    const list = raw === null ? [] : Array.isArray(raw) ? raw : [raw]
    return { attribute: a, mode, values: list.map((v) => parseValue(a, v, { isMember: (id) => MEMBERS.has(id) })) }
  })
  const plan = await planWrites(target, ops, by, io(s))
  await s.applyChanges(plan.changes, by, at)
  return plan
}

export async function seeded(s: CrmStore) {
  await seedStandard(s, AT)
  const people = (await s.object('people'))!
  const companies = (await s.object('companies'))!
  const deals = (await s.object('deals'))!
  return {
    people,
    companies,
    deals,
    pa: await s.attributes({ objectId: people.id }),
    ca: await s.attributes({ objectId: companies.id }),
    da: await s.attributes({ objectId: deals.id }),
  }
}

const slugs = (as: Attribute[]) => as.map((a) => a.slug)

export function describeCrmStore(name: string, fresh: () => Promise<CrmStore>): void {
  describe(`CrmStore contract: ${name}`, () => {
    it('seeds People, Companies and Deals with their attributes, relation pairs and views; seeding again changes nothing', async () => {
      const s = await fresh()
      const { people, companies, deals, pa, ca, da } = await seeded(s)
      expect((await s.objects()).map((o) => o.slug).sort()).toEqual(['companies', 'deals', 'people'])
      expect(slugs(pa)).toEqual(['name', 'email_addresses', 'phone_numbers', 'job_title', 'company', 'description', 'linkedin', 'deals'])
      expect(slugs(ca)).toEqual(['name', 'domains', 'description', 'categories', 'team', 'deals', 'linkedin'])
      expect(slugs(da)).toEqual(['name', 'stage', 'next_step', 'next_step_on', 'owner', 'value', 'close_date', 'associated_company', 'associated_people'])
      const company = pa.find((a) => a.slug === 'company')!
      const team = ca.find((a) => a.slug === 'team')!
      expect(company).toMatchObject({ type: 'relation', multi: false, config: { relation: { targetObjectId: companies.id, inverseAttributeId: team.id } } })
      expect(team).toMatchObject({ type: 'relation', multi: true, config: { relation: { targetObjectId: people.id, inverseAttributeId: company.id } } })
      expect(da.find((a) => a.slug === 'stage')!.options.map((o) => [o.title, o.closed])).toEqual([['Lead', false], ['In progress', false], ['Won', true], ['Lost', true]])
      expect(da.find((a) => a.slug === 'value')!.config).toEqual({ currency: 'EUR' })
      expect(pa.find((a) => a.slug === 'email_addresses')).toMatchObject({ multi: true, unique: true, locked: true, standard: true })
      const dealViews = await s.views({ objectId: deals.id })
      expect(dealViews.map((v) => [v.title, v.kind, v.groupBy, v.sumAttribute])).toEqual([['All deals', 'table', null, null], ['Deals by stage', 'board', 'stage', 'value']])

      await s.deleteView(dealViews[0]!.id)
      await s.updateAttribute(pa.find((a) => a.slug === 'linkedin')!.id, { archivedAt: AT })
      await seedStandard(s, later(1000))
      expect((await s.objects()).length).toBe(3)
      expect((await s.attributes({ objectId: people.id }, true)).length).toBe(pa.length)
      expect(await s.views({ objectId: deals.id })).toHaveLength(1)
      expect((await s.attribute(pa.find((a) => a.slug === 'linkedin')!.id))!.archivedAt).toEqual(AT)
    })

    it('seeding an existing company adds the next step to deals; its own field, or its list’s, with that slug stays and is not doubled', async () => {
      const s = await fresh()
      const before = STANDARD_OBJECTS.map((o) => ({ ...o, attributes: o.attributes.filter((a) => a.slug !== 'next_step' && a.slug !== 'next_step_on') }))
      await seedStandard(s, AT, before)
      const deals = (await s.object('deals'))!
      const own = { objectId: deals.id, listId: null, multi: false, unique: false, required: false, standard: false, locked: false, config: {} }
      const [mine] = await s.addAttribute({ ...own, slug: 'next_step', title: 'Next step', type: 'select', options: [{ title: 'Call', color: null }] }, AT)
      const list = await s.addList({ objectId: deals.id, slug: 'sales', title: 'Sales', visibility: 'team', sharedUserIds: [], sharedGroupIds: [], createdAt: AT, createdBy: ANNA })
      await s.addAttribute({ ...own, objectId: null, listId: list.id, slug: 'next_step_on', title: 'Next step on', type: 'text', options: [] }, AT)
      await seedStandard(s, later(1000))
      const after = await s.attributes({ objectId: deals.id }, true)
      expect(after.filter((a) => a.slug === 'next_step')).toEqual([mine])
      expect(after.some((a) => a.slug === 'next_step_on')).toBe(false)

      const t = await fresh()
      await seedStandard(t, AT, before)
      await seedStandard(t, later(1000))
      await seedStandard(t, later(2000))
      const added = (await t.attributes({ objectId: (await t.object('deals'))!.id })).filter((a) => a.slug.startsWith('next_step'))
      expect(added.map((a) => [a.slug, a.title, a.type, a.standard]).sort()).toEqual([['next_step', 'Next step', 'text', true], ['next_step_on', 'Next step due', 'date', true]])
    })

    it('attributes: one slug namespace per object and its lists; title, required and archive change; options are added, renamed, reordered, archived', async () => {
      const s = await fresh()
      const { deals } = await seeded(s)
      const base = { objectId: deals.id, listId: null, title: 'Source', type: 'select' as const, multi: false, unique: false, required: false, standard: false, locked: false, config: {}, options: [{ title: 'Referral', color: null }] }
      const [source] = await s.addAttribute({ ...base, slug: 'source' }, AT)
      expect(source).toMatchObject({ slug: 'source', position: 9, archivedAt: null })
      await expect(s.addAttribute({ ...base, slug: 'stage' }, AT)).rejects.toThrow(/exists already/)
      const list = await s.addList({ objectId: deals.id, slug: 'sales', title: 'Sales', visibility: 'team', sharedUserIds: [], sharedGroupIds: [], createdAt: AT, createdBy: ANNA })
      await expect(s.addAttribute({ ...base, objectId: null, listId: list.id, slug: 'source' }, AT)).rejects.toThrow(/exists already/)
      const [prio] = await s.addAttribute({ ...base, objectId: null, listId: list.id, slug: 'priority' }, AT)
      await expect(s.addAttribute({ ...base, slug: 'priority' }, AT)).rejects.toThrow(/exists already/)
      expect((await s.attributes({ listId: list.id })).map((a) => a.id)).toEqual([prio!.id])

      expect(await s.updateAttribute(source!.id, { title: 'Lead source', required: true })).toMatchObject({ title: 'Lead source', required: true })
      const web = await s.addOption(source!.id, { title: 'Website', color: 'blue' })
      expect(web.position).toBe(1)
      expect([source!.options[0]!.closed, web.closed]).toEqual([false, false])
      expect(await s.updateOption(web.id, { closed: true })).toMatchObject({ closed: true, title: 'Website', color: 'blue' })
      expect((await s.updateOption(web.id, { title: 'Website' })).closed).toBe(true)
      expect((await s.addOption(source!.id, { title: 'Done', color: null, closed: true })).closed).toBe(true)
      await expect(s.addOption(source!.id, { title: 'website', color: null })).rejects.toThrow(/already/)
      await s.updateOption(web.id, { position: -1, title: 'Web' })
      await s.updateOption(source!.options[0]!.id, { archivedAt: AT })
      expect((await s.attribute(source!.id))!.options.map((o) => [o.title, o.archivedAt])).toEqual([['Web', null], ['Referral', AT], ['Done', null]])
      await s.updateAttribute(source!.id, { archivedAt: AT })
      expect((await s.attributes({ objectId: deals.id })).some((a) => a.id === source!.id)).toBe(false)
      expect((await s.attributes({ objectId: deals.id }, true)).some((a) => a.id === source!.id)).toBe(true)
    })

    it('values keep their history and who set them; a unique value belongs to one record until it ends', async () => {
      const s = await fresh()
      const { people, pa } = await seeded(s)
      const ada = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      const bob = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      await write(s, { recordId: ada.id }, pa, { name: 'Ada', email_addresses: ['ADA@Acme.com', 'ada@home.org'] })
      await write(s, { recordId: ada.id }, pa, { name: 'Ada L.' }, ANNA, later(1000))
      const now = await s.currentValues({ recordIds: [ada.id] })
      expect(now.map((v) => v.data.text).sort()).toEqual(['Ada L.', 'ada@acme.com', 'ada@home.org'])
      const name = pa.find((a) => a.slug === 'name')!
      const history = await s.valueHistory({ recordId: ada.id }, name.id)
      expect(history.map((v) => [v.data.text, v.activeFrom, v.activeUntil, v.setBy])).toEqual([
        ['Ada L.', later(1000), null, ANNA],
        ['Ada', AT, later(1000), ANNA],
      ])
      const emails = pa.find((a) => a.slug === 'email_addresses')!
      expect(await s.recordByUnique(emails.id, 'ada@acme.com')).toBe(ada.id)
      await expect(write(s, { recordId: bob.id }, pa, { email_addresses: 'ada@acme.com' })).rejects.toBeInstanceOf(UniqueConflictError)
      await write(s, { recordId: ada.id }, pa, { email_addresses: 'ada@home.org' }, ANNA, later(2000))
      await write(s, { recordId: bob.id }, pa, { email_addresses: 'ada@acme.com' }, ANNA, later(3000))
      expect(await s.recordByUnique(emails.id, 'ada@acme.com')).toBe(bob.id)
    })

    it('a member’s value wins over the AI: set and remove skip it, add appends', async () => {
      const s = await fresh()
      const { people, pa } = await seeded(s)
      const r = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      await write(s, { recordId: r.id }, pa, { job_title: 'CEO', email_addresses: 'a@acme.com' })
      const plan = await write(s, { recordId: r.id }, pa, { job_title: 'CTO', description: 'Founder' }, AI, later(1))
      expect(plan.kept).toEqual([pa.find((a) => a.slug === 'job_title')!.id])
      await write(s, { recordId: r.id }, pa, { email_addresses: ['b@acme.com'] }, AI, later(2), 'add')
      const removal = await write(s, { recordId: r.id }, pa, { email_addresses: ['a@acme.com', 'b@acme.com'] }, AI, later(3), 'remove')
      expect(removal.kept).toEqual([pa.find((a) => a.slug === 'email_addresses')!.id])
      const now = await s.currentValues({ recordIds: [r.id] })
      expect(now.map((v) => [v.data.text, v.setBy.kind]).sort()).toEqual([['CEO', 'member'], ['Founder', 'ai'], ['a@acme.com', 'member']])
      await write(s, { recordId: r.id }, pa, { job_title: 'CTO' }, ANNA, later(4))
      expect((await s.currentValues({ recordIds: [r.id] })).find((v) => v.data.text === 'CTO')!.setBy).toEqual(ANNA)
    })

    it('relations stay two-sided: person.company ↔ company.team, a one-value side lets go of the old record', async () => {
      const s = await fresh()
      const { people, companies, pa, ca } = await seeded(s)
      const p = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      const acme = await s.createRecord({ objectId: companies.id, createdBy: ANNA, at: AT })
      const beta = await s.createRecord({ objectId: companies.id, createdBy: ANNA, at: AT })
      const team = ca.find((a) => a.slug === 'team')!
      const company = pa.find((a) => a.slug === 'company')!
      const refs = async (recordId: string, a: Attribute) => (await s.currentValues({ recordIds: [recordId] })).filter((v) => v.attributeId === a.id).map((v) => v.data.refRecordId)
      await write(s, { recordId: p.id }, pa, { company: acme.id })
      expect(await refs(acme.id, team)).toEqual([p.id])
      await write(s, { recordId: beta.id }, ca, { team: [p.id] }, ANNA, later(1), 'add')
      expect(await refs(p.id, company)).toEqual([beta.id])
      expect(await refs(acme.id, team)).toEqual([])
      expect(await refs(beta.id, team)).toEqual([p.id])
      await expect(write(s, { recordId: p.id }, pa, { company: p.id })).rejects.toThrow(/not of the related object/)
      await write(s, { recordId: p.id }, pa, { company: null }, ANNA, later(2))
      expect(await refs(beta.id, team)).toEqual([])
    })

    it('query: Attio filters over every type, $or/$not, sorts with empty values last, pages with a total', async () => {
      const s = await fresh()
      const { deals, companies, da } = await seeded(s)
      const acme = await s.createRecord({ objectId: companies.id, createdBy: ANNA, at: AT })
      const mk = async (i: number, values: Record<string, unknown>) => {
        const r = await s.createRecord({ objectId: deals.id, createdBy: ANNA, at: later(i * 1000) })
        await write(s, { recordId: r.id }, da, values, ANNA, later(i * 1000))
        return r.id
      }
      const d1 = await mk(1, { name: 'Alpha 50%', stage: 'Lead', value: 100, close_date: '2026-12-01', owner: 'anna' })
      const d2 = await mk(2, { name: 'beta', stage: 'Won', value: 5000, owner: 'ben', associated_company: acme.id })
      const d3 = await mk(3, { name: 'Gamma', stage: 'In progress', close_date: '2027-01-10' })
      const scope: QueryScope = { object: deals, list: null, recordAttributes: da, entryAttributes: [], viewerId: 'anna' }
      const ids = async (filter: FilterInput | null, sorts: SortSpec[] = [], limit = 50, offset = 0) => {
        const page = await s.query(compileQuery(scope, { filter, sorts, limit, offset }))
        return { total: page.total, ids: page.rows.map((r) => r.recordId) }
      }
      expect(await ids(null)).toEqual({ total: 3, ids: [d3, d2, d1] })
      expect((await ids({ stage: 'won' })).ids).toEqual([d2])
      expect((await ids({ stage: { $in: ['Lead', 'Won'] } })).ids).toEqual([d2, d1])
      expect((await ids({ value: { $gte: 100, $lt: 5000 } })).ids).toEqual([d1])
      expect((await ids({ value: { $not_empty: false } })).ids).toEqual([d3])
      expect((await ids({ name: { $contains: 'ETA' } })).ids).toEqual([d2])
      expect((await ids({ name: { $contains: '50%' } })).ids).toEqual([d1])
      expect((await ids({ name: { $contains: '_' } })).ids).toEqual([])
      expect((await ids({ name: { $starts_with: 'gam' } })).ids).toEqual([d3])
      expect((await ids({ close_date: { $gt: '2026-12-31' } })).ids).toEqual([d3])
      expect((await ids({ owner: '@me' })).ids).toEqual([d1])
      expect((await ids({ associated_company: acme.id })).ids).toEqual([d2])
      expect((await ids({ $or: [{ owner: 'ben' }, { stage: 'Lead' }] })).ids).toEqual([d2, d1])
      expect((await ids({ $not: { owner: { $not_empty: true } } })).ids).toEqual([d3])
      expect((await ids({ created_at: { $gt: later(1500).toISOString() } })).ids).toEqual([d3, d2])
      expect((await ids(null, [{ attribute: 'value', direction: 'desc' }])).ids).toEqual([d2, d1, d3])
      expect((await ids(null, [{ attribute: 'value', direction: 'asc' }])).ids).toEqual([d1, d2, d3])
      expect((await ids(null, [{ attribute: 'stage', direction: 'asc' }])).ids).toEqual([d1, d3, d2])
      expect((await ids(null, [{ attribute: 'name', direction: 'asc' }])).ids).toEqual([d1, d2, d3])
      expect((await ids(null, [{ attribute: 'close_date', direction: 'desc' }])).ids).toEqual([d3, d1, d2])
      expect(await ids(null, [{ attribute: 'created_at', direction: 'asc' }], 2, 1)).toEqual({ total: 3, ids: [d2, d3] })
    })

    it('query over a list: one row per entry, list attributes filter and sort, record attributes too', async () => {
      const s = await fresh()
      const { companies, ca } = await seeded(s)
      const list = await s.addList({ objectId: companies.id, slug: 'fundraising', title: 'Fundraising', visibility: 'team', sharedUserIds: [], sharedGroupIds: [], createdAt: AT, createdBy: ANNA })
      const [stage] = await s.addAttribute(
        { objectId: null, listId: list.id, slug: 'round_stage', title: 'Stage', type: 'status', multi: false, unique: false, required: false, standard: false, locked: false, config: {}, options: [{ title: 'Intro', color: null }, { title: 'Pitch', color: null }, { title: 'Term sheet', color: null }] },
        AT,
      )
      const la = [stage!]
      const a = await s.createRecord({ objectId: companies.id, createdBy: ANNA, at: AT })
      const b = await s.createRecord({ objectId: companies.id, createdBy: ANNA, at: later(1) })
      await s.createRecord({ objectId: companies.id, createdBy: ANNA, at: later(2) })
      await write(s, { recordId: a.id }, ca, { name: 'Acme', domains: 'acme.com' })
      await write(s, { recordId: b.id }, ca, { name: 'Beta' })
      const ea = await s.addEntry({ listId: list.id, recordId: a.id, createdBy: ANNA, at: AT })
      const eb = await s.addEntry({ listId: list.id, recordId: b.id, createdBy: ANNA, at: AT })
      await expect(s.addEntry({ listId: list.id, recordId: a.id, createdBy: ANNA, at: AT })).rejects.toThrow(/already/)
      await write(s, { entryId: ea.id }, la, { round_stage: 'Term sheet' })
      await write(s, { entryId: eb.id }, la, { round_stage: 'Intro' })
      const scope: QueryScope = { object: companies, list, recordAttributes: ca, entryAttributes: la, viewerId: null }
      const run = async (filter: FilterInput | null, sorts: SortSpec[] = []) => (await s.query(compileQuery(scope, { filter, sorts, limit: 50, offset: 0 }))).rows
      expect(await run(null, [{ attribute: 'round_stage', direction: 'asc' }])).toEqual([{ recordId: b.id, entryId: eb.id }, { recordId: a.id, entryId: ea.id }])
      expect(await run({ round_stage: 'term sheet' })).toEqual([{ recordId: a.id, entryId: ea.id }])
      expect(await run({ domains: 'https://www.acme.com/about' })).toEqual([{ recordId: a.id, entryId: ea.id }])
      expect((await s.entryCounts()).get(list.id)).toBe(2)
    })

    it('search: text of the given attributes, case-insensitive, one hit per record, newest first', async () => {
      const s = await fresh()
      const { people, pa } = await seeded(s)
      const a = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      const b = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: later(1) })
      await write(s, { recordId: a.id }, pa, { name: 'Ada Acme', email_addresses: 'ada@acme.com' })
      await write(s, { recordId: b.id }, pa, { name: 'Bob', email_addresses: 'bob@acme.com', job_title: 'Acme fan' })
      const ids = ['name', 'email_addresses'].map((x) => pa.find((y) => y.slug === x)!.id)
      expect((await s.search('ACME', ids, 10)).map((h) => h.recordId)).toEqual([b.id, a.id])
      expect((await s.search('acme', ids, 1)).map((h) => h.recordId)).toEqual([b.id])
      expect(await s.search('100%', ids, 10)).toEqual([])
    })

    it('delete: a record takes its values, entries, notes and the relation values pointing at it', async () => {
      const s = await fresh()
      const { people, companies, pa, ca } = await seeded(s)
      const p = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      const c = await s.createRecord({ objectId: companies.id, createdBy: ANNA, at: AT })
      await write(s, { recordId: p.id }, pa, { company: c.id, name: 'P' })
      const list = await s.addList({ objectId: people.id, slug: 'hiring', title: 'Hiring', visibility: 'team', sharedUserIds: [], sharedGroupIds: [], createdAt: AT, createdBy: ANNA })
      const e = await s.addEntry({ listId: list.id, recordId: p.id, createdBy: ANNA, at: AT })
      await s.addNote({ recordId: p.id, title: null, body: 'met', by: ANNA, at: AT })
      expect(await s.deleteRecord(p.id)).toBe(true)
      expect(await s.deleteRecord(p.id)).toBe(false)
      expect(await s.record(p.id)).toBeNull()
      expect(await s.entry(e.id)).toBeNull()
      expect(await s.notes(p.id)).toEqual([])
      expect((await s.currentValues({ recordIds: [c.id] })).filter((v) => v.attributeId === ca.find((a) => a.slug === 'team')!.id)).toEqual([])
    })

    it('merge: values combined, entries and notes move, relations repoint, the merged record is gone', async () => {
      const s = await fresh()
      const { people, companies, pa, ca } = await seeded(s)
      const keep = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      const gone = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      const acme = await s.createRecord({ objectId: companies.id, createdBy: ANNA, at: AT })
      await write(s, { recordId: keep.id }, pa, { name: 'Ada', email_addresses: 'ada@acme.com' })
      await write(s, { recordId: gone.id }, pa, { name: 'Ada Lovelace', email_addresses: 'ada@home.org', job_title: 'CEO', company: acme.id })
      const l1 = await s.addList({ objectId: people.id, slug: 'one', title: 'One', visibility: 'team', sharedUserIds: [], sharedGroupIds: [], createdAt: AT, createdBy: ANNA })
      const l2 = await s.addList({ objectId: people.id, slug: 'two', title: 'Two', visibility: 'team', sharedUserIds: [], sharedGroupIds: [], createdAt: AT, createdBy: ANNA })
      const k1 = await s.addEntry({ listId: l1.id, recordId: keep.id, createdBy: ANNA, at: AT })
      await s.addEntry({ listId: l1.id, recordId: gone.id, createdBy: ANNA, at: AT })
      const g2 = await s.addEntry({ listId: l2.id, recordId: gone.id, createdBy: ANNA, at: AT })
      await s.addNote({ recordId: gone.id, title: null, body: 'note', by: ANNA, at: AT })
      // What the tool plans: the kept record takes the merged one's emails, title and company.
      const plan = await planWrites(
        { recordId: keep.id },
        [
          { attribute: pa.find((a) => a.slug === 'email_addresses')!, mode: 'add', values: [parseValue(pa.find((a) => a.slug === 'email_addresses')!, 'ada@home.org', { isMember: () => true })] },
          { attribute: pa.find((a) => a.slug === 'job_title')!, mode: 'set', values: [parseValue(pa.find((a) => a.slug === 'job_title')!, 'CEO', { isMember: () => true })] },
          { attribute: pa.find((a) => a.slug === 'company')!, mode: 'set', values: [parseValue(pa.find((a) => a.slug === 'company')!, acme.id, { isMember: () => true })] },
        ],
        ANNA,
        io(s),
      )
      await s.mergeRecords(keep.id, gone.id, plan.changes, ANNA, later(1))
      expect(await s.record(gone.id)).toBeNull()
      const now = await s.currentValues({ recordIds: [keep.id] })
      expect(now.map((v) => v.data.text ?? v.data.refRecordId).sort()).toEqual(['Ada', 'CEO', acme.id, 'ada@acme.com', 'ada@home.org'].sort())
      expect((await s.entriesOfRecord(keep.id)).map((e) => e.id).sort()).toEqual([k1.id, g2.id].sort())
      expect((await s.entriesOfRecords([keep.id])).map((e) => e.id).sort()).toEqual([k1.id, g2.id].sort())
      expect(await s.entriesOfRecords([])).toEqual([])
      expect((await s.notes(keep.id)).length).toBe(1)
      const team = (await s.currentValues({ recordIds: [acme.id] })).filter((v) => v.attributeId === ca.find((a) => a.slug === 'team')!.id)
      expect(team.map((v) => v.data.refRecordId)).toEqual([keep.id])
    })

    it('lists, views and notes: add, update, delete; deleting a list takes its entries, list attributes and views', async () => {
      const s = await fresh()
      const { people } = await seeded(s)
      expect(await s.hasData()).toBe(false)
      const l = await s.addList({ objectId: people.id, slug: 'hiring', title: 'Hiring', visibility: 'private', sharedUserIds: ['ben', 'ben'], sharedGroupIds: [], createdAt: AT, createdBy: ANNA })
      expect(await s.hasData()).toBe(true)
      expect(l.sharedUserIds).toEqual(['ben'])
      await expect(s.addList({ objectId: people.id, slug: 'hiring', title: 'Again', visibility: 'team', sharedUserIds: [], sharedGroupIds: [], createdAt: AT, createdBy: ANNA })).rejects.toThrow(/exists already/)
      expect(await s.updateList(l.id, { title: 'Hiring 2027', visibility: 'team', sharedGroupIds: ['g1'] })).toMatchObject({ title: 'Hiring 2027', visibility: 'team', sharedGroupIds: ['g1'], sharedUserIds: ['ben'] })
      expect((await s.list('hiring'))!.id).toBe(l.id)
      const v = await s.addView({ objectId: null, listId: l.id, title: 'Board', kind: 'board', filter: { name: { $not_empty: true } }, sorts: [{ attribute: 'name', direction: 'asc' }], groupBy: 'stage', columns: [{ attribute: 'name', width: 240 }], sumAttribute: null, visibility: 'personal', ownerId: 'anna' }, AT)
      expect(await s.updateView(v.id, { title: 'Pipeline', filter: null, columns: [] }, later(5))).toMatchObject({ title: 'Pipeline', filter: null, columns: [], kind: 'board', sumAttribute: null, updatedAt: later(5) })
      expect(await s.updateView(v.id, { sumAttribute: 'value' }, later(6))).toMatchObject({ title: 'Pipeline', sumAttribute: 'value' })
      expect(await s.updateView(v.id, { sumAttribute: null }, later(7))).toMatchObject({ sumAttribute: null })
      const r = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      const e = await s.addEntry({ listId: l.id, recordId: r.id, createdBy: ANNA, at: AT })
      expect(await s.entryOf(l.id, r.id)).toEqual(e)
      const n = await s.addNote({ recordId: r.id, title: 'Call', body: 'Talked', by: ANNA, at: AT })
      expect(await s.updateNote(n.id, { body: 'Talked twice' }, AI, later(1))).toMatchObject({ title: 'Call', body: 'Talked twice', updatedBy: AI, createdBy: ANNA })
      expect(await s.deleteNote(n.id)).toBe(true)
      expect(await s.deleteList(l.id)).toBe(true)
      expect(await s.entry(e.id)).toBeNull()
      expect(await s.view(v.id)).toBeNull()
      expect(await s.list(l.id)).toBeNull()
    })

    it('anchors: never-checked records first, then stale ones; outcomes are kept', async () => {
      const s = await fresh()
      const { people, deals } = await seeded(s)
      const a = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      const b = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: later(1) })
      await s.createRecord({ objectId: deals.id, createdBy: ANNA, at: AT })
      await s.setAnchor(a.id, { brainEntityId: 'ent-1', checkedAt: later(10), error: null })
      expect((await s.anchorQueue([people.id], later(5), 10)).map((r) => r.id)).toEqual([b.id])
      expect((await s.anchorQueue([people.id], later(20), 10)).map((r) => r.id)).toEqual([b.id, a.id])
      expect(await s.record(a.id)).toMatchObject({ brainEntityId: 'ent-1', anchorCheckedAt: later(10), anchorError: null })
    })

    it('forgetMember: their personal views go, list shares drop them, member values naming them end', async () => {
      const s = await fresh()
      const { deals, da } = await seeded(s)
      const l = await s.addList({ objectId: deals.id, slug: 'q1', title: 'Q1', visibility: 'private', sharedUserIds: ['anna', 'ben'], sharedGroupIds: [], createdAt: AT, createdBy: ANNA })
      const mine = await s.addView({ objectId: deals.id, listId: null, title: 'Mine', kind: 'table', filter: null, sorts: [], groupBy: null, columns: [], sumAttribute: null, visibility: 'personal', ownerId: 'ben' }, AT)
      const shared = await s.addView({ objectId: deals.id, listId: null, title: 'Team', kind: 'table', filter: null, sorts: [], groupBy: null, columns: [], sumAttribute: null, visibility: 'shared', ownerId: 'ben' }, AT)
      const d = await s.createRecord({ objectId: deals.id, createdBy: ANNA, at: AT })
      await write(s, { recordId: d.id }, da, { name: 'D', stage: 'Lead', owner: 'ben' })
      await s.forgetMember('ben', later(1))
      expect(await s.view(mine.id)).toBeNull()
      expect(await s.view(shared.id)).not.toBeNull()
      expect((await s.list(l.id))!.sharedUserIds).toEqual(['anna'])
      expect((await s.currentValues({ recordIds: [d.id] })).some((v) => v.data.memberId === 'ben')).toBe(false)
    })

    it('sync sources: one per kind (and list), created on first put, switched and moved on; a cursor kept verbatim and reset with null', async () => {
      const s = await fresh()
      expect(await s.syncSources()).toEqual([])
      expect(await s.syncSource('contacts', null)).toBeNull()
      const c = await s.putSyncSource({ kind: 'contacts', listId: null, by: 'ada', at: AT, on: true, keepSyncing: false })
      expect(c).toMatchObject({ kind: 'contacts', listId: null, on: true, keepSyncing: false, cursor: null, lastRunAt: null, lastError: null, createdBy: 'ada', createdAt: AT, updatedAt: AT })
      const cursor = { updatedAt: '2026-12-15T10:00:00.123456+00:00', id: 'c-9' }
      const moved = await s.putSyncSource({ kind: 'contacts', listId: null, by: null, at: later(1), cursor, lastRunAt: later(1), lastError: 'Contacts is off' })
      expect(moved).toMatchObject({ id: c.id, on: true, keepSyncing: false, cursor, lastRunAt: later(1), lastError: 'Contacts is off', createdBy: 'ada', updatedAt: later(1) })
      expect((await s.putSyncSource({ kind: 'contacts', listId: null, by: null, at: later(2), cursor: null, lastError: null })).cursor).toBeNull()
      const l1 = await s.putSyncSource({ kind: 'email_list', listId: 'list-1', by: 'ada', at: AT, on: true })
      // Created later than list-1: sources list by kind, then creation time (the id only breaks a same-instant tie).
      await s.putSyncSource({ kind: 'email_list', listId: 'list-2', by: 'ada', at: later(3) })
      expect(l1).toMatchObject({ kind: 'email_list', listId: 'list-1', on: true, keepSyncing: true })
      expect((await s.syncSources()).map((x) => [x.kind, x.listId, x.on])).toEqual([
        ['contacts', null, true],
        ['email_list', 'list-1', true],
        ['email_list', 'list-2', false],
      ])
      expect((await s.syncSource('email_list', 'list-1'))!.id).toBe(l1.id)
    })

    it('sync links: one per source entry; base, time and error change; counts per source; errors newest first; a record deleted takes its links, a merge moves them', async () => {
      const s = await fresh()
      const { people } = await seeded(s)
      const p = await s.createRecord({ objectId: people.id, createdBy: SYNC, at: AT })
      const q = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      expect((await s.record(p.id))!.createdBy).toEqual(SYNC)
      const a = await s.addSyncLink({ sourceKind: 'contacts', sourceId: 'c-1', listId: null, recordId: p.id, base: {}, syncedAt: AT, lastError: null })
      await expect(s.addSyncLink({ sourceKind: 'contacts', sourceId: 'c-1', listId: null, recordId: q.id, base: {}, syncedAt: AT, lastError: null })).rejects.toThrow(/linked to a record already/)
      const b = await s.addSyncLink({ sourceKind: 'email', sourceId: 'm-1', listId: 'list-1', recordId: p.id, base: {}, syncedAt: AT, lastError: null })
      await s.addSyncLink({ sourceKind: 'email', sourceId: 'm-2', listId: 'list-1', recordId: q.id, base: {}, syncedAt: AT, lastError: null })
      await s.addSyncLink({ sourceKind: 'email', sourceId: 'm-3', listId: 'list-2', recordId: p.id, base: {}, syncedAt: AT, lastError: null })
      await s.updateSyncLink(a.id, { base: { name: ['Ada'], email_addresses: ['ada@acme.com'] }, syncedAt: later(5), lastError: 'Contacts did not take it' })
      await s.updateSyncLink(b.id, { lastError: 'An address another record holds' })
      expect(await s.syncLink('contacts', 'c-1')).toEqual({ ...a, base: { name: ['Ada'], email_addresses: ['ada@acme.com'] }, syncedAt: later(5), lastError: 'Contacts did not take it' })
      expect(await s.syncLink('contacts', 'nope')).toBeNull()
      expect(Object.fromEntries(await s.syncLinkCounts())).toEqual({ contacts: 1, 'email:list-1': 2, 'email:list-2': 1 })
      expect((await s.syncLinkErrors(10)).map((l) => l.sourceId)).toEqual(['c-1', 'm-1'])
      expect((await s.syncLinkErrors(1)).map((l) => l.sourceId)).toEqual(['c-1'])
      await s.updateSyncLink(a.id, { lastError: null })
      expect((await s.syncLink('contacts', 'c-1'))!.lastError).toBeNull()

      // A merge moves the merged record's links to the kept one.
      await s.mergeRecords(q.id, p.id, [], ANNA, later(10))
      expect((await s.syncLink('contacts', 'c-1'))!.recordId).toBe(q.id)
      expect((await s.syncLink('email', 'm-3'))!.recordId).toBe(q.id)
      expect(Object.fromEntries(await s.syncLinkCounts())).toEqual({ contacts: 1, 'email:list-1': 1, 'email:list-2': 1 })
      // A record deleted takes its links (the contact stays where it is).
      await s.deleteRecord(q.id)
      expect(await s.syncLink('contacts', 'c-1')).toBeNull()
      expect(await s.syncLinkCounts()).toEqual(new Map())
      const r = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      const c = await s.addSyncLink({ sourceKind: 'contacts', sourceId: 'c-2', listId: null, recordId: r.id, base: {}, syncedAt: AT, lastError: null })
      expect(await s.deleteSyncLink(c.id)).toBe(true)
      expect(await s.deleteSyncLink(c.id)).toBe(false)
    })

    it('a sync write counts like a member’s: it replaces a member’s value, and the AI never replaces a sync’s', async () => {
      const s = await fresh()
      const { people, pa } = await seeded(s)
      const p = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      await write(s, { recordId: p.id }, pa, { job_title: 'CEO' }, ANNA)
      expect((await write(s, { recordId: p.id }, pa, { job_title: 'CTO' }, SYNC, later(1))).kept).toEqual([])
      const title = pa.find((a) => a.slug === 'job_title')!
      expect((await s.currentValues({ recordIds: [p.id] })).find((v) => v.attributeId === title.id)).toMatchObject({ data: { text: 'CTO' }, setBy: SYNC })
      expect((await write(s, { recordId: p.id }, pa, { job_title: 'Founder' }, AI, later(2))).kept).toEqual([title.id])
      expect((await write(s, { recordId: p.id }, pa, { job_title: 'Chair' }, ANNA, later(3))).kept).toEqual([])
    })

    it('lastChanges: per record and attribute, the latest value added or ended', async () => {
      const s = await fresh()
      const { people, pa } = await seeded(s)
      const p = await s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      const title = pa.find((a) => a.slug === 'job_title')!
      const name = pa.find((a) => a.slug === 'name')!
      await write(s, { recordId: p.id }, pa, { job_title: 'CEO', name: 'Ada' }, ANNA, later(1))
      await write(s, { recordId: p.id }, pa, { job_title: null }, ANNA, later(7))
      const got = await s.lastChanges([p.id], [title.id, name.id, pa.find((a) => a.slug === 'linkedin')!.id])
      expect(got.get(`${p.id}|${title.id}`)).toEqual(later(7))
      expect(got.get(`${p.id}|${name.id}`)).toEqual(later(1))
      expect(got.size).toBe(2)
      expect(await s.lastChanges([], [title.id])).toEqual(new Map())
    })

    it('syncPushQueue: contacts links whose record changed after they synced — not by the Contacts sync itself, but any end; least recently synced first', async () => {
      const s = await fresh()
      const { people, pa } = await seeded(s)
      const synced = pa.filter((a) => ['name', 'job_title', 'email_addresses'].includes(a.slug)).map((a) => a.id)
      const mk = async () => s.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
      const [byMember, bySync, byEmail, cleared, untouched, otherAttr, audience] = await Promise.all([mk(), mk(), mk(), mk(), mk(), mk(), mk()])
      await write(s, { recordId: cleared.id }, pa, { job_title: 'CEO' }, SYNC, AT)
      const link = (r: { id: string }, id: string, at: Date, kind: 'contacts' | 'email' = 'contacts') =>
        s.addSyncLink({ sourceKind: kind, sourceId: id, listId: kind === 'email' ? 'list-1' : null, recordId: r.id, base: {}, syncedAt: at, lastError: null })
      await link(byMember, 'c-member', later(3))
      await link(bySync, 'c-sync', later(1))
      await link(byEmail, 'c-email', later(2))
      await link(cleared, 'c-cleared', later(1))
      await link(untouched, 'c-untouched', later(1))
      await link(otherAttr, 'c-other', later(1))
      await link(audience, 'm-audience', later(1), 'email')
      await write(s, { recordId: byMember.id }, pa, { name: 'Ada' }, ANNA, later(5))
      await write(s, { recordId: bySync.id }, pa, { name: 'Ben' }, SYNC, later(5))
      await write(s, { recordId: byEmail.id }, pa, { name: 'Cy' }, { kind: 'sync', id: 'email' }, later(5))
      await write(s, { recordId: cleared.id }, pa, { job_title: null }, ANNA, later(5))
      await write(s, { recordId: untouched.id }, pa, { name: 'Dee' }, ANNA, AT)
      await write(s, { recordId: otherAttr.id }, pa, { description: 'met at the fair' }, ANNA, later(5))
      await write(s, { recordId: audience.id }, pa, { name: 'Eve' }, ANNA, later(5))
      expect((await s.syncPushQueue(synced, 10)).map((l) => l.sourceId)).toEqual(['c-cleared', 'c-email', 'c-member'])
      expect((await s.syncPushQueue(synced, 1)).length).toBe(1)
      expect(await s.syncPushQueue([], 10)).toEqual([])
    })
  })
}
