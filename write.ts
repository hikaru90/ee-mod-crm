import { sameData, type ParsedValue } from './values'
import { isPersonsEdit, type Actor, type Attribute, type CrmRecord, type CrmStore, type StoredValue, type ValueChange, type ValueData, type ValueTarget } from './types'

/**
 * How a write becomes value changes (both stores apply them atomically, store.applyChanges).
 *
 * Modes per attribute (Attio's PUT / PATCH):
 *  - `set`: the attribute holds exactly these values afterwards (none = cleared). Values that stay are
 *    kept as they are (their history and who set them); the others end, new ones are added.
 *  - `add` (several-value attributes): these values are added to what it holds.
 *  - `remove` (several-value attributes): these values end.
 *
 * **A member's value wins.** The AI and the system never overwrite or remove a value a member set:
 * a `set` by them on an attribute holding a member's value changes nothing (the attribute is reported
 * as kept), and a `remove` skips a member's values. They may `add` to a several-value attribute.
 * A sync write (actor `sync`: an edit made in Contacts or by a subscriber in Email) is a person's edit
 * too: it may replace a member's value (last edit wins, sync.ts), and the AI and the system never
 * replace a sync's value, as they never replace a member's.
 *
 * **Relations stay two-sided.** A relation attribute and its inverse (on the other object) always
 * agree: adding T to R.company adds R to T.team; when the inverse holds one value only, the record it
 * held is let go on both sides (R.company = Acme ends R in Beta.team). The other side's changes carry
 * the same actor; they are consequences of this write, not separate writes.
 */

export type WriteOp = { attribute: Attribute; mode: 'set' | 'add' | 'remove'; values: ParsedValue[] }

export type WriteIo = {
  /** Current values of these records/entries. */
  current(target: ValueTarget, attributeId: string): Promise<StoredValue[]>
  attribute(id: string): Promise<Attribute | null>
  record(id: string): Promise<CrmRecord | null>
}

/** The WriteIo over a store (the tools, the sync, linking a person to their company). */
export const storeIo = (store: CrmStore): WriteIo => ({
  current: async (t, attributeId) => (await store.currentValues('recordId' in t ? { recordIds: [t.recordId] } : { entryIds: [t.entryId] })).filter((v) => v.attributeId === attributeId),
  attribute: (id) => store.attribute(id),
  record: (id) => store.record(id),
})

export type StatusChange = { attributeId: string; from: string | null; to: string | null }

export type WritePlan = {
  changes: ValueChange[]
  /** Attributes of the written target that changed. */
  changed: string[]
  /** Attributes the actor did not change because a member's value is there (AI and system only). */
  kept: string[]
  /** status attributes of the written target whose stage moved. */
  statusChanges: StatusChange[]
}

const targetKey = (t: ValueTarget) => ('recordId' in t ? `r:${t.recordId}` : `e:${t.entryId}`)

class Batch {
  private readonly byKey = new Map<string, ValueChange>()
  get(target: ValueTarget, attributeId: string): ValueChange {
    const k = `${targetKey(target)}|${attributeId}`
    let c = this.byKey.get(k)
    if (!c) {
      c = { target, attributeId, end: [], insert: [] }
      this.byKey.set(k, c)
    }
    return c
  }
  end(target: ValueTarget, attributeId: string, ids: readonly string[]): void {
    const c = this.get(target, attributeId)
    for (const id of ids) if (!c.end.includes(id)) c.end.push(id)
  }
  insert(target: ValueTarget, attributeId: string, data: ValueData, uniqueKey: string | null): void {
    const c = this.get(target, attributeId)
    if (!c.insert.some((x) => sameData(x.data, data))) c.insert.push({ data, uniqueKey })
  }
  list(): ValueChange[] {
    return [...this.byKey.values()].filter((c) => c.end.length > 0 || c.insert.length > 0)
  }
}

/** A value a person set: a member, or a sync (an edit made in Contacts or Email). */
const isMembers = (v: StoredValue) => isPersonsEdit(v.setBy)

export async function planWrites(target: ValueTarget, ops: readonly WriteOp[], actor: Actor, io: WriteIo): Promise<WritePlan> {
  const batch = new Batch()
  const changed: string[] = []
  const kept: string[] = []
  const statusChanges: StatusChange[] = []
  const byMember = isPersonsEdit(actor)
  const recordId = 'recordId' in target ? target.recordId : null

  for (const op of ops) {
    const a = op.attribute
    if (a.archivedAt) throw new Error(`${a.title} (${a.slug}) is archived; restore it first (crm.attribute_archive).`)
    if (op.mode !== 'set' && !a.multi) throw new Error(`${a.title} (${a.slug}) holds one value: write it with values (set), not add/remove.`)
    if (!a.multi && op.values.length > 1) throw new Error(`${a.title} (${a.slug}) holds one value; got ${op.values.length}.`)
    const current = await io.current(target, a.id)
    const toEnd: StoredValue[] = []
    const toAdd: ParsedValue[] = []

    if (op.mode === 'set') {
      if (op.values.length === 0 && a.required) throw new Error(`${a.title} (${a.slug}) is required; it cannot be cleared.`)
      const stays = current.filter((v) => op.values.some((n) => sameData(n.data, v.data)))
      const goes = current.filter((v) => !stays.includes(v))
      const fresh = op.values.filter((n) => !current.some((v) => sameData(v.data, n.data)))
      if (!byMember && (goes.length > 0 || fresh.length > 0) && current.some(isMembers)) {
        kept.push(a.id)
        continue
      }
      toEnd.push(...goes)
      toAdd.push(...fresh)
    } else if (op.mode === 'add') {
      toAdd.push(...op.values.filter((n) => !current.some((v) => sameData(v.data, n.data))))
    } else {
      const hits = current.filter((v) => op.values.some((n) => sameData(n.data, v.data)))
      const allowed = byMember ? hits : hits.filter((v) => !isMembers(v))
      if (allowed.length < hits.length) kept.push(a.id)
      if (a.required && current.length - allowed.length === 0 && allowed.length > 0) throw new Error(`${a.title} (${a.slug}) is required; it cannot be left empty.`)
      toEnd.push(...allowed)
    }
    if (toEnd.length === 0 && toAdd.length === 0) continue

    batch.end(target, a.id, toEnd.map((v) => v.id))
    for (const n of toAdd) batch.insert(target, a.id, n.data, n.uniqueKey)
    changed.push(a.id)
    if (a.type === 'status') {
      statusChanges.push({ attributeId: a.id, from: current[0]?.data.optionId ?? null, to: toAdd[0]?.data.optionId ?? null })
    }

    if (a.type === 'relation') {
      if (recordId === null) throw new Error(`${a.title} (${a.slug}): relations live on records, not on list entries.`)
      await mirror(batch, recordId, a, toEnd.map((v) => v.data.refRecordId!), toAdd.map((n) => n.data.refRecordId!), io)
    }
  }
  return { changes: batch.list(), changed, kept, statusChanges }
}

/** The inverse side of a relation write (see the file comment). */
async function mirror(batch: Batch, sourceId: string, a: Attribute, removed: string[], added: string[], io: WriteIo): Promise<void> {
  const rel = a.config.relation
  if (!rel) throw new Error(`${a.slug} is a relation without its other side.`)
  const inverse = await io.attribute(rel.inverseAttributeId)
  if (!inverse) throw new Error(`${a.slug}: its inverse attribute ${rel.inverseAttributeId} is gone.`)
  const ref = (id: string): ValueData => ({ text: null, number: null, currency: null, date: null, bool: null, optionId: null, memberId: null, refRecordId: id })

  for (const t of removed) {
    const there = await io.current({ recordId: t }, inverse.id)
    batch.end({ recordId: t }, inverse.id, there.filter((v) => v.data.refRecordId === sourceId).map((v) => v.id))
  }
  for (const t of added) {
    const target = await io.record(t)
    if (!target) throw new Error(`${a.title} (${a.slug}): no record ${t}.`)
    if (target.objectId !== rel.targetObjectId) throw new Error(`${a.title} (${a.slug}): record ${t} is not of the related object.`)
    if (t === sourceId && inverse.id === a.id) continue
    const there = await io.current({ recordId: t }, inverse.id)
    if (there.some((v) => v.data.refRecordId === sourceId)) continue
    if (!inverse.multi) {
      // The other side holds one value: the record it pointed at lets go of it on both sides.
      batch.end({ recordId: t }, inverse.id, there.map((v) => v.id))
      for (const displaced of there) {
        const x = displaced.data.refRecordId!
        const back = await io.current({ recordId: x }, a.id)
        batch.end({ recordId: x }, a.id, back.filter((v) => v.data.refRecordId === t).map((v) => v.id))
      }
    }
    batch.insert({ recordId: t }, inverse.id, ref(sourceId), null)
  }
}
