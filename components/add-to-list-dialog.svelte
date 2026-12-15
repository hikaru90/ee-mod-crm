<script lang="ts">
  import { Button, Dialog, ErrorNotice, Label } from 'eigen-sdk/official/ui'
  import { post, shownOf, type Shown } from '../ui/client'
  import { m } from '../ui/words'
  import type { ListWire } from '../ui/wire'

  /**
   * "Add to list" (crm.list_entry_add for each record): the lists of the records' object the member
   * sees. A record in the list already stays as it is; the answer says how many were.
   */
  let {
    open = $bindable(false),
    lists,
    recordIds,
    onDone,
  }: { open?: boolean; lists: ListWire[]; recordIds: string[]; onDone: (result: { list: ListWire; added: number; already: number }) => void } = $props()

  let picked = $state<string | null>(null)
  const listId = $derived(picked ?? lists[0]?.id ?? null)
  let busy = $state(false)
  let shown = $state<Shown | null>(null)

  function reset(): void {
    picked = null
    shown = null
  }

  async function add(e: SubmitEvent): Promise<void> {
    e.preventDefault()
    const list = lists.find((l) => l.id === listId)
    if (!list) return
    busy = true
    shown = null
    try {
      const out = await post<{ added: number; already?: number }>('entryAdd', { listId: list.id, recordIds })
      open = false
      reset()
      onDone({ list, added: out.added, already: out.already ?? 0 })
    } catch (err) {
      shown = shownOf(err, m.crm_attempted_add_to_list())
    } finally {
      busy = false
    }
  }
</script>

<Dialog.Root bind:open onOpenChange={(o) => !o && reset()}>
  <Dialog.Content class="max-w-sm" data-testid="crm-add-to-list">
    <Dialog.Header>
      <Dialog.Title>{m.crm_add_to_list()}</Dialog.Title>
      <Dialog.Description>{m.crm_add_to_list_intro({ count: recordIds.length })}</Dialog.Description>
    </Dialog.Header>
    {#if lists.length === 0}
      <p class="text-sm text-muted-foreground">{m.crm_add_to_list_none()}</p>
    {:else}
      <form class="mt-2 flex flex-col gap-3" onsubmit={add}>
        <div class="flex flex-col gap-1.5">
          <Label for="crm-add-list">{m.crm_list()}</Label>
          <select id="crm-add-list" class="h-8 rounded-md border border-input bg-background px-2 text-sm" value={listId} onchange={(e) => (picked = e.currentTarget.value)} data-testid="crm-add-to-list-pick">
            {#each lists as l (l.id)}<option value={l.id}>{l.title}</option>{/each}
          </select>
        </div>
        {#if shown}<ErrorNotice class="text-xs" error={shown.error} agent={shown.agent} attempted={shown.attempted} />{/if}
        <Dialog.Footer>
          <Button
            type="button"
            variant="outline"
            onclick={() => {
              open = false
              reset()
            }}>{m.crm_cancel()}</Button
          >
          <Button type="submit" disabled={busy || listId === null} data-testid="crm-add-to-list-submit">{m.crm_add()}</Button>
        </Dialog.Footer>
      </form>
    {/if}
  </Dialog.Content>
</Dialog.Root>
