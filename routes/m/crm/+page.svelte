<script lang="ts">
  import { docTitle, goto, PageFrame, PageHeader, resolve, type PageProps } from 'eigen-sdk/official/ui'
  import ListCreateDialog from '../../../components/list-create-dialog.svelte'
  import PlanGate from '../../../components/plan-gate.svelte'
  import Sidebar from '../../../components/sidebar.svelte'
  import Workspace from '../../../components/workspace.svelte'
  import { m } from '../../../ui/words'
  import type { ListWire } from '../../../ui/wire'
  import type { actions, load } from './+page.server'

  /**
   * The CRM (Attio's layout): Records and Lists on the left, the chosen object's records or list's
   * entries on the right with their saved views. The plan gate shows instead when the company's plan
   * has no CRM. Every action is a crm.* tool (+page.server.ts).
   */
  let { data }: PageProps<typeof load, typeof actions> = $props()

  let creatingList = $state(false)
  const crm = $derived(data.crm)
  const lensKey = $derived(crm ? `${crm.lens.kind}:${crm.lens.kind === 'list' ? crm.lens.list : crm.lens.object}` : '')

  function listCreated(l: ListWire): void {
    void goto(`${resolve('/m/crm')}?list=${encodeURIComponent(l.slug)}`, { invalidateAll: true })
  }
</script>

<svelte:head><title>{docTitle(m.crm_title())}</title></svelte:head>

<PageFrame testid="crm">
  <PageHeader title={m.crm_title()} part="crm" description={m.crm_intro()} />

  {#if data.gate}
    <PlanGate message={data.gate.message} />
  {:else if crm}
    {@const object = crm.objects.find((o) => o.slug === crm.lens.object)}
    {@const list = crm.lens.kind === 'list' ? (crm.lists.find((l) => crm.lens.kind === 'list' && l.slug === crm.lens.list) ?? null) : null}
    <div class="mt-6 grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <Sidebar objects={crm.objects} lists={crm.lists} lens={crm.lens} onNewList={() => (creatingList = true)} />
      {#if object}
        {#key lensKey}
          <Workspace
            lens={crm.lens}
            {object}
            {list}
            attributes={crm.attributes}
            views={crm.views}
            activeViewId={crm.activeViewId}
            members={crm.members}
            recordTitles={crm.recordTitles}
            initial={crm.rows}
            lists={crm.lists}
            admin={data.admin}
          />
        {/key}
      {/if}
    </div>
    <ListCreateDialog bind:open={creatingList} objects={crm.objects} object={crm.lens.object} onCreated={listCreated} />
  {/if}
</PageFrame>
