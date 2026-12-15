<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- record links go through resolve() */
  import Download from '@lucide/svelte/icons/download'
  import ListMinus from '@lucide/svelte/icons/list-minus'
  import ListPlus from '@lucide/svelte/icons/list-plus'
  import Plus from '@lucide/svelte/icons/plus'
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import Upload from '@lucide/svelte/icons/upload'
  import { untrack } from 'svelte'
  import {
    AlertDialog,
    Button,
    ErrorNotice,
    goto,
    page,
    RecordsBoard,
    RecordsTable,
    RecordsToolbar,
    replaceState,
    resolve,
    type MemberRef,
    type RecordAttribute,
    type RecordRef,
    type RecordValue,
    type SavedView,
    type ViewState,
  } from 'eigen-sdk/official/ui'
  import type { FilterInput } from '../types'
  import { download, post, shownOf, type Shown } from '../ui/client'
  import { defaultView, exportInput, fromCrmView, kitAttributes, kitRow, NAME_SLUG, queryInput, toCrmValue, toCrmView } from '../ui/mapper'
  import { m, mapContext } from '../ui/words'
  import { lensTarget, type AttributeWire, type EntryWire, type ExportWire, type ImportWire, type Lens, type ListWire, type MemberWire, type ObjectWire, type QueryRowWire, type QueryWire, type RecordWire, type SearchWire, type ViewWire } from '../ui/wire'
  import AddToListDialog from './add-to-list-dialog.svelte'
  import ImportDialog from './import-dialog.svelte'
  import NewRecordDialog from './new-record-dialog.svelte'
  import PlanGate from './plan-gate.svelte'

  /**
   * The records of an object or the entries of a list (plan/phase-crm.md C2), on the core's records UI:
   * the saved views as tabs with filter, sort and fields (crm.views_list; "Save view" / "Save as new"
   * → crm.view_update / crm.view_create), the table or the board by the view's kind (rows from
   * crm.records_query, a page at a time), edits in place (crm.record_update, or crm.list_entry_update
   * for a list's own fields; a board move is the stage's edit), "New" (crm.record_create, `c`), bulk
   * "Add to list" / "Remove from list" / "Delete", and CSV import and export.
   *
   * Mounted once per object or list (the page keys it), so its state starts from the load's data.
   */
  let {
    lens,
    object,
    list,
    attributes,
    views: loadedViews,
    activeViewId: loadedViewId,
    members,
    recordTitles,
    initial,
    lists,
    admin,
  }: {
    lens: Lens
    object: ObjectWire
    list: ListWire | null
    attributes: AttributeWire[]
    views: ViewWire[]
    activeViewId: string | null
    members: MemberWire[]
    recordTitles: Record<string, string>
    initial: QueryWire
    lists: ListWire[]
    admin: boolean
  } = $props()

  const look = $derived({ members, recordTitles, words: { unknownMember: m.crm_unknown_member(), unknownRecord: m.crm_unknown_record() } })
  const kit = $derived(kitAttributes(attributes, { archivedOption: (title) => m.crm_archived_option({ title }) }))
  const nameAttribute = $derived(attributes.find((a) => a.slug === NAME_SLUG) ?? null)
  const heading = $derived(list ? list.title : object.plural)

  // ── state, from the load (this component is keyed by the lens) ─────────────────────────────
  const start = untrack(() => {
    const active = loadedViews.find((v) => v.id === loadedViewId) ?? null
    const fromView = active ? fromCrmView(active, attributes, look) : { view: defaultView(m.crm_view_all({ plural: object.plural }), attributes), rest: null }
    return { views: loadedViews, activeId: active?.id ?? null, working: fromView.view as ViewState, rest: fromView.rest, rows: initial.rows, total: initial.total }
  })
  let views = $state<ViewWire[]>(start.views)
  let activeViewId = $state<string | null>(start.activeId)
  let working = $state<ViewState>(start.working)
  let rest = $state<FilterInput | null>(start.rest)
  let rows = $state<QueryRowWire[]>(start.rows)
  let total = $state(start.total)
  let loading = $state(false)
  let selected = $state<string[]>([])
  /** Values edited and not yet saved (row id → slug → value): shown at once, dropped when the tool answers. */
  let pending = $state<Record<string, Record<string, RecordValue>>>({})
  let shown = $state<Shown | null>(null)
  let notice = $state<string | null>(null)
  let toolbar = $state<RecordsToolbar>()

  const saved = $derived(views.map((v) => fromCrmView(v, attributes, look).view) satisfies SavedView[])
  const activeView = $derived(views.find((v) => v.id === activeViewId) ?? null)
  const mapped = $derived.by(() => {
    const ctx = mapContext()
    return rows.map((q) => {
      const k = kitRow(q, attributes, ctx)
      const edits = pending[k.row.id]
      return edits ? { ...k, row: { ...k.row, values: { ...k.row.values, ...edits } } } : k
    })
  })
  const byRow = $derived(new Map(mapped.map((k) => [k.row.id, k])))
  const groupAttribute = $derived(working.kind === 'board' && working.groupBy ? (kit.find((a) => a.id === working.groupBy) ?? null) : null)
  const boardable = $derived(groupAttribute?.type === 'status')
  const listsToAdd = $derived(lists.filter((l) => l.object === object.slug && l.slug !== list?.slug))

  function show(err: unknown, attempted: string): void {
    shown = shownOf(err, attempted)
  }

  // ── rows ────────────────────────────────────────────────────────────────────────────────────
  let asked = 0
  async function refresh(offset = 0): Promise<void> {
    const mine = ++asked
    loading = true
    try {
      const q = await post<QueryWire>('query', { input: queryInput(lens, working, attributes, rest, offset) })
      if (mine !== asked) return
      rows = offset === 0 ? q.rows : [...rows, ...q.rows]
      total = q.total
      if (offset === 0) selected = []
    } catch (err) {
      if (mine === asked) show(err, m.crm_attempted_query())
    } finally {
      if (mine === asked) loading = false
    }
  }

  let timer: ReturnType<typeof setTimeout> | null = null
  /** A view change: the rows are asked again (shortly, so typing a filter is one query) when what they depend on changed. */
  function change(next: ViewState): void {
    const before = JSON.stringify(queryInput(lens, working, attributes, rest))
    working = next
    if (JSON.stringify(queryInput(lens, next, attributes, rest)) === before) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void refresh(), 250)
  }

  function selectView(id: string): void {
    const v = views.find((x) => x.id === id)
    if (!v) return
    const mappedView = fromCrmView(v, attributes, look)
    activeViewId = id
    rest = mappedView.rest
    working = mappedView.view
    const url = new URL(page.url)
    url.searchParams.set('view', id)
    replaceState(url, {})
    void refresh()
  }

  async function saveView(next: ViewState): Promise<void> {
    if (!activeView) return
    shown = null
    try {
      const out = await post<{ view: ViewWire }>('viewUpdate', { input: { viewId: activeView.id, ...toCrmView(next, attributes, rest) } })
      views = views.map((v) => (v.id === out.view.id ? out.view : v))
      const back = fromCrmView(out.view, attributes, look)
      working = back.view
      rest = back.rest
    } catch (err) {
      show(err, m.crm_attempted_view_save())
    }
  }

  async function saveAsNew(next: ViewState): Promise<void> {
    shown = null
    try {
      const out = await post<{ view: ViewWire }>('viewCreate', { input: { ...lensTarget(lens), ...toCrmView(next, attributes, rest) } })
      views = [...views, out.view]
      activeViewId = out.view.id
      const back = fromCrmView(out.view, attributes, look)
      working = back.view
      rest = back.rest
      const url = new URL(page.url)
      url.searchParams.set('view', out.view.id)
      replaceState(url, {})
    } catch (err) {
      show(err, m.crm_attempted_view_save())
    }
  }

  // ── edits ───────────────────────────────────────────────────────────────────────────────────
  async function edit(rowId: string, slug: string, value: RecordValue): Promise<void> {
    const k = byRow.get(rowId)
    const a = attributes.find((x) => x.slug === slug)
    if (!k || !a) throw new Error(`crm: no row ${rowId} or attribute ${slug} to edit`)
    shown = null
    pending = { ...pending, [rowId]: { ...(pending[rowId] ?? {}), [slug]: value } }
    try {
      const values = { [slug]: toCrmValue(a, value) }
      if (a.on === 'entry') {
        if (!k.entryId) throw new Error(`crm: ${slug} is a list field, but row ${rowId} is no list entry`)
        const out = await post<{ entry: EntryWire }>('entryUpdate', { entryId: k.entryId, values })
        rows = rows.map((r) => (r.entry?.id === out.entry.id ? { ...r, entry: out.entry } : r))
      } else {
        const out = await post<{ record: RecordWire }>('recordUpdate', { recordId: k.recordId, values })
        rows = rows.map((r) => (r.record.id === out.record.id ? { ...r, record: out.record } : r))
      }
    } catch (err) {
      show(err, m.crm_attempted_edit())
    } finally {
      const { [slug]: _done, ...others } = pending[rowId] ?? {}
      pending = { ...pending, [rowId]: others }
    }
  }

  function open(rowId: string): void {
    const k = byRow.get(rowId)
    if (!k) return
    void goto(resolve('/m/crm/[object]/[recordId]', { object: object.slug, recordId: k.recordId }))
  }

  // ── pickers ─────────────────────────────────────────────────────────────────────────────────
  async function searchMembers(query: string): Promise<MemberRef[]> {
    const q = query.trim().toLocaleLowerCase()
    return members.filter((x) => x.name.toLocaleLowerCase().includes(q)).map((x) => ({ id: x.id, title: x.name }))
  }

  async function searchRecords(attribute: RecordAttribute, query: string): Promise<RecordRef[]> {
    if (attribute.type !== 'record') throw new Error(`crm: ${attribute.slug} is not a relation`)
    if (query.trim() === '') return []
    const out = await post<SearchWire>('searchRecords', { query: query.trim(), object: attribute.config.object })
    return out.results.map((r) => ({ id: r.recordId, title: r.displayName ?? m.crm_untitled() }))
  }

  // ── new record ──────────────────────────────────────────────────────────────────────────────
  let creating = $state(false)
  /** The board column "Add" was pressed under: its stage on the record, or on the list entry. */
  let presetRecord = $state<Record<string, string>>({})
  let presetEntry = $state<Record<string, string> | null>(null)

  function newRecord(stageId: string | null = null): void {
    presetRecord = {}
    presetEntry = null
    const g = working.groupBy ? attributes.find((a) => a.slug === working.groupBy) : undefined
    if (stageId && g) {
      if (g.on === 'entry') presetEntry = { [g.slug]: stageId }
      else presetRecord = { [g.slug]: stageId }
    }
    creating = true
  }

  async function create(values: Record<string, unknown>): Promise<void> {
    const out = await post<{ record: RecordWire }>('recordCreate', { object: object.slug, values })
    if (list) await post('entryAdd', { listId: list.id, recordIds: [out.record.id], ...(presetEntry ? { values: presetEntry } : {}) })
    notice = m.crm_created({ name: out.record.displayName ?? m.crm_untitled() })
    await refresh()
  }

  // ── bulk ────────────────────────────────────────────────────────────────────────────────────
  let adding = $state(false)
  let addIds = $state<string[]>([])
  let deleting = $state(false)
  let deleteIds = $state<string[]>([])
  const recordIdsOf = (rowIds: string[]) => rowIds.map((id) => byRow.get(id)?.recordId).filter((x): x is string => x !== undefined)

  function addToList(rowIds: string[]): void {
    addIds = recordIdsOf(rowIds)
    adding = true
  }

  async function removeFromList(rowIds: string[]): Promise<void> {
    shown = null
    try {
      const out = await post<{ removed: number }>('entryRemove', { entryIds: rowIds })
      notice = m.crm_removed_from_list({ count: out.removed })
      await refresh()
    } catch (err) {
      show(err, m.crm_attempted_remove_from_list())
    }
  }

  async function deleteRecords(): Promise<void> {
    shown = null
    try {
      const out = await post<{ deleted: number }>('recordDelete', { recordIds: deleteIds })
      deleting = false
      notice = m.crm_deleted({ count: out.deleted })
      await refresh()
    } catch (err) {
      deleting = false
      show(err, m.crm_attempted_delete())
    }
  }

  // ── import, export ──────────────────────────────────────────────────────────────────────────
  let importing = $state(false)

  async function exportCsv(): Promise<void> {
    shown = null
    try {
      const out = await post<ExportWire>('exportCsv', { input: { ...exportInput(lens, working, attributes, rest), separator: ',' } })
      download(`${list?.slug ?? object.slug}.csv`, out.csv)
    } catch (err) {
      show(err, m.crm_attempted_export())
    }
  }

  function imported(result: ImportWire): void {
    notice = m.crm_imported({ created: result.created, updated: result.updated, failed: result.failed.length })
    void refresh()
  }

  // ── keyboard: c = new record (the kit has j/k/e and "/") ────────────────────────────────────
  function onKey(e: KeyboardEvent): void {
    if (e.key !== 'c' || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
    const t = e.target as HTMLElement | null
    if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.closest('[role="dialog"]'))) return
    if (creating || importing || adding || deleting) return
    e.preventDefault()
    newRecord()
  }

  const bulkButton = 'inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs hover:bg-primary-foreground/15'
</script>

<svelte:window onkeydown={onKey} />

<section class="flex min-w-0 flex-col gap-3" aria-labelledby="crm-workspace-title" data-testid="crm-workspace" data-lens={lens.kind}>
  <header class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
    <h2 id="crm-workspace-title" class="text-lg font-medium tracking-[-0.01em]">{heading}</h2>
    {#if list}<span class="text-xs text-muted-foreground">{m.crm_list_of({ plural: object.plural })}</span>{/if}
    {#if (list ? list.canManage : admin)}
      <a
        class="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        href={`${resolve('/m/crm/attributes')}?${list ? `list=${encodeURIComponent(list.slug)}` : `object=${encodeURIComponent(object.slug)}`}`}
        data-testid="crm-fields-link"
      >
        <SlidersHorizontal class="size-3.5" aria-hidden="true" />{m.crm_manage_fields()}
      </a>
    {/if}
  </header>

  {#if shown?.planLimit}
    <PlanGate compact message={shown.error} />
  {:else if shown}
    <ErrorNotice class="text-xs" error={shown.error} agent={shown.agent} attempted={shown.attempted} testid="crm-error" />
  {/if}
  {#if notice}<p class="text-xs text-muted-foreground" role="status" data-testid="crm-notice">{notice}</p>{/if}
  {#if rest}<p class="text-xs text-muted-foreground" data-testid="crm-view-rest">{m.crm_view_more_conditions()}</p>{/if}

  <RecordsToolbar
    bind:this={toolbar}
    attributes={kit}
    views={saved}
    {activeViewId}
    view={working}
    count={total}
    onViewChange={change}
    onSelectView={selectView}
    onSaveView={activeView?.canEdit ? saveView : undefined}
    onSaveAsNew={saveAsNew}
    {searchMembers}
    {searchRecords}
  >
    {#snippet actions()}
      <Button type="button" size="xs" variant="ghost" onclick={() => (importing = true)} data-testid="crm-import-open">
        <Upload class="size-3.5" aria-hidden="true" />{m.crm_import()}
      </Button>
      <Button type="button" size="xs" variant="ghost" onclick={exportCsv} data-testid="crm-export">
        <Download class="size-3.5" aria-hidden="true" />{m.crm_export()}
      </Button>
      <Button type="button" size="xs" onclick={() => newRecord()} title={m.crm_new_record_key()} data-testid="crm-new-record-open">
        <Plus class="size-3.5" aria-hidden="true" />{m.crm_new_record({ singular: object.singular })}
      </Button>
    {/snippet}
  </RecordsToolbar>

  {#if working.kind === 'board' && boardable && working.groupBy}
    <RecordsBoard
      label={heading}
      attributes={kit}
      rows={mapped.map((k) => k.row)}
      statusAttribute={working.groupBy}
      cardAttributes={working.columns.map((c) => c.attribute)}
      sumAttribute={working.sumAttribute ?? null}
      {loading}
      onOpen={open}
      onMove={(rowId, stageId) => edit(rowId, working.groupBy!, stageId)}
      onAdd={(stageId) => newRecord(stageId)}
    />
    {#if total > rows.length}<p class="text-xs text-muted-foreground" data-testid="crm-board-capped">{m.crm_board_capped({ shown: rows.length, total })}</p>{/if}
  {:else}
    {#if working.kind === 'board'}<p class="text-xs text-muted-foreground">{m.crm_board_needs_status()}</p>{/if}
    <RecordsTable
      label={heading}
      attributes={kit}
      rows={mapped.map((k) => k.row)}
      columns={working.columns}
      titleLabel={nameAttribute?.title ?? m.crm_name()}
      titleAttribute={nameAttribute ? NAME_SLUG : null}
      sorts={working.sorts}
      bind:selected
      {loading}
      hasMore={rows.length < total}
      onLoadMore={() => refresh(rows.length)}
      onOpen={open}
      onEdit={edit}
      onColumnsChange={(columns) => change({ ...working, columns })}
      onSortsChange={(sorts) => change({ ...working, sorts })}
      onFilterBy={(attributeId) => toolbar?.filterBy(attributeId)}
      {searchMembers}
      {searchRecords}
    >
      {#snippet bulkActions(ids)}
        <button type="button" class={bulkButton} onclick={() => addToList(ids)} data-testid="crm-bulk-add-to-list">
          <ListPlus class="size-3.5" aria-hidden="true" />{m.crm_add_to_list()}
        </button>
        {#if list}
          <button type="button" class={bulkButton} onclick={() => removeFromList(ids)} data-testid="crm-bulk-remove">
            <ListMinus class="size-3.5" aria-hidden="true" />{m.crm_remove_from_list()}
          </button>
        {:else}
          <button
            type="button"
            class={bulkButton}
            onclick={() => {
              deleteIds = recordIdsOf(ids)
              deleting = true
            }}
            data-testid="crm-bulk-delete"
          >
            <Trash2 class="size-3.5" aria-hidden="true" />{m.crm_delete()}
          </button>
        {/if}
      {/snippet}
      {#snippet empty()}
        <p class="font-medium text-foreground">{list ? m.crm_empty_list() : m.crm_empty_title({ plural: object.plural })}</p>
        <p>{m.crm_empty_body()}</p>
      {/snippet}
    </RecordsTable>
  {/if}
</section>

<NewRecordDialog bind:open={creating} {object} attributes={attributes.filter((a) => a.on === 'record')} {members} preset={presetRecord} onSubmit={create} />
<ImportDialog bind:open={importing} {object} {attributes} {list} onDone={imported} />
<AddToListDialog
  bind:open={adding}
  lists={listsToAdd}
  recordIds={addIds}
  onDone={(r) => {
    notice = m.crm_added_to_list({ list: r.list.title, added: r.added, already: r.already })
    selected = []
  }}
/>
<AlertDialog.Root bind:open={deleting}>
  <AlertDialog.Content data-testid="crm-delete-confirm">
    <AlertDialog.Header>
      <AlertDialog.Title>{m.crm_delete_title({ count: deleteIds.length })}</AlertDialog.Title>
      <AlertDialog.Description>{m.crm_delete_body()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.crm_cancel()}</AlertDialog.Cancel>
      <Button type="button" variant="destructive" onclick={deleteRecords} data-testid="crm-delete-confirm-button">{m.crm_delete()}</Button>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
