import { toolErrorCode, type ContactsSync, type ContactsSyncEntry, type ContactsSyncPatch, type EmailAudienceContact, type ModuleEmailAudience } from 'eigen-sdk/official'
import { linkCompany } from './company'
import { compileQuery } from './query'
import { parseValue } from './values'
import { planWrites, storeIo, type WriteOp } from './write'
import {
  EMPTY_DATA,
  SYNC_FIELDS,
  syncActor,
  type Actor,
  type Attribute,
  type CrmEvent,
  type CrmObject,
  type CrmRecord,
  type CrmStore,
  type SyncBase,
  type SyncField,
  type SyncId,
  type SyncLink,
  type SyncSource,
} from './types'

/**
 * Import and two-way sync of People with Contacts, and import of Email's audience (README "Sync with
 * Contacts and Email"). The CRM keeps its own People; Contacts stays its own module. Structure only:
 * records are matched by an email address (exact, normalised), fields compare by equality, and the
 * last edit wins per field — no model.
 *
 * Sources (an admin switches them on, `crm.sync_set`):
 *  - `contacts`: the contacts shared with the whole team (port `contacts.sync`, which never shows a
 *    private contact). Two-way for the identity fields: name, organisation ↔ company, title, and the
 *    email / phone / LinkedIn channels. Pushes only while the source keeps syncing.
 *  - `email_list` (one per list): the people on one of Email's contact lists (`emailAudienceOf(ctx)`),
 *    one-way into the CRM: the CRM never rewrites what a subscriber entered.
 * Turning a source on starts from the beginning (the import); `keepSyncing: false` makes it a one-off
 * import that switches itself off once the pull has caught up. Turning off deletes nothing.
 *
 * Deletes don't cross: a contact deleted or no longer shared drops its link (the record stays); a
 * record deleted drops its links (the contact stays — it is imported again only when it changes
 * later). Leaving a list deletes nothing.
 *
 * The field map, People ↔ Contacts: name ↔ name; job_title ↔ title; company ↔ organisation (the
 * organisation's text names a Company whose name equals it, ignoring case and outer spaces, else the
 * sync creates one; back: the linked company's name); email_addresses ↔ the email channels (a set);
 * phone_numbers ↔ the phone channels; linkedin ↔ the first LinkedIn channel. Website and other
 * channels are never touched. Audience → People: email_addresses (added, never removed), and name =
 * first and last name joined by one space, when that is not empty.
 *
 * Sync writes carry the actor `sync` (id `contacts` or `email`): a person's edit made there, which may
 * replace a member's value (write.ts). They never trigger a push of their own (the push queue skips
 * values the Contacts sync set), and a push that changes nothing is a no-op on the contacts side.
 */

export const PULL_LIMIT = 200
export const PUSH_LIMIT = 100
export const ERRORS_SHOWN = 20

/** The other modules the sync reads, looked up at call time (live.ts binds them to the SDK). */
export type SyncPorts = {
  /** `ctx.ports.get('contacts.sync')`: throws `port_unavailable` while Contacts is off or not installed. */
  contacts(): Promise<ContactsSync>
  /** `emailAudienceOf(ctx)`. */
  audience(): ModuleEmailAudience
}

export type SyncDeps = {
  store: CrmStore
  now: () => Date
  emit: (type: CrmEvent, payload: Record<string, unknown>) => Promise<void>
  /** planOf(ctx).includes('crm'): without the CRM in the plan the sync waits (and says so on each source). */
  planIncludes: () => Promise<boolean>
  ports: SyncPorts
}

/** What one pass did. */
export type SyncRun = { created: number; updated: number; pushed: number; linked: number; unlinked: number; errors: number }

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** The sentence a source shows when Contacts cannot be reached. */
export const CONTACTS_OFF = 'Contacts is switched off or not installed; the sync waits until it is on.'
export const PLAN_OFF = 'The CRM is not part of the company’s plan; the sync waits until it is.'

/** port_unavailable → the calm sentence; anything else as it is. */
export function contactsError(err: unknown): string {
  return toolErrorCode(err) === 'port_unavailable' ? CONTACTS_OFF : message(err)
}

// ── the reconcile (pure) ──────────────────────────────────────────────────────────────────────

/** One side of a field: its values as the CRM would hold them, and when they last changed (null = never). */
export type FieldSide = { values: string[]; at: Date | null }

export type FieldInput = {
  field: SyncField
  /** The value last synced; undefined = never synced (the first import of this field). */
  base: string[] | undefined
  source: FieldSide
  crm: FieldSide
}

export type ReconcileRules = {
  /** The source may be written (Contacts, while the source keeps syncing). False: the CRM never pushes. */
  push: boolean
  /** Fields the source only adds to the CRM, never removes from it (the audience's addresses). */
  addOnly: ReadonlySet<SyncField>
  /** Fields the source cannot hold empty (a contact always has a name): the CRM never pushes them empty. */
  sourceNeedsValue: ReadonlySet<SyncField>
}

/**
 * - `none`: nothing to write (the two agree, or the CRM's value stands and is not pushed);
 * - `to_crm`: write `value` into the CRM (`add`: only add it);
 * - `to_source`: push `value` to the source.
 */
export type FieldOutcome = { field: SyncField; action: 'none' | 'to_crm' | 'to_source'; value: string[]; base: string[] }

/** How two values of a field compare: emails and organisations ignoring case, the rest exactly. */
const KEY: Record<SyncField, (v: string) => string> = {
  name: (v) => v,
  job_title: (v) => v,
  company: (v) => v.toLowerCase(),
  email_addresses: (v) => v.toLowerCase(),
  phone_numbers: (v) => v,
  linkedin: (v) => v,
}

/** Values as a set: one per key, sorted by key (the order a several-value field has does not count). */
export function asSet(field: SyncField, values: readonly string[]): string[] {
  const byKey = new Map<string, string>()
  for (const v of values) if (!byKey.has(KEY[field](v))) byKey.set(KEY[field](v), v)
  return [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v)
}

export function sameValues(field: SyncField, a: readonly string[], b: readonly string[]): boolean {
  const x = asSet(field, a).map(KEY[field])
  const y = asSet(field, b).map(KEY[field])
  return x.length === y.length && x.every((k, i) => k === y[i])
}

/**
 * One field, three ways: the base B (the value last synced), the source S and the CRM C. Compared as
 * sets of keys (KEY).
 *
 *  1. S = C: nothing to do; B := S.
 *  2. Only the source changed (B known, C = B): the CRM takes S; B := S.
 *  3. Only the CRM changed (B known, S = B): the CRM's value stands — pushed when the rules allow; B := C
 *     when pushed, else B := S (a source that is never written stays the reference: its next change wins).
 *  4. Both changed, or no B yet (the import): an empty side takes the other's value; otherwise the later
 *     edit wins (S's time is the source entry's updatedAt, C's the latest change of the CRM's values;
 *     a tie keeps the CRM's). The CRM winning goes as in 3.
 *
 * An add-only field compares the CRM by what it holds of S (C ∩ S): S already in the CRM is "the same",
 * and the CRM taking S means adding what it lacks. A field the source cannot hold empty is never pushed
 * empty: the CRM takes the source's value instead (when the rules allow pushing; else nothing).
 */
export function reconcileField(input: FieldInput, rules: ReconcileRules): FieldOutcome {
  const { field } = input
  const key = KEY[field]
  const S = asSet(field, input.source.values)
  const addOnly = rules.addOnly.has(field)
  const sKeys = new Set(S.map(key))
  const C = addOnly ? asSet(field, input.crm.values).filter((v) => sKeys.has(key(v))) : asSet(field, input.crm.values)
  const B = input.base === undefined ? undefined : asSet(field, input.base)
  const toCrm = (): FieldOutcome => ({ field, action: 'to_crm', value: addOnly ? S.filter((v) => !C.some((c) => key(c) === key(v))) : S, base: S })
  const crmWins = (): FieldOutcome => {
    if (!rules.push) return { field, action: 'none', value: [], base: S }
    if (C.length === 0 && rules.sourceNeedsValue.has(field)) return S.length === 0 ? { field, action: 'none', value: [], base: S } : toCrm()
    return { field, action: 'to_source', value: C, base: C }
  }

  if (sameValues(field, S, C)) return { field, action: 'none', value: [], base: S }
  if (B !== undefined && sameValues(field, C, B)) return toCrm()
  if (B !== undefined && sameValues(field, S, B)) return crmWins()
  if (S.length === 0) return crmWins()
  if (C.length === 0) return toCrm()
  const sAt = input.source.at?.getTime() ?? -Infinity
  const cAt = input.crm.at?.getTime() ?? -Infinity
  return sAt > cAt ? toCrm() : crmWins()
}

export type Reconciled = {
  outcomes: FieldOutcome[]
  /** The fields the CRM takes: `set` (or `add` for add-only fields) with these values. */
  crm: Array<{ field: SyncField; mode: 'set' | 'add'; values: string[] }>
  /** What to push to the contact; null when nothing is. */
  patch: ContactsSyncPatch | null
  base: SyncBase
}

/** Every field of one entry (reconcileField each), with the CRM's writes and the contact's patch. */
export function reconcile(fields: readonly FieldInput[], rules: ReconcileRules, base: SyncBase): Reconciled {
  const outcomes = fields.map((f) => reconcileField(f, rules))
  const next: SyncBase = { ...base }
  const crm: Reconciled['crm'] = []
  const patch: ContactsSyncPatch = {}
  let pushing = false
  for (const o of outcomes) {
    next[o.field] = o.base
    if (o.action === 'to_crm' && (o.value.length > 0 || !rules.addOnly.has(o.field))) crm.push({ field: o.field, mode: rules.addOnly.has(o.field) ? 'add' : 'set', values: o.value })
    if (o.action === 'to_source') {
      pushing = true
      addToPatch(patch, o.field, o.value)
    }
  }
  return { outcomes, crm, patch: pushing ? patch : null, base: next }
}

function addToPatch(p: ContactsSyncPatch, field: SyncField, value: string[]): void {
  const one = value[0] ?? null
  switch (field) {
    case 'name':
      if (one !== null) p.name = one
      break
    case 'job_title':
      p.title = one
      break
    case 'company':
      p.organisation = one
      break
    case 'email_addresses':
      p.channels = { ...p.channels, email: value }
      break
    case 'phone_numbers':
      p.channels = { ...p.channels, phone: value }
      break
    case 'linkedin':
      p.channels = { ...p.channels, linkedin: one === null ? [] : [one] }
      break
  }
}

// ── the source's values, as the CRM would hold them ───────────────────────────────────────────

/** People's attributes the sync writes, by field. */
export type PeopleSchema = { people: CrmObject; attrs: Attribute[]; byField: Map<SyncField, Attribute>; companies: CrmObject; companyAttrs: Attribute[] }

export async function peopleSchema(store: CrmStore): Promise<PeopleSchema> {
  const people = await store.object('people')
  const companies = await store.object('companies')
  if (!people || !companies) throw new Error('The CRM has no People or Companies object (the standard objects are seeded first).')
  const attrs = await store.attributes({ objectId: people.id })
  const byField = new Map<SyncField, Attribute>()
  for (const f of SYNC_FIELDS) {
    const a = attrs.find((x) => x.slug === f)
    if (a && (f !== 'company' || a.type === 'relation')) byField.set(f, a)
  }
  return { people, attrs, byField, companies, companyAttrs: await store.attributes({ objectId: companies.id }) }
}

/** A LinkedIn channel written without a scheme ("linkedin.com/in/ada") is the https address (structure). */
const withScheme = (v: string) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`)

/**
 * One field's values from the source, through the attribute's own parsing (values.ts), so both sides
 * compare as the CRM stores them. Throws (the field is skipped and the link says why) when a value is
 * one the CRM cannot hold.
 */
function sourceValues(schema: PeopleSchema, field: SyncField, raw: readonly string[]): string[] {
  const cleaned = raw.map((v) => v.trim()).filter((v) => v !== '')
  if (field === 'company') return cleaned.slice(0, 1)
  const a = schema.byField.get(field)!
  const parsed = cleaned.map((v) => parseValue(a, field === 'linkedin' ? withScheme(v) : v, { isMember: () => false }).data.text!)
  return a.multi ? asSet(field, parsed) : parsed.slice(0, 1)
}

/** A contact's identity fields, raw. */
export function contactFields(e: ContactsSyncEntry): Record<SyncField, string[]> {
  const of = (type: string) => e.channels.filter((c) => c.type === type).map((c) => c.value)
  return {
    name: [e.name],
    job_title: e.title === null ? [] : [e.title],
    company: e.organisation === null ? [] : [e.organisation],
    email_addresses: of('email'),
    phone_numbers: of('phone'),
    linkedin: of('linkedin').slice(0, 1),
  }
}

/** A subscriber's fields, raw: the address, and the name only when it is not empty. */
export function audienceFields(e: EmailAudienceContact): Partial<Record<SyncField, string[]>> {
  const name = [e.firstName, e.lastName].map((x) => x?.trim() ?? '').filter((x) => x !== '').join(' ')
  return name === '' ? { email_addresses: [e.email] } : { email_addresses: [e.email], name: [name] }
}

/** The CRM's side of the fields: current values (the company as its name) and when each last changed. */
async function crmSides(store: CrmStore, schema: PeopleSchema, recordId: string): Promise<Map<SyncField, FieldSide>> {
  const attrs = [...schema.byField.values()]
  const [values, changes] = await Promise.all([store.currentValues({ recordIds: [recordId] }), store.lastChanges([recordId], attrs.map((a) => a.id))])
  const out = new Map<SyncField, FieldSide>()
  const companyName = schema.companyAttrs.find((a) => a.slug === 'name')
  for (const [field, a] of schema.byField) {
    const mine = values.filter((v) => v.attributeId === a.id)
    let texts: string[]
    if (field === 'company') {
      const ids = mine.map((v) => v.data.refRecordId).filter((x): x is string => x !== null)
      const theirs = ids.length && companyName ? await store.currentValues({ recordIds: ids }) : []
      texts = theirs.filter((v) => v.attributeId === companyName?.id && v.data.text !== null).map((v) => v.data.text!.trim()).slice(0, 1)
    } else texts = mine.map((v) => v.data.text).filter((x): x is string => x !== null)
    out.set(field, { values: texts, at: changes.get(`${recordId}|${a.id}`) ?? null })
  }
  return out
}

// ── writing the CRM ───────────────────────────────────────────────────────────────────────────

type EntryEnv = { d: SyncDeps; schema: PeopleSchema; actor: Actor; at: Date }

/** The Company an organisation's text names: name equal ignoring case and outer spaces (the oldest), else one the sync creates. */
async function companyNamed(env: EntryEnv, org: string, personId: string): Promise<string> {
  const { store } = env.d
  const nameAttr = env.schema.companyAttrs.find((a) => a.slug === 'name')
  if (!nameAttr) throw new Error('Companies have no name attribute.')
  const scope = { object: env.schema.companies, list: null, recordAttributes: env.schema.companyAttrs, entryAttributes: [], viewerId: null }
  const page = await store.query(compileQuery(scope, { filter: { name: { $eq: org } }, sorts: [{ attribute: 'created_at', direction: 'asc' }], limit: 1, offset: 0 }))
  if (page.rows[0]) return page.rows[0].recordId
  const created = await store.createRecord({ objectId: env.schema.companies.id, createdBy: env.actor, at: env.at })
  const plan = await planWrites({ recordId: created.id }, [{ attribute: nameAttr, mode: 'set', values: [parseValue(nameAttr, org, { isMember: () => false })] }], env.actor, storeIo(store))
  await store.applyChanges(plan.changes, env.actor, env.at)
  await env.d.emit('crm.record_created', { recordId: created.id, object: env.schema.companies.slug, by: { ...env.actor }, reason: 'sync', personId })
  return created.id
}

/** One field into the CRM as the sync (write.ts plans it: relations two-sided, history kept). Answers whether it changed. */
async function writeField(env: EntryEnv, recordId: string, w: Reconciled['crm'][number]): Promise<boolean> {
  const a = env.schema.byField.get(w.field)!
  let op: WriteOp
  if (w.field === 'company') {
    const ref = w.values[0] === undefined ? [] : [{ data: { ...EMPTY_DATA, refRecordId: await companyNamed(env, w.values[0], recordId) }, uniqueKey: null }]
    op = { attribute: a, mode: 'set', values: ref }
  } else op = { attribute: a, mode: w.mode, values: w.values.map((v) => parseValue(a, v, { isMember: () => false })) }
  const plan = await planWrites({ recordId }, [op], env.actor, storeIo(env.d.store))
  await env.d.store.applyChanges(plan.changes, env.actor, env.at)
  return plan.changed.includes(a.id)
}

type Applied = { changed: SyncField[]; errors: string[]; base: SyncBase }

/**
 * The reconcile of one linked record against one source entry, written to the CRM field by field (one
 * field failing — an address another record holds — leaves the others and keeps that field's base, so
 * it is tried again when the entry changes next).
 */
async function applyEntry(env: EntryEnv, link: SyncLink, raw: Partial<Record<SyncField, string[]>>, sourceAt: Date | null, rules: ReconcileRules): Promise<Applied & { patch: ContactsSyncPatch | null }> {
  const errors: string[] = []
  const sides = await crmSides(env.d.store, env.schema, link.recordId)
  const fields: FieldInput[] = []
  for (const field of SYNC_FIELDS) {
    const values = raw[field]
    if (values === undefined || !env.schema.byField.has(field)) continue
    try {
      fields.push({ field, base: link.base[field], source: { values: sourceValues(env.schema, field, values), at: sourceAt }, crm: sides.get(field)! })
    } catch (err) {
      errors.push(message(err))
    }
  }
  const r = reconcile(fields, rules, link.base)
  const base: SyncBase = { ...r.base }
  const changed: SyncField[] = []
  for (const w of r.crm) {
    try {
      if (await writeField(env, link.recordId, w)) changed.push(w.field)
    } catch (err) {
      errors.push(message(err))
      base[w.field] = link.base[w.field]
      if (base[w.field] === undefined) delete base[w.field]
    }
  }
  return { changed, errors, base, patch: r.patch }
}

/** After the CRM took values: the record's company from its address (company.ts), anchoring again, the events. */
async function afterWrites(env: EntryEnv, record: CrmRecord, created: boolean, changed: SyncField[]): Promise<void> {
  const by = { ...env.actor }
  if (changed.includes('email_addresses')) {
    await linkCompany({ store: env.d.store, emit: env.d.emit, at: env.at }, record, env.schema.attrs)
    if (!created) await env.d.store.setAnchor(record.id, { brainEntityId: record.brainEntityId, checkedAt: null, error: null })
  }
  if (created) await env.d.emit('crm.record_created', { recordId: record.id, object: env.schema.people.slug, by, reason: 'sync' })
  else if (changed.length > 0) await env.d.emit('crm.record_updated', { recordId: record.id, object: env.schema.people.slug, attributes: changed, by })
}

/** The record an unlinked entry belongs to: the person holding one of its addresses, else a new person. */
async function recordFor(env: EntryEnv, emails: readonly string[]): Promise<{ record: CrmRecord; created: boolean }> {
  const emailAttr = env.schema.byField.get('email_addresses')
  if (emailAttr) {
    for (const raw of emails) {
      let key: string
      try {
        key = parseValue(emailAttr, raw, { isMember: () => false }).uniqueKey!
      } catch {
        continue // an address the CRM cannot hold matches nothing; the field's own error says why
      }
      const holder = await env.d.store.recordByUnique(emailAttr.id, key)
      if (holder) {
        const r = await env.d.store.record(holder)
        if (r) return { record: r, created: false }
      }
    }
  }
  return { record: await env.d.store.createRecord({ objectId: env.schema.people.id, createdBy: env.actor, at: env.at }), created: true }
}

/** The link of an entry, made (with the record found or created) when there is none. */
async function linkFor(env: EntryEnv, kind: SyncId, sourceId: string, listId: string | null, emails: readonly string[]): Promise<{ link: SyncLink; record: CrmRecord; created: boolean; isNew: boolean }> {
  const link = await env.d.store.syncLink(kind, sourceId)
  if (link) {
    const record = await env.d.store.record(link.recordId)
    if (record) return { link, record, created: false, isNew: false }
  }
  const { record, created } = await recordFor(env, emails)
  try {
    return { link: await env.d.store.addSyncLink({ sourceKind: kind, sourceId, listId, recordId: record.id, base: {}, syncedAt: env.at, lastError: null }), record, created, isNew: true }
  } catch (err) {
    // The record was made for this entry only: it goes again with the failed link.
    if (created) await env.d.store.deleteRecord(record.id)
    throw err
  }
}

// ── one entry ─────────────────────────────────────────────────────────────────────────────────

const CONTACT_RULES = (push: boolean): ReconcileRules => ({ push, addOnly: new Set(), sourceNeedsValue: new Set(['name']) })
const AUDIENCE_RULES: ReconcileRules = { push: false, addOnly: new Set(['email_addresses']), sourceNeedsValue: new Set() }

/**
 * A contact into the CRM (and the CRM's newer values back to it when `push`). A link-level failure is
 * the link's last error; an error before the link exists is thrown (the source counts it).
 */
export async function syncContact(d: SyncDeps, schema: PeopleSchema, port: ContactsSync, entry: ContactsSyncEntry, push: boolean, run: SyncRun, known?: SyncLink): Promise<void> {
  const env: EntryEnv = { d, schema, actor: syncActor('contacts'), at: d.now() }
  const raw = contactFields(entry)
  const knownRecord = known ? await d.store.record(known.recordId) : null
  if (known && !knownRecord) return // the record went meanwhile: its link went with it
  const got = known && knownRecord ? { link: known, record: knownRecord, created: false, isNew: false } : await linkFor(env, 'contacts', entry.id, null, raw.email_addresses)
  if (got.isNew) run.linked++
  const applied = await applyEntry(env, got.link, raw, new Date(entry.updatedAt), CONTACT_RULES(push))
  if (got.created) run.created++
  else if (applied.changed.length > 0) run.updated++
  const base = { ...applied.base }
  let gone = false
  if (applied.patch) {
    try {
      await port.updateIdentity(entry.id, applied.patch)
      run.pushed++
    } catch (err) {
      if ((err as Error)?.name === 'ContactsSyncNotFound') gone = true
      else {
        applied.errors.push(`Contacts did not take the change: ${message(err)}`)
        // What was not pushed keeps its old base, so the next change pushes it again.
        for (const f of SYNC_FIELDS) {
          if (!patchTouches(applied.patch, f)) continue
          const was = got.link.base[f]
          if (was === undefined) delete base[f]
          else base[f] = was
        }
      }
    }
  }
  if (gone) {
    // Deleted, or no longer shared with the whole team: the link drops, the record stays.
    await d.store.deleteSyncLink(got.link.id)
    run.unlinked++
  } else {
    await d.store.updateSyncLink(got.link.id, { base, syncedAt: env.at, lastError: applied.errors.length ? applied.errors.join(' ') : null })
    if (applied.errors.length) run.errors++
  }
  await afterWrites(env, got.record, got.created, applied.changed)
}

function patchTouches(p: ContactsSyncPatch, field: SyncField): boolean {
  switch (field) {
    case 'name':
      return p.name !== undefined
    case 'job_title':
      return p.title !== undefined
    case 'company':
      return p.organisation !== undefined
    case 'email_addresses':
      return p.channels?.email !== undefined
    case 'phone_numbers':
      return p.channels?.phone !== undefined
    case 'linkedin':
      return p.channels?.linkedin !== undefined
  }
}

/**
 * A person on one of Email's lists into the CRM (one-way). A pending one (double opt-in, not yet
 * confirmed) is left out: anyone can type an address into a form, so it is not known to be theirs.
 * Confirming moves the row's `updated_at`, so they arrive on a later pull. Unsubscribed people stay
 * people the company was in touch with and are synced.
 */
export async function syncAudience(d: SyncDeps, schema: PeopleSchema, entry: EmailAudienceContact, run: SyncRun): Promise<void> {
  if (entry.status === 'pending') return
  const env: EntryEnv = { d, schema, actor: syncActor('email'), at: d.now() }
  const raw = audienceFields(entry)
  const got = await linkFor(env, 'email', entry.id, entry.listId, raw.email_addresses ?? [])
  if (got.isNew) run.linked++
  const applied = await applyEntry(env, got.link, raw, new Date(entry.updatedAt), AUDIENCE_RULES)
  await d.store.updateSyncLink(got.link.id, { base: applied.base, syncedAt: env.at, lastError: applied.errors.length ? applied.errors.join(' ') : null })
  if (applied.errors.length) run.errors++
  if (got.created) run.created++
  else if (applied.changed.length > 0) run.updated++
  await afterWrites(env, got.record, got.created, applied.changed)
}

// ── the pass ──────────────────────────────────────────────────────────────────────────────────

/** "3 entries could not be synced: …" (the first error said), or null. */
function pullError(failed: number, first: string | null): string | null {
  if (failed === 0) return null
  return failed === 1 ? `One entry could not be synced: ${first}` : `${failed} entries could not be synced; the first: ${first}`
}

/** One source's pull: up to PULL_LIMIT entries after its cursor, each reconciled, the cursor kept after each. */
async function pullSource(d: SyncDeps, schema: PeopleSchema, source: SyncSource, run: SyncRun): Promise<void> {
  const at = d.now()
  let failed = 0
  let first: string | null = null
  let got = 0
  try {
    if (source.kind === 'contacts') {
      const port = await d.ports.contacts()
      const entries = await port.changedSince(source.cursor, PULL_LIMIT)
      got = entries.length
      for (const e of entries) {
        try {
          await syncContact(d, schema, port, e, source.keepSyncing, run)
        } catch (err) {
          failed++
          run.errors++
          first ??= message(err)
        }
        await d.store.putSyncSource({ kind: 'contacts', listId: null, by: null, at: d.now(), cursor: { updatedAt: e.updatedAt, id: e.id } })
      }
    } else {
      const entries = await d.ports.audience().changedSince([source.listId!], source.cursor, PULL_LIMIT)
      got = entries.length
      for (const e of entries) {
        try {
          await syncAudience(d, schema, e, run)
        } catch (err) {
          failed++
          run.errors++
          first ??= message(err)
        }
        await d.store.putSyncSource({ kind: 'email_list', listId: source.listId, by: null, at: d.now(), cursor: { updatedAt: e.updatedAt, id: e.id } })
      }
    }
  } catch (err) {
    run.errors++
    await d.store.putSyncSource({ kind: source.kind, listId: source.listId, by: null, at: d.now(), lastRunAt: at, lastError: source.kind === 'contacts' ? contactsError(err) : message(err) })
    return
  }
  // A one-off import ends once the pull has caught up: the source switches itself off (its links stop pushing).
  const done = !source.keepSyncing && got < PULL_LIMIT
  await d.store.putSyncSource({ kind: source.kind, listId: source.listId, by: null, at: d.now(), lastRunAt: at, lastError: pullError(failed, first), ...(done ? { on: false } : {}) })
}

/** CRM changes back to Contacts: links whose record changed since they last synced, PUSH_LIMIT a pass. */
async function pushContacts(d: SyncDeps, schema: PeopleSchema, run: SyncRun): Promise<void> {
  const attrs = [...schema.byField.values()].map((a) => a.id)
  const links = await d.store.syncPushQueue(attrs, PUSH_LIMIT)
  if (links.length === 0) return
  let port: ContactsSync
  let entries: ContactsSyncEntry[]
  try {
    port = await d.ports.contacts()
    entries = await port.get(links.map((l) => l.sourceId))
  } catch (err) {
    run.errors++
    await d.store.putSyncSource({ kind: 'contacts', listId: null, by: null, at: d.now(), lastError: contactsError(err) })
    return
  }
  const byId = new Map(entries.map((e) => [e.id, e]))
  for (const link of links) {
    const entry = byId.get(link.sourceId)
    if (!entry) {
      // Deleted, or no longer shared with the whole team: the link drops, the record stays.
      await d.store.deleteSyncLink(link.id)
      run.unlinked++
      continue
    }
    try {
      await syncContact(d, schema, port, entry, true, run, link)
    } catch (err) {
      run.errors++
      // Synced now, with why: the queue moves on (it is tried again when the record changes next).
      await d.store.updateSyncLink(link.id, { syncedAt: d.now(), lastError: message(err) })
    }
  }
}

/**
 * One bounded pass (the tick, `crm.sync_run_now`): each source that is on pulls up to PULL_LIMIT
 * entries from its cursor; then up to PUSH_LIMIT changed records go back to Contacts while its source
 * is on and keeps syncing. A source's failure is its last error and never stops the others; only the
 * store failing throws.
 */
export async function runSyncPass(d: SyncDeps): Promise<SyncRun> {
  return serialised(async () => {
    const run: SyncRun = { created: 0, updated: 0, pushed: 0, linked: 0, unlinked: 0, errors: 0 }
    const sources = (await d.store.syncSources()).filter((s) => s.on)
    if (sources.length === 0) return run
    if (!(await d.planIncludes())) {
      for (const s of sources) await d.store.putSyncSource({ kind: s.kind, listId: s.listId, by: null, at: d.now(), lastRunAt: d.now(), lastError: PLAN_OFF })
      return run
    }
    const schema = await peopleSchema(d.store)
    for (const s of sources) await pullSource(d, schema, s, run)
    const contacts = await d.store.syncSource('contacts', null)
    if (contacts?.on && contacts.keepSyncing) await pushContacts(d, schema, run)
    return run
  })
}

/** One pass at a time in this process (the tick and "Sync now" never interleave). */
let queue: Promise<unknown> = Promise.resolve()
function serialised<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work)
  queue = next.catch(() => undefined)
  return next
}
