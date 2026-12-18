import { error } from '@sveltejs/kit'
import { toolErrorCode } from 'eigen-sdk/official'
import { crmMessages, type CrmMessageKey } from '../../../../../messages'
import type { Actions, PageServerLoad } from 'eigen-sdk/official/ui/types'
import { act, member, object, orGate, payload, run, text, texts } from '../../../../../ui/page-server'
import type { AttributesWire, AttributeWire, HistoryWire, ListWire, MemberWire, NoteWire, RecordGetWire } from '../../../../../ui/wire'

/**
 * /m/crm/<object>/<recordId>: one record (Attio's record page). Its values and computed highlights
 * (crm.record_get), the lists it is in with their stage, its notes, and its activity from what the
 * CRM keeps: the notes and every stage it moved through, and every value its attributes held
 * (crm.record_value_history). Every action is one crm.* tool run as the signed-in member.
 */

export const load = (async ({ locals, params, request }) => {
  const { ctx, admin, locale } = await member({ locals, request })
  const { recordId, object } = params
  const read = await orGate(async () => {
    let got: RecordGetWire
    try {
      got = await run<RecordGetWire>(ctx, 'crm.record_get', { recordId })
    } catch (err) {
      if (toolErrorCode(err) === 'data_not_found') error(404, (err as Error).message)
      throw err
    }
    if (got.record.object !== object) error(404, crmMessages.t('crm_err_no_record_of', locale, { object, id: recordId }))
    const [attributes, notes, members, lists] = await Promise.all([
      run<AttributesWire>(ctx, 'crm.attributes_list', { object }),
      run<{ notes: NoteWire[] }>(ctx, 'crm.notes_list', { recordId }),
      run<{ members: MemberWire[] }>(ctx, 'crm.members_list', {}),
      run<{ lists: ListWire[] }>(ctx, 'crm.lists_list', { object }),
    ])
    // The attributes of each list the record is in (its stage there), and every value history.
    const entryAttributes = await Promise.all(got.lists.map((l) => run<AttributesWire>(ctx, 'crm.attributes_list', { list: l.list.id })))
    const stored = attributes.attributes.filter((a) => !a.computed && !a.archived)
    const history = await Promise.all(stored.map(async (a) => ({ attribute: a, history: await run<HistoryWire>(ctx, 'crm.record_value_history', { recordId, attribute: a.slug }) })))
    const entryStages = await Promise.all(
      got.lists.flatMap((l, i) =>
        entryAttributes[i]!.attributes
          .filter((a): a is AttributeWire => a.on === 'entry' && a.type === 'status' && !a.archived)
          .map(async (a) => ({ list: l.list, entryId: l.entry.id, attribute: a, history: await run<HistoryWire>(ctx, 'crm.record_value_history', { entryId: l.entry.id, attribute: a.slug }) })),
      ),
    )
    return {
      record: got.record,
      lists: got.lists.map((l, i) => ({ ...l, attributes: entryAttributes[i]!.attributes.filter((a) => a.on === 'entry') })),
      object: attributes.object,
      attributes: attributes.attributes,
      notes: notes.notes,
      members: members.members,
      listsOfObject: lists.lists,
      history,
      entryStages,
    }
  })
  if (read.gate) return { gate: read.gate, admin, me: ctx.principal.id, crm: null }
  return { gate: null, admin, me: ctx.principal.id, crm: read.value }
}) satisfies PageServerLoad<{ object: string; recordId: string }>

type Event = { locals: Parameters<typeof member>[0]['locals']; request: Request }

const one =
  <T>(action: string, attempted: CrmMessageKey, tool: string, input: (p: Record<string, unknown>) => Record<string, unknown>) =>
  async ({ locals, request }: Event) => {
    const caller = await member({ locals, request })
    const out = await act<T>(action, attempted, tool, input(await payload(request)), caller)
    return out.ok ? { action, ok: true as const, value: out.value } : out.failure
  }

const values = (p: Record<string, unknown>) => object(p, 'values') ?? error(400, 'The CRM page sent no values.')

/** A note's title as the page sends it: a string, or null for none. */
function noteTitle(p: Record<string, unknown>): string | null | undefined {
  const t = p.title
  if (t === undefined || t === null) return t
  if (typeof t !== 'string') error(400, 'The CRM page sent a note title that is not text.')
  return t.trim() === '' ? null : t
}

export const actions = {
  /** crm.record_update: a field edited in place, an AI-free edit by the member. */
  recordUpdate: one('recordUpdate', 'crm_attempted_edit', 'crm.record_update', (p) => ({ recordId: text(p, 'recordId'), values: values(p) })),
  /** crm.record_delete: the record's "Delete". */
  recordDelete: one('recordDelete', 'crm_attempted_delete', 'crm.record_delete', (p) => ({ recordId: text(p, 'recordId') })),
  /** crm.list_entry_add: "Add to list". */
  entryAdd: async ({ locals, request }: Event) => {
    const caller = await member({ locals, request })
    const p = await payload(request)
    const listId = text(p, 'listId')
    let added = 0
    for (const recordId of texts(p, 'recordIds')) {
      const out = await act('entryAdd', 'crm_attempted_add_to_list', 'crm.list_entry_add', { listId, recordId }, caller)
      if (!out.ok) return out.failure
      added++
    }
    return { action: 'entryAdd' as const, ok: true as const, value: { added } }
  },
  /** Finds records for a relation's picker (crm.records_search). */
  searchRecords: one('searchRecords', 'crm_attempted_search', 'crm.records_search', (p) => ({ query: text(p, 'query'), objects: [text(p, 'object')], limit: 10 })),
  /** crm.note_add. */
  noteAdd: one('noteAdd', 'crm_attempted_note_add', 'crm.note_add', (p) => ({ recordId: text(p, 'recordId'), title: noteTitle(p) ?? null, body: text(p, 'body') })),
  /** crm.note_edit. */
  noteEdit: one('noteEdit', 'crm_attempted_note_edit', 'crm.note_edit', (p) => ({ noteId: text(p, 'noteId'), title: noteTitle(p) ?? null, body: text(p, 'body') })),
  /** crm.note_delete. */
  noteDelete: one('noteDelete', 'crm_attempted_note_delete', 'crm.note_delete', (p) => ({ noteId: text(p, 'noteId') })),
} satisfies Actions<{ object: string; recordId: string }>
