/**
 * The CRM (id crm): Attio's model on the company's own data. Five primitives:
 *
 *  - **Object**: a kind of record (People, Companies, Deals; custom objects use the same engine).
 *  - **Attribute**: a typed field on an object, or on a list (a *list attribute*: it exists only in that list).
 *  - **Record**: one person, company or deal. People are keyed by email address, Companies by domain;
 *    both are anchored to a company-brain entity found by that identifier.
 *  - **List**: a process over records of one object (a pipeline is a list with a status attribute).
 *    One record can sit in several lists, once each, with its own list-attribute values per list.
 *  - **View**: a saved table or board over an object or a list (filter, sort, group, columns), personal or shared.
 *
 * Values are typed and keep their history: a write ends the current value (`activeUntil`) and adds a new
 * one, each with who set it (a member, the AI, the system) and when. A value a member set is never
 * overwritten by the AI or the system (write.ts).
 *
 * Shape (AGENTS.md "decision shape picks the engine"): everything here is structure — no model. The
 * computed attributes (last interaction, strength, …) are arithmetic over the core's interaction ledger
 * (signals.ts).
 */

export const CRM_MODULE_ID = 'crm'

// ── attribute types ───────────────────────────────────────────────────────────────────────────

/** The types an attribute can be created with (and `ai`, reserved: AI attributes come later). */
export const ATTRIBUTE_TYPES = [
  'text',
  'number',
  'currency',
  'date',
  'checkbox',
  'select',
  'status',
  'member',
  'relation',
  'email',
  'phone',
  'url',
  'domain',
  'ai',
] as const
export type AttributeType = (typeof ATTRIBUTE_TYPES)[number]

/** Types that may hold several values at once (Attio's multiselect). */
export const MULTI_TYPES: readonly AttributeType[] = ['select', 'member', 'relation', 'email', 'phone', 'url', 'domain']
/** Types whose value may be unique across the object's records (an email address, a domain). */
export const UNIQUE_TYPES: readonly AttributeType[] = ['text', 'number', 'email', 'phone', 'url', 'domain']
/** Types with options (select: a set of choices; status: ordered stages). */
export const OPTION_TYPES: readonly AttributeType[] = ['select', 'status']

/** The types of the computed (system) attributes, read-only and never stored. */
export const COMPUTED_TYPES = ['timestamp', 'number', 'strength', 'knows_best', 'pipelines', 'attention'] as const
export type ComputedType = (typeof COMPUTED_TYPES)[number]

/**
 * The computed attributes, from the interaction ledger (signals.ts), on People and Companies;
 * `created_at` on every object (the record's own column), `attention` on Deals (what needs doing about
 * the next step: attention.ts), and `in_pipelines` (the lists with stages a
 * record is in, with its stage there) on every object that has such a list. They are columns like any other, but have
 * no history and no actor. Only `created_at` can be filtered and sorted on (the ledger lives in the
 * core and cannot be joined: README "Gaps").
 */
export const SYSTEM_ATTRIBUTES = [
  { slug: 'created_at', titleKey: 'crm_system_created_at', type: 'timestamp', ledger: false },
  { slug: 'in_pipelines', titleKey: 'crm_system_in_pipelines', type: 'pipelines', ledger: false },
  { slug: 'attention', titleKey: 'crm_system_attention', type: 'attention', ledger: false },
  { slug: 'last_interaction', titleKey: 'crm_system_last_interaction', type: 'timestamp', ledger: true },
  { slug: 'next_meeting', titleKey: 'crm_system_next_meeting', type: 'timestamp', ledger: true },
  { slug: 'interactions_30d', titleKey: 'crm_system_interactions_30d', type: 'number', ledger: true },
  { slug: 'interactions_90d', titleKey: 'crm_system_interactions_90d', type: 'number', ledger: true },
  { slug: 'strength', titleKey: 'crm_system_strength', type: 'strength', ledger: true },
  { slug: 'knows_best', titleKey: 'crm_system_knows_best', type: 'knows_best', ledger: true },
] as const satisfies ReadonlyArray<{ slug: string; titleKey: `crm_system_${string}`; type: ComputedType; ledger: boolean }>
export type SystemAttributeSlug = (typeof SYSTEM_ATTRIBUTES)[number]['slug']
export const SYSTEM_SLUGS: ReadonlySet<string> = new Set(SYSTEM_ATTRIBUTES.map((a) => a.slug))
/** Objects whose records have addresses in the ledger (computed ledger attributes apply). */
export const LEDGER_OBJECTS: ReadonlySet<string> = new Set(['people', 'companies'])

/** A relation between two objects, from this attribute's side (Attio's relationship attributes). */
export const CARDINALITIES = ['one_to_one', 'one_to_many', 'many_to_one', 'many_to_many'] as const
export type Cardinality = (typeof CARDINALITIES)[number]

/** One ISO 4217 code per currency attribute (Attio: a currency attribute has one currency). */
export const CURRENCY = /^[A-Z]{3}$/

// ── who set a value ───────────────────────────────────────────────────────────────────────────

/**
 * member: a person (also through their assistant); ai: an AI co-worker or agent; system: the CRM itself;
 * sync: the sync with Contacts (`id` 'contacts') or Email's audience (`id` 'email') — a person's edit
 * made there, so it counts like a member's (write.ts: it may replace a member's value; the AI and the
 * system never replace a member's or a sync's value).
 */
export const ACTOR_KINDS = ['member', 'ai', 'system', 'sync'] as const
export type ActorKind = (typeof ACTOR_KINDS)[number]
export type Actor = { kind: ActorKind; id: string | null }
export const SYSTEM_ACTOR: Actor = { kind: 'system', id: null }
/** The two sync actors (sync.ts). */
export const SYNC_IDS = ['contacts', 'email'] as const
export type SyncId = (typeof SYNC_IDS)[number]
export const syncActor = (id: SyncId): Actor => ({ kind: 'sync', id })
/** Whether a value set by this actor is a person's: a member's or a sync's (the AI and the system never overwrite it). */
export const isPersonsEdit = (a: Actor): boolean => a.kind === 'member' || a.kind === 'sync'

// ── schema rows ───────────────────────────────────────────────────────────────────────────────

export type CrmObject = {
  id: string
  /** Immutable, unique (`people`, `companies`, `deals`, a custom object's). */
  slug: string
  singular: string
  plural: string
  standard: boolean
  createdAt: Date
}

export type AttributeOption = {
  id: string
  attributeId: string
  title: string
  /** A colour token for the renderer (`gray`, `blue` …) or null. */
  color: string | null
  /** A stage nothing more is done in (won, lost): a deal there shows no status (attention.ts). An admin's setting, never read from the title. */
  closed: boolean
  /** Order (stages left to right). */
  position: number
  archivedAt: Date | null
}

export type RelationConfig = {
  /** The other object's id and the attribute on it that holds the other side. */
  targetObjectId: string
  inverseAttributeId: string
}

export type AttributeConfig = {
  /** currency: the ISO 4217 code. */
  currency?: string
  /** relation: the other side. */
  relation?: RelationConfig
}

/** An attribute lives on an object (objectId) or on a list (listId), never both. */
export type Attribute = {
  id: string
  objectId: string | null
  listId: string | null
  /** Immutable; unique within its object (with the object's lists' attributes) or list. */
  slug: string
  title: string
  type: AttributeType
  multi: boolean
  unique: boolean
  required: boolean
  /** A standard attribute (seeded with the object). */
  standard: boolean
  /** May not be archived: the attribute that names or keys the record (name, email_addresses, domains). */
  locked: boolean
  config: AttributeConfig
  position: number
  archivedAt: Date | null
  createdAt: Date
  options: AttributeOption[]
}

// ── data rows ─────────────────────────────────────────────────────────────────────────────────

export type CrmRecord = {
  id: string
  objectId: string
  /** The company-brain entity this record is (found by its email address or domain), or null. */
  brainEntityId: string | null
  /** When anchoring last ran, and why it could not anchor (null = fine or not yet run). */
  anchorCheckedAt: Date | null
  anchorError: string | null
  createdAt: Date
  createdBy: Actor
}

/** One typed value; exactly the fields of its attribute's type are set (values.ts). */
export type ValueData = {
  text: string | null
  number: number | null
  currency: string | null
  date: string | null
  bool: boolean | null
  optionId: string | null
  memberId: string | null
  refRecordId: string | null
}

/** A value of a record (recordId) or of a list entry (entryId). */
export type ValueTarget = { recordId: string } | { entryId: string }

export type StoredValue = {
  id: string
  attributeId: string
  recordId: string | null
  entryId: string | null
  data: ValueData
  /** For a unique attribute: the value's key (lower case), else null. */
  uniqueKey: string | null
  activeFrom: Date
  /** null = current. */
  activeUntil: Date | null
  setBy: Actor
}

export const LIST_VISIBILITIES = ['team', 'private'] as const
export type ListVisibility = (typeof LIST_VISIBILITIES)[number]

export type CrmList = {
  id: string
  objectId: string
  slug: string
  title: string
  /** team: every member; private: its creator, admins, and the people and groups it is shared with. */
  visibility: ListVisibility
  sharedUserIds: string[]
  sharedGroupIds: string[]
  createdAt: Date
  createdBy: Actor
}

export type ListEntry = {
  id: string
  listId: string
  recordId: string
  createdAt: Date
  createdBy: Actor
}

export const VIEW_KINDS = ['table', 'board'] as const
export type ViewKind = (typeof VIEW_KINDS)[number]
export const VIEW_VISIBILITIES = ['shared', 'personal'] as const
export type ViewVisibility = (typeof VIEW_VISIBILITIES)[number]

/** A visible column of a view, in order. */
export type ViewColumn = { attribute: string; width: number | null }
export type SortSpec = { attribute: string; direction: 'asc' | 'desc' }

export type View = {
  id: string
  objectId: string | null
  listId: string | null
  title: string
  kind: ViewKind
  /** The Attio-style filter as written (query.ts validates it against the attributes). */
  filter: FilterInput | null
  sorts: SortSpec[]
  /** board: the select/status attribute whose options are the columns (required); table: optional grouping. */
  groupBy: string | null
  columns: ViewColumn[]
  /** board: a one-value number or currency attribute summed per column (Attio's column totals), or null. */
  sumAttribute: string | null
  visibility: ViewVisibility
  /** Who made it (a personal view is theirs alone). */
  ownerId: string
  position: number
  createdAt: Date
  updatedAt: Date
}

export type Note = {
  id: string
  recordId: string
  title: string | null
  /** Markdown. */
  body: string
  createdBy: Actor
  createdAt: Date
  updatedAt: Date
  updatedBy: Actor
}

// ── filters (Attio's verbose syntax; query.ts) ────────────────────────────────────────────────

/**
 * `{ "$and": [...] }`, `{ "$or": [...] }`, `{ "$not": {...} }`, or conditions keyed by attribute slug:
 * `{ "stage": { "$eq": "Won" } }`, shorthand `{ "stage": "Won" }`; several keys = all of them.
 */
export type FilterInput = { [key: string]: unknown }

export const FILTER_OPS = ['$eq', '$in', '$not_empty', '$contains', '$starts_with', '$ends_with', '$lt', '$lte', '$gt', '$gte'] as const
export type FilterOp = (typeof FILTER_OPS)[number]

// ── sync with Contacts and Email's audience (sync.ts) ─────────────────────────────────────────

/** A source an admin switches on: Contacts (one) or one of Email's contact lists. */
export const SYNC_SOURCE_KINDS = ['contacts', 'email_list'] as const
export type SyncSourceKind = (typeof SYNC_SOURCE_KINDS)[number]
/** Where the cursor stands: the source's `updatedAt` and `id` of the last entry processed, kept verbatim. */
export type SyncCursor = { updatedAt: string; id: string }

export type SyncSource = {
  id: string
  kind: SyncSourceKind
  /** email_list: the audience list's id; contacts: null. */
  listId: string | null
  on: boolean
  /** false = a one-off import: once the pull catches up, the source switches itself off. */
  keepSyncing: boolean
  /** null = from the start (switching on resets it: the import). */
  cursor: SyncCursor | null
  lastRunAt: Date | null
  lastError: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

/** A link's source: a team-shared contact, or a person on one of Email's lists (one row per list). */
export type SyncLinkKind = SyncId

/** The CRM fields a sync touches (People attribute slugs). */
export const SYNC_FIELDS = ['name', 'job_title', 'company', 'email_addresses', 'phone_numbers', 'linkedin'] as const
export type SyncField = (typeof SYNC_FIELDS)[number]
/** The last-synced value per field, as the CRM holds it (one-value fields: [] or [v]; several: the set). A field missing = never synced. */
export type SyncBase = Partial<Record<SyncField, string[]>>

export type SyncLink = {
  id: string
  sourceKind: SyncLinkKind
  /** The contact's id, or the audience row's id. */
  sourceId: string
  /** email: the audience list it came from; contacts: null. */
  listId: string | null
  recordId: string
  base: SyncBase
  syncedAt: Date
  lastError: string | null
}

export type SyncSourcePatch = { on?: boolean; keepSyncing?: boolean; cursor?: SyncCursor | null; lastRunAt?: Date | null; lastError?: string | null }

// ── store ─────────────────────────────────────────────────────────────────────────────────────

/** A standard object to seed (standard.ts), with its attributes by slug. */
export type StandardObject = {
  slug: string
  singular: string
  plural: string
  attributes: StandardAttribute[]
}
export type StandardAttribute = {
  slug: string
  title: string
  type: AttributeType
  multi?: boolean
  unique?: boolean
  required?: boolean
  locked?: boolean
  currency?: string
  options?: NewOption[]
  /** relation: the other object's slug and the inverse attribute's slug there. */
  relation?: { object: string; inverse: string }
}
export type StandardView = { object: string; title: string; kind: ViewKind; columns: string[]; groupBy?: string; sumAttribute?: string }

/** An option to create; `closed` left out: open. */
export type NewOption = { title: string; color: string | null; closed?: boolean }

export type NewAttribute = Omit<Attribute, 'id' | 'createdAt' | 'options' | 'archivedAt' | 'position'> & {
  options: NewOption[]
  /** Where it goes among its siblings; default after the last (seeding passes the standard order). */
  position?: number
}

export type AttributePatch = { title?: string; required?: boolean; archivedAt?: Date | null }
export type OptionPatch = { title?: string; color?: string | null; closed?: boolean; position?: number; archivedAt?: Date | null }

/** One attribute's change on one target, applied atomically with the rest of a batch. */
export type ValueChange = {
  target: ValueTarget
  attributeId: string
  /** Current values to end (their ids). */
  end: string[]
  /** New current values. */
  insert: Array<{ data: ValueData; uniqueKey: string | null }>
}

/** The compiled query (query.ts) a store runs. Attribute refs are resolved; values are normalised. */
export type QueryAst = {
  objectId: string
  listId: string | null
  filter: FilterAst | null
  sorts: SortAst[]
  limit: number
  offset: number
}
export type FilterAst =
  | { kind: 'and'; all: FilterAst[] }
  | { kind: 'or'; any: FilterAst[] }
  | { kind: 'not'; filter: FilterAst }
  | ConditionAst
/** `on`: a record attribute or a list attribute (of the queried list's entries); `created_at`: the record's own column. */
export type ConditionAst = {
  kind: 'cond'
  on: 'record' | 'entry' | 'created_at'
  attributeId: string | null
  column: keyof ValueData | 'created_at'
  op: FilterOp
  /** `$in`: several; `$not_empty`: none; otherwise one. Text ops compare case-insensitively. */
  values: Array<string | number | boolean>
}
export type SortAst = {
  on: 'record' | 'entry' | 'created_at'
  attributeId: string | null
  /** option: by the option's position (stage order). */
  column: keyof ValueData | 'created_at' | 'option_position'
  direction: 'asc' | 'desc'
}

export type QueryRow = { recordId: string; entryId: string | null }
export type QueryPage = { total: number; rows: QueryRow[] }

export type CrmStore = {
  // schema
  /** A new object (seed.ts seeds the standard ones). Throws on a taken slug. */
  addObject(o: { slug: string; singular: string; plural: string; standard: boolean }, at: Date): Promise<CrmObject>
  objects(): Promise<CrmObject[]>
  object(idOrSlug: string): Promise<CrmObject | null>
  /** The object's (or list's) attributes in position order, options in position order; archived ones only when asked. */
  attributes(owner: { objectId: string } | { listId: string }, includeArchived?: boolean): Promise<Attribute[]>
  attribute(id: string): Promise<Attribute | null>
  /** One attribute; a relation pair is two (`inverse` is the other side, its config pointing back). Throws on a taken slug. */
  addAttribute(a: NewAttribute, at: Date, inverse?: NewAttribute): Promise<Attribute[]>
  updateAttribute(id: string, patch: AttributePatch): Promise<Attribute>
  addOption(attributeId: string, option: NewOption): Promise<AttributeOption>
  updateOption(optionId: string, patch: OptionPatch): Promise<AttributeOption>

  // records and values
  createRecord(r: { objectId: string; createdBy: Actor; at: Date }): Promise<CrmRecord>
  record(id: string): Promise<CrmRecord | null>
  records(ids: readonly string[]): Promise<CrmRecord[]>
  deleteRecord(id: string): Promise<boolean>
  /** Current values of these targets. */
  currentValues(targets: { recordIds?: readonly string[]; entryIds?: readonly string[] }): Promise<StoredValue[]>
  /** Every value of one attribute on one target, newest first (history). */
  valueHistory(target: ValueTarget, attributeId: string): Promise<StoredValue[]>
  /** Applies a batch atomically: ends, then inserts. A unique key held by another current value throws UniqueConflictError. */
  applyChanges(changes: readonly ValueChange[], actor: Actor, at: Date): Promise<void>
  /** The record holding this unique key now (current value), or null. */
  recordByUnique(attributeId: string, uniqueKey: string): Promise<string | null>
  /** Records the brain anchoring's outcome (anchor.ts). */
  setAnchor(recordId: string, a: { brainEntityId: string | null; checkedAt: Date | null; error: string | null }): Promise<void>
  /** Records to anchor: never checked first, then checked before `staleBefore`; only of these objects. */
  anchorQueue(objectIds: readonly string[], staleBefore: Date, limit: number): Promise<CrmRecord[]>
  query(q: QueryAst): Promise<QueryPage>
  /** Records of these objects with a current text value of these attributes containing `text` (case-insensitive), newest first. */
  search(text: string, attributeIds: readonly string[], limit: number): Promise<Array<{ recordId: string; attributeId: string; text: string }>>
  /**
   * Merges `mergeId` into `keepId` atomically: the merged record's unique values end (so the kept one
   * can take them over), `changes` (the kept record's new values, relations with both sides: write.ts)
   * are applied, list entries move over unless the kept record is in that list already, notes move,
   * and `mergeId` is deleted — with the relation values pointing at it (as deleteRecord).
   */
  mergeRecords(keepId: string, mergeId: string, changes: readonly ValueChange[], actor: Actor, at: Date): Promise<void>
  /** Whether anything a person made exists (records or lists): downgraded companies keep reading what is there. */
  hasData(): Promise<boolean>

  // lists and entries
  lists(objectId?: string): Promise<CrmList[]>
  list(idOrSlug: string): Promise<CrmList | null>
  addList(l: Omit<CrmList, 'id'>): Promise<CrmList>
  updateList(id: string, patch: Partial<Pick<CrmList, 'title' | 'visibility' | 'sharedUserIds' | 'sharedGroupIds'>>): Promise<CrmList>
  /** Deletes the list with its entries, list attributes, their values and its views. */
  deleteList(id: string): Promise<boolean>
  addEntry(e: { listId: string; recordId: string; createdBy: Actor; at: Date }): Promise<ListEntry>
  entry(id: string): Promise<ListEntry | null>
  entries(ids: readonly string[]): Promise<ListEntry[]>
  entriesOfRecord(recordId: string): Promise<ListEntry[]>
  /** The entries of several records at once, oldest first (each record's pipelines in a table). */
  entriesOfRecords(recordIds: readonly string[]): Promise<ListEntry[]>
  entryOf(listId: string, recordId: string): Promise<ListEntry | null>
  removeEntry(id: string): Promise<boolean>
  entryCounts(): Promise<Map<string, number>>

  // views
  views(owner: { objectId: string } | { listId: string }): Promise<View[]>
  view(id: string): Promise<View | null>
  addView(v: Omit<View, 'id' | 'position' | 'createdAt' | 'updatedAt'>, at: Date): Promise<View>
  updateView(id: string, patch: Partial<Pick<View, 'title' | 'kind' | 'filter' | 'sorts' | 'groupBy' | 'columns' | 'sumAttribute' | 'visibility' | 'position'>>, at: Date): Promise<View>
  deleteView(id: string): Promise<boolean>

  // notes
  notes(recordId: string): Promise<Note[]>
  note(id: string): Promise<Note | null>
  addNote(n: { recordId: string; title: string | null; body: string; by: Actor; at: Date }): Promise<Note>
  updateNote(id: string, patch: { title?: string | null; body?: string }, by: Actor, at: Date): Promise<Note>
  deleteNote(id: string): Promise<boolean>

  /** A member left: their personal views go, list shares drop them, current member values naming them end. */
  forgetMember(memberId: string, at: Date): Promise<void>

  // sync with Contacts and Email's audience (sync.ts)
  /** Per (record, attribute): when its values last changed — the latest `activeFrom` or `activeUntil` of any of them; key `${recordId}|${attributeId}`. */
  lastChanges(recordIds: readonly string[], attributeIds: readonly string[]): Promise<Map<string, Date>>
  syncSources(): Promise<SyncSource[]>
  syncSource(kind: SyncSourceKind, listId: string | null): Promise<SyncSource | null>
  /** Creates the source switched as asked, or changes it; `cursor` given (null too) replaces the cursor. */
  putSyncSource(s: { kind: SyncSourceKind; listId: string | null; by: string | null; at: Date } & SyncSourcePatch): Promise<SyncSource>
  syncLink(sourceKind: SyncLinkKind, sourceId: string): Promise<SyncLink | null>
  /** Throws when the source is linked already (one link per contact or audience row). */
  addSyncLink(l: Omit<SyncLink, 'id'>): Promise<SyncLink>
  updateSyncLink(id: string, patch: { base?: SyncBase; syncedAt?: Date; lastError?: string | null }): Promise<void>
  deleteSyncLink(id: string): Promise<boolean>
  /** How many records each source links: key `contacts` or `email:<listId>`. */
  syncLinkCounts(): Promise<Map<string, number>>
  /** Links with an error, most recently synced first. */
  syncLinkErrors(limit: number): Promise<SyncLink[]>
  /**
   * Contacts links whose record changed on one of these attributes after the link last synced: a value
   * added after `syncedAt` by anyone but the Contacts sync itself, or a value ended after it (an end does
   * not say who ended it). Least recently synced first.
   */
  syncPushQueue(attributeIds: readonly string[], limit: number): Promise<SyncLink[]>
}

/** A unique value (an email address, a domain) another record holds already. */
export class UniqueConflictError extends Error {
  constructor(
    readonly attributeId: string,
    readonly uniqueKey: string,
    readonly holderRecordId: string,
  ) {
    super(`"${uniqueKey}" belongs to another record already (${holderRecordId}).`)
    this.name = 'UniqueConflictError'
  }
}

export const EMPTY_DATA: ValueData = {
  text: null,
  number: null,
  currency: null,
  date: null,
  bool: null,
  optionId: null,
  memberId: null,
  refRecordId: null,
}

// ── tools and events ──────────────────────────────────────────────────────────────────────────

export const CRM_READ_TOOLS = [
  'crm.sync_status',
  'crm.objects_list',
  'crm.attributes_list',
  'crm.records_query',
  'crm.record_get',
  'crm.record_value_history',
  'crm.records_search',
  'crm.lists_list',
  'crm.views_list',
  'crm.notes_list',
  'crm.members_list',
  'crm.export_csv',
] as const

export const CRM_WRITE_TOOLS = [
  'crm.attribute_create',
  'crm.attribute_update',
  'crm.attribute_archive',
  'crm.record_create',
  'crm.record_update',
  'crm.record_delete',
  'crm.record_merge',
  'crm.list_create',
  'crm.list_update',
  'crm.list_delete',
  'crm.list_entry_add',
  'crm.list_entry_remove',
  'crm.list_entry_update',
  'crm.view_create',
  'crm.view_update',
  'crm.view_delete',
  'crm.note_add',
  'crm.note_edit',
  'crm.note_delete',
  'crm.import_csv',
  'crm.sync_set',
  'crm.sync_run_now',
] as const

export const CRM_TOOL_NAMES = [...CRM_READ_TOOLS, ...CRM_WRITE_TOOLS] as const
export type CrmToolName = (typeof CRM_TOOL_NAMES)[number]

/** The events the module emits (published/shell.ts); co-workers subscribe to them as triggers. */
export const CRM_EVENTS = ['crm.record_created', 'crm.record_updated', 'crm.stage_changed', 'crm.list_entry_added'] as const
export type CrmEvent = (typeof CRM_EVENTS)[number]
