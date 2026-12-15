import { beforeEach, describe, expect, it } from 'vitest'
import type { ContactsSyncEntry } from 'eigen-sdk/official'
import { bindTestHost } from 'eigen-sdk/official/test-kernel'
import { crmTick } from './live'
import { InMemoryCrmStore } from './memory-store'
import { seedStandard } from './seed'
import { ANNA, write } from './store-contract'
import { CONTACTS_OFF, PLAN_OFF, reconcile, reconcileField, runSyncPass, type FieldInput, type ReconcileRules, type SyncDeps, type SyncRun } from './sync'
import { ContactsSyncNotFound, fakePorts, memoryAudience, memoryContacts, type MemoryAudience, type MemoryContacts } from './sync-fakes'
import type { Attribute, CrmEvent, SyncField } from './types'

bindTestHost()

const T0 = new Date('2026-12-15T10:00:00.000Z')
const at = (min: number) => new Date(T0.getTime() + min * 60_000)

// ── reconcile (pure) ──────────────────────────────────────────────────────────────────────────

const TWO_WAY: ReconcileRules = { push: true, addOnly: new Set(), sourceNeedsValue: new Set(['name']) }
const NO_PUSH: ReconcileRules = { push: false, addOnly: new Set(), sourceNeedsValue: new Set(['name']) }
const AUDIENCE: ReconcileRules = { push: false, addOnly: new Set(['email_addresses']), sourceNeedsValue: new Set() }

const f = (field: SyncField, base: string[] | undefined, s: string[], sMin: number | null, c: string[], cMin: number | null): FieldInput => ({
  field,
  base,
  source: { values: s, at: sMin === null ? null : at(sMin) },
  crm: { values: c, at: cMin === null ? null : at(cMin) },
})

describe('reconcileField: three ways, the last edit wins', () => {
  it('1. source and CRM agree: nothing to write; the base becomes that value (sets ignore order, organisations and addresses ignore case)', () => {
    expect(reconcileField(f('job_title', ['CTO'], ['CEO'], 5, ['CEO'], 1), TWO_WAY)).toEqual({ field: 'job_title', action: 'none', value: [], base: ['CEO'] })
    expect(reconcileField(f('phone_numbers', undefined, ['+49 2', '+49 1'], 5, ['+49 1', '+49 2'], 1), TWO_WAY).action).toBe('none')
    expect(reconcileField(f('company', undefined, ['ACME GmbH'], 5, ['Acme GmbH'], 1), TWO_WAY).action).toBe('none')
    expect(reconcileField(f('email_addresses', undefined, ['Ada@Acme.com'], 5, ['ada@acme.com'], 1), TWO_WAY).action).toBe('none')
    expect(reconcileField(f('name', undefined, ['Ada'], 5, ['ada'], 1), TWO_WAY).action).not.toBe('none')
  })

  it('2. only the source changed (CRM = base): the CRM takes it', () => {
    expect(reconcileField(f('job_title', ['CTO'], ['CEO'], 1, ['CTO'], 9), TWO_WAY)).toEqual({ field: 'job_title', action: 'to_crm', value: ['CEO'], base: ['CEO'] })
    expect(reconcileField(f('job_title', ['CTO'], [], 1, ['CTO'], 9), TWO_WAY)).toEqual({ field: 'job_title', action: 'to_crm', value: [], base: [] })
  })

  it('3. only the CRM changed (source = base): pushed when allowed (base := CRM), else nothing (base := source)', () => {
    expect(reconcileField(f('job_title', ['CTO'], ['CTO'], 9, ['CEO'], 1), TWO_WAY)).toEqual({ field: 'job_title', action: 'to_source', value: ['CEO'], base: ['CEO'] })
    expect(reconcileField(f('job_title', ['CTO'], ['CTO'], 9, ['CEO'], 1), NO_PUSH)).toEqual({ field: 'job_title', action: 'none', value: [], base: ['CTO'] })
    expect(reconcileField(f('job_title', ['CTO'], ['CTO'], 9, [], 1), TWO_WAY)).toEqual({ field: 'job_title', action: 'to_source', value: [], base: [] })
  })

  it('4. both changed: the later edit wins; a tie keeps the CRM’s', () => {
    expect(reconcileField(f('job_title', ['CTO'], ['CEO'], 5, ['Founder'], 4), TWO_WAY)).toMatchObject({ action: 'to_crm', value: ['CEO'] })
    expect(reconcileField(f('job_title', ['CTO'], ['CEO'], 4, ['Founder'], 5), TWO_WAY)).toMatchObject({ action: 'to_source', value: ['Founder'] })
    expect(reconcileField(f('job_title', ['CTO'], ['CEO'], 5, ['Founder'], 5), TWO_WAY)).toMatchObject({ action: 'to_source', value: ['Founder'] })
    expect(reconcileField(f('job_title', ['CTO'], ['CEO'], 4, ['Founder'], 5), NO_PUSH)).toEqual({ field: 'job_title', action: 'none', value: [], base: ['CEO'] })
  })

  it('4. no base yet (the import): an empty side takes the other’s value, else the later edit wins', () => {
    expect(reconcileField(f('job_title', undefined, ['CEO'], 1, [], null), TWO_WAY)).toMatchObject({ action: 'to_crm', value: ['CEO'] })
    expect(reconcileField(f('job_title', undefined, [], 9, ['CEO'], 1), TWO_WAY)).toMatchObject({ action: 'to_source', value: ['CEO'], base: ['CEO'] })
    expect(reconcileField(f('job_title', undefined, [], 9, ['CEO'], 1), NO_PUSH)).toMatchObject({ action: 'none', base: [] })
    expect(reconcileField(f('job_title', undefined, ['CEO'], 9, ['CTO'], 1), TWO_WAY)).toMatchObject({ action: 'to_crm', value: ['CEO'] })
    expect(reconcileField(f('job_title', undefined, ['CEO'], 1, ['CTO'], 9), TWO_WAY)).toMatchObject({ action: 'to_source', value: ['CTO'] })
    expect(reconcileField(f('job_title', undefined, ['CEO'], null, ['CTO'], 1), TWO_WAY)).toMatchObject({ action: 'to_source', value: ['CTO'] })
  })

  it('a contact always has a name: a CRM name cleared is never pushed empty; the CRM takes the contact’s', () => {
    expect(reconcileField(f('name', ['Ada'], ['Ada'], 1, [], 9), TWO_WAY)).toMatchObject({ action: 'to_crm', value: ['Ada'] })
    expect(reconcileField(f('name', ['Ada'], ['Ada'], 1, [], 9), NO_PUSH)).toMatchObject({ action: 'none' })
  })

  it('add-only (the audience’s addresses): only what the CRM lacks is added; an address a member removed stays removed', () => {
    expect(reconcileField(f('email_addresses', undefined, ['eve@x.com'], 5, ['eve@x.com', 'eve@work.com'], 1), AUDIENCE)).toMatchObject({ action: 'none', base: ['eve@x.com'] })
    expect(reconcileField(f('email_addresses', undefined, ['eve@x.com'], 5, ['eve@work.com'], 1), AUDIENCE)).toEqual({ field: 'email_addresses', action: 'to_crm', value: ['eve@x.com'], base: ['eve@x.com'] })
    expect(reconcileField(f('email_addresses', ['eve@x.com'], ['eve@x.com'], 5, ['eve@work.com'], 9), AUDIENCE)).toMatchObject({ action: 'none', base: ['eve@x.com'] })
    expect(reconcileField(f('email_addresses', ['eve@x.com'], ['eve@new.com'], 5, ['eve@x.com'], 1), AUDIENCE)).toMatchObject({ action: 'to_crm', value: ['eve@new.com'] })
  })

  it('reconcile: the CRM’s writes, one patch for the contact with only what is pushed (LinkedIn as a one-item list or none), and the new base', () => {
    const r = reconcile(
      [
        f('name', ['Ada'], ['Ada Lovelace'], 5, ['Ada'], 1),
        f('job_title', ['CTO'], ['CTO'], 5, [], 6),
        f('company', ['Acme'], ['Acme'], 5, ['Analytical Engines'], 6),
        f('phone_numbers', ['+49 1'], ['+49 1'], 5, ['+49 1', '+49 2'], 6),
        f('linkedin', [], [], 5, ['https://linkedin.com/in/ada'], 6),
        f('email_addresses', ['ada@acme.com'], ['ada@acme.com'], 5, ['ada@acme.com'], 1),
      ],
      TWO_WAY,
      { name: ['Ada'] },
    )
    expect(r.crm).toEqual([{ field: 'name', mode: 'set', values: ['Ada Lovelace'] }])
    expect(r.patch).toEqual({ title: null, organisation: 'Analytical Engines', channels: { phone: ['+49 1', '+49 2'], linkedin: ['https://linkedin.com/in/ada'] } })
    expect(r.base).toMatchObject({ name: ['Ada Lovelace'], job_title: [], company: ['Analytical Engines'], email_addresses: ['ada@acme.com'] })
    expect(reconcile([f('job_title', ['CTO'], ['CTO'], 5, ['CTO'], 1)], TWO_WAY, {}).patch).toBeNull()
  })
})

// ── passes over the in-memory store, Contacts and the audience ───────────────────────────────

let now: Date
let store: InMemoryCrmStore
let contacts: MemoryContacts
let audience: MemoryAudience
let ports: ReturnType<typeof fakePorts>
let emitted: Array<{ type: CrmEvent; payload: Record<string, unknown> }>
let plan: boolean
let deps: SyncDeps
let pa: Attribute[]

beforeEach(async () => {
  now = at(0)
  store = new InMemoryCrmStore()
  await seedStandard(store, at(-1000))
  contacts = memoryContacts(() => now)
  audience = memoryAudience(() => now)
  ports = fakePorts(contacts, audience)
  emitted = []
  plan = true
  deps = { store, now: () => now, emit: async (type, payload) => void emitted.push({ type, payload }), planIncludes: async () => plan, ports }
  pa = await store.attributes({ objectId: (await store.object('people'))!.id })
})

const step = (min: number) => (now = at(min))
const pass = () => runSyncPass(deps)
const turnOn = (kind: 'contacts' | 'email_list', o: { listId?: string; keepSyncing?: boolean } = {}) =>
  store.putSyncSource({ kind, listId: o.listId ?? null, by: 'ada', at: now, on: true, keepSyncing: o.keepSyncing ?? true, cursor: null })
/** An edit made in Contacts now (its updatedAt moves). */
const editContact = (id: string, patch: Partial<ContactsSyncEntry>) => contacts.put({ ...contacts.peek(id)!, ...patch, updatedAt: now.toISOString() })

/** A person's synced fields as text (the company as its name), and who set each. */
async function person(recordId: string) {
  const cur = await store.currentValues({ recordIds: [recordId] })
  const out: Record<string, string[]> = {}
  const by: Record<string, string> = {}
  for (const a of pa) {
    const mine = cur.filter((v) => v.attributeId === a.id)
    if (mine.length === 0) continue
    if (a.slug === 'company') {
      const companies = await store.attributes({ objectId: (await store.object('companies'))!.id })
      const nameId = companies.find((x) => x.slug === 'name')!.id
      const theirs = await store.currentValues({ recordIds: mine.map((v) => v.data.refRecordId!) })
      out.company = theirs.filter((v) => v.attributeId === nameId).map((v) => v.data.text!)
    } else out[a.slug] = mine.map((v) => v.data.text!).sort()
    by[a.slug] = `${mine[0]!.setBy.kind}:${mine[0]!.setBy.id}`
  }
  return { values: out, by }
}

async function newPerson(values: Record<string, unknown>, min = -500) {
  const r = await store.createRecord({ objectId: (await store.object('people'))!.id, createdBy: ANNA, at: at(min) })
  await write(store, { recordId: r.id }, pa, values, ANNA, at(min))
  return r.id
}

const zero: SyncRun = { created: 0, updated: 0, pushed: 0, linked: 0, unlinked: 0, errors: 0 }

describe('the sync pass: Contacts', () => {
  it('imports the team’s contacts: matched by an address or created, organisation as a company, LinkedIn as a link; private contacts never come in; values are the sync’s', async () => {
    const ada = await newPerson({ name: 'Ada', email_addresses: 'ada@acme.com', job_title: 'CTO', phone_numbers: '+49 30 1' })
    contacts.put({ id: 'c1', name: 'Ada Lovelace', organisation: 'Acme', title: 'CEO', channels: [{ type: 'email', value: 'ada@acme.com' }, { type: 'linkedin', value: 'linkedin.com/in/ada' }, { type: 'website', value: 'https://ada.dev' }] })
    contacts.put({ id: 'c2', name: 'Private Pete', organisation: null, title: null, channels: [{ type: 'email', value: 'pete@acme.com' }], shared: false })
    contacts.put({ id: 'c3', name: 'Bob', organisation: null, title: null, channels: [] })
    await turnOn('contacts')
    step(1)

    const run = await pass()
    expect(run).toEqual({ ...zero, created: 1, updated: 1, linked: 2, pushed: 1 })
    const linkA = (await store.syncLink('contacts', 'c1'))!
    expect(linkA.recordId).toBe(ada)
    expect(await store.syncLink('contacts', 'c2')).toBeNull()
    const got = await person(ada)
    // The contact is newer than the member's title: it wins; the CRM's phone the contact lacked goes to Contacts.
    expect(got.values).toMatchObject({ name: ['Ada Lovelace'], job_title: ['CEO'], company: ['Acme'], linkedin: ['https://linkedin.com/in/ada'], email_addresses: ['ada@acme.com'], phone_numbers: ['+49 30 1'] })
    expect(got.by).toMatchObject({ name: 'sync:contacts', job_title: 'sync:contacts', phone_numbers: 'member:anna' })
    expect(contacts.writes).toEqual([{ id: 'c1', patch: { channels: { phone: ['+49 30 1'] } } }])
    expect(contacts.peek('c1')!.channels).toContainEqual({ type: 'website', value: 'https://ada.dev' })
    const bob = (await store.syncLink('contacts', 'c3'))!.recordId
    expect((await person(bob)).values).toEqual({ name: ['Bob'] })
    expect((await store.record(bob))!.createdBy).toEqual({ kind: 'sync', id: 'contacts' })
    expect(emitted.filter((e) => e.type === 'crm.record_created').map((e) => e.payload.reason)).toEqual(['sync', 'sync'])
    expect(emitted.find((e) => e.type === 'crm.record_updated')!.payload).toMatchObject({ recordId: ada, by: { kind: 'sync', id: 'contacts' } })
    const source = (await store.syncSource('contacts', null))!
    expect(source).toMatchObject({ on: true, lastRunAt: at(1), lastError: null })
    expect(source.cursor).toEqual({ updatedAt: at(0).toISOString(), id: 'c3' })

    // Nothing loops: the next passes write nothing, push nothing.
    emitted = []
    step(2)
    expect(await pass()).toEqual(zero)
    step(3)
    expect(await pass()).toEqual(zero)
    expect(contacts.writes.length).toBe(1)
    expect(emitted).toEqual([])
  })

  it('keeps both sides in step: a member’s edit goes to Contacts, an edit in Contacts comes back, the later edit wins per field', async () => {
    contacts.put({ id: 'c1', name: 'Ada', organisation: 'Acme', title: 'CTO', channels: [{ type: 'email', value: 'ada@acme.com' }] })
    await turnOn('contacts')
    step(1)
    await pass()
    const ada = (await store.syncLink('contacts', 'c1'))!.recordId

    step(2)
    await write(store, { recordId: ada }, pa, { job_title: 'CEO' }, ANNA, now)
    step(3)
    expect(await pass()).toMatchObject({ pushed: 1 })
    expect(contacts.peek('c1')!.title).toBe('CEO')

    step(4)
    editContact('c1', { name: 'Ada Lovelace', organisation: 'Analytical Engines' })
    step(5)
    expect(await pass()).toMatchObject({ updated: 1, pushed: 0 })
    expect((await person(ada)).values).toMatchObject({ name: ['Ada Lovelace'], company: ['Analytical Engines'], job_title: ['CEO'] })

    // Both edit the title: the member at 6, Contacts at 7 → Contacts’ wins.
    step(6)
    await write(store, { recordId: ada }, pa, { job_title: 'Chair' }, ANNA, now)
    step(7)
    editContact('c1', { title: 'Founder' })
    step(8)
    await pass()
    expect((await person(ada)).values.job_title).toEqual(['Founder'])
    expect(contacts.peek('c1')!.title).toBe('Founder')
  })

  it('an organisation names the Company whose name equals it (ignoring case), else the sync creates one', async () => {
    const companies = (await store.object('companies'))!
    const ca = await store.attributes({ objectId: companies.id })
    const acme = await store.createRecord({ objectId: companies.id, createdBy: ANNA, at: at(-10) })
    await write(store, { recordId: acme.id }, ca, { name: 'Acme GmbH' }, ANNA, at(-10))
    contacts.put({ id: 'c1', name: 'Ada', organisation: '  acme gmbh ', title: null, channels: [] })
    contacts.put({ id: 'c2', name: 'Ben', organisation: 'Globex', title: null, channels: [] })
    await turnOn('contacts')
    step(1)
    await pass()
    const company = async (id: string) => (await store.currentValues({ recordIds: [(await store.syncLink('contacts', id))!.recordId] })).find((v) => v.attributeId === pa.find((a) => a.slug === 'company')!.id)!.data.refRecordId
    expect(await company('c1')).toBe(acme.id)
    const globex = (await company('c2'))!
    expect((await store.record(globex))!.createdBy).toEqual({ kind: 'sync', id: 'contacts' })
    expect(emitted.some((e) => e.type === 'crm.record_created' && e.payload.recordId === globex && e.payload.reason === 'sync')).toBe(true)
  })

  it('deletes don’t cross: a contact gone or unshared drops its link (the record stays); a record deleted drops its link (the contact stays)', async () => {
    contacts.put({ id: 'c1', name: 'Ada', organisation: null, title: null, channels: [{ type: 'email', value: 'ada@acme.com' }] })
    contacts.put({ id: 'c2', name: 'Ben', organisation: null, title: null, channels: [{ type: 'email', value: 'ben@acme.com' }] })
    await turnOn('contacts')
    step(1)
    await pass()
    const ada = (await store.syncLink('contacts', 'c1'))!.recordId
    const ben = (await store.syncLink('contacts', 'c2'))!.recordId

    contacts.remove('c1')
    step(2)
    await write(store, { recordId: ada }, pa, { job_title: 'CEO' }, ANNA, now)
    step(3)
    expect(await pass()).toMatchObject({ unlinked: 1 })
    expect(await store.syncLink('contacts', 'c1')).toBeNull()
    expect(await store.record(ada)).not.toBeNull()

    await store.deleteRecord(ben)
    expect(await store.syncLink('contacts', 'c2')).toBeNull()
    expect(contacts.peek('c2')).not.toBeNull()
  })

  it('a contact Contacts no longer finds when the CRM pushes (ContactsSyncNotFound) drops its link', async () => {
    contacts.put({ id: 'c1', name: 'Ada', organisation: null, title: null, channels: [] })
    await turnOn('contacts')
    step(1)
    await pass()
    const ada = (await store.syncLink('contacts', 'c1'))!.recordId
    step(2)
    await write(store, { recordId: ada }, pa, { job_title: 'CEO' }, ANNA, now)
    contacts.failNext = new ContactsSyncNotFound('c1')
    step(3)
    expect(await pass()).toMatchObject({ unlinked: 1, pushed: 0 })
    expect(await store.syncLink('contacts', 'c1')).toBeNull()
  })

  it('Contacts refusing a push is the link’s error; the base keeps the old value so the next change pushes again', async () => {
    contacts.put({ id: 'c1', name: 'Ada', organisation: null, title: 'CTO', channels: [] })
    await turnOn('contacts')
    step(1)
    await pass()
    const ada = (await store.syncLink('contacts', 'c1'))!.recordId
    step(2)
    await write(store, { recordId: ada }, pa, { job_title: 'CEO' }, ANNA, now)
    contacts.failNext = new Error('Title is too long.')
    step(3)
    expect(await pass()).toMatchObject({ errors: 1, pushed: 0 })
    const link = (await store.syncLink('contacts', 'c1'))!
    expect(link.lastError).toMatch(/Contacts did not take the change: Title is too long\./)
    expect(link.base.job_title).toEqual(['CTO'])
    step(4)
    await write(store, { recordId: ada }, pa, { name: 'Ada L.' }, ANNA, now)
    step(5)
    expect(await pass()).toMatchObject({ pushed: 1, errors: 0 })
    expect(contacts.peek('c1')).toMatchObject({ title: 'CEO', name: 'Ada L.' })
    expect((await store.syncLink('contacts', 'c1'))!.lastError).toBeNull()
  })

  it('one failing field is the link’s error and never stops the other fields or the other contacts', async () => {
    await newPerson({ name: 'X', email_addresses: 'x@a.com' })
    await newPerson({ name: 'Y', email_addresses: 'y@b.com' })
    contacts.put({ id: 'c1', name: 'Xavier', organisation: null, title: 'CEO', channels: [{ type: 'email', value: 'x@a.com' }, { type: 'email', value: 'y@b.com' }] })
    contacts.put({ id: 'c2', name: 'Zoe', organisation: null, title: null, channels: [{ type: 'phone', value: 'call me maybe' }] })
    contacts.put({ id: 'c3', name: 'Ann', organisation: null, title: null, channels: [] })
    await turnOn('contacts')
    step(1)
    const run = await pass()
    expect(run.errors).toBe(2)
    const x = (await store.syncLink('contacts', 'c1'))!
    expect(x.lastError).toMatch(/y@b\.com/)
    expect(x.base.email_addresses).toBeUndefined()
    expect((await person(x.recordId)).values).toMatchObject({ name: ['Xavier'], job_title: ['CEO'], email_addresses: ['x@a.com'] })
    expect((await store.syncLink('contacts', 'c2'))!.lastError).toMatch(/not a phone number/)
    expect((await person((await store.syncLink('contacts', 'c3'))!.recordId)).values.name).toEqual(['Ann'])
  })

  it('a one-off import switches itself off once it has caught up, and pushes nothing', async () => {
    await newPerson({ email_addresses: 'ada@acme.com', phone_numbers: '+49 1' })
    contacts.put({ id: 'c1', name: 'Ada', organisation: null, title: null, channels: [{ type: 'email', value: 'ada@acme.com' }] })
    await turnOn('contacts', { keepSyncing: false })
    step(1)
    expect(await pass()).toMatchObject({ linked: 1, pushed: 0 })
    expect(await store.syncSource('contacts', null)).toMatchObject({ on: false, keepSyncing: false })
    expect(contacts.writes).toEqual([])
    step(2)
    editContact('c1', { title: 'CEO' })
    expect(await pass()).toEqual(zero)
  })

  it('Contacts switched off is the source’s error; Email’s lists still sync', async () => {
    audience.addList({ id: 'l1', name: 'Newsletter', contacts: 0 })
    audience.put({ id: 'm1', listId: 'l1', email: 'eve@x.com', firstName: 'Eve', lastName: null })
    await turnOn('contacts')
    await turnOn('email_list', { listId: 'l1' })
    ports.contactsOn = false
    step(1)
    expect(await pass()).toMatchObject({ created: 1, errors: 1 })
    expect((await store.syncSource('contacts', null))!.lastError).toBe(CONTACTS_OFF)
    expect((await store.syncSource('email_list', 'l1'))!.lastError).toBeNull()
  })

  it('without the CRM in the plan the sync waits, and each source that is on says so', async () => {
    contacts.put({ id: 'c1', name: 'Ada', organisation: null, title: null, channels: [] })
    await turnOn('contacts')
    plan = false
    step(1)
    expect(await pass()).toEqual(zero)
    expect((await store.syncSource('contacts', null))!.lastError).toBe(PLAN_OFF)
    expect(await store.syncLink('contacts', 'c1')).toBeNull()
  })
})

describe('the sync pass: Email’s audience (into the CRM only)', () => {
  beforeEach(() => audience.addList({ id: 'l1', name: 'Newsletter', contacts: 0 }))

  it('imports a list: matched by address or created with the subscriber’s name; never written back; a member’s later edit stands until the subscriber changes it again', async () => {
    const ada = await newPerson({ name: 'Ada', email_addresses: 'ada@acme.com' })
    audience.put({ id: 'm1', listId: 'l1', email: 'eve@x.com', firstName: 'Eve', lastName: 'Example' })
    audience.put({ id: 'm2', listId: 'l1', email: 'ada@acme.com', firstName: null, lastName: null })
    audience.addList({ id: 'l2', name: 'Other', contacts: 0 })
    audience.put({ id: 'm3', listId: 'l2', email: 'zed@x.com', firstName: 'Zed', lastName: null })
    await turnOn('email_list', { listId: 'l1' })
    step(1)
    expect(await pass()).toMatchObject({ created: 1, linked: 2 })
    expect(await store.syncLink('email', 'm3')).toBeNull()
    expect((await store.syncLink('email', 'm2'))!.recordId).toBe(ada)
    expect((await person(ada)).values.name).toEqual(['Ada'])
    const eve = (await store.syncLink('email', 'm1'))!.recordId
    expect(await person(eve)).toMatchObject({ values: { name: ['Eve Example'], email_addresses: ['eve@x.com'] }, by: { name: 'sync:email' } })
    expect(Object.fromEntries(await store.syncLinkCounts())).toEqual({ 'email:l1': 2 })

    step(2)
    await write(store, { recordId: eve }, pa, { name: 'Eve E.', email_addresses: ['eve@work.com'] }, ANNA, now)
    audience.put({ id: 'm1', listId: 'l1', email: 'eve@x.com', firstName: 'Eve', lastName: 'Example', status: 'unsubscribed' })
    step(3)
    await pass()
    // Unsubscribing deletes nothing; the member's name and their removal of the address stand.
    expect((await person(eve)).values).toMatchObject({ name: ['Eve E.'], email_addresses: ['eve@work.com'] })

    audience.put({ id: 'm4', listId: 'l1', email: 'pat@x.com', firstName: 'Pat', lastName: null, status: 'pending' })
    step(4)
    await pass()
    // Not confirmed yet: not theirs for sure, so not in the CRM; confirming brings them in.
    expect(await store.syncLink('email', 'm4')).toBeNull()
    audience.put({ id: 'm4', listId: 'l1', email: 'pat@x.com', firstName: 'Pat', lastName: null, status: 'subscribed' })
    step(5)
    await pass()
    expect(await store.syncLink('email', 'm4')).not.toBeNull()

    step(6)
    audience.put({ id: 'm1', listId: 'l1', email: 'eve@new.com', firstName: 'Evelyn', lastName: 'Example' })
    step(7)
    await pass()
    expect((await person(eve)).values).toMatchObject({ name: ['Evelyn Example'], email_addresses: ['eve@new.com', 'eve@work.com'] })
  })
})

describe('the tick', () => {
  it('runs anchoring and the sync; one failing never hides the other', async () => {
    const ran: string[] = []
    const ok = await crmTick({ anchor: async () => (ran.push('anchor'), { checked: 0, anchored: 0, conflicts: 0, errors: 0 }), sync: async () => (ran.push('sync'), zero) })
    expect(ok).toEqual({ anchor: { checked: 0, anchored: 0, conflicts: 0, errors: 0 }, sync: zero })
    expect(ran).toEqual(['anchor', 'sync'])

    ran.length = 0
    await expect(crmTick({ anchor: async () => Promise.reject(new Error('brain down')), sync: async () => (ran.push('sync'), zero) })).rejects.toThrow('brain down')
    expect(ran).toEqual(['sync'])

    await expect(crmTick({ anchor: async () => Promise.reject(new Error('brain down')), sync: async () => Promise.reject(new Error('store down')) })).rejects.toThrow(/anchoring: brain down; sync: store down/)
  })
})
