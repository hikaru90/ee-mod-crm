import type { ArchiveDocumentMetadata, ArchiveRetentionClass } from './archive'
import type { OfficialModuleContext } from './module'

/**
 * Appended (coreApi 1.21.0): what the Business ledger module needs from the core to keep books. The
 * sealed archive and the tamper-proof ledger stay in the core, so changing or removing the module can
 * never erase a finished invoice; the module keeps its own tables and hands over what must be kept.
 *
 * Only the modules the core names as bookkeeping modules may call it (any other is refused). Unlike
 * `archiveOf`, a write here is a PERSON's: the document's evidence and the ledger event name them.
 * The port refuses nothing because of the plan: an invoice that was issued has to be archived. The
 * module asks `planOf(ctx)` before it takes in anything new.
 *
 * Every write can be repeated: `append` is keyed by the entry's id, `put` by the file's bytes.
 */

/** The person who did it, as they were called at that moment. */
export type BooksActor = { id: string; name: string }

/** The core's ledgers a bookkeeping module writes. */
export type BooksLedger = 'invoices' | 'journal'

export type BooksEntry = {
  ledger: BooksLedger
  /** The module's own id for this entry (uuid): the same id again appends nothing. */
  id: string
  /** When it happened, ISO; the ledger's own time is when it was appended. */
  at: string
  actor: BooksActor
  kind: string
  subjectId: string | null
  payload: Record<string, unknown>
}

export type BooksPutInput = {
  bytes: Uint8Array
  filename: string
  mime: string
  retentionClass: ArchiveRetentionClass
  metadata: ArchiveDocumentMetadata
  /** What the document belongs to, e.g. `invoice:<id>`: kept as its source. */
  ref: string
  /** When the company got or issued it, ISO. */
  receivedAt: string
}

export type BooksPutResult = {
  documentId: string
  /** A-YYYY-NNNNNN */
  number: string
  /** The same bytes were archived before: that document, nothing new. */
  existing: boolean
  /** The `ref` it was first archived with; null when it did not come from the books. */
  ref: string | null
}

export type ModuleBooks = {
  /** A member as an actor; null when there is no such member. `admin`: the owner or an admin. */
  person(userId: string): Promise<(BooksActor & { admin: boolean }) | null>
  /** Appends one entry to the tamper-proof ledger; returns its place in it. */
  append(entry: BooksEntry): Promise<{ seq: number }>
  put(actor: BooksActor, input: BooksPutInput): Promise<BooksPutResult>
  /** Completes what the archive knows about a document (a new version; the file never changes). A void one stays as it is. */
  amend(actor: BooksActor, documentId: string, metadata: ArchiveDocumentMetadata, reason: string): Promise<void>
  /** Marks a document void with a reason; it stays in the archive. Voiding it again changes nothing. */
  void(actor: BooksActor, documentId: string, reason: string): Promise<void>
  /** The archived file as it is; null when there is no such document. */
  read(documentId: string): Promise<{ bytes: Uint8Array; mime: string; filename: string } | null>
}

type Bound<F> = F extends (...args: infer A) => infer R ? (moduleId: string, ...args: A) => R : never
/** The host's service: every call names the module (booksOf binds it). */
export type HostBooks = { [K in keyof ModuleBooks]: Bound<ModuleBooks[K]> }

/** What the host adds to a module's context for this service. */
export type WithBooks = { books: HostBooks }

/** The books port of this module's context; throws when the host injected none. */
export function booksOf(ctx: OfficialModuleContext): ModuleBooks {
  const s = (ctx as OfficialModuleContext & Partial<WithBooks>).books
  if (!s) throw new Error(`module ${ctx.moduleId}: its context has no books (the core's module host injects ctx.books)`)
  const id = ctx.moduleId
  return {
    person: (userId) => s.person(id, userId),
    append: (entry) => s.append(id, entry),
    put: (actor, input) => s.put(id, actor, input),
    amend: (actor, documentId, metadata, reason) => s.amend(id, actor, documentId, metadata, reason),
    void: (actor, documentId, reason) => s.void(id, actor, documentId, reason),
    read: (documentId) => s.read(id, documentId),
  }
}
