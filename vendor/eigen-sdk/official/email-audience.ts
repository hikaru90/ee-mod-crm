import type { OfficialModuleContext } from './module'

/**
 * Email's audience — the people on the company's contact lists (Email › Audience, `mail_contacts`) —
 * read-only, for the CRM's import and sync (plan/phase-crm.md §6, C5). The audience is the core's;
 * a module reads it here and never writes it (a subscriber entered their own name; the CRM does not
 * rewrite it).
 *
 *  - Every list and every status (pending, subscribed, unsubscribed) is readable: who is on a list is
 *    company data, as Email › Audience shows it to every member.
 *  - Addresses are trimmed and lower-cased as Email stores them.
 *
 * The host injects `ctx.emailAudience`; `emailAudienceOf(ctx)` fails loud without one. A spec uses
 * `memoryEmailAudience()` from test-kernel.
 */

export type EmailAudienceStatus = 'pending' | 'subscribed' | 'unsubscribed'

export type EmailAudienceList = { id: string; name: string; contacts: number }

export type EmailAudienceContact = {
  id: string
  listId: string
  email: string
  firstName: string | null
  lastName: string | null
  status: EmailAudienceStatus
  /** ISO 8601, the row's `updated_at`. */
  updatedAt: string
}

/** Where a `changedSince` read stopped: the last entry's `updatedAt` and `id`. */
export type EmailAudienceCursor = { updatedAt: string; id: string }

export type ModuleEmailAudience = {
  /** Every contact list, by name. */
  lists(): Promise<EmailAudienceList[]>
  /**
   * The people on these lists changed after `cursor` (by `updated_at`, then `id`), oldest first, at
   * most `limit` (1–500). `null` = from the start. An unknown list id contributes nothing.
   */
  changedSince(listIds: string[], cursor: EmailAudienceCursor | null, limit: number): Promise<EmailAudienceContact[]>
}

export function emailAudienceOf(ctx: OfficialModuleContext): ModuleEmailAudience {
  const audience = (ctx as OfficialModuleContext & { emailAudience?: ModuleEmailAudience }).emailAudience
  if (!audience) throw new Error('emailAudienceOf: this host provides no ctx.emailAudience (coreApi 1.10.0 or newer)')
  return audience
}
