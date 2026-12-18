import { error } from '@sveltejs/kit'
import type { Actions, PageServerLoad } from 'eigen-sdk/official/ui/types'
import { act, field, member, orGate, run } from '../../../../ui/page-server'
import type { SyncRunWire, SyncStatusWire } from '../../../../ui/wire'

/**
 * /m/crm/sync: Import & sync — Contacts (the contacts shared with the whole team) and each of Email's
 * contact lists, each switched on or off, kept in sync or imported once, with its last run, its last
 * error and how many records it links; "Sync now". Admins change it; everyone else reads it. Every form
 * is one crm.sync_* tool run as the signed-in member (the CLI, MCP and the agent do the same).
 */

export const load = (async ({ locals, request }) => {
  const { ctx } = await member({ locals, request })
  const read = await orGate(() => run<SyncStatusWire>(ctx, 'crm.sync_status', {}))
  if (read.gate) return { gate: read.gate, sync: null }
  return { gate: null, sync: read.value }
}) satisfies PageServerLoad

type Event = { locals: Parameters<typeof member>[0]['locals']; request: Request }

export const actions = {
  /** crm.sync_set: a source on or off, kept in sync or imported once. */
  syncSet: async ({ locals, request }: Event) => {
    const caller = await member({ locals, request })
    const f = await request.formData()
    const source = field(f, 'source')
    if (source !== 'contacts' && source !== 'email_list') error(400, 'The CRM page sent no source.')
    const listId = field(f, 'listId')
    if (source === 'email_list' && listId === '') error(400, 'The CRM page sent no listId.')
    const input = { source, ...(source === 'email_list' ? { listId } : {}), on: field(f, 'on') === 'true', keepSyncing: field(f, 'keepSyncing') === 'on' }
    const out = await act('syncSet', 'crm_attempted_sync_set', 'crm.sync_set', input, caller)
    return out.ok ? { action: 'syncSet' as const, ok: true as const } : out.failure
  },
  /** crm.sync_run_now: one pass now; the counts come back. */
  syncRunNow: async ({ locals, request }: Event) => {
    const caller = await member({ locals, request })
    const out = await act<SyncRunWire>('syncRunNow', 'crm_attempted_sync_run', 'crm.sync_run_now', {}, caller)
    return out.ok ? { action: 'syncRunNow' as const, ok: true as const, run: out.value } : out.failure
  },
} satisfies Actions
