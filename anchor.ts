import { isBrainEntityConflict, type BrainEnsuredEntity, type BrainEntityEnsure, type BrainEntityRef, type BrainIdentifierKind } from 'eigen-sdk/official'
import { IDENTITY_SLUGS, NAME_SLUG } from './standard'
import type { CrmStore } from './types'

/**
 * Anchoring records to the company brain (structure, no model): a People record is the brain entity
 * one of its email addresses keys, a Companies record the one one of its domains keys
 * (`brainEntitiesOf(ctx).entityByIdentifier`). Once anchored, the record's other identifiers that no
 * entity holds yet are attached to that entity (`attachIdentifier`, as the module itself), so the brain
 * learns every address and domain the CRM knows. When no entity holds any of them, the brain is asked
 * to make one (`ensure`: found by its identifiers or created keyed by them, named by the record). A
 * Deals record has no identifier: its entity is ensured keyed by the record id (`ref`).
 *
 * It runs in the background (the module's tick, a batch at a time): records never checked first (new
 * ones, and ones whose addresses or domains changed: the tools reset their check), then each again
 * after a day (an entity may have appeared, or been merged into another). The outcome is kept on the
 * record (brainEntityId, anchorCheckedAt, anchorError) and shown with it:
 *  - no identifier at all (a person without an address, a company without a domain) → not anchored,
 *    no error;
 *  - identifiers key two or more different entities (found, or ensure's BrainEntityConflictError) →
 *    not anchored, the error names them (the brain's dedupe or an admin's merge decides);
 *  - an attach the brain refuses → anchored, the error says which identifier and why.
 * A brain that cannot be read or written fails the tick (loud, retried), never one record's outcome.
 */

export const ANCHOR_BATCH = 50
export const RECHECK_AFTER_MS = 24 * 3_600_000

export type AnchorDeps = {
  store: CrmStore
  now: () => Date
  /** The member the brain is read as (identifiers are visible to every member): the company owner. */
  readerId: () => Promise<string>
  entityByIdentifier: (readerId: string, kind: BrainIdentifierKind, value: string) => Promise<BrainEntityRef | null>
  attachIdentifier: (entityId: string, kind: BrainIdentifierKind, value: string) => Promise<unknown>
  /** brainEntitiesOf(ctx).ensure, as the module itself (`by: null`). */
  ensure: (input: BrainEntityEnsure) => Promise<BrainEnsuredEntity>
}

export type AnchorRun = { checked: number; anchored: number; conflicts: number; errors: number }

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

type Key = { kind: 'person' | 'organisation' | 'deal'; identifier: BrainIdentifierKind | null; attributeId: string | null; nameId: string | null }

export async function anchorPending(d: AnchorDeps): Promise<AnchorRun> {
  const run: AnchorRun = { checked: 0, anchored: 0, conflicts: 0, errors: 0 }
  const objects = (await Promise.all([d.store.object('people'), d.store.object('companies'), d.store.object('deals')])).filter((o) => o !== null)
  if (objects.length === 0) return run
  const now = d.now()
  const queue = await d.store.anchorQueue(objects.map((o) => o.id), new Date(now.getTime() - RECHECK_AFTER_MS), ANCHOR_BATCH)
  if (queue.length === 0) return run
  const reader = await d.readerId()
  const keyOf = new Map<string, Key>()
  for (const o of objects) {
    const attrs = await d.store.attributes({ objectId: o.id }, true)
    const name = attrs.find((x) => x.slug === NAME_SLUG)?.id ?? null
    if (o.slug === 'deals') keyOf.set(o.id, { kind: 'deal', identifier: null, attributeId: null, nameId: name })
    else {
      const slug = o.slug === 'people' ? IDENTITY_SLUGS.people : IDENTITY_SLUGS.companies
      keyOf.set(o.id, { kind: o.slug === 'people' ? 'person' : 'organisation', identifier: o.slug === 'people' ? 'email' : 'domain', attributeId: attrs.find((x) => x.slug === slug)?.id ?? null, nameId: name })
    }
  }
  const values = await d.store.currentValues({ recordIds: queue.map((r) => r.id) })
  for (const r of queue) {
    run.checked++
    const outcome = await anchorOne(d, reader, r.id, keyOf.get(r.objectId)!, values.filter((v) => v.recordId === r.id).map((v) => ({ attributeId: v.attributeId, text: v.data.text })))
    if (outcome.entityId) run.anchored++
    if (outcome.conflict) run.conflicts++
    if (outcome.error && !outcome.conflict) run.errors++
    await d.store.setAnchor(r.id, { brainEntityId: outcome.entityId, checkedAt: now, error: outcome.error })
  }
  return run
}

type Outcome = { entityId: string | null; error: string | null; conflict: boolean }

/** ensure: the entity, or its conflict as the record's anchor error; any other failure fails the tick. */
async function ensured(d: AnchorDeps, input: BrainEntityEnsure): Promise<Outcome> {
  try {
    return { entityId: (await d.ensure(input)).id, error: null, conflict: false }
  } catch (err) {
    if (isBrainEntityConflict(err)) return { entityId: null, error: err.message, conflict: true }
    throw err
  }
}

async function anchorOne(d: AnchorDeps, reader: string, recordId: string, key: Key, values: Array<{ attributeId: string; text: string | null }>): Promise<Outcome> {
  const name = values.find((v) => v.attributeId === key.nameId && v.text !== null)?.text ?? null
  if (key.kind === 'deal') return ensured(d, { kind: 'deal', identifiers: [], label: name ?? recordId, ref: recordId })
  const kind = key.identifier!
  const identifiers = values.filter((v) => v.attributeId === key.attributeId && v.text !== null).map((v) => v.text!)
  if (identifiers.length === 0) return { entityId: null, error: null, conflict: false }
  const found: Array<{ value: string; entity: BrainEntityRef | null }> = []
  // A brain that cannot be read fails the whole tick (loud, retried next tick), never one record's outcome.
  for (const value of identifiers) found.push({ value, entity: await d.entityByIdentifier(reader, kind, value) })
  const entities = [...new Set(found.filter((f) => f.entity).map((f) => f.entity!.id))]
  if (entities.length === 0) return ensured(d, { kind: key.kind, identifiers: identifiers.map((value) => ({ kind, value })), label: name ?? identifiers[0]! })
  if (entities.length > 1) {
    const which = found.filter((f) => f.entity).map((f) => `${f.value} → ${f.entity!.label} (${f.entity!.id})`).join('; ')
    return { entityId: null, error: `Its ${kind === 'email' ? 'addresses' : 'domains'} key ${entities.length} different brain entities: ${which}. The brain’s dedupe decides whether they are one.`, conflict: true }
  }
  const entityId = entities[0]!
  const refused: string[] = []
  for (const f of found.filter((x) => !x.entity)) {
    try {
      await d.attachIdentifier(entityId, kind, f.value)
    } catch (err) {
      refused.push(`${f.value}: ${message(err)}`)
    }
  }
  return { entityId, error: refused.length ? `The brain did not take ${refused.join('; ')}` : null, conflict: false }
}
