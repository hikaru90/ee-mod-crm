import { describe, expect, it } from 'vitest'
import type { BrainEntityRef, BrainIdentifierKind } from 'eigen-sdk/official'
import { anchorPending, RECHECK_AFTER_MS } from './anchor'
import { InMemoryCrmStore } from './memory-store'
import { AT, seeded, write } from './store-contract'

const entity = (id: string, label: string): BrainEntityRef => ({ id, kind: 'person', label, memberUserId: null, mentions: 1, identifiers: [] })

function brain(held: Record<string, BrainEntityRef>) {
  const attached: Array<[string, BrainIdentifierKind, string]> = []
  return {
    attached,
    entityByIdentifier: async (_reader: string, _kind: BrainIdentifierKind, value: string) => held[value] ?? null,
    attachIdentifier: async (entityId: string, kind: BrainIdentifierKind, value: string) => {
      if (value === 'refused@acme.com') throw new Error('another entity holds it')
      attached.push([entityId, kind, value])
      held[value] = entity(entityId, 'x')
    },
  }
}

describe('anchoring records to the company brain', () => {
  it('anchors by an identifier the brain holds, attaches the others, notes conflicts and refusals, rechecks after a day', async () => {
    const store = new InMemoryCrmStore()
    const { people, companies, pa, ca } = await seeded(store)
    const ada = await store.createRecord({ objectId: people.id, createdBy: { kind: 'member', id: 'anna' }, at: AT })
    const two = await store.createRecord({ objectId: people.id, createdBy: { kind: 'member', id: 'anna' }, at: AT })
    const none = await store.createRecord({ objectId: people.id, createdBy: { kind: 'member', id: 'anna' }, at: AT })
    const acme = await store.createRecord({ objectId: companies.id, createdBy: { kind: 'member', id: 'anna' }, at: AT })
    await write(store, { recordId: ada.id }, pa, { email_addresses: ['ada@acme.com', 'ada@home.org', 'refused@acme.com'] })
    await write(store, { recordId: two.id }, pa, { email_addresses: ['x@a.de', 'y@b.de'] })
    await write(store, { recordId: none.id }, pa, { email_addresses: ['nobody@c.de'] })
    await write(store, { recordId: acme.id }, ca, { domains: 'acme.com' })
    const b = brain({ 'ada@acme.com': entity('e-ada', 'Ada'), 'x@a.de': entity('e-x', 'X'), 'y@b.de': entity('e-y', 'Y'), 'acme.com': entity('e-acme', 'Acme') })
    let now = AT
    const deps = { store, now: () => now, readerId: async () => 'owner', entityByIdentifier: b.entityByIdentifier, attachIdentifier: b.attachIdentifier }

    expect(await anchorPending(deps)).toEqual({ checked: 4, anchored: 2, conflicts: 1, errors: 1 })
    expect(await store.record(ada.id)).toMatchObject({ brainEntityId: 'e-ada', anchorCheckedAt: AT })
    expect((await store.record(ada.id))!.anchorError).toMatch(/refused@acme\.com: another entity holds it/)
    expect(b.attached).toEqual([['e-ada', 'email', 'ada@home.org']])
    expect(await store.record(acme.id)).toMatchObject({ brainEntityId: 'e-acme', anchorError: null })
    expect(await store.record(two.id)).toMatchObject({ brainEntityId: null })
    expect((await store.record(two.id))!.anchorError).toMatch(/2 different brain entities/)
    expect(await store.record(none.id)).toMatchObject({ brainEntityId: null, anchorError: null })

    expect((await anchorPending(deps)).checked).toBe(0)
    now = new Date(AT.getTime() + RECHECK_AFTER_MS + 1)
    expect((await anchorPending(deps)).checked).toBe(4)
  })

  it('reads the brain as the owner only when there is work, and a brain that cannot be read fails the run', async () => {
    const store = new InMemoryCrmStore()
    const { people, pa } = await seeded(store)
    let asked = 0
    const deps = { store, now: () => AT, readerId: async () => (asked++, 'owner'), entityByIdentifier: async () => null, attachIdentifier: async () => undefined }
    expect(await anchorPending(deps)).toEqual({ checked: 0, anchored: 0, conflicts: 0, errors: 0 })
    expect(asked).toBe(0)
    const r = await store.createRecord({ objectId: people.id, createdBy: { kind: 'member', id: 'anna' }, at: AT })
    await write(store, { recordId: r.id }, pa, { email_addresses: 'a@b.de' })
    await expect(anchorPending({ ...deps, entityByIdentifier: async () => { throw new Error('brain down') } })).rejects.toThrow(/brain down/)
    expect((await store.record(r.id))!.anchorCheckedAt).toBeNull()
  })
})
