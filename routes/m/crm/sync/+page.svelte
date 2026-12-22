<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- links are built with resolve() plus the path */
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import RefreshCw from '@lucide/svelte/icons/refresh-cw'
  import { Button, Checkbox, docTitle, enhance, ErrorNotice, Label, PageFrame, PageHeader, resolve, uiLocale, type PageProps, Heading } from 'eigen-sdk/official/ui'
  import PlanGate from '../../../../components/plan-gate.svelte'
  import { m } from '../../../../ui/words'
  import type { SyncSourceWire } from '../../../../ui/wire'
  import type { actions, load } from './+page.server'

  /**
   * Import & sync: Contacts (the contacts shared with the whole team, both ways) and each of Email's
   * contact lists (into the CRM only). Each source: on or off, kept in sync or imported once, its last
   * run, its last error, how many records it links. "Sync now" runs a pass. Each form is one crm.sync_*
   * tool; only admins change it (the tool's rule), everyone else reads it.
   */
  let { data, form }: PageProps<typeof load, typeof actions> = $props()

  const sync = $derived(data.sync)
  const failure = $derived(form && 'error' in form ? form : null)
  const done = $derived(form && 'run' in form ? form.run : null)
  const ATTEMPTED: Record<string, () => string> = {
    syncSet: () => m.crm_attempted_sync_set(),
    syncRunNow: () => m.crm_attempted_sync_run(),
  }
  const when = (iso: string) => new Date(iso).toLocaleString(uiLocale(), { dateStyle: 'medium', timeStyle: 'short' })
  const linked = (n: number) => (n === 1 ? m.crm_sync_linked_one() : m.crm_sync_linked_other({ count: n }))
  const people = (n: number) => (n === 1 ? m.crm_sync_list_people_one() : m.crm_sync_list_people_other({ count: n }))
</script>

<svelte:head><title>{docTitle(m.crm_sync_title())}</title></svelte:head>

{#snippet facts(s: SyncSourceWire)}
  <p class="mt-1 text-xs text-muted-foreground">
    <span class={['font-medium', s.on ? 'text-foreground' : '']} data-testid="crm-sync-state">{s.on ? m.crm_sync_on() : m.crm_sync_off()}</span>
    · {s.lastRunAt ? m.crm_sync_last_run({ when: when(s.lastRunAt) }) : m.crm_sync_never_run()} · {linked(s.linked)}
  </p>
  {#if s.lastError}<p class="mt-1 text-xs text-destructive" data-testid="crm-sync-error">{s.lastError}</p>{/if}
{/snippet}

{#snippet controls(source: 'contacts' | 'email_list', listId: string | null, s: SyncSourceWire)}
  {#if sync?.canManage}
    <form method="post" action="?/syncSet" use:enhance class="mt-3 flex flex-wrap items-center gap-3" data-testid="crm-sync-set">
      <input type="hidden" name="source" value={source} />
      {#if listId !== null}<input type="hidden" name="listId" value={listId} />{/if}
      <div class="flex items-center gap-2" title={m.crm_sync_keep_help()}>
        <Checkbox id={`crm-sync-keep-${listId ?? source}`} name="keepSyncing" checked={s.keepSyncing} />
        <Label for={`crm-sync-keep-${listId ?? source}`}>{m.crm_sync_keep()}</Label>
      </div>
      {#if s.on}
        <Button type="submit" name="on" value="true" variant="outline">{m.crm_save()}</Button>
        <Button type="submit" name="on" value="false" variant="ghost" data-testid="crm-sync-off">{m.crm_sync_turn_off()}</Button>
      {:else}
        <Button type="submit" name="on" value="true" data-testid="crm-sync-on">{m.crm_sync_turn_on()}</Button>
      {/if}
    </form>
    <p class="mt-1 text-xs text-muted-foreground">{m.crm_sync_keep_help()}</p>
  {/if}
{/snippet}

<PageFrame testid="crm-sync">
  <a class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" href={resolve('/m/crm')}>
    <ArrowLeft class="size-3" aria-hidden="true" />{m.crm_title()}
  </a>
  <PageHeader title={m.crm_sync_title()} part="crm" description={m.crm_sync_intro()} />

  {#if data.gate}
    <PlanGate message={data.gate.message} />
  {:else if sync}
    {#if !sync.canManage}<p class="mt-4 text-sm text-muted-foreground">{m.crm_sync_readonly()}</p>{/if}
    {#if failure}
      <ErrorNotice class="mt-4 text-xs" error={failure.error} agent={failure.agent ?? null} attempted={ATTEMPTED[failure.action]?.() ?? m.crm_attempted_sync_set()} />
    {/if}

    {#if sync.canManage}
      <form method="post" action="?/syncRunNow" use:enhance class="mt-4 flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" data-testid="crm-sync-now"><RefreshCw class="size-4" aria-hidden="true" />{m.crm_sync_now()}</Button>
        {#if done}
          <span class="text-xs text-muted-foreground" data-testid="crm-sync-done">{m.crm_sync_done({ created: done.created, updated: done.updated, pushed: done.pushed, errors: done.errors })}</span>
        {/if}
      </form>
    {/if}

    <section class="mt-6 max-w-3xl rounded-xl border border-border bg-card p-4" data-testid="crm-sync-contacts">
      <Heading level={3} as="h2">{m.crm_sync_contacts()}</Heading>
      <p class="mt-1 text-sm text-muted-foreground">{m.crm_sync_contacts_help()}</p>
      {#if !sync.contacts.available}<p class="mt-2 text-xs text-muted-foreground">{m.crm_sync_contacts_off()}</p>{/if}
      {@render facts(sync.contacts)}
      {@render controls('contacts', null, sync.contacts)}
    </section>

    <section class="mt-4 max-w-3xl" data-testid="crm-sync-email">
      <Heading level={3} as="h2">{m.crm_sync_email()}</Heading>
      <p class="mt-1 text-sm text-muted-foreground">{m.crm_sync_email_help()}</p>
      {#if !sync.email.available}<p class="mt-2 text-xs text-muted-foreground">{m.crm_sync_email_off()}</p>{/if}
      <ul class="mt-3 flex flex-col gap-3">
        {#each sync.email.lists as l (l.listId)}
          <li class="rounded-xl border border-border bg-card p-4" data-testid="crm-sync-list" data-list={l.listId}>
            <div class="flex flex-wrap items-baseline gap-x-3">
              <span class="font-medium">{l.name ?? m.crm_sync_list_gone()}</span>
              {#if l.contacts !== null}<span class="text-xs text-muted-foreground">{people(l.contacts)}</span>{/if}
            </div>
            {@render facts(l)}
            {@render controls('email_list', l.listId, l)}
          </li>
        {:else}
          {#if sync.email.available}<li class="text-sm text-muted-foreground">{m.crm_sync_no_lists()}</li>{/if}
        {/each}
      </ul>
    </section>

    {#if sync.errors.length > 0}
      <section class="mt-6 max-w-3xl" data-testid="crm-sync-errors">
        <Heading level={3} as="h2">{m.crm_sync_errors()}</Heading>
        <ul class="mt-2 flex flex-col gap-1.5 text-sm">
          {#each sync.errors as e (`${e.source}:${e.sourceId}`)}
            <li>
              <a class="font-medium hover:underline" href={`${resolve('/m/crm')}/people/${encodeURIComponent(e.recordId)}`}>{e.displayName ?? m.crm_untitled()}</a>
              <span class="text-xs text-muted-foreground">· {e.source === 'contacts' ? m.crm_by_contacts() : m.crm_by_email()} · {when(e.syncedAt)}</span>
              {#if e.error}<p class="text-xs text-destructive">{e.error}</p>{/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  {/if}
</PageFrame>
