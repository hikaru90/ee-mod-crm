import { describe, expect, it } from 'vitest'
import { normalizeDomain } from 'eigen-sdk/official/hostname'
import { memoryBrainEntities } from 'eigen-sdk/official/test-kernel'
import { anchorPending, RECHECK_AFTER_MS, type AnchorDeps } from './anchor'
import { InMemoryCrmStore } from './memory-store'
import { AT, seeded, write } from './store-contract'

/** The brain as the core's in-memory double (find by identifier, attach, ensure), read as the owner. */
function brainDeps(store: InMemoryCrmStore, brain: ReturnType<typeof memoryBrainEntities>, now: () => Date): AnchorDeps {
  return {
    store,
    now,
    readerId: async () => 'owner',
    entityByIdentifier: (reader, kind, value) => brain.entityByIdentifier(reader, kind, value),
    attachIdentifier: (entityId, kind, value) => brain.attachIdentifier('crm', entityId, kind, value, { by: null }),
    ensure: (input) => brain.ensure('crm', input, { by: null }),
  }
}

const ANNA = { kind: 'member' as const, id: 'anna' }

describe('anchoring records to the company brain', () => {
  it('anchors by an identifier the brain holds, attaches the others, notes conflicts and refusals, rechecks after a day', async () => {
    const store = new InMemoryCrmStore()
    const { people, companies, pa, ca } = await seeded(store)
    const brain = memoryBrainEntities({ normalizeDomain })
    const adaE = brain.add({ kind: 'person', label: 'Ada', identifiers: [{ kind: 'email', value: 'ada@acme.com' }] })
    brain.add({ kind: 'person', label: 'X', identifiers: [{ kind: 'email', value: 'x@a.de' }] })
    brain.add({ kind: 'person', label: 'Y', identifiers: [{ kind: 'email', value: 'y@b.de' }] })
    const other = brain.add({ kind: 'person', label: 'Someone else', identifiers: [{ kind: 'email', value: 'taken@acme.com' }] })
    const acmeE = brain.add({ kind: 'organisation', label: 'Acme', identifiers: [{ kind: 'domain', value: 'acme.com' }] })

    const ada = await store.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
    const two = await store.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
    const acme = await store.createRecord({ objectId: companies.id, createdBy: ANNA, at: AT })
    await write(store, { recordId: ada.id }, pa, { email_addresses: ['ada@acme.com', 'ada@home.org'] })
    await write(store, { recordId: two.id }, pa, { email_addresses: ['x@a.de', 'y@b.de'] })
    await write(store, { recordId: acme.id }, ca, { domains: 'acme.com' })
    let now = AT
    const deps = brainDeps(store, brain, () => now)

    expect(await anchorPending(deps)).toEqual({ checked: 3, anchored: 2, conflicts: 1, errors: 0 })
    expect(await store.record(ada.id)).toMatchObject({ brainEntityId: adaE.id, anchorCheckedAt: AT, anchorError: null })
    expect(brain.identifiers.get('email:ada@home.org')).toMatchObject({ entityId: adaE.id, source: 'module:crm', addedBy: null })
    expect(await store.record(acme.id)).toMatchObject({ brainEntityId: acmeE.id, anchorError: null })
    expect(await store.record(two.id)).toMatchObject({ brainEntityId: null })
    expect((await store.record(two.id))!.anchorError).toMatch(/2 different brain entities/)

    // An address another entity holds is refused on attach: anchored, the refusal noted.
    await write(store, { recordId: ada.id }, pa, { email_addresses: ['ada@acme.com', 'taken@acme.com'] })
    await store.setAnchor(ada.id, { brainEntityId: adaE.id, checkedAt: null, error: null })
    // taken@acme.com keys "Someone else": with ada@acme.com that is two entities → a conflict, not an attach.
    expect(await anchorPending(deps)).toEqual({ checked: 1, anchored: 0, conflicts: 1, errors: 0 })
    expect((await store.record(ada.id))!.anchorError).toContain(other.id)

    expect((await anchorPending(deps)).checked).toBe(0)
    now = new Date(AT.getTime() + RECHECK_AFTER_MS + 1)
    expect((await anchorPending(deps)).checked).toBe(3)
  })

  it('a record no entity holds yet gets one (ensure), named by the record; a deal is keyed by its record id', async () => {
    const store = new InMemoryCrmStore()
    const { people, companies, deals, pa, ca, da } = await seeded(store)
    const brain = memoryBrainEntities({ normalizeDomain })
    const grace = await store.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
    const navy = await store.createRecord({ objectId: companies.id, createdBy: ANNA, at: AT })
    const deal = await store.createRecord({ objectId: deals.id, createdBy: ANNA, at: AT })
    const bare = await store.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
    await write(store, { recordId: grace.id }, pa, { name: 'Grace Hopper', email_addresses: ['grace@navy.mil', 'g@hopper.dev'] })
    await write(store, { recordId: navy.id }, ca, { domains: 'navy.mil' })
    await write(store, { recordId: deal.id }, da, { name: 'Compiler', stage: 'Lead' })
    await write(store, { recordId: bare.id }, pa, { name: 'No address' })
    const deps = brainDeps(store, brain, () => AT)

    expect(await anchorPending(deps)).toEqual({ checked: 4, anchored: 3, conflicts: 0, errors: 0 })
    const g = (await store.record(grace.id))!.brainEntityId!
    expect(brain.entities.get(g)).toMatchObject({ kind: 'person', label: 'Grace Hopper' })
    expect([brain.identifiers.get('email:grace@navy.mil')?.entityId, brain.identifiers.get('email:g@hopper.dev')?.entityId]).toEqual([g, g])
    expect(brain.entities.get((await store.record(navy.id))!.brainEntityId!)).toMatchObject({ kind: 'organisation', label: 'navy.mil' })
    const d = (await store.record(deal.id))!.brainEntityId!
    expect(brain.entities.get(d)).toMatchObject({ kind: 'deal', label: 'Compiler', canonicalKey: `module:crm:${deal.id}` })
    expect(await store.record(bare.id)).toMatchObject({ brainEntityId: null, anchorError: null })

    // Again after a day: the same entities (ensure is idempotent), nothing new.
    const before = brain.entities.size
    await anchorPending({ ...deps, now: () => new Date(AT.getTime() + RECHECK_AFTER_MS + 1) })
    expect(brain.entities.size).toBe(before)
    expect((await store.record(deal.id))!.brainEntityId).toBe(d)
  })

  it('reads the brain as the owner only when there is work, and a brain that cannot be read fails the run', async () => {
    const store = new InMemoryCrmStore()
    const { people, pa } = await seeded(store)
    let asked = 0
    const deps = { ...brainDeps(store, memoryBrainEntities({ normalizeDomain }), () => AT), readerId: async () => (asked++, 'owner') }
    expect(await anchorPending(deps)).toEqual({ checked: 0, anchored: 0, conflicts: 0, errors: 0 })
    expect(asked).toBe(0)
    const r = await store.createRecord({ objectId: people.id, createdBy: ANNA, at: AT })
    await write(store, { recordId: r.id }, pa, { email_addresses: 'a@b.de' })
    await expect(anchorPending({ ...deps, entityByIdentifier: async () => { throw new Error('brain down') } })).rejects.toThrow(/brain down/)
    await expect(anchorPending({ ...deps, ensure: async () => { throw new Error('brain down') } })).rejects.toThrow(/brain down/)
    expect((await store.record(r.id))!.anchorCheckedAt).toBeNull()
  })
})
