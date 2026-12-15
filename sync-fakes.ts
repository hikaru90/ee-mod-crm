import type { ContactsSync, ContactsSyncCursor, ContactsSyncEntry, ContactsSyncPatch, EmailAudienceContact, EmailAudienceCursor, EmailAudienceList, ModuleEmailAudience } from 'eigen-sdk/official'
import { TestToolError } from 'eigen-sdk/official/test-kernel'
import type { SyncPorts } from './sync'

/**
 * Test support (not shipped behaviour): Contacts' `contacts.sync` port and Email's audience as their
 * contracts describe them (contracts in vendor/eigen-sdk/official/published/contacts/ports.ts and
 * email-audience.ts), in memory. Private contacts exist here (`shared: false`) only to prove the port
 * never shows them.
 */

type Contact = ContactsSyncEntry & { shared: boolean }

const after = (e: { updatedAt: string; id: string }, c: { updatedAt: string; id: string } | null) =>
  c === null || e.updatedAt > c.updatedAt || (e.updatedAt === c.updatedAt && e.id > c.id)
const order = (a: { updatedAt: string; id: string }, b: { updatedAt: string; id: string }) => (a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : a.id < b.id ? -1 : 1)

export class ContactsSyncNotFound extends Error {
  constructor(id: string) {
    super(`No team-shared contact ${id}.`)
    this.name = 'ContactsSyncNotFound'
  }
}

export type MemoryContacts = ContactsSync & {
  /** A contact as Contacts would hold it (shared with the team unless `shared: false`). */
  put(c: Omit<ContactsSyncEntry, 'updatedAt'> & { shared?: boolean; updatedAt?: string }): ContactsSyncEntry
  remove(id: string): void
  /** The contact as stored, private ones too. */
  peek(id: string): ContactsSyncEntry | null
  /** Every updateIdentity call that changed something. */
  writes: Array<{ id: string; patch: ContactsSyncPatch }>
  /** The next updateIdentity throws this (once). */
  failNext: Error | null
}

/** Contacts in memory; `clock` gives each change its updatedAt. */
export function memoryContacts(clock: () => Date): MemoryContacts {
  const rows = new Map<string, Contact>()
  const strip = ({ shared: _shared, ...e }: Contact): ContactsSyncEntry => structuredClone(e)
  const self: MemoryContacts = {
    writes: [],
    failNext: null,
    put(c) {
      const row: Contact = { ...structuredClone(c), shared: c.shared ?? true, updatedAt: c.updatedAt ?? clock().toISOString() } as Contact
      rows.set(c.id, row)
      return strip(row)
    },
    remove(id) {
      rows.delete(id)
    },
    peek(id) {
      const r = rows.get(id)
      return r ? strip(r) : null
    },
    async changedSince(cursor: ContactsSyncCursor | null, limit: number) {
      if (limit < 1 || limit > 500) throw new Error('limit is 1–500')
      return [...rows.values()].filter((r) => r.shared && after(r, cursor)).sort(order).slice(0, limit).map(strip)
    },
    async get(ids: string[]) {
      return ids.map((id) => rows.get(id)).filter((r): r is Contact => !!r && r.shared).map(strip)
    },
    async updateIdentity(id: string, patch: ContactsSyncPatch) {
      if (self.failNext) {
        const err = self.failNext
        self.failNext = null
        throw err
      }
      const r = rows.get(id)
      if (!r || !r.shared) throw new ContactsSyncNotFound(id)
      const next: Contact = structuredClone(r)
      if (patch.name !== undefined) next.name = patch.name
      if (patch.title !== undefined) next.title = patch.title
      if (patch.organisation !== undefined) next.organisation = patch.organisation
      for (const type of ['email', 'phone', 'linkedin'] as const) {
        const given = patch.channels?.[type]
        if (given === undefined) continue
        const others = next.channels.filter((ch) => ch.type !== type)
        next.channels = [...others, ...given.map((value) => ({ type, value: type === 'email' ? value.trim().toLowerCase() : value }))]
      }
      if (JSON.stringify(strip(next)) === JSON.stringify(strip(r))) return strip(r)
      next.updatedAt = clock().toISOString()
      rows.set(id, next)
      self.writes.push({ id, patch: structuredClone(patch) })
      return strip(next)
    },
  }
  return self
}

export type MemoryAudience = ModuleEmailAudience & {
  addList(l: EmailAudienceList): void
  put(c: Omit<EmailAudienceContact, 'updatedAt' | 'status'> & { status?: EmailAudienceContact['status']; updatedAt?: string }): EmailAudienceContact
}

/** Email's audience in memory. */
export function memoryAudience(clock: () => Date): MemoryAudience {
  const lists: EmailAudienceList[] = []
  const rows = new Map<string, EmailAudienceContact>()
  return {
    addList: (l) => void lists.push({ ...l }),
    put(c) {
      const row: EmailAudienceContact = { ...c, status: c.status ?? 'subscribed', updatedAt: c.updatedAt ?? clock().toISOString() }
      rows.set(c.id, row)
      return { ...row }
    },
    async lists() {
      return lists.map((l) => ({ ...l, contacts: [...rows.values()].filter((r) => r.listId === l.id).length }))
    },
    async changedSince(listIds: string[], cursor: EmailAudienceCursor | null, limit: number) {
      if (limit < 1 || limit > 500) throw new Error('limit is 1–500')
      return [...rows.values()].filter((r) => listIds.includes(r.listId) && after(r, cursor)).sort(order).slice(0, limit).map((r) => ({ ...r }))
    },
  }
}

/** The ports as live.ts binds them; Contacts switched off answers `port_unavailable` as the core does. */
export function fakePorts(contacts: MemoryContacts | null, audience: MemoryAudience): SyncPorts & { contactsOn: boolean } {
  const ports = {
    contactsOn: contacts !== null,
    contacts: async () => {
      if (!ports.contactsOn || !contacts) throw new TestToolError('port_unavailable', 'Port contacts.sync is not available: module contacts, which provides it, is switched off.', { port: 'contacts.sync' })
      return contacts
    },
    audience: () => audience,
  }
  return ports
}
