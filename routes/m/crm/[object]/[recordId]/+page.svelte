<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- links are built with resolve() plus the query string */
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import ListPlus from '@lucide/svelte/icons/list-plus'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import {
    AlertDialog,
    Button,
    docTitle,
    ErrorNotice,
    goto,
    invalidateAll,
    PageFrame,
    RecordLists,
    RecordPage,
    RecordTimeline,
    RelatedRecords,
    resolve,
    uiLocale,
    type MemberRef,
    type PageProps,
    type RecordAttribute,
    type RecordListEntry,
    type RecordRef,
    type RecordValue,
    type RelatedGroup,
  } from 'eigen-sdk/official/ui'
  import AddToListDialog from '../../../../../components/add-to-list-dialog.svelte'
  import NotesPanel from '../../../../../components/notes-panel.svelte'
  import PlanGate from '../../../../../components/plan-gate.svelte'
  import { changesOf, timelineOf, type ActivityWords } from '../../../../../ui/activity'
  import { post, shownOf, type Shown } from '../../../../../ui/client'
  import { kitAttributes, kitRow, toCrmValue, toneOf } from '../../../../../ui/mapper'
  import { actorName, m, mapContext } from '../../../../../ui/words'
  import type { SearchWire } from '../../../../../ui/wire'
  import type { actions, load } from './+page.server'

  /**
   * One record (Attio's record page): its fields edited in place (crm.record_update), the computed
   * highlights (last interaction, next meeting, touches, strength with its facts, who knows them best),
   * Activity (notes and stage changes; every other value it held under Changes), Notes, the Lists it
   * is in with its stage there ("Add to list"), and the records related to it through its relations.
   */
  let { data }: PageProps<typeof load, typeof actions> = $props()

  const crm = $derived(data.crm)
  let shown = $state<Shown | null>(null)
  let adding = $state(false)
  let deleting = $state(false)
  let allChanges = $state(false)

  const words: ActivityWords = {
    stageTo: (p) => m.crm_activity_stage(p),
    listStageTo: (p) => m.crm_activity_list_stage(p),
    stageFrom: (p) => m.crm_activity_from(p),
    untitledNote: m.crm_note(),
    actor: actorName,
    yes: m.crm_yes(),
    no: m.crm_no(),
    unknownMember: m.crm_unknown_member(),
    untitled: m.crm_untitled(),
  }

  const kit = $derived(crm ? kitAttributes(crm.attributes, { archivedOption: (title) => m.crm_archived_option({ title }) }) : [])
  const row = $derived(crm ? kitRow({ record: crm.record, entry: null }, crm.attributes, mapContext()).row : null)
  const timeline = $derived(
    crm
      ? timelineOf(crm.notes, [
          ...crm.history.filter((h) => h.attribute.type === 'status').map((h) => ({ attribute: h.attribute, history: h.history, list: null })),
          ...crm.entryStages.map((s) => ({ attribute: s.attribute, history: s.history, list: { id: s.list.id, title: s.list.title } })),
        ], words)
      : [],
  )
  const changes = $derived(crm ? changesOf(crm.history, words, uiLocale()) : [])
  const entries = $derived(
    (crm?.lists ?? []).map((l): RecordListEntry => {
      const stageAttr = l.attributes.find((a) => a.type === 'status' && !a.archived)
      const v = stageAttr ? (l.entry.values[stageAttr.slug]?.[0]?.value as { optionId: string; title: string | null; color: string | null } | undefined) : undefined
      return {
        id: l.entry.id,
        title: l.list.title,
        stage: v ? { id: v.optionId, title: v.title ?? '', color: toneOf(v.color) } : null,
        href: `${resolve('/m/crm')}?list=${encodeURIComponent(l.list.slug)}`,
      }
    }),
  )
  const relatedGroups = $derived(
    crm
      ? crm.attributes
          .filter((a) => a.type === 'relation' && !a.archived)
          .map((a): RelatedGroup => ({
            id: a.slug,
            title: a.title,
            records: (crm.record.values[a.slug] ?? []).map((v) => {
              const r = v.value as { recordId: string; object: string | null; displayName: string | null }
              return {
                id: r.recordId,
                title: r.displayName ?? m.crm_untitled(),
                href: r.object ? resolve('/m/crm/[object]/[recordId]', { object: r.object, recordId: r.recordId }) : null,
              }
            }),
          }))
      : [],
  )
  const relatedCount = $derived(relatedGroups.reduce((n, g) => n + g.records.length, 0))
  const listsToAdd = $derived(crm ? crm.listsOfObject.filter((l) => !crm.lists.some((x) => x.list.id === l.id)) : [])

  async function edit(_recordId: string, slug: string, value: RecordValue): Promise<void> {
    if (!crm) return
    const a = crm.attributes.find((x) => x.slug === slug)
    if (!a) throw new Error(`crm: no attribute ${slug} to edit`)
    shown = null
    try {
      await post('recordUpdate', { recordId: crm.record.id, values: { [slug]: toCrmValue(a, value) } })
      await invalidateAll()
    } catch (err) {
      shown = shownOf(err, m.crm_attempted_edit())
    }
  }

  async function searchMembers(query: string): Promise<MemberRef[]> {
    const q = query.trim().toLocaleLowerCase()
    return (crm?.members ?? []).filter((x) => x.name.toLocaleLowerCase().includes(q)).map((x) => ({ id: x.id, title: x.name }))
  }

  async function searchRecords(attribute: RecordAttribute, query: string): Promise<RecordRef[]> {
    if (attribute.type !== 'record') throw new Error(`crm: ${attribute.slug} is not a relation`)
    if (query.trim() === '') return []
    const out = await post<SearchWire>('searchRecords', { query: query.trim(), object: attribute.config.object })
    return out.results.map((r) => ({ id: r.recordId, title: r.displayName ?? m.crm_untitled() }))
  }

  async function remove(): Promise<void> {
    if (!crm) return
    shown = null
    try {
      await post('recordDelete', { recordId: crm.record.id })
      deleting = false
      await goto(`${resolve('/m/crm')}?object=${encodeURIComponent(crm.object.slug)}`, { invalidateAll: true })
    } catch (err) {
      deleting = false
      shown = shownOf(err, m.crm_attempted_delete())
    }
  }

  const when = (iso: string) => new Date(iso).toLocaleString(uiLocale(), { dateStyle: 'medium', timeStyle: 'short' })
</script>

<svelte:head><title>{docTitle(row?.title ?? m.crm_title())}</title></svelte:head>

<PageFrame testid="crm-record">
  {#if data.gate}
    <h1 class="text-xl font-medium">{m.crm_title()}</h1>
    <PlanGate message={data.gate.message} />
  {:else if crm && row}
    <a class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" href={`${resolve('/m/crm')}?object=${encodeURIComponent(crm.object.slug)}`} data-testid="crm-back">
      <ArrowLeft class="size-3.5" aria-hidden="true" />{crm.object.plural}
    </a>
    <h1 class="sr-only">{row.title}</h1>

    {#if shown?.planLimit}
      <div class="mt-3"><PlanGate compact message={shown.error} /></div>
    {:else if shown}
      <ErrorNotice class="mt-3 text-xs" error={shown.error} agent={shown.agent} attempted={shown.attempted} testid="crm-error" />
    {/if}

    <div class="mt-3">
      <RecordPage
        record={row}
        attributes={kit}
        objectLabel={crm.object.singular}
        heading="h2"
        counts={{ activity: timeline.length, notes: crm.notes.length, lists: entries.length, related: relatedCount }}
        onEdit={edit}
        {searchMembers}
        {searchRecords}
      >
        {#snippet actions()}
          <Button type="button" size="sm" variant="outline" onclick={() => (adding = true)} data-testid="crm-record-add-to-list">
            <ListPlus class="size-3.5" aria-hidden="true" />{m.crm_add_to_list()}
          </Button>
          <Button type="button" size="sm" variant="ghost" onclick={() => (deleting = true)} data-testid="crm-record-delete">
            <Trash2 class="size-3.5" aria-hidden="true" />{m.crm_delete()}
          </Button>
        {/snippet}
        {#snippet activity()}
          <div class="flex flex-col gap-6">
            <RecordTimeline items={timeline} empty={m.crm_activity_empty()} />
            {#if changes.length}
              <section class="flex flex-col gap-2" aria-labelledby="crm-changes" data-testid="crm-changes">
                <h3 id="crm-changes" class="text-xs font-medium text-muted-foreground">{m.crm_changes()}</h3>
                <ul class="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card text-sm">
                  {#each allChanges ? changes : changes.slice(0, 12) as c (c.id)}
                    <li class="flex flex-wrap items-baseline gap-x-2 px-3.5 py-2" data-current={c.current}>
                      <span class="text-muted-foreground">{c.attribute}</span>
                      <span class={['min-w-0 [overflow-wrap:anywhere]', c.current ? 'text-foreground' : 'text-muted-foreground line-through']}>{c.value || m.crm_empty_value()}</span>
                      <span class="ml-auto text-xs text-muted-foreground">{m.crm_change_by({ name: c.by, when: when(c.at) })}</span>
                    </li>
                  {/each}
                </ul>
                {#if changes.length > 12 && !allChanges}
                  <button type="button" class="self-start text-xs text-muted-foreground hover:text-foreground" onclick={() => (allChanges = true)}>{m.crm_changes_all({ count: changes.length })}</button>
                {/if}
              </section>
            {/if}
            <p class="text-xs text-muted-foreground">{m.crm_activity_ledger_note()}</p>
          </div>
        {/snippet}
        {#snippet notes()}
          <NotesPanel notes={crm.notes} recordId={crm.record.id} me={data.me} admin={data.admin} onChanged={invalidateAll} />
        {/snippet}
        {#snippet lists()}
          <RecordLists {entries} empty={m.crm_lists_none()} />
        {/snippet}
        {#snippet related()}
          <RelatedRecords groups={relatedGroups} empty={m.crm_related_none()} />
        {/snippet}
      </RecordPage>
    </div>

    <AddToListDialog bind:open={adding} lists={listsToAdd} recordIds={[crm.record.id]} onDone={() => void invalidateAll()} />
    <AlertDialog.Root bind:open={deleting}>
      <AlertDialog.Content data-testid="crm-record-delete-confirm">
        <AlertDialog.Header>
          <AlertDialog.Title>{m.crm_delete_one_title({ name: row.title })}</AlertDialog.Title>
          <AlertDialog.Description>{m.crm_delete_body()}</AlertDialog.Description>
        </AlertDialog.Header>
        <AlertDialog.Footer>
          <AlertDialog.Cancel>{m.crm_cancel()}</AlertDialog.Cancel>
          <Button type="button" variant="destructive" onclick={remove} data-testid="crm-record-delete-button">{m.crm_delete()}</Button>
        </AlertDialog.Footer>
      </AlertDialog.Content>
    </AlertDialog.Root>
  {/if}
</PageFrame>
