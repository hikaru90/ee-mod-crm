import { INTERACTION_SUMMARY_MAX_KEYS, type InteractionKeySummary, type InteractionSummaryKey, type ModulePrivacyView } from 'eigen-sdk/official'
import { ATTENTION_OBJECT, attentionOf, nextStepOf, type Attention } from './attention'
import { signalsFrom, type RecordSignals } from './signals'
import { IDENTITY_SLUGS, NAME_SLUG } from './standard'
import {
  LEDGER_OBJECTS,
  SYSTEM_ATTRIBUTES,
  type Actor,
  type Attribute,
  type CrmList,
  type CrmObject,
  type CrmRecord,
  type CrmStore,
  type ListEntry,
  type StoredValue,
} from './types'

/**
 * Records and entries as the tools answer them (the wire the kernel renderer reads): every current
 * value by attribute slug, typed by the attribute (crm.attributes_list), with who set it and when;
 * relations with the related record's display name; members with their name as this viewer may see it
 * (privacy mode); the computed ledger attributes when asked for.
 *
 * Value shapes by attribute type:
 *   text, email, phone, url, domain → string        number → number         date → "YYYY-MM-DD"
 *   currency → { amount, currency }                 checkbox → boolean
 *   select, status → { optionId, title, color }     member → { memberId, name }
 *   relation → { recordId, object, displayName }
 *   computed: created_at, last_interaction, next_meeting → ISO date-time | null;
 *             interactions_30d, interactions_90d → number; strength → { score, band };
 *             knows_best → [{ memberId, name, count, lastAt }] (as one value);
 *             in_pipelines → [{ listId, list, listTitle, entryId, stage: { optionId, title, color } | null }] (as one value);
 *             attention (deals) → { optionId: overdue | due_today | no_next_step, title, color } | null
 */

export type ActorWire = { kind: Actor['kind']; id: string | null; name: string | null }
export type ValueWire = { value: unknown; setBy: ActorWire; setAt: string | null }
export type RecordWire = {
  id: string
  object: string
  displayName: string | null
  brainEntityId: string | null
  anchor: { checkedAt: string | null; error: string | null }
  createdAt: string
  createdBy: ActorWire
  values: Record<string, ValueWire[]>
}
export type EntryWire = {
  id: string
  listId: string
  list: string
  recordId: string
  createdAt: string
  createdBy: ActorWire
  values: Record<string, ValueWire[]>
}

/** Names of members as one viewer may see them (privacy mode), former members as the core labels them. */
export type Names = {
  nameOf(id: string | null): string | null
  actor(a: Actor): ActorWire
}

export function namesFrom(
  members: ReadonlyArray<{ id: string; name: string }>,
  former: ReadonlyMap<string, string>,
  privacy: ModulePrivacyView,
): Names {
  const byId = new Map(members.map((m) => [m.id, m]))
  const nameOf = (id: string | null): string | null => {
    if (id === null) return null
    const m = byId.get(id)
    if (m) return privacy.displayName({ id: m.id, name: m.name })
    return former.get(id) ?? null
  }
  return { nameOf, actor: (a) => ({ kind: a.kind, id: a.id, name: nameOf(a.id) }) }
}

/** One pipeline (a list with stages) a record is in, and its stage there (null: none yet). */
export type PipelineWire = { listId: string; list: string; listTitle: string; entryId: string; stage: { optionId: string; title: string; color: string | null } | null }

/** A deal's status hint, shaped like a select's value. */
export type AttentionWire = { optionId: Attention; title: string; color: string }

export type HydrateIo = {
  store: CrmStore
  names: Names
  now: Date
  /** The ledger's aggregate per key (interactionsOf(ctx).summaryOf): one key per record. */
  summaryOf: (keys: InteractionSummaryKey[], now: Date) => Promise<InteractionKeySummary[]>
  /** The pipelines each record is in, as far as the viewer sees them (record id → its pipelines). */
  pipelinesOf: (object: CrmObject, recordIds: readonly string[]) => Promise<Map<string, PipelineWire[]>>
  /** Today where the viewer lives (YYYY-MM-DD), and a status hint in the viewer's words: asked only for deals. */
  today: () => Promise<string>
  attentionWire: (a: Attention) => Promise<AttentionWire>
}

const LEDGER_SLUGS = new Set<string>(SYSTEM_ATTRIBUTES.filter((a) => a.ledger).map((a) => a.slug))

/** Display names of records: their name, else their first email address, else their first domain. */
export async function displayNames(store: CrmStore, records: readonly CrmRecord[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  if (records.length === 0) return out
  const attrsByObject = new Map<string, Attribute[]>()
  for (const objectId of new Set(records.map((r) => r.objectId))) attrsByObject.set(objectId, await store.attributes({ objectId }, true))
  const values = await store.currentValues({ recordIds: records.map((r) => r.id) })
  for (const r of records) {
    const attrs = attrsByObject.get(r.objectId)!
    const first = (slug: string) => {
      const a = attrs.find((x) => x.slug === slug)
      return a ? (values.find((v) => v.recordId === r.id && v.attributeId === a.id)?.data.text ?? null) : null
    }
    out.set(r.id, first(NAME_SLUG) ?? first(IDENTITY_SLUGS.people) ?? first(IDENTITY_SLUGS.companies))
  }
  return out
}

function valueOf(a: Attribute, v: StoredValue, related: Map<string, { object: string; displayName: string | null }>, names: Names): unknown {
  const d = v.data
  switch (a.type) {
    case 'number':
      return d.number
    case 'currency':
      return { amount: d.number, currency: d.currency }
    case 'date':
      return d.date
    case 'checkbox':
      return d.bool
    case 'select':
    case 'status': {
      const o = a.options.find((x) => x.id === d.optionId)
      return { optionId: d.optionId, title: o?.title ?? null, color: o?.color ?? null }
    }
    case 'member':
      return { memberId: d.memberId, name: names.nameOf(d.memberId) }
    case 'relation': {
      const r = related.get(d.refRecordId!)
      return { recordId: d.refRecordId, object: r?.object ?? null, displayName: r?.displayName ?? null }
    }
    default:
      return d.text
  }
}

function valuesOf(attrs: readonly Attribute[], values: readonly StoredValue[], related: Map<string, { object: string; displayName: string | null }>, names: Names, include: ReadonlySet<string> | null): Record<string, ValueWire[]> {
  const out: Record<string, ValueWire[]> = {}
  for (const a of attrs) {
    if (include && !include.has(a.slug)) continue
    out[a.slug] = values
      .filter((v) => v.attributeId === a.id)
      .map((v) => ({ value: valueOf(a, v, related, names), setBy: names.actor(v.setBy), setAt: v.activeFrom.toISOString() }))
  }
  return out
}

/**
 * The ledger signals of People and Companies records: one summaryOf key per record (a person's
 * addresses; a company's domains and its team's addresses), each exchange counted once per record.
 * A record with neither has nothing observed.
 */
export async function signalsOf(io: HydrateIo, object: CrmObject, records: readonly CrmRecord[], recordValues: readonly StoredValue[], attrs: readonly Attribute[]): Promise<Map<string, RecordSignals>> {
  const out = new Map<string, RecordSignals>()
  if (!LEDGER_OBJECTS.has(object.slug) || records.length === 0) return out
  const keys: InteractionSummaryKey[] = []
  const textsOf = (recordId: string, a: Attribute | undefined) => (a ? recordValues.filter((v) => v.recordId === recordId && v.attributeId === a.id).map((v) => v.data.text!) : [])
  if (object.slug === 'people') {
    const email = attrs.find((a) => a.slug === IDENTITY_SLUGS.people)
    for (const r of records) {
      const addresses = textsOf(r.id, email)
      if (addresses.length) keys.push({ key: r.id, addresses })
    }
  } else {
    const domain = attrs.find((a) => a.slug === IDENTITY_SLUGS.companies)
    const team = attrs.find((a) => a.slug === 'team' && a.type === 'relation')
    const people = await io.store.object('people')
    const peopleEmail = people ? (await io.store.attributes({ objectId: people.id }, true)).find((a) => a.slug === IDENTITY_SLUGS.people) : undefined
    const memberIds = team ? [...new Set(recordValues.filter((v) => v.attributeId === team.id).map((v) => v.data.refRecordId!))] : []
    const theirs = peopleEmail && memberIds.length ? (await io.store.currentValues({ recordIds: memberIds })).filter((v) => v.attributeId === peopleEmail.id) : []
    for (const r of records) {
      const mine = team ? recordValues.filter((v) => v.recordId === r.id && v.attributeId === team.id).map((v) => v.data.refRecordId!) : []
      const addresses = [...new Set(theirs.filter((v) => mine.includes(v.recordId!)).map((v) => v.data.text!))]
      const domains = textsOf(r.id, domain)
      if (addresses.length || domains.length) keys.push({ key: r.id, ...(addresses.length ? { addresses } : {}), ...(domains.length ? { domains } : {}) })
    }
  }
  const byKey = new Map<string, InteractionKeySummary>()
  for (let i = 0; i < keys.length; i += INTERACTION_SUMMARY_MAX_KEYS) for (const s of await io.summaryOf(keys.slice(i, i + INTERACTION_SUMMARY_MAX_KEYS), io.now)) byKey.set(s.key, s)
  for (const r of records) out.set(r.id, signalsFrom(byKey.get(r.id) ?? null, io.now))
  return out
}

/** A computed attribute's one value: the CRM's own, never set by anyone. */
const computed = (value: unknown): ValueWire[] => [{ value, setBy: { kind: 'system', id: null, name: null }, setAt: null }]

function computedValues(slugs: ReadonlySet<string> | null, r: CrmRecord, s: RecordSignals | undefined, names: Names, pipelines: PipelineWire[] | null): Record<string, ValueWire[]> {
  const one = computed
  const out: Record<string, ValueWire[]> = {}
  const want = (slug: string) => !slugs || slugs.has(slug)
  if (want('created_at')) out.created_at = one(r.createdAt.toISOString())
  if (pipelines) out.in_pipelines = one(pipelines)
  if (!s) return out
  if (want('last_interaction')) out.last_interaction = one(s.lastInteractionAt?.toISOString() ?? null)
  if (want('next_meeting')) out.next_meeting = one(s.nextMeetingAt?.toISOString() ?? null)
  if (want('interactions_30d')) out.interactions_30d = one(s.last30Days)
  if (want('interactions_90d')) out.interactions_90d = one(s.last90Days)
  if (want('strength')) out.strength = one(s.strength)
  if (want('knows_best')) out.knows_best = one(s.knowsBest.map((k) => ({ memberId: k.memberId, name: names.nameOf(k.memberId), count: k.count, lastAt: k.lastAt.toISOString() })))
  return out
}

/**
 * Records (and their entries in one list) on the wire. `include`: the attribute slugs to answer
 * (null = all, computed ones included); the ledger is asked only when a computed ledger slug is wanted.
 */
export async function hydrate(
  io: HydrateIo,
  object: CrmObject,
  attrs: readonly Attribute[],
  records: readonly CrmRecord[],
  include: ReadonlySet<string> | null,
  entries?: { list: CrmList; attrs: readonly Attribute[]; rows: readonly ListEntry[]; include: ReadonlySet<string> | null },
): Promise<{ records: Map<string, RecordWire>; entries: Map<string, EntryWire> }> {
  const values = await io.store.currentValues({ recordIds: records.map((r) => r.id), entryIds: entries?.rows.map((e) => e.id) ?? [] })
  const recordValues = values.filter((v) => v.recordId !== null)
  const refIds = [...new Set(values.filter((v) => v.data.refRecordId !== null).map((v) => v.data.refRecordId!))]
  const refRecords = await io.store.records(refIds)
  const objects = new Map((await io.store.objects()).map((o) => [o.id, o.slug]))
  const refNames = await displayNames(io.store, refRecords)
  const related = new Map(refRecords.map((r) => [r.id, { object: objects.get(r.objectId)!, displayName: refNames.get(r.id) ?? null }]))
  const own = await displayNames(io.store, records)
  const wantLedger = !include || [...include].some((s) => LEDGER_SLUGS.has(s))
  const signals = wantLedger ? await signalsOf(io, object, records, recordValues, attrs) : new Map<string, RecordSignals>()

  const pipelines = !include || include.has('in_pipelines') ? await io.pipelinesOf(object, records.map((r) => r.id)) : null

  const wantAttention = object.slug === ATTENTION_OBJECT && (!include || include.has('attention'))
  const today = wantAttention ? await io.today() : null

  const out = new Map<string, RecordWire>()
  for (const r of records) {
    const mine = recordValues.filter((v) => v.recordId === r.id)
    const attention = today === null ? null : attentionOf(nextStepOf(attrs, mine), today)
    out.set(r.id, {
      id: r.id,
      object: object.slug,
      displayName: own.get(r.id) ?? null,
      brainEntityId: r.brainEntityId,
      anchor: { checkedAt: r.anchorCheckedAt?.toISOString() ?? null, error: r.anchorError },
      createdAt: r.createdAt.toISOString(),
      createdBy: io.names.actor(r.createdBy),
      values: {
        ...computedValues(include, r, signals.get(r.id), io.names, pipelines ? (pipelines.get(r.id) ?? []) : null),
        ...(wantAttention ? { attention: computed(attention && (await io.attentionWire(attention))) } : {}),
        // Last: a field of the company's own that has a computed one's slug (it was there first) keeps it.
        ...valuesOf(attrs, mine, related, io.names, include),
      },
    })
  }
  const entryOut = new Map<string, EntryWire>()
  for (const e of entries?.rows ?? []) {
    entryOut.set(e.id, {
      id: e.id,
      listId: e.listId,
      list: entries!.list.slug,
      recordId: e.recordId,
      createdAt: e.createdAt.toISOString(),
      createdBy: io.names.actor(e.createdBy),
      values: valuesOf(entries!.attrs, values.filter((v) => v.entryId === e.id), related, io.names, entries!.include),
    })
  }
  return { records: out, entries: entryOut }
}
