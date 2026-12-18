import { error } from '@sveltejs/kit'
import { toolErrorCode, type Locale, type RegistryCall } from 'eigen-sdk/official'
import { crmMessages, type CrmMessageKey } from '../../../messages'
import type { Actions, PageServerLoad } from 'eigen-sdk/official/ui/types'
import { relationIdsIn, savedQueryInput } from '../../../ui/mapper'
import { act, member, object, orGate, payload, run, text, texts, type Caller } from '../../../ui/page-server'
import { lensTarget, type AttributesWire, type Lens, type ListWire, type MemberWire, type ObjectWire, type QueryWire, type RecordGetWire, type ViewWire } from '../../../ui/wire'

/**
 * /m/crm: the CRM's records. `?object=<slug>` (People, Companies, Deals) or `?list=<slug>` picks what
 * is shown, `?view=<id>` the saved view. The load reads the objects, the lists the member sees, the
 * attributes and views of what is shown and its first page of rows; every action is one crm.* tool run
 * as the signed-in member (the CLI, MCP and the agent do the same through the registry).
 */

/** What is shown: the list named by ?list, else the object named by ?object (People when none is named). */
function lensOf(url: URL, objects: readonly ObjectWire[], lists: readonly ListWire[], locale: Locale): Lens {
  const list = url.searchParams.get('list')
  if (list !== null) {
    const l = lists.find((x) => x.slug === list || x.id === list)
    if (!l || !l.object) error(404, crmMessages.t('crm_err_no_list_page', locale, { list }))
    return { kind: 'list', list: l.slug, object: l.object }
  }
  const slug = url.searchParams.get('object') ?? (objects.some((o) => o.slug === 'people') ? 'people' : objects[0]?.slug)
  const o = objects.find((x) => x.slug === slug)
  if (!o) error(404, crmMessages.t('crm_err_no_object_page', locale, { slug: String(slug) }))
  return { kind: 'object', object: o.slug }
}

/** Titles of the records the saved views' filters name (the filter bar shows them); a record gone since reads as unknown. */
async function recordTitles(ctx: RegistryCall, ids: readonly string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  await Promise.all(
    ids.slice(0, 50).map(async (recordId) => {
      try {
        const got = await run<RecordGetWire>(ctx, 'crm.record_get', { recordId })
        if (got.record.displayName) out[recordId] = got.record.displayName
      } catch (err) {
        if (toolErrorCode(err) !== 'data_not_found') throw err
      }
    }),
  )
  return out
}

export const load = (async ({ locals, url, request }) => {
  const { ctx, admin, locale } = await member({ locals, request })
  const read = await orGate(async () => {
    const [objects, lists, members] = await Promise.all([
      run<{ objects: ObjectWire[] }>(ctx, 'crm.objects_list', {}),
      run<{ lists: ListWire[] }>(ctx, 'crm.lists_list', {}),
      run<{ members: MemberWire[] }>(ctx, 'crm.members_list', {}),
    ])
    const lens = lensOf(url, objects.objects, lists.lists, locale)
    const target = lensTarget(lens)
    const [attributes, views] = await Promise.all([run<AttributesWire>(ctx, 'crm.attributes_list', target), run<{ views: ViewWire[] }>(ctx, 'crm.views_list', target)])
    const picked = url.searchParams.get('view')
    const view = views.views.find((v) => v.id === picked) ?? views.views[0] ?? null
    const rows = await run<QueryWire>(ctx, 'crm.records_query', savedQueryInput(lens, view))
    const titles = await recordTitles(ctx, [...new Set(views.views.flatMap((v) => relationIdsIn(v.filter, attributes.attributes)))])
    return { lens, objects: objects.objects, lists: lists.lists, members: members.members, attributes: attributes.attributes, views: views.views, activeViewId: view?.id ?? null, recordTitles: titles, rows }
  })
  if (read.gate) return { gate: read.gate, admin, me: ctx.principal.id, crm: null }
  return { gate: null, admin, me: ctx.principal.id, crm: read.value }
}) satisfies PageServerLoad

// ── actions: each is one crm.* tool (the core's ui-parity map lists them) ──────────────────────

type Event = { locals: Parameters<typeof member>[0]['locals']; request: Request }

/** An action that runs its tool once with the input the page sent (checked by the tool itself). */
const one =
  <T>(action: string, attempted: CrmMessageKey, tool: string, input: (p: Record<string, unknown>) => Record<string, unknown>) =>
  async ({ locals, request }: Event) => {
    const caller: Caller = await member({ locals, request })
    const out = await act<T>(action, attempted, tool, input(await payload(request)), caller)
    return out.ok ? { action, ok: true as const, value: out.value } : out.failure
  }

/** The tool input the page built (records query, export, a view): passed on whole, the tool checks it. */
const given = (p: Record<string, unknown>) => object(p, 'input') ?? error(400, 'The CRM page sent no input.')

export const actions = {
  /** Reads a page of rows (crm.records_query): the working view as the person changed it, load more. */
  query: one('query', 'crm_attempted_query', 'crm.records_query', given),
  /** Finds records for a relation's picker (crm.records_search). */
  searchRecords: one('searchRecords', 'crm_attempted_search', 'crm.records_search', (p) => ({ query: text(p, 'query'), objects: [text(p, 'object')], limit: 10 })),
  /** crm.record_create: the quick "New record". */
  recordCreate: one('recordCreate', 'crm_attempted_create', 'crm.record_create', (p) => ({ object: text(p, 'object'), values: object(p, 'values') ?? {} })),
  /** crm.record_update: an inline edit, a board move on a record's own stage. */
  recordUpdate: one('recordUpdate', 'crm_attempted_edit', 'crm.record_update', (p) => ({ recordId: text(p, 'recordId'), values: object(p, 'values') ?? error(400, 'The CRM page sent no values.') })),
  /** crm.list_entry_update: an inline edit of a list attribute, a board move in a pipeline list. */
  entryUpdate: one('entryUpdate', 'crm_attempted_edit', 'crm.list_entry_update', (p) => ({ entryId: text(p, 'entryId'), values: object(p, 'values') ?? error(400, 'The CRM page sent no values.') })),
  /** crm.record_delete for each selected record (bulk). */
  recordDelete: async ({ locals, request }: Event) => {
    const caller = await member({ locals, request })
    let deleted = 0
    for (const recordId of texts(await payload(request), 'recordIds')) {
      const out = await act('recordDelete', 'crm_attempted_delete', 'crm.record_delete', { recordId }, caller)
      if (!out.ok) return out.failure
      deleted++
    }
    return { action: 'recordDelete' as const, ok: true as const, value: { deleted } }
  },
  /** crm.list_entry_add for each selected record (bulk "Add to list", and a new record made inside a list). */
  entryAdd: async ({ locals, request }: Event) => {
    const caller = await member({ locals, request })
    const p = await payload(request)
    const listId = text(p, 'listId')
    const values = object(p, 'values')
    const entryIds: string[] = []
    let already = 0
    for (const recordId of texts(p, 'recordIds')) {
      const out = await act<{ entry: { id: string } }>('entryAdd', 'crm_attempted_add_to_list', 'crm.list_entry_add', { listId, recordId, ...(values ? { values } : {}) }, caller)
      if (out.ok) entryIds.push(out.value.entry.id)
      // A record in the list already stays as it is; the answer says how many were.
      else if (out.failure.data.agent.code === 'data_conflict') already++
      else return out.failure
    }
    return { action: 'entryAdd' as const, ok: true as const, value: { added: entryIds.length, already, entryIds } }
  },
  /** crm.list_entry_remove for each selected entry (bulk "Remove from list"). */
  entryRemove: async ({ locals, request }: Event) => {
    const caller = await member({ locals, request })
    let removed = 0
    for (const entryId of texts(await payload(request), 'entryIds')) {
      const out = await act('entryRemove', 'crm_attempted_remove_from_list', 'crm.list_entry_remove', { entryId }, caller)
      if (!out.ok) return out.failure
      removed++
    }
    return { action: 'entryRemove' as const, ok: true as const, value: { removed } }
  },
  /** crm.view_create: "Save as new view". */
  viewCreate: one('viewCreate', 'crm_attempted_view_save', 'crm.view_create', given),
  /** crm.view_update: "Save view". */
  viewUpdate: one('viewUpdate', 'crm_attempted_view_save', 'crm.view_update', given),
  /** crm.list_create: a new list (a pipeline when it has stages). */
  listCreate: one('listCreate', 'crm_attempted_list_create', 'crm.list_create', given),
  /** crm.import_csv: the import's check (dryRun) and the import itself. */
  importCsv: one('importCsv', 'crm_attempted_import', 'crm.import_csv', given),
  /** crm.export_csv: the view's rows as CSV (a read; the browser saves the file). */
  exportCsv: one('exportCsv', 'crm_attempted_export', 'crm.export_csv', given),
} satisfies Actions
