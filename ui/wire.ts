import type { ActorWire, AttentionWire, EntryWire, PipelineWire, RecordWire, ValueWire } from '../hydrate'
import type { Cardinality, FilterInput, SortSpec, ViewKind, ViewVisibility } from '../types'

/**
 * The crm.* tool outputs as the pages read them (types only: tools.ts and hydrate.ts build them). The
 * pages are clients of these tools; nothing here is computed.
 */
export type { ActorWire, AttentionWire, EntryWire, PipelineWire, RecordWire, ValueWire }

export type ObjectWire = { id: string; slug: string; singular: string; plural: string; standard: boolean; ledger: boolean; recordCount?: number }

export type OptionWire = { id: string; title: string; color: string | null; closed: boolean; position: number; archived: boolean }

/** crm.attributes_list: one attribute (`on: entry` = a list attribute; `computed` = from the ledger or the record). */
export type AttributeWire = {
  id: string
  slug: string
  title: string
  type: string
  on: 'record' | 'entry'
  computed: boolean
  multi: boolean
  unique: boolean
  required: boolean
  standard: boolean
  locked: boolean
  archived: boolean
  position: number
  options: OptionWire[]
  currency: string | null
  relation: { object: string | null; inverseAttributeId: string; inverseSlug: string | null; cardinality: Cardinality } | null
  filterOps: string[]
  sortable: boolean
}

export type AttributesWire = { object: ObjectWire; list: { id: string; slug: string; title: string } | null; attributes: AttributeWire[] }

export type ListWire = {
  id: string
  slug: string
  title: string
  object: string | null
  visibility: 'team' | 'private'
  sharedWith: Array<{ kind: 'user' | 'group'; id: string; name: string | null }>
  entryCount: number
  createdAt: string
  createdBy: ActorWire
  canManage: boolean
}

export type ViewWire = {
  id: string
  title: string
  kind: ViewKind
  object: string | null
  list: string | null
  filter: FilterInput | null
  sorts: SortSpec[]
  groupBy: string | null
  columns: Array<{ attribute: string; width: number | null }>
  sumAttribute: string | null
  visibility: ViewVisibility
  owner: { id: string; name: string | null }
  position: number
  canEdit: boolean
  canDelete: boolean
  createdAt: string
  updatedAt: string
}

export type QueryRowWire = { record: RecordWire; entry: EntryWire | null }

export type QueryWire = {
  total: number
  limit: number
  offset: number
  rows: QueryRowWire[]
  groups: Array<{ optionId: string | null; title: string | null; color: string | null; archived: boolean; count: number }> | null
}

export type MemberWire = { id: string; name: string }

export type RecordGetWire = { record: RecordWire; lists: Array<{ list: { id: string; slug: string; title: string }; entry: EntryWire }> }

export type NoteWire = { id: string; recordId: string; title: string | null; body: string; createdBy: ActorWire; createdAt: string; updatedBy: ActorWire; updatedAt: string }

export type HistoryWire = { attribute: string; values: Array<{ value: unknown; setBy: ActorWire; setAt: string; until: string | null }> }

export type SearchWire = { results: Array<{ recordId: string; object: string; displayName: string | null; matched: { attribute: string; text: string } }> }

export type ImportWire = { rows: number; created: number; updated: number; failed: Array<{ row: number; error: string }>; recordIds: string[]; dryRun: boolean }

export type ExportWire = { csv: string; rows: number; columns: string[] }

/** What a records page looks at: an object's records, or a list's entries. */
export type Lens = { kind: 'object'; object: string } | { kind: 'list'; list: string; object: string }

/** The tool input naming a lens (crm.records_query, crm.views_list, crm.attributes_list, …). */
export const lensTarget = (lens: Lens): { object: string } | { list: string } => (lens.kind === 'list' ? { list: lens.list } : { object: lens.object })

/** crm.sync_status: one source as the page shows it. */
export type SyncSourceWire = { on: boolean; keepSyncing: boolean; lastRunAt: string | null; lastError: string | null; linked: number }
export type SyncStatusWire = {
  canManage: boolean
  contacts: SyncSourceWire & { available: boolean; unavailable: string | null }
  email: { available: boolean; unavailable: string | null; lists: Array<SyncSourceWire & { listId: string; name: string | null; contacts: number | null }> }
  errors: Array<{ source: 'contacts' | 'email'; sourceId: string; listId: string | null; recordId: string; displayName: string | null; error: string | null; syncedAt: string }>
}
/** crm.sync_run_now. */
export type SyncRunWire = { created: number; updated: number; pushed: number; linked: number; unlinked: number; errors: number }
